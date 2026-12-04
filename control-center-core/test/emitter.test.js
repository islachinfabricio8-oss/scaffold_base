// RT-027 / RS-018 (Emisor Principal único), sesiones múltiples por asistente y Claude Connector remoto (MCP por HTTPS).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { startKernel, enrollDevice, until, ADMIN_PASSWORD } from './helpers.js';
import { createConnector } from '../connectors/claude-connector/mcp-server.js';
import { HubConnection } from '../src/sdk/hub-connection.js';

const t = await startKernel({ modules: { autoEnable: true } });
const stops = [];
after(async () => { for (const s of stops) await s(); await t.kernel.stop(); });

const connector = (dev) => { const c = createConnector({ url: t.base, credential: dev.credential }); stops.push(() => c.conn.stop()); return c; };
const tool = async (c, name, args = {}) => c.callTool(name, args);

// Cliente MCP por HTTP mínimo (como el que usa Claude en la tablet / claude.ai).
function mcpHttp(path, headers = {}) {
  let sid = null;
  let n = 0;
  const post = async (body) => {
    const res = await fetch(t.base + path, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(sid ? { 'mcp-session-id': sid } : {}), ...headers }, body: JSON.stringify(body) });
    if (res.headers.get('mcp-session-id')) sid = res.headers.get('mcp-session-id');
    return { status: res.status, body: res.status === 202 ? null : await res.json() };
  };
  return {
    get sid() { return sid; },
    set sid(v) { sid = v; },
    post,
    init: () => post({ jsonrpc: '2.0', id: ++n, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'tablet', version: '1' } } }),
    call: async (name, args = {}) => (await post({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: args } })).body.result,
  };
}

test('Varias sesiones simultáneas por asistente (Claude Desktop + Claude Code con la misma credencial)', async () => {
  const dev = await enrollDevice(t, 'Claude Laptop', 'assistant');
  const a = connector(dev);
  const b = connector(dev);
  await a.conn.waitReady(5000);
  await b.conn.waitReady(5000);
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(a.conn.ready && b.conn.ready, 'ninguna sesión expulsa a la otra');
  assert.ok(!(await tool(a, 'estado_sistema')).isError);
  assert.ok(!(await tool(b, 'estado_sistema')).isError);
  const info = (await t.admin('GET', '/api/devices')).body.find((d) => d.id === dev.id).connection;
  assert.equal(info.sessions, 2);

  // Cerrar una sesión no desconecta el dispositivo.
  a.conn.stop();
  await until(() => t.kernel.gateway.sessionCount(dev.id) === 1);
  assert.equal(t.kernel.gateway.isConnected(dev.id), true);
  assert.ok(!(await tool(b, 'estado_sistema')).isError);

  // Los agentes mantienen una única sesión (enrutamiento de tareas): la nueva reemplaza a la anterior.
  const ag = await enrollDevice(t, 'agente-unico', 'agent');
  const c1 = new HubConnection({ url: t.base, credential: ag.credential, logger: { info() {}, warn() {}, error() {}, debug() {} } });
  const c2 = new HubConnection({ url: t.base, credential: ag.credential, logger: { info() {}, warn() {}, error() {}, debug() {} } });
  stops.push(() => c1.stop(), () => c2.stop());
  c1.start(); await c1.waitReady(5000);
  c2.start(); await c2.waitReady(5000);
  await until(() => !c1.ready);
  assert.equal(t.kernel.gateway.sessionCount(ag.id), 1);
});

