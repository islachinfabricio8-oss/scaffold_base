// Kernel de Control Center Core: ensambla los servicios del núcleo y gestiona su ciclo de vida.
// El núcleo no contiene funcionalidad de negocio: toda capacidad específica llega como módulo.
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, ROOT } from './config.js';
import { Logger } from './logger.js';
import { EventBus } from './event-bus.js';
import { openDatabase } from '../data/database.js';
import { BackupService } from '../data/backup.js';
import { AuditLog } from '../audit/audit-log.js';
import { SecretBox } from '../security/crypto.js';
import { SecurityGuard } from '../security/guard.js';
import { AuthService } from '../security/auth-service.js';
import { DeviceService } from '../hub/device-service.js';
import { ModuleManager } from '../modules/module-manager.js';
import { TaskService } from '../hub/task-service.js';
import { IntentTranslator } from '../connectors/intent-translator.js';
import { ContextProvider } from '../connectors/context-provider.js';
import { MemoryService } from '../memory/memory-service.js';
import { Metrics } from '../hub/metrics.js';
import { Supervisor } from '../hub/supervisor.js';
import { buildOperations } from '../hub/operations.js';
import { createHttpServer } from '../hub/http-server.js';
import { WsGateway } from '../hub/ws-gateway.js';
import { McpHttpEndpoint } from '../connectors/mcp-http.js';
import { EmitterPolicy } from '../security/emitter-policy.js';

export class Kernel {
  constructor(overrides = {}, { logger } = {}) {
    this.config = loadConfig(overrides);
    this.version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
    this.logger = logger ?? new Logger({ dir: this.config.paths.logs, level: overrides.logLevel ?? process.env.CCC_LOG_LEVEL ?? 'info' });
    this.timers = [];
    this.started = false;
  }

  enforceTransportSecurity() {
    const { hub, env } = this.config;
    const tls = !!(hub.tls.certFile && hub.tls.keyFile);
    if (env === 'production' && !tls && !hub.trustProxy) {
      throw new Error('RS-004: en producción todo el tráfico debe ir cifrado. Configure CCC_TLS_CERT/CCC_TLS_KEY o declare un terminador TLS con CCC_TRUST_PROXY=true.');
    }
    if (!tls && !hub.trustProxy) this.logger.warn('Hub sin TLS: uso aceptable solo en desarrollo local (RS-004).');
  }

