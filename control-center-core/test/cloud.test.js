// Arquitectura cloud pública v1.1: RT-028 / RS-019 (Hub público con HTTPS obligatorio), RT-030 / RE-002
// (fuente única de verdad) y coordinación de tareas con Claude Desktop como recurso asistido.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { startKernel, enrollDevice, ADMIN_PASSWORD } from './helpers.js';
import { loadConfig } from '../src/core/config.js';
import { createConnector } from '../connectors/claude-connector/mcp-server.js';

const t = await startKernel({ modules: { autoEnable: true } });
const stops = [];
after(async () => { for (const s of stops) await s(); await t.kernel.stop(); });
const connector = (dev) => { const c = createConnector({ url: t.base, credential: dev.credential }); stops.push(() => c.conn.stop()); return c; };
const call = async (c, name, args = {}) => {
  const r = await c.callTool(name, args);
  if (r.isError) throw new Error(r.content[0].text);
  return r.structuredContent;
};

test('Claude Tablet delega en Claude Desktop (recurso asistido) a través del Hub', async (ctx) => {
  ctx.after(() => t.admin('POST', '/api/emitter/clear', { password: ADMIN_PASSWORD }));
  const tabletDev = await enrollDevice(t, 'Claude Tablet', 'assistant');
  const desktopDev = await enrollDevice(t, 'Claude Desktop', 'assistant');
  const otherDev = await enrollDevice(t, 'Otro asistente', 'assistant');
  await t.admin('POST', `/api/devices/${tabletDev.id}/primary`, { password: ADMIN_PASSWORD });
  const tablet = connector(tabletDev);
  const desktop = connector(desktopDev);

  // La tablet (único emisor) delega por nombre; la tarea queda en cola en el Hub.
  const sent = await call(tablet, 'delegar_tarea', { asistente: 'Claude Desktop', instrucciones: 'Resume el archivo informe.docx de la laptop', prioridad: 'alta' });
  assert.equal(sent.status, 'queued');
  assert.deepEqual(sent.target, { type: 'assistant', id: desktopDev.id });

  // Claude Desktop no tiene autoridad: no puede emitir ni delegar.
  await assert.rejects(call(desktop, 'delegar_tarea', { asistente: 'Claude Tablet', instrucciones: 'x' }), /emisor único/);

  // La recibe, la toma y entrega el resultado.
  const pending = (await call(desktop, 'tareas_delegadas')).items;
  assert.equal(pending.length, 1);
  assert.equal(pending[0].params.instrucciones, 'Resume el archivo informe.docx de la laptop');
  assert.equal((await call(desktop, 'memoria')).delegatedToMe.length, 1, 'también visible en la memoria compartida');
  assert.equal((await call(desktop, 'tomar_tarea', { id: sent.id })).status, 'running');
  await assert.rejects(call(desktop, 'tomar_tarea', { id: sent.id }), /no está en cola/);
  const done = await call(desktop, 'completar_tarea', { id: sent.id, resultado: { resumen: 'Informe en verde' } });
  assert.equal(done.status, 'completed');

  // La tablet obtiene el resultado desde el Hub (fuente de verdad), no desde Claude Desktop.
  const seen = await call(tablet, 'consultar_tarea', { id: sent.id });
  assert.deepEqual(seen.result, { resumen: 'Informe en verde' });
  assert.equal((await call(desktop, 'tareas_delegadas')).items.length, 0);

  // Otro asistente no puede tomar ni completar tareas ajenas.
  const other = connector(otherDev);
  const second = await call(tablet, 'delegar_tarea', { asistente: desktopDev.id, instrucciones: 'segunda' });
  await assert.rejects(call(other, 'completar_tarea', { id: second.id, resultado: 'x' }), /no encontrada/);
  await call(desktop, 'completar_tarea', { id: second.id, resultado: null, exito: false, error: 'archivo no encontrado' });
  assert.equal((await call(tablet, 'consultar_tarea', { id: second.id })).status, 'failed');

  // Validaciones: asistente inexistente, instrucciones vacías, delegarse a sí mismo.
  await assert.rejects(call(tablet, 'delegar_tarea', { asistente: 'No existe', instrucciones: 'x' }), /no encontrado/);
  await assert.rejects(call(tablet, 'delegar_tarea', { asistente: 'Claude Desktop', instrucciones: ' ' }), /instrucciones/);
  await assert.rejects(call(tablet, 'delegar_tarea', { asistente: 'Claude Tablet', instrucciones: 'x' }), /sí mismo/);

  // RT-030 / RE-002: la memoria del Hub incluye estado operativo, tareas y resumen del ecosistema.
  const mem = await call(tablet, 'memoria');
  assert.equal(mem.source, 'control-center-core');
  assert.ok(mem.tasks.recent.some((x) => x.id === sent.id));
  assert.equal(mem.system.emitter.device.name, 'Claude Tablet');
  assert.ok(Array.isArray(mem.system.modules.list));

  // Auditoría con usuario y dispositivo ejecutor.
  const a = (await t.admin('GET', `/api/audit?event=task.completed&device=${desktopDev.id}`)).body.items;
  assert.ok(a.length >= 1 && a[0].user === 'admin');
});

