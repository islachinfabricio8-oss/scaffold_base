import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startKernel, writeModule, until } from './helpers.js';

const CRASHY = `export default { activate() { return {
  ok: async () => ({ fine: true }),
  crash: async () => { setTimeout(() => { throw new Error('fallo deliberado'); }, 0); return { scheduled: true }; },
  hang: async () => { const end = Date.now() + 60000; while (Date.now() < end) {} },
  oom: async () => { const a = []; for (;;) a.push(new Array(1e6).fill(Math.random())); },
}; } };\n`;
const crashActions = { ok: {}, crash: {}, hang: {}, oom: {} };

const t = await startKernel({ supervisor: { heartbeatIntervalMs: 500, failureThresholdMs: 2000 }, modules: { autoEnable: true, restartWindowMs: 60000, maxRestarts: 5 } }, {
  setup: (dir) => {
    writeModule(dir, { id: 'crashy', code: CRASHY, actions: crashActions, extra: { resources: { memoryMb: 32 } } });
    writeModule(dir, { id: 'base-lib', version: '1.2.0' });
    writeModule(dir, { id: 'consumer', dependencies: { 'base-lib': '^1.0.0' } });
  },
});
after(() => t.kernel.stop());
const invoke = (id, action, params = {}) => t.admin('POST', '/api/tasks', { target: { type: 'module', id }, action, params, wait: 8000 });

test('descubrimiento y registro automático con identidad completa (RT-022)', async () => {
  const mods = (await t.admin('GET', '/api/modules')).body;
  const ids = mods.map((m) => m.id);
  for (const id of ['system-info', 'documents', 'crashy', 'base-lib', 'consumer']) assert.ok(ids.includes(id), id);
  const c = mods.find((m) => m.id === 'consumer');
  assert.equal(c.version, '1.0.0');
  assert.deepEqual(c.dependencies, { 'base-lib': '^1.0.0' });
  assert.equal(c.status, 'active');
});

test('RT-023: el fallo de un módulo no afecta al núcleo, comunicaciones ni a otros módulos; reinicio automático', async () => {
  assert.equal((await invoke('crashy', 'crash')).body.status, 'completed');
  await until(() => t.kernel.audit.query({ event: 'module.crashed' }).items.length > 0, { message: 'detección del fallo' });
  // El núcleo y los demás módulos siguen funcionando.
  assert.equal((await t.admin('GET', '/api/status')).status, 200);
  assert.equal((await invoke('system-info', 'info')).body.status, 'completed');
  await until(() => t.kernel.modules.get('crashy').status === 'active', { message: 'reinicio automático' });
  assert.equal((await invoke('crashy', 'ok')).body.result.fine, true);
});

test('RT-025: un módulo colgado se detecta en menos de 10 s y se reinicia', async () => {
  const t0 = Date.now();
  const r = invoke('crashy', 'hang');
  await until(() => t.kernel.audit.query({ event: 'module.unresponsive' }).items.length > 0, { timeout: 10000, message: 'detección de cuelgue' });
  assert.ok(Date.now() - t0 < 10000);
  const task = (await r).body;
  assert.equal(task.status, 'failed');
  assert.equal((await t.admin('GET', '/api/status')).status, 200, 'el núcleo sigue respondiendo durante el cuelgue');
  await until(() => t.kernel.modules.get('crashy').status === 'active', { message: 'reinicio tras cuelgue' });
});

test('RT-014 / RT-023: un módulo que agota su memoria es contenido sin afectar al núcleo', async () => {
  const task = (await invoke('crashy', 'oom')).body;
  assert.equal(task.status, 'failed');
  assert.equal((await t.admin('GET', '/api/status')).status, 200);
  await until(() => t.kernel.modules.get('crashy').status === 'active', { timeout: 8000, message: 'reinicio tras OOM' });
});

test('RT-013: un módulo alterado no se ejecuta', async () => {
  const dir = writeModule(t.modulesDir, { id: 'tampered' });
  fs.appendFileSync(path.join(dir, 'index.js'), '\n// código inyectado\n');
  await t.admin('POST', '/api/modules/rescan');
  assert.equal(t.kernel.modules.get('tampered').status, 'failed');
  const r = await t.admin('POST', '/api/modules/tampered/enable');
  assert.equal(r.status, 409);
  assert.match(JSON.stringify(r.body), /hash no coincide/);
  // Archivos de código no declarados también se rechazan.
  const dir2 = writeModule(t.modulesDir, { id: 'smuggled' });
  fs.writeFileSync(path.join(dir2, 'extra.js'), 'export const x = 1;');
  await t.admin('POST', '/api/modules/rescan');
  const r2 = await t.admin('POST', '/api/modules/smuggled/enable');
  assert.equal(r2.status, 409);
  assert.match(JSON.stringify(r2.body), /no declarado/);
  assert.ok(t.kernel.audit.query({ event: 'module.integrity_failed' }).items.length >= 2);
});

