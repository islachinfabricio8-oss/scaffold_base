import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Kernel } from '../src/core/kernel.js';
import { Logger } from '../src/core/logger.js';
import { ROOT } from '../src/core/config.js';
import { computeIntegrity } from '../src/modules/integrity.js';

export const ADMIN_PASSWORD = 'Admin-Password-123';

export function tempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ccc-test-'));
}

export function writeModule(modulesDir, { id, version = '1.0.0', code, actions, dependencies, permissions = [], extra = {}, files = {} }) {
  const dir = path.join(modulesDir, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.js'), code ?? `export default { activate() { return { ping: async (p) => ({ pong: true, id: '${id}', version: '${version}', p }) }; } };\n`);
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), content);
  const manifest = {
    id, name: `Módulo ${id}`, version, main: 'index.js', permissions,
    actions: actions ?? { ping: { description: 'ping', intents: ['probar'] } },
    ...(dependencies ? { dependencies } : {}), ...extra,
    integrity: { algorithm: 'sha256', files: {} },
  };
  manifest.integrity = computeIntegrity(dir);
  fs.writeFileSync(path.join(dir, 'module.json'), JSON.stringify(manifest, null, 2));
  return dir;
}

export function copyBuiltinModules(modulesDir) {
  fs.cpSync(path.join(ROOT, 'modules'), modulesDir, { recursive: true });
}

export async function startKernel(overrides = {}, { builtin = true, setup } = {}) {
  const home = tempHome();
  const modulesDir = path.join(home, 'modules');
  fs.mkdirSync(modulesDir, { recursive: true });
  if (builtin) copyBuiltinModules(modulesDir);
  setup?.(modulesDir);
  process.env.CCC_ADMIN_PASSWORD = ADMIN_PASSWORD;
  const kernel = new Kernel({
    home, env: 'test', hub: { host: '127.0.0.1', port: 0 },
    paths: { modules: modulesDir },
    modules: { watch: false, ...(overrides.modules ?? {}) },
    ...overrides,
    ...(overrides.modules ? { modules: { watch: false, ...overrides.modules } } : {}),
  }, { logger: new Logger({ console: false }) });
  await kernel.start();
  const base = `http://127.0.0.1:${kernel.address.port}`;
  const client = (token) => async (method, route, body, headers = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const login = async (username = 'admin', password = ADMIN_PASSWORD, extra = {}) => {
    const r = await client()('POST', '/api/auth/login', { username, password, ...extra });
    if (r.status !== 200) throw new Error(`login ${username}: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body.token;
  };
  const admin = client(await login());
  return { kernel, home, modulesDir, base, client, login, admin, wsUrl: base.replace('http', 'ws') };
}

export async function enrollDevice(t, name, kind, { approve = true } = {}) {
  const r = await t.admin('POST', '/api/devices', { name, kind });
  if (r.status !== 200) throw new Error(JSON.stringify(r.body));
  if (approve) await t.admin('POST', `/api/devices/${r.body.device.id}/approve`);
  return { id: r.body.device.id, credential: r.body.credential };
}

export async function until(fn, { timeout = 5000, interval = 25, message = 'condición no cumplida' } = {}) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > timeout) throw new Error(`Tiempo agotado: ${message}`);
    await new Promise((r) => setTimeout(r, interval));
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
