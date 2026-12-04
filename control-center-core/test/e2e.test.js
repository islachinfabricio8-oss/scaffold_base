import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { startKernel, enrollDevice, until, sleep } from './helpers.js';
import { createAgent } from '../agent/agent.js';
import { HubConnection } from '../src/sdk/hub-connection.js';
import { createConnector } from '../connectors/claude-connector/mcp-server.js';
import { ROOT } from '../src/core/config.js';

const quiet = { info() {}, warn() {}, error() {} };
const t = await startKernel({ modules: { autoEnable: true } });
after(() => t.kernel.stop());
const stops = [];
after(() => stops.forEach((s) => s()));

test('flujo completo Cliente → Hub → Agente → Hub → Cliente', async () => {
  const agentDev = await enrollDevice(t, 'agente-oficina', 'agent');
  const clientDev = await enrollDevice(t, 'cliente-movil', 'client');
  const agent = await createAgent({ url: t.base, credential: agentDev.credential, logger: quiet, handlers: [{ suma: { description: 'Suma', params: { type: 'object', required: ['a', 'b'], properties: { a: { type: 'number' }, b: { type: 'number' } } }, run: async ({ a, b }) => ({ total: a + b }) } }] });
  stops.push(agent.stop);
  await agent.conn.waitReady();
  await until(() => t.kernel.devices.get(agentDev.id).capabilities?.includes('suma'), { message: 'capacidades anunciadas' });

  const client = new HubConnection({ url: t.base, credential: clientDev.credential });
  stops.push(() => client.stop());
  client.start();
  await client.waitReady();
  const updates = [];
  client.on('task.update', (u) => updates.push(u));

  const task = await client.rpc('tasks.submit', { target: { type: 'agent', id: agentDev.id }, action: 'suma', params: { a: 2, b: 40 }, wait: 5000 });
  assert.equal(task.status, 'completed');
  assert.deepEqual(task.result, { total: 42 });
  await until(() => updates.some((u) => u.id === task.id && u.status === 'completed'), { message: 'notificación al cliente emisor' });

  // El agente valida parámetros y lista blanca; el Hub valida contra las capacidades anunciadas.
  const bad = await client.rpc('tasks.submit', { target: { type: 'agent', id: agentDev.id }, action: 'rm-rf', params: {} }).catch((e) => e);
  assert.match(bad.message, /no anuncia la acción/);
});

test('RT-005 / RT-006: tareas encoladas sin conexión se entregan al reconectar; reintento < 5 s', async () => {
  const dev = await enrollDevice(t, 'agente-remoto', 'agent');
  let agent = await createAgent({ url: t.base, credential: dev.credential, logger: quiet });
  await agent.conn.waitReady();
  await until(() => t.kernel.devices.get(dev.id).capabilities, { message: 'capacidades' });
  agent.stop();
  await until(() => !t.kernel.gateway.isConnected(dev.id), { message: 'desconexión' });

  const queued = await t.admin('POST', '/api/tasks', { target: { type: 'agent', id: dev.id }, action: 'echo', params: { message: 'hola desde la cola' }, priority: 'alta' });
  assert.equal(queued.body.status, 'queued');
  agent = await createAgent({ url: t.base, credential: dev.credential, logger: quiet });
  stops.push(agent.stop);
  const done = await t.admin('GET', `/api/tasks/${queued.body.id}?wait=5000`);
  assert.equal(done.body.status, 'completed');
  assert.equal(done.body.result.message, 'hola desde la cola');

  // Corte abrupto de la conexión: el agente se reconecta solo, primer intento antes de 5 s.
  const reconnected = new Promise((r) => agent.conn.once('ready', r));
  const t0 = Date.now();
  t.kernel.gateway.conns.get(dev.id).ws.terminate();
  await reconnected;
  assert.ok(Date.now() - t0 < 5000, `reconexión en ${Date.now() - t0} ms`);
  const after = await t.admin('POST', '/api/tasks', { target: { type: 'agent', id: dev.id }, action: 'ping', wait: 5000 });
  assert.equal(after.body.status, 'completed');
});

