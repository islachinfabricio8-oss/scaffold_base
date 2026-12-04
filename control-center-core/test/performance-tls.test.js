import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { startKernel, tempHome, enrollDevice } from './helpers.js';
import { Kernel } from '../src/core/kernel.js';
import { Logger } from '../src/core/logger.js';
import { HubConnection } from '../src/sdk/hub-connection.js';

test('RT-018: consultas históricas sobre 1 millón de registros en < 5 s', async () => {
  const t = await startKernel({}, { builtin: false });
  try {
    const db = t.kernel.db;
    const ins = db.prepare('INSERT INTO audit_log (ts, event, source, action, result, final_state, severity, actor) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    const events = ['auth.login', 'device.connected', 'task.completed', 'module.activated', 'security.access_denied'];
    const sev = ['info', 'info', 'info', 'warning', 'security'];
    const start = Date.now() - 365 * 86400000;
    db.exec('BEGIN');
    for (let i = 0; i < 1_000_000; i++) {
      const k = i % 5;
      ins.run(new Date(start + i * 31_000).toISOString(), events[k], `device:dev_${i % 50}`, 'accion', 'success', 'ok', sev[k], `user${i % 20}`);
    }
    db.exec('COMMIT');
    const count = db.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n;
    assert.ok(count >= 1_000_000);

    const queries = [
      { limit: 100 },
      { event: 'security.access_denied', limit: 500 },
      { severity: 'security,critical', from: new Date(start + 100 * 86400000).toISOString(), to: new Date(start + 200 * 86400000).toISOString(), limit: 1000 },
      { source: 'device:dev_7', limit: 1000 },
      { actor: 'user2', eventPrefix: 'task.', limit: 200 },
    ];
    for (const q of queries) {
      const t0 = performance.now();
      const r = t.kernel.audit.query(q);
      const ms = performance.now() - t0;
      assert.ok(r.items.length > 0, JSON.stringify(q));
      assert.ok(ms < 5000, `${JSON.stringify(q)} tardó ${ms.toFixed(0)} ms`);
    }
    const t0 = performance.now();
    const res = await t.admin('GET', '/api/audit?severity=security&limit=1000');
    assert.equal(res.status, 200);
    assert.ok(performance.now() - t0 < 5000);
  } finally { await t.kernel.stop(); }
});

test('RT-017: respaldos manuales y automáticos restaurables', async () => {
  const t = await startKernel({}, { builtin: false });
  try {
    const r = await t.admin('POST', '/api/backups');
    assert.equal(r.status, 200);
    const list = (await t.admin('GET', '/api/backups')).body.items;
    assert.ok(list.some((b) => b.file === r.body.file));
    assert.equal(t.kernel.config.backup.intervalHours, 24);
    const { DatabaseSync } = await import('node:sqlite');
    const copy = new DatabaseSync(path.join(t.home, 'data', 'backups', r.body.file), { readOnly: true });
    assert.equal(copy.prepare("SELECT username FROM users WHERE role = 'admin'").get().username, 'admin');
    copy.close();
  } finally { await t.kernel.stop(); }
});

test('RS-004: en producción el Hub se niega a arrancar sin cifrado', async () => {
  const k = new Kernel({ home: tempHome(), env: 'production', hub: { host: '127.0.0.1', port: 0 } }, { logger: new Logger({ console: false }) });
  await assert.rejects(k.start(), /RS-004/);
});

test('RS-004: HTTPS y WSS extremo a extremo con certificado propio', async (ctx) => {
  let hasOpenssl = true;
  try { execFileSync('openssl', ['version']); } catch { hasOpenssl = false; }
  if (!hasOpenssl) return ctx.skip('openssl no disponible');
  const dir = tempHome();
  const cert = path.join(dir, 'cert.pem');
  const key = path.join(dir, 'key.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { stdio: 'ignore' });
  const k = new Kernel({ home: dir, env: 'production', hub: { host: '127.0.0.1', port: 0, tls: { certFile: cert, keyFile: key } }, modules: { watch: false } }, { logger: new Logger({ console: false }) });
  process.env.CCC_ADMIN_PASSWORD = 'Tls-Admin-Password-1';
  await k.start();
  try {
    assert.equal(k.server.tlsEnabled, true);
    const https = await import('node:https');
    const caBuf = fs.readFileSync(cert);
    const request = (method, route, body, token) => new Promise((resolve, reject) => {
      const req = https.request({ host: '127.0.0.1', port: k.address.port, path: route, method, ca: caBuf, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) } }, (res) => {
        let data = '';
        res.on('data', (d) => (data += d));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(data || '{}') }));
      });
      req.on('error', reject);
      req.end(body ? JSON.stringify(body) : undefined);
    });
    const login = await request('POST', '/api/auth/login', { username: 'admin', password: 'Tls-Admin-Password-1' });
    assert.equal(login.status, 200);
    assert.match(login.headers['strict-transport-security'], /max-age=31536000/);
    const enroll = await request('POST', '/api/devices', { name: 'agente-tls', kind: 'agent' }, login.body.token);
    await request('POST', `/api/devices/${enroll.body.device.id}/approve`, {}, login.body.token);
    const conn = new HubConnection({ url: `https://127.0.0.1:${k.address.port}`, credential: enroll.body.credential, ca: cert });
    conn.start();
    try {
      const s = await conn.waitReady(5000);
      assert.equal(s.kind, 'agent');
      assert.ok(conn.url.startsWith('wss://'));
    } finally { conn.stop(); }
  } finally {
    await k.stop();
  }
});
