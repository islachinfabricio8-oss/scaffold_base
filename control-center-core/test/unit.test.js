import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { satisfies, isValid } from '../src/core/semver.js';
import { validate, applyDefaults } from '../src/core/schema.js';
import { hotp, verifyTotp, base32Encode, base32Decode, totp } from '../src/security/totp.js';
import { hashPassword, verifyPassword, SecretBox } from '../src/security/crypto.js';
import { devicePermissions, rolePermissions } from '../src/security/rbac.js';
import { parseMessage, createMessage, DedupeWindow } from '../src/hub/protocol.js';
import { normalizeIntent, normalize } from '../src/connectors/intent-translator.js';
import { loadConfig } from '../src/core/config.js';

test('semver: rangos de dependencias', () => {
  assert.ok(isValid('1.2.3'));
  assert.ok(satisfies('1.4.0', '^1.2.0'));
  assert.ok(!satisfies('2.0.0', '^1.2.0'));
  assert.ok(satisfies('1.2.9', '~1.2.0'));
  assert.ok(!satisfies('1.3.0', '~1.2.0'));
  assert.ok(satisfies('3.0.0', '>=2.0.0'));
  assert.ok(satisfies('0.0.1', '*'));
  assert.ok(!satisfies('0.3.0', '^0.2.0'));
});

test('schema: validación y valores por defecto', () => {
  const s = { type: 'object', required: ['q'], properties: { q: { type: 'string', maxLength: 3 }, n: { type: 'integer', default: 5 } }, additionalProperties: false };
  assert.deepEqual(validate(s, { q: 'abc' }), []);
  assert.equal(validate(s, { q: 'abcd' }).length, 1);
  assert.equal(validate(s, { x: 1 }).length, 2);
  assert.deepEqual(applyDefaults(s, { q: 'a' }), { q: 'a', n: 5 });
});

test('TOTP: vectores RFC 6238 / RFC 4226 y protección contra reutilización', () => {
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  assert.equal(secret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.equal(base32Decode(secret).toString(), '12345678901234567890');
  assert.equal(hotp(secret, 0), '755224');
  assert.equal(hotp(secret, 1), '287082');
  assert.equal(totp(secret, 59000), '287082');
  const step = verifyTotp(secret, '287082', { now: 59000 });
  assert.equal(step, 1);
  assert.equal(verifyTotp(secret, '287082', { now: 59000, lastStep: 1 }), null, 'no se puede reutilizar el mismo código');
  assert.equal(verifyTotp(secret, '000000', { now: 59000 }), null);
});

test('contraseñas: scrypt con sal', async () => {
  const h1 = await hashPassword('una-clave-segura');
  const h2 = await hashPassword('una-clave-segura');
  assert.notEqual(h1, h2);
  assert.ok(await verifyPassword('una-clave-segura', h1));
  assert.ok(!(await verifyPassword('otra', h1)));
});

test('SecretBox: cifrado autenticado en reposo', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccc-sb-'));
  const box = new SecretBox(path.join(dir, 'k'));
  const sealed = box.seal('secreto');
  assert.ok(!sealed.includes('secreto'));
  assert.equal(box.open(sealed), 'secreto');
  const tampered = sealed.slice(0, -2) + (sealed.endsWith('A') ? 'BB' : 'AA');
  assert.throws(() => box.open(tampered));
});

test('RBAC: mínimo privilegio para dispositivos', () => {
  assert.deepEqual(devicePermissions('agent', 'viewer'), ['agent.execute', 'agent.report']);
  const assistantOfViewer = devicePermissions('assistant', 'viewer');
  assert.ok(!assistantOfViewer.includes('tasks.submit'), 'un asistente no supera el rol de su propietario');
  assert.ok(!devicePermissions('assistant', 'admin').includes('users.manage'), 'un asistente nunca administra usuarios');
  assert.ok(rolePermissions('admin').includes('modules.manage'));
});

test('protocolo: validación de sobres y deduplicación', () => {
  const m = createMessage('rpc', { method: 'status.get' });
  assert.ok(parseMessage(JSON.stringify(m)).ok);
  assert.ok(!parseMessage('{no json').ok);
  assert.ok(!parseMessage(JSON.stringify({ ...m, type: 'desconocido' })).ok);
  assert.ok(!parseMessage(JSON.stringify({ ...m, extra: 1 })).ok);
  assert.ok(!parseMessage(JSON.stringify(createMessage('task.result', { ok: true }))).ok, 'taskId obligatorio');
  assert.ok(!parseMessage('x'.repeat(100), 10).ok);
  const d = new DedupeWindow(2);
  assert.equal(d.seen('a'), false);
  assert.equal(d.seen('a'), true);
});

test('intenciones: normalización del formato operativo', () => {
  const i = normalizeIntent({ ACCION: 'Buscar', DESTINO: 'sistema_documental', CONTEXTO: 'proyecto Alpha', PRIORIDAD: 'Crítica' });
  assert.equal(i.prioridad, 'critica');
  assert.equal(normalize('Sistema Documental'), 'sistema_documental');
  assert.throws(() => normalizeIntent({ accion: 'x' }));
  assert.throws(() => normalizeIntent({ accion: 'x', destino: 'y', prioridad: 'urgente' }));
});

test('configuración: rechaza valores que incumplen requisitos', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ccc-cfg-'));
  assert.throws(() => loadConfig({ home, security: { lockoutMinutes: 5 } }, {}), /RS-010/);
  assert.throws(() => loadConfig({ home, audit: { retentionDays: 30 } }, {}), /RT-010/);
  assert.throws(() => loadConfig({ home, supervisor: { failureThresholdMs: 20000 } }, {}), /RT-025/);
  assert.equal(loadConfig({ home }, {}).security.sessionIdleMinutes, 30);
});
