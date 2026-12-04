#!/usr/bin/env node
// Agente Receptor de Control Center Core.
// Mantiene conexión persistente con el Hub, recibe instrucciones, ejecuta solo acciones autorizadas
// (lista blanca local), reporta resultados y estado operativo.
//
// Uso:
//   CCC_HUB_URL=https://hub.ejemplo.com CCC_DEVICE_CREDENTIAL=dev_xxx.yyy node agent/agent.js [--config agent.config.json]
//
// agent.config.json (opcional):
//   { "allowedActions": ["ping", "system.info"], "handlers": ["./mis-handlers.js"], "taskTimeoutMs": 30000, "ca": "ca.pem" }
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { HubConnection } from '../src/sdk/hub-connection.js';
import { validate } from '../src/core/schema.js';
import builtin from './handlers/builtin.js';

export async function createAgent({ url, credential, allowedActions = null, handlers = [], taskTimeoutMs = 30000, ca, logger = console, firstRetryMs, retryMs }) {
  const registry = { ...builtin };
  for (const h of handlers) Object.assign(registry, typeof h === 'string' ? (await import(pathToFileURL(path.resolve(h)).href)).default : h);
  // Zero Trust también en el extremo: el agente solo ejecuta lo que su propietario autorizó localmente.
  const allowed = Object.keys(registry).filter((a) => !allowedActions || allowedActions.includes(a));
  const capabilities = allowed.map((action) => ({ action, description: registry[action].description ?? '', params: registry[action].params ?? { type: 'object' } }));
  const running = new Map();
  const log = { info: (m) => logger.info?.(`[agente] ${m}`), warn: (m) => logger.warn?.(`[agente] ${m}`), error: (m) => logger.error?.(`[agente] ${m}`), debug() {} };
  const conn = new HubConnection({ url, credential, ca, logger: log, firstRetryMs, retryMs });

  const report = () => conn.reportState({ status: running.size ? 'ocupado' : 'disponible', capabilities, metrics: { runningTasks: running.size, rssMb: Math.round(process.memoryUsage().rss / 1048576) } });

  conn.on('ready', (s) => { log.info(`Conectado como ${s.name} (${s.deviceId})`); report(); });
  conn.on('fatal', (e) => log.error(e.message));
  conn.on('auth-error', (e) => log.error(`Autenticación: ${e.message}`));

  conn.on('task.dispatch', async ({ taskId, action, params }) => {
    if (running.has(taskId)) return;
    const h = registry[action];
    if (!h || !allowed.includes(action)) {
      conn.sendReliable('task.result', { taskId, ok: false, error: `Acción no autorizada en este agente: ${action}` });
      return;
    }
    const errors = validate({ type: 'object', ...(h.params ?? {}) }, params ?? {});
    if (errors.length) { conn.sendReliable('task.result', { taskId, ok: false, error: `Parámetros inválidos: ${errors.join('; ')}` }); return; }
    running.set(taskId, Date.now());
    report();
    let timer;
    try {
      const result = await Promise.race([
        h.run(params ?? {}, { taskId, progress: (progress, message) => conn.send('task.progress', { taskId, progress, message }) }),
        new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`Tiempo de ejecución excedido (${taskTimeoutMs} ms)`)), taskTimeoutMs); }),
      ]);
      conn.sendReliable('task.result', { taskId, ok: true, result: result ?? null });
    } catch (err) {
      conn.sendReliable('task.result', { taskId, ok: false, error: err.message });
    } finally {
      clearTimeout(timer);
      running.delete(taskId);
      report();
    }
  });

  conn.start();
  return { conn, capabilities, stop: () => conn.stop() };
}

const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const i = process.argv.indexOf('--config');
  const cfg = i > 0 ? JSON.parse(fs.readFileSync(process.argv[i + 1], 'utf8')) : {};
  const url = process.env.CCC_HUB_URL ?? cfg.url;
  const credential = process.env.CCC_DEVICE_CREDENTIAL ?? cfg.credential;
  if (!url || !credential) {
    console.error('Defina CCC_HUB_URL y CCC_DEVICE_CREDENTIAL (o url/credential en --config).');
    process.exit(1);
  }
  const agent = await createAgent({ url, credential, allowedActions: cfg.allowedActions ?? null, handlers: cfg.handlers ?? [], taskTimeoutMs: cfg.taskTimeoutMs, ca: process.env.CCC_CA_FILE ?? cfg.ca });
  const stop = () => { agent.stop(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