test('RS-012: desconexión remota de un dispositivo por un administrador', async () => {
  const dev = await enrollDevice(t, 'agente-a-desconectar', 'agent');
  const agent = await createAgent({ url: t.base, credential: dev.credential, logger: quiet });
  stops.push(agent.stop);
  await agent.conn.waitReady();
  const fatal = new Promise((r) => agent.conn.once('fatal', r));
  const r = await t.admin('POST', `/api/devices/${dev.id}/disconnect`);
  assert.equal(r.body.disconnected, true);
  assert.equal((await fatal).code, 4001);
  assert.ok(!t.kernel.gateway.isConnected(dev.id));
  assert.ok(t.kernel.audit.query({ event: 'device.disconnect_forced' }).items.length === 1);
});

test('RT-025: un dispositivo sin latido se marca como fallido en < 10 s', async () => {
  const dev = await enrollDevice(t, 'cliente-silencioso', 'client');
  const conn = new HubConnection({ url: t.base, credential: dev.credential });
  stops.push(() => conn.stop());
  conn.start();
  await conn.waitReady();
  clearInterval(conn.hbTimer); // simula un dispositivo que deja de responder
  const t0 = Date.now();
  await until(() => t.kernel.gateway.connectionInfo(dev.id).unresponsive, { timeout: 11000, interval: 200, message: 'detección' });
  assert.ok(Date.now() - t0 < 10000);
});

test('Claude Connector: intención en lenguaje natural estructurado → módulo → resultado', async () => {
  const dev = await enrollDevice(t, 'Claude Tablet', 'assistant');
  await t.admin('POST', '/api/tasks', { target: { type: 'module', id: 'documents' }, action: 'guardar', params: { name: 'alpha.md', content: 'Proyecto Alpha: estado verde, entrega en marzo.' }, wait: 3000 });
  const connector = createConnector({ url: t.base, credential: dev.credential });
  stops.push(() => connector.conn.stop());

  const init = await connector.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
  assert.equal(init.result.serverInfo.name, 'control-center-core');
  const tools = (await connector.handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).result.tools.map((x) => x.name);
  for (const n of ['estado_sistema', 'capacidades', 'contexto', 'ejecutar_intencion', 'consultar_tarea', 'registrar_nota']) assert.ok(tools.includes(n), n);

  const call = async (name, args) => (await connector.handle({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name, arguments: args } })).result;
  const caps = await call('capacidades', {});
  assert.ok(caps.structuredContent.modules.some((m) => m.aliases.includes('sistema_documental')));

  // "Busca información del proyecto Alpha"
  const r = await call('ejecutar_intencion', { accion: 'buscar', destino: 'sistema_documental', contexto: 'proyecto Alpha', prioridad: 'normal', origen_texto: 'Busca información del proyecto Alpha' });
  assert.ok(!r.isError, r.content[0].text);
  assert.equal(r.structuredContent.task.status, 'completed');
  assert.equal(r.structuredContent.task.target.id, 'documents');
  assert.equal(r.structuredContent.task.result.results[0].document, 'alpha.md');

  const dry = await call('ejecutar_intencion', { accion: 'eco', destino: 'sistema', contexto: 'hola', simular: true });
  assert.deepEqual(dry.structuredContent.task, { target: { type: 'module', id: 'system-info' }, action: 'echo', params: { message: 'hola' }, priority: 'normal' });

  const unknown = await call('ejecutar_intencion', { accion: 'borrar', destino: 'sistema_documental' });
  assert.ok(unknown.isError);
  assert.match(unknown.content[0].text, /no admite la acción/);

  // Mínimo privilegio: el asistente no puede administrar.
  const denied = await connector.conn.rpc('modules.disable', { id: 'documents' }).catch((e) => e);
  assert.match(denied.message, /Permiso requerido/);

  await call('registrar_nota', { texto: 'El usuario sigue el proyecto Alpha.' });
  const ctx = await call('contexto', {});
  assert.equal(ctx.structuredContent.notes[0].text, 'El usuario sigue el proyecto Alpha.');
  assert.ok(ctx.structuredContent.recentTasks.length >= 1);
  assert.equal(ctx.structuredContent.recentEvents, undefined, 'el asistente no ve eventos de seguridad');
});