test('Claude Connector remoto: MCP por HTTPS para Claude en la tablet', async () => {
  const dev = await enrollDevice(t, 'Claude Tablet remota', 'assistant');
  const m = mcpHttp(`/mcp/${encodeURIComponent(dev.credential)}`);
  const init = await m.init();
  assert.equal(init.status, 200);
  assert.equal(init.body.result.serverInfo.name, 'control-center-core');
  assert.ok(m.sid);
  assert.equal((await m.post({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  const tools = (await m.post({ jsonrpc: '2.0', id: 9, method: 'tools/list' })).body.result.tools.map((x) => x.name);
  assert.ok(tools.includes('memoria') && tools.includes('ejecutar_intencion'));

  // Sesión conversacional mantenida entre peticiones HTTP.
  await m.call('iniciar_conversacion', { titulo: 'Desde la tablet' });
  const msg = await m.call('registrar_mensaje', { rol: 'usuario', contenido: 'hola desde la tablet' });
  assert.ok(!msg.isError, msg.content[0].text);
  const conv = (await t.admin('GET', `/api/memory/conversations/${msg.structuredContent.activa}`)).body;
  assert.equal(conv.messages[0].device.name, 'Claude Tablet remota');

  // Intención en lenguaje natural estructurado desde la tablet.
  const r = await m.call('ejecutar_intencion', { accion: 'eco', destino: 'sistema', contexto: 'hola' });
  assert.ok(!r.isError, r.content[0].text);
  assert.equal(r.structuredContent.task.status, 'completed');

  // Visible como conector en línea, con su transporte.
  const c = (await t.admin('GET', '/api/connectors')).body.find((x) => x.id === dev.id);
  assert.equal(c.online, true);
  assert.equal(c.transport, 'mcp-http');
  assert.equal(c.provider, 'anthropic-claude');

  // Variante con cabecera Authorization.
  const hb = mcpHttp('/mcp', { authorization: `Bearer ${dev.credential}` });
  assert.equal((await hb.init()).status, 200);

  // Credencial inválida, sesión desconocida, URL nunca registrada en auditoría.
  assert.equal((await mcpHttp('/mcp/dev_x.malo').init()).status, 401);
  m.sid = 'desconocida';
  assert.equal((await m.post({ jsonrpc: '2.0', id: 50, method: 'tools/list' })).status, 404);
  const secret = dev.credential.split('.')[1];
  const leaked = t.kernel.db.prepare('SELECT COUNT(*) AS n FROM audit_log WHERE action LIKE ? OR details LIKE ?').get(`%${secret}%`, `%${secret}%`).n;
  assert.equal(leaked, 0);

  // Revocación inmediata.
  await t.admin('POST', `/api/devices/${dev.id}/revoke`);
  assert.equal((await hb.post({ jsonrpc: '2.0', id: 51, method: 'tools/list' })).status, 401);

  // Los agentes no usan el conector MCP.
  const ag = await enrollDevice(t, 'agente-mcp', 'agent');
  assert.equal((await mcpHttp(`/mcp/${ag.credential}`).init()).status, 403);
});

test('RT-027 / RS-018: modelo de Emisor Principal único', async () => {
  const tablet = await enrollDevice(t, 'Claude Tablet', 'assistant');
  const laptop = await enrollDevice(t, 'Claude Desktop laptop', 'assistant');
  const agent = await enrollDevice(t, 'Laptop agente', 'agent');
  const victim = await enrollDevice(t, 'Equipo perdido', 'client');
  const tabletRest = t.client();
  const asTablet = (m, p, b) => tabletRest(m, p, b, { authorization: `Device ${tablet.credential}` });

  // Sin emisor designado: control por roles (puesta en marcha).
  assert.equal((await t.admin('GET', '/api/emitter')).body.active, false);

  // Designarlo exige reconfirmar la contraseña; solo assistant/client.
  assert.equal((await t.admin('POST', `/api/devices/${tablet.id}/primary`, { password: 'incorrecta' })).status, 403);
  assert.equal((await t.admin('POST', `/api/devices/${agent.id}/primary`, { password: ADMIN_PASSWORD })).status, 400);
  const set = await t.admin('POST', `/api/devices/${tablet.id}/primary`, { password: ADMIN_PASSWORD });
  assert.equal(set.status, 200);
  assert.equal(set.body.primary, true);
  const st = (await t.admin('GET', '/api/status')).body.emitter;
  assert.equal(st.active, true);
  assert.equal(st.device.name, 'Claude Tablet');

  // La tablet (Emisor Principal) emite y administra (permisos del rol de su propietario, RA-001).
  assert.equal((await asTablet('POST', '/api/intents', { intent: { accion: 'eco', destino: 'sistema', contexto: 'x' }, wait: 3000 })).status, 200);
  assert.equal((await asTablet('POST', '/api/modules/documents/disable')).status, 200);
  assert.equal((await asTablet('POST', '/api/modules/documents/enable')).status, 200);

  // Receptores: consultan y registran memoria, pero no emiten órdenes.
  const lap = connector(laptop);
  assert.ok(!(await tool(lap, 'estado_sistema')).isError);
  assert.ok(!(await tool(lap, 'recordar', { clave: 'nota', valor: 'desde la laptop' })).isError);
  const denied = await tool(lap, 'ejecutar_intencion', { accion: 'eco', destino: 'sistema', contexto: 'x' });
  assert.ok(denied.isError);
  assert.match(denied.content[0].text, /emisor único/);

  // La consola web queda como supervisión y emergencia.
  assert.equal((await t.admin('GET', '/api/status')).status, 200);
  const blocked = await t.admin('POST', '/api/modules/documents/disable');
  assert.equal(blocked.status, 403);
  assert.match(blocked.body.error.message, /Emisor Principal \(Claude Tablet\)/);
  assert.equal((await t.admin('POST', '/api/tasks', { target: { type: 'module', id: 'system-info' }, action: 'echo' })).status, 403);
  assert.equal((await t.admin('POST', '/api/devices', { name: 'nuevo', kind: 'client' })).status, 403);
  assert.equal((await t.admin('POST', '/api/devices/' + victim.id + '/revoke')).status, 200, 'revocar sigue disponible (RS-011, RS-015)');
  await t.admin('POST', '/api/users', { username: 'otro', password: 'Otro-Password-123', role: 'viewer' }).then((r) => assert.equal(r.status, 403));
  const adminId = (await t.admin('GET', '/api/users')).body[0].id;
  assert.equal((await t.admin('PATCH', `/api/users/${adminId}`, { role: 'viewer' })).status, 403, 'cambiar roles queda reservado al emisor');
  const ev = await t.admin('GET', '/api/audit?event=security.emitter_denied');
  assert.ok(ev.body.items.some((e) => e.user === 'admin') && ev.body.items.some((e) => e.device === laptop.id));

  // Recuperación ante incidentes: si se pierde la tablet, se revoca desde la consola y el control vuelve a los roles.
  assert.equal((await t.admin('POST', `/api/devices/${tablet.id}/revoke`)).status, 200);
  assert.equal((await t.admin('GET', '/api/emitter')).body.active, false);
  assert.equal((await t.admin('POST', '/api/tasks', { target: { type: 'module', id: 'system-info' }, action: 'echo', params: { message: 'hola' }, wait: 3000 })).status, 200);

  // Con la política desactivada en configuración, nunca se restringe.
  t.kernel.config.security.singleEmitter = false;
  try {
    await t.admin('POST', `/api/devices/${laptop.id}/primary`, { password: ADMIN_PASSWORD });
    assert.equal((await t.admin('POST', '/api/modules/documents/disable')).status, 200);
    await t.admin('POST', '/api/modules/documents/enable');
  } finally {
    t.kernel.config.security.singleEmitter = true;
    await t.admin('POST', '/api/emitter/clear', { password: ADMIN_PASSWORD });
  }
});
