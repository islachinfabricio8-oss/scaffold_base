// Proceso anfitrión de un módulo (worker thread aislado, RT-023 / RS-014).
// El módulo NO recibe acceso a la base de datos, credenciales ni variables de entorno del núcleo:
// solo un contexto mínimo mediado por mensajes y limitado por los permisos de su manifiesto.
import { parentPort, workerData } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';

const { entry, manifest, config, dataDir } = workerData;
const permissions = new Set(manifest.permissions ?? []);
const pending = new Map();
let seq = 0;

function request(type, payload) {
  return new Promise((resolve, reject) => {
    const reqId = ++seq;
    pending.set(reqId, { resolve, reject });
    parentPort.postMessage({ type, reqId, ...payload });
  });
}

function requirePermission(p) {
  if (!permissions.has(p)) throw new Error(`El módulo no declara el permiso "${p}"`);
}

const log = (level) => (msg, data) => parentPort.postMessage({ type: 'log', level, msg: String(msg), data: data ?? null });

const ctx = Object.freeze({
  manifest: Object.freeze(structuredClone(manifest)),
  config: Object.freeze(structuredClone(config ?? {})),
  get dataDir() { requirePermission('files.own'); return dataDir; },
  log: Object.freeze({ debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') }),
  emit(event, data) { requirePermission('events.publish'); parentPort.postMessage({ type: 'emit', event: String(event), data: data ?? null }); },
  audit(entry) { requirePermission('audit.write'); parentPort.postMessage({ type: 'audit', entry }); },
  storage: Object.freeze({
    get: (key) => { requirePermission('storage'); return request('storage', { op: 'get', key }); },
    set: (key, value) => { requirePermission('storage'); return request('storage', { op: 'set', key, value }); },
    delete: (key) => { requirePermission('storage'); return request('storage', { op: 'delete', key }); },
    keys: () => { requirePermission('storage'); return request('storage', { op: 'keys' }); },
  }),
});

let def;
let handlers = {};

parentPort.on('message', async (m) => {
  switch (m.type) {
    case 'invoke': {
      const fn = handlers[m.action];
      try {
        if (typeof fn !== 'function') throw new Error(`Acción no implementada: ${m.action}`);
        const result = await fn(m.params ?? {}, { caller: m.caller, taskId: m.taskId });
        parentPort.postMessage({ type: 'result', callId: m.callId, ok: true, result: result ?? null });
      } catch (err) {
        parentPort.postMessage({ type: 'result', callId: m.callId, ok: false, error: err?.message ?? String(err) });
      }
      break;
    }
    case 'ping':
      parentPort.postMessage({ type: 'pong', at: m.at });
      break;
    case 'response': {
      const p = pending.get(m.reqId);
      if (p) { pending.delete(m.reqId); m.ok ? p.resolve(m.value) : p.reject(new Error(m.error)); }
      break;
    }
    case 'shutdown':
      try { await def?.deactivate?.(); } catch (err) { log('warn')(`deactivate falló: ${err.message}`); }
      parentPort.postMessage({ type: 'stopped' });
      break;
  }
});

try {
  const mod = await import(pathToFileURL(entry).href);
  def = mod.default ?? mod;
  handlers = (await def.activate?.(ctx)) ?? def.actions ?? {};
  parentPort.postMessage({ type: 'ready', actions: Object.keys(handlers) });
} catch (err) {
  parentPort.postMessage({ type: 'fatal', error: err?.stack ?? String(err) });
}