test('Claude Connector como proceso MCP stdio real', async () => {
  const dev = await enrollDevice(t, 'Claude Desktop', 'assistant');
  const child = spawn(process.execPath, [path.join(ROOT, 'connectors/claude-connector/mcp-server.js')], { env: { ...process.env, CCC_HUB_URL: t.base, CCC_DEVICE_CREDENTIAL: dev.credential }, stdio: ['pipe', 'pipe', 'pipe'] });
  stops.push(() => child.kill());
  const lines = [];
  let buf = '';
  child.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { lines.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); } });
  const send = (m) => child.stdin.write(JSON.stringify(m) + '\n');
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'estado_sistema', arguments: {} } });
  await until(() => lines.find((l) => l.id === 2), { timeout: 8000, message: 'respuesta MCP' });
  const res = lines.find((l) => l.id === 2).result;
  assert.ok(!res.isError, res.content[0].text);
  assert.equal(res.structuredContent.overall, 'operativo');
  child.kill();
});

test('RT-003 / RT-004 / RT-015: 20 dispositivos simultáneos, 100+ solicitudes/min con respuesta < 500 ms', async () => {
  const devs = [];
  for (let i = 0; i < 20; i++) devs.push(await enrollDevice(t, `cliente-${i}`, 'client'));
  const conns = devs.map((d) => new HubConnection({ url: t.base, credential: d.credential }).start());
  stops.push(() => conns.forEach((c) => c.stop()));
  await Promise.all(conns.map((c) => c.waitReady()));
  assert.ok(t.kernel.gateway.list().length >= 20);
  const latencies = [];
  await Promise.all(conns.map(async (c) => {
    for (let i = 0; i < 6; i++) {
      const t0 = performance.now();
      const task = await c.rpc('tasks.submit', { target: { type: 'module', id: 'system-info' }, action: 'echo', params: { message: `m${i}` }, wait: 5000 });
      latencies.push(performance.now() - t0);
      assert.equal(task.status, 'completed');
    }
  }));
  latencies.sort((a, b) => a - b);
  const p95 = latencies[Math.floor(latencies.length * 0.95)];
  assert.equal(latencies.length, 120);
  assert.ok(p95 < 500, `p95 ${p95.toFixed(1)} ms`);
  assert.equal(t.kernel.metrics.snapshot().deliveryRate >= 99.5, true);
});

test('RT-016: tras un reinicio del núcleo los agentes se reconectan y las tareas pendientes se recuperan', async () => {
  const { Kernel } = await import('../src/core/kernel.js');
  const { Logger } = await import('../src/core/logger.js');
  const dev = await enrollDevice(t, 'agente-resiliente', 'agent');
  const agent = await createAgent({ url: t.base, credential: dev.credential, logger: quiet, firstRetryMs: 300, retryMs: 500 });
  stops.push(agent.stop);
  await agent.conn.waitReady();
  const port = t.kernel.address.port;
  await t.kernel.stop('prueba de recuperación');
  const t0 = Date.now();
  const k2 = new Kernel({ home: t.home, env: 'test', hub: { host: '127.0.0.1', port }, paths: { modules: t.modulesDir }, modules: { watch: false } }, { logger: new Logger({ console: false }) });
  await k2.start();
  t.kernel = k2; // para el after() global
  await until(() => k2.gateway.isConnected(dev.id), { timeout: 10000, message: 'reconexión tras reinicio' });
  assert.ok(Date.now() - t0 < 10000, `recuperación en ${Date.now() - t0} ms`);
  const admin = t.client(await t.login());
  const r = await admin('POST', '/api/tasks', { target: { type: 'agent', id: dev.id }, action: 'ping', wait: 5000 });
  assert.equal(r.body.status, 'completed');
});