test('RS-019: HTTPS obligatorio detrás de un terminador TLS (Caddy / Cloudflare Tunnel)', async () => {
  const pub = await startKernel({ hub: { host: '127.0.0.1', port: 0, trustProxy: true, requireHttps: true, publicUrl: 'https://hub.ejemplo.com/' } }, { builtin: false });
  try {
    const token = (await pub.client()('POST', '/api/auth/login', { username: 'admin', password: ADMIN_PASSWORD })).body.token;
    const get = (headers) => pub.client(token)('GET', '/api/status', undefined, headers);

    // Consola local directa (loopback sin proxy): permitida.
    assert.equal((await get()).status, 200);
    // Tráfico reenviado por un proxy sin declarar https: rechazado.
    const plain = await get({ 'x-forwarded-for': '203.0.113.9' });
    assert.equal(plain.status, 426);
    assert.equal(plain.body.error.code, 'HTTPS_REQUIRED');
    assert.equal((await get({ 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-proto': 'http' })).status, 426);
    // Tráfico que llegó por HTTPS al terminador: aceptado, con la IP real del cliente.
    const ok = await get({ 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-proto': 'https' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.security.publicUrl, 'https://hub.ejemplo.com');
    assert.equal(ok.body.security.httpsRequired, true);
    // WebSocket sin cifrar a través del proxy: rechazado.
    const ws = new WebSocket(pub.wsUrl + '/ws', { headers: { 'x-forwarded-for': '203.0.113.9' } });
    const code = await new Promise((r) => { ws.on('unexpected-response', (_q, res) => r(res.statusCode)); ws.on('open', () => r('open')); ws.on('error', () => {}); });
    assert.equal(code, 426);
    const ev = (await get()).status === 200 && (await pub.client(token)('GET', '/api/audit?event=security.insecure_transport')).body.items;
    assert.ok(ev.length >= 2);
  } finally { await pub.kernel.stop(); }

  // La dirección pública debe ser HTTPS.
  assert.throws(() => loadConfig({ home: t.home, hub: { publicUrl: 'http://hub.ejemplo.com' } }, {}), /https/);
});

test('RS-019: renovación de credenciales de dispositivos', async () => {
  const dev = await enrollDevice(t, 'Credencial antigua', 'assistant');
  t.kernel.db.prepare('UPDATE devices SET credential_issued_at = ? WHERE id = ?').run(new Date(Date.now() - 200 * 86400000).toISOString(), dev.id);
  let s = (await t.admin('GET', '/api/status')).body.security;
  assert.ok(s.credentialsToRenew.some((d) => d.id === dev.id));
  assert.equal(s.status, 'vigilancia');
  assert.equal((await t.admin('GET', '/api/devices')).body.find((d) => d.id === dev.id).credentialRenewalDue, true);
  await t.admin('POST', `/api/devices/${dev.id}/rotate`);
  s = (await t.admin('GET', '/api/status')).body.security;
  assert.ok(!s.credentialsToRenew.some((d) => d.id === dev.id));
});
