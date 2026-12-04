// Carga de configuración: valores por defecto → settings/config.json → variables de entorno → overrides.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const DEFAULTS = {
  env: 'development',
  hub: {
    host: '0.0.0.0',
    port: 8443,
    // RS-004: en producción el Hub exige TLS propio o un terminador TLS declarado (trustProxy).
    tls: { certFile: null, keyFile: null },
    trustProxy: false,
    // RT-028: dirección pública HTTPS del Hub (p. ej. https://hub.dominio.com), modo cloud o local publicado.
    publicUrl: null,
    // RS-019: rechaza tráfico externo sin cifrar. null = automático (activo en producción). Solo el acceso local
    // directo (127.0.0.1 sin proxy intermedio) queda exento, para la consola de la propia máquina.
    requireHttps: null,
    publicHealthcheck: false, // RT-011: por defecto ningún endpoint de datos es anónimo.
    maxBodyBytes: 1024 * 1024,
  },
  paths: {
    data: 'data',
    logs: 'logs',
    modules: 'modules',
    settings: 'settings',
    ui: path.join(ROOT, 'ui'),
  },
  security: {
    sessionIdleMinutes: 30, // RT-012
    sessionMaxHours: 12,
    lockoutThreshold: 5, // RS-010
    lockoutMinutes: 15, // RS-010
    passwordMinLength: 12,
    // RT-027 / RS-018: con un Emisor Principal designado, solo él emite órdenes y operaciones administrativas.
    singleEmitter: true,
    // RS-019: renovación de credenciales de dispositivos (aviso en el panel al superar esta antigüedad).
    deviceCredentialMaxAgeDays: 180,
    suspicious: {
      windowSeconds: 300,
      maxFailuresPerIp: 10,
      ipBlockMinutes: 15,
      maxRequestsPerMinutePerIp: 1200,
      maxInvalidMessagesPerMinute: 20,
    },
  },
  audit: { retentionDays: 365 }, // RT-010
  backup: { intervalHours: 24, keep: 30 }, // RT-017
  modules: {
    maxInstalled: 50, // RT-008
    maxActive: 25, // RT-008
    loadTimeoutMs: 5000, // RT-007
    invokeTimeoutMs: 30000,
    memoryLimitMb: 128,
    autoEnable: false,
    watch: true,
    requireSignature: false,
    maxRestarts: 3,
    restartWindowMs: 60000,
  },
  supervisor: {
    tickMs: 1000,
    heartbeatIntervalMs: 3000,
    failureThresholdMs: 9000, // RT-025 (< 10 s)
    memoryWarnMb: 1024, // RT-014
    memoryLimitMb: 2048,
  },
  comms: {
    authTimeoutMs: 5000,
    ackTimeoutMs: 3000,
    maxRetries: 5,
    maxMessageBytes: 1024 * 1024,
    maxConnections: 100, // RT-003 objetivo futuro
    maxSessionsPerDevice: 5, // asistentes y clientes: varias sesiones simultáneas (p. ej. Claude Desktop + Claude Code)
    queuedTaskTtlMs: 60 * 60 * 1000,
  },
  tasks: { timeoutMs: 60000, retentionDays: 365, delegatedTtlHours: 24 },
};

function isObject(v) {
  return v && typeof v === 'object' && !Array.isArray(v);
}

export function deepMerge(base, extra) {
  const out = structuredClone(base);
  for (const [k, v] of Object.entries(extra ?? {})) {
    if (v === undefined) continue;
    out[k] = isObject(v) && isObject(out[k]) ? deepMerge(out[k], v) : structuredClone(v);
  }
  return out;
}

function fromEnv(env) {
  const num = (v) => (v === undefined || v === '' ? undefined : Number(v));
  const bool = (v) => (v === undefined || v === '' ? undefined : ['1', 'true', 'yes'].includes(String(v).toLowerCase()));
  return {
    env: env.NODE_ENV,
    hub: {
      host: env.CCC_HOST,
      port: num(env.CCC_PORT ?? env.PORT),
      trustProxy: bool(env.CCC_TRUST_PROXY),
      publicUrl: env.CCC_PUBLIC_URL,
      requireHttps: bool(env.CCC_REQUIRE_HTTPS),
      publicHealthcheck: bool(env.CCC_PUBLIC_HEALTHCHECK),
      tls: { certFile: env.CCC_TLS_CERT, keyFile: env.CCC_TLS_KEY },
    },
    paths: {
      data: env.CCC_DATA_DIR,
      logs: env.CCC_LOG_DIR,
      modules: env.CCC_MODULES_DIR,
    },
  };
}

export function loadConfig(overrides = {}, env = process.env) {
  const home = path.resolve(overrides.home ?? env.CCC_HOME ?? ROOT);
  let cfg = structuredClone(DEFAULTS);
  const file = env.CCC_CONFIG ?? path.join(home, 'settings', 'config.json');
  if (fs.existsSync(file)) cfg = deepMerge(cfg, JSON.parse(fs.readFileSync(file, 'utf8')));
  cfg = deepMerge(cfg, fromEnv(env));
  const { home: _h, ...rest } = overrides;
  cfg = deepMerge(cfg, rest);
  for (const k of Object.keys(cfg.paths)) cfg.paths[k] = path.resolve(home, cfg.paths[k]);
  cfg.home = home;
  validateConfig(cfg);
  return cfg;
}

function validateConfig(cfg) {
  const errs = [];
  if (!Number.isInteger(cfg.hub.port) || cfg.hub.port < 0 || cfg.hub.port > 65535) errs.push('hub.port inválido');
  if (cfg.security.lockoutThreshold < 1) errs.push('security.lockoutThreshold debe ser >= 1');
  if (cfg.security.lockoutMinutes < 15) errs.push('security.lockoutMinutes debe ser >= 15 (RS-010)');
  if (cfg.audit.retentionDays < 365) errs.push('audit.retentionDays debe ser >= 365 (RT-010)');
  if (cfg.supervisor.failureThresholdMs >= 10000) errs.push('supervisor.failureThresholdMs debe ser < 10000 (RT-025)');
  if (cfg.hub.publicUrl) {
    if (!/^https:\/\/[^/\s]+/i.test(cfg.hub.publicUrl)) errs.push('hub.publicUrl debe empezar por https:// (RS-019)');
    cfg.hub.publicUrl = cfg.hub.publicUrl.replace(/\/+$/, '');
  }
  if (cfg.modules.maxActive > cfg.modules.maxInstalled) errs.push('modules.maxActive no puede superar maxInstalled');
  if (errs.length) throw new Error(`Configuración inválida: ${errs.join('; ')}`);
}
