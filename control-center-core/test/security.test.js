import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { startKernel, enrollDevice, until, sleep, ADMIN_PASSWORD } from './helpers.js';
import { HubConnection } from '../src/sdk/hub-connection.js';
import { totp } from '../src/security/totp.js';

const t = await startKernel({ security: { suspicious: { maxFailuresPerIp: 1000 } } });
after(() => t.kernel.stop('fin de pruebas'));
const anon = t.client();

test('RT-011: ninguna operación de la API es accesible de forma anónima', async () => {
  for (const [m, r] of [['GET', '/api/status'], ['GET', '/api/devices'], ['GET', '/api/modules'], ['POST', '/api/tasks'], ['GET', '/api/audit'], ['GET', '/api/context'], ['POST', '/api/intents'], ['GET', '/api/users']]) {
    const res = await anon(m, r, m === 'POST' ? {} : undefined);
    assert.equal(res.status, 401, `${m} ${r}`);
  }
  assert.equal((await anon('GET', '/healthz')).status, 404, 'healthcheck público desactivado por defecto');
  const denied = t.kernel.audit.query({ event: 'security.access_denied' }).items;
  assert.ok(denied.length >= 8, 'cada acceso denegado queda auditado');
});

test('RS-010: bloqueo tras 5 intentos fallidos durante al menos 15 minutos', async () => {
  await t.admin('POST', '/api/users', { username: 'lockme', password: 'Correct-Password-1', role: 'viewer' });
  for (let i = 0; i < 5; i++) assert.equal((await anon('POST', '/api/auth/login', { username: 'lockme', password: 'mala' })).status, 401);
  const r = await anon('POST', '/api/auth/login', { username: 'lockme', password: 'Correct-Password-1' });
  assert.equal(r.status, 423, 'incluso con la contraseña correcta queda bloqueado');
  const u = t.kernel.auth.getUserByName('lockme');
  assert.ok(Date.parse(u.locked_until) - Date.now() >= 14.9 * 60000);
  assert.ok(t.kernel.audit.query({ event: 'security.account_locked' }).items.length >= 1);
  await t.admin('POST', `/api/users/${u.id}/unlock`);
  assert.equal((await anon('POST', '/api/auth/login', { username: 'lockme', password: 'Correct-Password-1' })).status, 200);
});

test('RT-012: la sesión se cierra automáticamente por inactividad', async () => {
  const t3 = await startKernel({ security: { sessionIdleMinutes: 0.02 } }, { builtin: false });
  try {
    const me = t3.client(await t3.login());
    assert.equal((await me('GET', '/api/status')).status, 200);
    await sleep(1400); // 0.02 min = 1,2 s en esta configuración de prueba
    assert.equal((await me('GET', '/api/status')).status, 401);
    assert.ok(t3.kernel.audit.query({ event: 'auth.session_closed' }).items.some((e) => e.details.reason === 'inactividad'));
  } finally { await t3.kernel.stop(); }
});

test('RS-007 / RS-013: permisos por rol', async () => {
  await t.admin('POST', '/api/users', { username: 'viewer1', password: 'Viewer-Password-1', role: 'viewer' });
  const viewer = t.client(await t.login('viewer1', 'Viewer-Password-1'));
  assert.equal((await viewer('GET', '/api/status')).status, 200);
  assert.equal((await viewer('POST', '/api/modules/system-info/enable')).status, 403);
  assert.equal((await viewer('POST', '/api/tasks', { target: { type: 'module', id: 'system-info' }, action: 'info' })).status, 403);
  assert.equal((await viewer('GET', '/api/users')).status, 403);
  assert.equal((await viewer('POST', '/api/devices', { name: 'x', kind: 'client' })).status, 403);
});

test('RS-006: autenticación multifactor TOTP', async () => {
  await t.admin('POST', '/api/users', { username: 'mfauser', password: 'Mfa-User-Password', role: 'operator' });
  const me = t.client(await t.login('mfauser', 'Mfa-User-Password'));
  const setup = await me('POST', '/api/auth/mfa/setup');
  assert.equal(setup.status, 200);
  assert.equal((await me('POST', '/api/auth/mfa/enable', { code: '000000' })).status, 400);
  assert.equal((await me('POST', '/api/auth/mfa/enable', { code: totp(setup.body.secret) })).status, 200);
  const r1 = await anon('POST', '/api/auth/login', { username: 'mfauser', password: 'Mfa-User-Password' });
  assert.equal(r1.status, 401);
  assert.equal(r1.body.error.code, 'MFA_REQUIRED');
  // El código usado al activar no puede reutilizarse; se usa el del siguiente intervalo.
  const next = totp(setup.body.secret, Date.now() + 30000);
  const r2 = await anon('POST', '/api/auth/login', { username: 'mfauser', password: 'Mfa-User-Password', totp: next });
  assert.equal(r2.status, 200);
  const stored = t.kernel.auth.getUserByName('mfauser').mfa_secret;
  assert.ok(!stored.includes(setup.body.secret), 'la semilla MFA se guarda cifrada');
});