test('RT-024 / RT-020: activación, desactivación y actualización sin reiniciar el núcleo', async () => {
  const bootId = t.kernel.bootInfo.startedAt;
  writeModule(t.modulesDir, { id: 'hot', version: '1.0.0' });
  const scan = (await t.admin('POST', '/api/modules/rescan')).body;
  assert.ok(scan.added.includes('hot'));
  assert.equal((await invoke('hot', 'ping')).body.result.version, '1.0.0');
  assert.equal((await t.admin('POST', '/api/modules/hot/disable')).body.status, 'inactive');
  assert.equal((await invoke('hot', 'ping')).status, 503);
  assert.equal((await t.admin('POST', '/api/modules/hot/enable')).body.status, 'active');
  writeModule(t.modulesDir, { id: 'hot', version: '1.1.0' });
  await t.admin('POST', '/api/modules/rescan');
  assert.equal((await t.admin('GET', '/api/modules')).body.find((m) => m.id === 'hot').updateAvailable, true);
  const up = await t.admin('POST', '/api/modules/hot/reload');
  assert.equal(up.body.version, '1.1.0');
  assert.equal((await invoke('hot', 'ping')).body.result.version, '1.1.0');
  assert.equal(t.kernel.bootInfo.startedAt, bootId, 'el núcleo no se reinició');
  assert.equal((await t.admin('DELETE', '/api/modules/hot')).status, 200);
  assert.ok(!fs.existsSync(path.join(t.modulesDir, 'hot')));
  assert.equal((await t.admin('GET', '/api/modules')).body.find((m) => m.id === 'hot'), undefined);
});

test('dependencias: no se desactiva un módulo requerido sin cascada; se activan en orden', async () => {
  const r = await t.admin('POST', '/api/modules/base-lib/disable');
  assert.equal(r.status, 409);
  const c = await t.admin('POST', '/api/modules/base-lib/disable', { cascade: true });
  assert.equal(c.status, 200);
  assert.equal(t.kernel.modules.get('consumer').status, 'inactive');
  const e = await t.admin('POST', '/api/modules/consumer/enable');
  assert.equal(e.status, 200);
  assert.equal(t.kernel.modules.get('base-lib').status, 'active', 'la dependencia se activó automáticamente');
  writeModule(t.modulesDir, { id: 'needs-v2', dependencies: { 'base-lib': '^2.0.0' } });
  await t.admin('POST', '/api/modules/rescan');
  const bad = await t.admin('POST', '/api/modules/needs-v2/enable');
  assert.equal(bad.status, 409);
  assert.match(bad.body.error.message, /no satisface/);
});

test('validación de parámetros y permisos declarados por el módulo', async () => {
  assert.equal((await invoke('documents', 'buscar', {})).status, 400);
  assert.equal((await invoke('documents', 'inexistente', {})).status, 404);
  const saved = await invoke('documents', 'guardar', { name: 'alpha.md', content: 'Informe del proyecto Alpha: hitos y presupuesto.' });
  assert.equal(saved.body.status, 'completed');
  const found = await invoke('documents', 'buscar', { query: 'proyecto alpha' });
  assert.equal(found.body.result.results[0].document, 'alpha.md');
  assert.ok(t.kernel.audit.query({ event: 'module.documents.document_saved' }).items.length === 1, 'auditoría propia del módulo con permiso audit.write');
});

test('RS-014: los módulos no reciben variables de entorno ni secretos del núcleo', async () => {
  process.env.CCC_SUPER_SECRET = 'no-debe-filtrarse';
  writeModule(t.modulesDir, { id: 'snoop', code: `export default { activate() { return { env: async () => ({ keys: Object.keys(process.env) }) }; } };\n`, actions: { env: {} } });
  await t.admin('POST', '/api/modules/rescan');
  await t.admin('POST', '/api/modules/snoop/enable');
  const r = await invoke('snoop', 'env');
  assert.deepEqual(r.body.result.keys, []);
  delete process.env.CCC_SUPER_SECRET;
});

test('RT-001 / RT-007 / RT-008: arranque con 10 módulos < 5 s, carga media < 2 s; capacidad 50 instalados / 25 activos', async () => {
  const t10 = await startKernel({ modules: { autoEnable: true } }, { builtin: false, setup: (dir) => { for (let i = 0; i < 10; i++) writeModule(dir, { id: `m${i}` }); } });
  try {
    assert.equal(t10.kernel.bootInfo.modules.active, 10);
    assert.ok(t10.kernel.bootInfo.durationMs < 5000, `arranque ${t10.kernel.bootInfo.durationMs} ms`);
    const loads = t10.kernel.modules.list().map((m) => m.loadMs);
    assert.ok(loads.reduce((a, b) => a + b, 0) / loads.length < 2000);
    assert.ok(Math.max(...loads) < 5000);
    assert.ok(process.memoryUsage().rss < 1024 * 1048576, 'RT-014: < 1 GB con 10 módulos');
  } finally { await t10.kernel.stop(); }

  const t50 = await startKernel({ modules: { autoEnable: true } }, { builtin: false, setup: (dir) => { for (let i = 0; i < 51; i++) writeModule(dir, { id: `n${String(i).padStart(2, '0')}` }); } });
  try {
    assert.ok(t50.kernel.bootInfo.durationMs < 10000, `arranque ${t50.kernel.bootInfo.durationMs} ms`);
    const list = t50.kernel.modules.list();
    assert.equal(list.filter((m) => m.status !== 'invalid').length, 50, 'máximo 50 instalados');
    assert.equal(list.filter((m) => m.status === 'active').length, 25, 'máximo 25 activos');
    assert.equal(list.filter((m) => m.status === 'invalid').length, 1);
  } finally { await t50.kernel.stop(); }
});