  async start() {
    const t0 = Date.now();
    const c = this.config;
    this.enforceTransportSecurity();
    for (const p of [c.paths.data, c.paths.logs, c.paths.modules]) fs.mkdirSync(p, { recursive: true });

    this.bus = new EventBus();
    this.bus.on('subscriber.error', ({ topic, err }) => this.logger.error(`Suscriptor de ${topic} falló: ${err.message}`));
    this.db = openDatabase(path.join(c.paths.data, 'ccc.db'));
    this.secretBox = new SecretBox(path.join(c.paths.data, 'keys', 'master.key'));
    this.audit = new AuditLog({ db: this.db, bus: this.bus, logger: this.logger.child({ component: 'audit' }), retentionDays: c.audit.retentionDays });
    this.metrics = new Metrics();
    this.guard = new SecurityGuard({ config: c, audit: this.audit, bus: this.bus });
    this.auth = new AuthService({ db: this.db, audit: this.audit, bus: this.bus, guard: this.guard, config: c, secretBox: this.secretBox });
    this.devices = new DeviceService({ db: this.db, audit: this.audit, bus: this.bus, guard: this.guard, config: c });
    this.modules = new ModuleManager({ config: c, db: this.db, audit: this.audit, bus: this.bus, logger: this.logger });
    this.tasks = new TaskService({ db: this.db, audit: this.audit, bus: this.bus, modules: this.modules, devices: this.devices, config: c, logger: this.logger });
    this.intents = new IntentTranslator({ modules: this.modules, devices: this.devices });
    this.memory = new MemoryService({ db: this.db, audit: this.audit, bus: this.bus });
    this.backups = new BackupService({ db: this.db, dir: path.join(c.paths.data, 'backups'), keep: c.backup.keep, audit: this.audit, logger: this.logger });
    this.supervisor = new Supervisor(this);
    this.emitter = new EmitterPolicy(this);
    this.mcpHttp = new McpHttpEndpoint(this);
    this.operations = buildOperations(this);

    const boot = await this.auth.ensureBootstrapAdmin(process.env.CCC_ADMIN_PASSWORD);
    this.bootstrapCredentials = boot?.password ? { username: 'admin', password: boot.password } : null;

    // Recuperación (RT-016): tareas que quedaron en curso durante una caída vuelven a la cola.
    const requeued = this.db.prepare("UPDATE tasks SET status = 'queued' WHERE target_type = 'agent' AND status IN ('dispatched', 'running')").run().changes;
    const orphaned = this.db.prepare("UPDATE tasks SET status = 'failed', error = 'Interrumpida por reinicio del núcleo', finished_at = ? WHERE target_type = 'module' AND status IN ('queued', 'running')").run(new Date().toISOString()).changes;

    const modulesInfo = await this.modules.init();

    this.server = createHttpServer(this);
    this.gateway = new WsGateway(this, this.server);
    this.tasks.gateway = this.gateway;
    this.context = new ContextProvider({ db: this.db, memory: this.memory, supervisor: this.supervisor, modules: this.modules, tasks: this.tasks, audit: this.audit, devices: this.devices, gateway: this.gateway });

    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(c.hub.port, c.hub.host, () => { this.server.off('error', reject); resolve(); });
    });

    this.every(60000, () => { this.auth.sweepSessions(); this.guard.sweep(); });
    this.every(5000, () => this.tasks.sweep());
    this.every(6 * 3600000, () => this.maintenance());
    this.every(c.backup.intervalHours * 3600000, () => this.backups.create({ reason: 'automático' }));
    const last = this.backups.list()[0];
    if (!last || Date.now() - Date.parse(last.createdAt) > c.backup.intervalHours * 3600000) setTimeout(() => this.safe(() => this.backups.create({ reason: 'automático' })), 2000).unref();
    this.supervisor.start();

    this.bootInfo = { startedAt: new Date().toISOString(), durationMs: Date.now() - t0, modules: modulesInfo, recoveredTasks: { requeued, orphaned } };
    this.started = true;
    this.audit.record({ event: 'system.started', source: 'core:kernel', action: 'start', result: 'success', finalState: 'operativo', details: { ...this.bootInfo, version: this.version, address: this.address } });
    this.logger.info(`Control Center Core ${this.version} escuchando en ${this.server.tlsEnabled ? 'https' : 'http'}://${c.hub.host}:${this.address.port} (arranque ${this.bootInfo.durationMs} ms, ${modulesInfo.active}/${modulesInfo.installed} módulos activos)`);
    return this;
  }

  every(ms, fn) { this.timers.push(setInterval(() => this.safe(fn), ms)); }

  safe(fn) {
    try { const r = fn(); if (r?.catch) r.catch((err) => this.logger.error(`Tarea interna falló: ${err.stack}`)); }
    catch (err) { this.logger.error(`Tarea interna falló: ${err.stack}`); }
  }

  maintenance() {
    const audit = this.audit.purge();
    const logs = this.logger.purgeOlderThan(this.config.audit.retentionDays);
    const tasks = this.tasks.purge();
    return { audit, logs, tasks };
  }

  get address() { return this.server?.address(); }

  async stop(reason = 'detención solicitada') {
    if (!this.started) return;
    this.started = false;
    this.timers.forEach(clearInterval);
    this.supervisor.stop();
    await this.gateway.close();
    this.mcpHttp.close();
    await new Promise((r) => { this.server.close(() => r()); this.server.closeAllConnections?.(); });
    await this.modules.stop();
    this.audit.record({ event: 'system.stopped', source: 'core:kernel', action: 'stop', result: 'success', finalState: 'detenido', details: { reason } });
    this.db.close();
    this.logger.info('Control Center Core detenido');
    this.logger.close();
  }
}