test('RS-003: un dispositivo nuevo no puede conectarse sin aprobación; RS-011/RS-012: revocación inmediata', async () => {
  const dev = await enrollDevice(t, 'cliente-1', 'client', { approve: false });
  const conn = new HubConnection({ url: t.base, credential: dev.credential, firstRetryMs: 100, retryMs: 200 });
  conn.start();
  after(() => conn.stop());
  await until(() => /pendiente/i.test(conn.fatal ?? ''), { message: 'rechazo por pendiente' });
  assert.equal(conn.ready, false);
  await t.admin('POST', `/api/devices/${dev.id}/approve`);
  await conn.waitReady(3000);
  assert.ok(t.kernel.gateway.isConnected(dev.id));
  const status = await conn.rpc('status.get');
  assert.equal(typeof status.overall, 'string');
  await assert.rejects(conn.rpc('users.list'), /Permiso requerido/);

  const fatal = new Promise((r) => conn.once('fatal', r));
  await t.admin('POST', `/api/devices/${dev.id}/revoke`, { reason: 'credencial comprometida' });
  await fatal;
  await until(() => !t.kernel.gateway.isConnected(dev.id), { message: 'desconexión tras revocar' });
  // La credencial revocada ya no permite volver a conectarse.
  const again = new HubConnection({ url: t.base, credential: dev.credential });
  again.start();
  after(() => again.stop());
  await until(() => again.stopped && again.fatal, { message: 'rechazo de credencial revocada' });
  conn.stop(); again.stop();
  assert.ok(t.kernel.audit.query({ event: 'security.suspicious_activity' }).items.some((e) => e.action === 'revoked_device_attempt'));
});

test('RS-016: cambiar el rol o deshabilitar al propietario afecta de inmediato a sus dispositivos conectados', async () => {
  const created = await t.admin('POST', '/api/users', { username: 'owner1', password: 'Owner-Password-1', role: 'operator' });
  const owner = t.client(await t.login('owner1', 'Owner-Password-1'));
  const enr = await owner('POST', '/api/devices', { name: 'tablet-owner1', kind: 'assistant' });
  await t.admin('POST', `/api/devices/${enr.body.device.id}/approve`);
  const conn = new HubConnection({ url: t.base, credential: enr.body.credential, firstRetryMs: 100 });
  after(() => conn.stop());
  conn.start();
  const s1 = await conn.waitReady();
  assert.ok(s1.permissions.includes('tasks.submit'));
  const reconnected = new Promise((r) => conn.once('ready', r));
  await t.admin('PATCH', `/api/users/${created.body.id}`, { role: 'viewer' });
  const s2 = await reconnected;
  assert.ok(!s2.permissions.includes('tasks.submit'), 'los permisos se recalculan con el nuevo rol');
  await t.admin('PATCH', `/api/users/${created.body.id}`, { disabled: true });
  await until(() => !t.kernel.gateway.isConnected(enr.body.device.id), { message: 'desconexión del propietario deshabilitado' });
  await sleep(300);
  assert.ok(!t.kernel.gateway.isConnected(enr.body.device.id), 'no puede volver a conectarse');
});

test('autenticación de WebSocket obligatoria y con plazo', async () => {
  const ws = new WebSocket(`${t.wsUrl}/ws`);
  await new Promise((r) => ws.on('open', r));
  ws.send(JSON.stringify({ v: 1, id: 'x1', type: 'rpc', ts: Date.now(), payload: { method: 'status.get' } }));
  const code = await new Promise((r) => ws.on('close', (c) => r(c)));
  assert.equal(code, 4401);
});

test('RS-009: bloqueo automático de IP ante actividad sospechosa', async () => {
  const t2 = await startKernel({ security: { suspicious: { maxFailuresPerIp: 4 } } });
  try {
    const a = t2.client();
    for (let i = 0; i < 4; i++) await a('POST', '/api/auth/login', { username: `nadie${i}`, password: 'x' });
    const r = await a('POST', '/api/auth/login', { username: 'admin', password: ADMIN_PASSWORD });
    assert.equal(r.status, 403);
    assert.ok(t2.kernel.audit.query({ event: 'security.suspicious_activity' }).items.some((e) => e.action === 'ip_blocked'));
  } finally { await t2.kernel.stop(); }
});

test('RT-009: cada registro de auditoría contiene fecha, evento, origen, acción, resultado y estado final', () => {
  const { items } = t.kernel.audit.query({ limit: 200 });
  assert.ok(items.length > 20);
  for (const e of items) {
    assert.ok(e.ts && e.event && e.source && e.action && e.result, JSON.stringify(e));
    assert.ok('finalState' in e);
  }
  for (const ev of ['auth.login', 'device.connected', 'device.disconnected', 'system.started', 'user.created']) {
    assert.ok(t.kernel.audit.query({ event: ev }).items.length > 0, `falta ${ev}`);
  }
});
