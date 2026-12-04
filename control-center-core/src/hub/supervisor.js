// Supervisión operativa: estado general, servicios, seguridad, comunicaciones y recursos.
import os from 'node:os';

export class Supervisor {
  constructor(k) {
    this.k = k;
    this.timers = [];
    this.memoryState = 'ok';
  }

  start() {
    const { tickMs, heartbeatIntervalMs } = this.k.config.supervisor;
    this.timers.push(setInterval(() => this.safe(() => this.k.gateway.checkHeartbeats()), tickMs));
    this.timers.push(setInterval(() => this.safe(() => this.k.modules.health()), heartbeatIntervalMs));
    this.timers.push(setInterval(() => this.safe(() => this.checkMemory()), 10000));
  }

  safe(fn) {
    try { fn(); } catch (err) { this.k.logger.error(`supervisor: ${err.stack}`); }
  }

  stop() { this.timers.forEach(clearInterval); this.timers = []; }

  checkMemory() {
    const rssMb = process.memoryUsage().rss / 1048576;
    const { memoryWarnMb, memoryLimitMb } = this.k.config.supervisor;
    const state = rssMb > memoryLimitMb ? 'critical' : rssMb > memoryWarnMb ? 'warning' : 'ok';
    if (state !== this.memoryState) {
      this.memoryState = state;
      if (state !== 'ok') this.k.audit.record({ event: 'system.memory', source: 'core:supervisor', action: 'check_memory', result: state, severity: state === 'critical' ? 'critical' : 'warning', finalState: `${Math.round(rssMb)} MB`, details: { rssMb, memoryWarnMb, memoryLimitMb } });
    }
  }

  dbCheck() {
    const t0 = performance.now();
    try { this.k.db.prepare('SELECT 1').get(); return { status: 'ok', latencyMs: Math.round((performance.now() - t0) * 100) / 100 }; }
    catch (err) { return { status: 'error', detail: err.message }; }
  }

  modulesSummary() {
    const list = this.k.modules.list();
    const count = (s) => list.filter((m) => m.status === s).length;
    return { installed: list.filter((m) => !['invalid', 'missing'].includes(m.status)).length, active: count('active'), inactive: count('inactive'), failed: count('failed'), invalid: count('invalid'), maxActive: this.k.config.modules.maxActive, maxInstalled: this.k.config.modules.maxInstalled, list: list.map((m) => ({ id: m.id, name: m.name, status: m.status, invocations: m.invocations })) };
  }

  securitySummary() {
    const since = new Date(Date.now() - 86400000).toISOString();
    const alerts = this.k.audit.countSince(since, ['security', 'critical']);
    const locked = this.k.auth.lockedAccounts();
    const blocked = this.k.guard.snapshot().blockedIps;
    const renew = this.k.devices.list().filter((d) => d.credentialRenewalDue).map((d) => ({ id: d.id, name: d.name, issuedAt: d.credentialIssuedAt }));
    const status = (alerts.critical ?? 0) > 0 || blocked.length ? 'alerta' : locked.length || renew.length || (alerts.security ?? 0) > 20 ? 'vigilancia' : 'seguro';
    const hub = this.k.config.hub;
    return {
      status, tls: this.k.server?.tlsEnabled || hub.trustProxy, httpsRequired: hub.requireHttps ?? this.k.config.env === 'production',
      publicUrl: hub.publicUrl ?? null, credentialsToRenew: renew, lockedAccounts: locked, blockedIps: blocked,
      pendingDevices: this.k.devices.pendingCount(), activeSessions: this.k.auth.activeSessions().length, events24h: alerts,
    };
  }

  devicesSummary() {
    const all = this.k.devices.list();
    const online = new Set(this.k.gateway.list().map((d) => d.deviceId));
    const approved = all.filter((d) => d.status === 'approved');
    return {
      registered: all.length,
      connected: approved.filter((d) => online.has(d.id)).length,
      disconnected: approved.filter((d) => !online.has(d.id)).length,
      blocked: all.filter((d) => d.status === 'revoked').length,
      pending: all.filter((d) => d.status === 'pending').length,
      byKind: Object.fromEntries(['agent', 'client', 'assistant'].map((k) => [k, approved.filter((d) => d.kind === k).length])),
    };
  }

  overall() {
    const db = this.dbCheck();
    const mods = this.modulesSummary();
    if (db.status !== 'ok' || this.memoryState === 'critical') return 'crítico';
    if (mods.failed > 0 || this.memoryState === 'warning') return 'degradado';
    return 'operativo';
  }

  status() {
    const k = this.k;
    const db = this.dbCheck();
    const mods = this.modulesSummary();
    const metrics = k.metrics.snapshot();
    const devices = k.gateway.list();
    const mem = process.memoryUsage();
    const services = [
      { name: 'Hub HTTP', status: k.server?.listening ? 'ok' : 'error', detail: k.server?.tlsEnabled ? 'HTTPS' : k.config.hub.trustProxy ? 'HTTP tras proxy TLS' : 'HTTP (sin TLS)' },
      { name: 'Gateway en tiempo real', status: 'ok', detail: `${devices.length} conexiones` },
      { name: 'Base de datos', status: db.status, detail: db.latencyMs !== undefined ? `${db.latencyMs} ms` : db.detail },
      { name: 'Gestor de módulos', status: mods.failed ? 'degradado' : 'ok', detail: `${mods.active}/${mods.installed} activos` },
      { name: 'Respaldos', status: 'ok', detail: k.backups.lastBackup ? `último ${k.backups.lastBackup.createdAt}` : 'sin respaldos en esta ejecución' },
    ];
    const unresponsive = devices.filter((d) => d.unresponsive).length;
    return {
      overall: this.overall(),
      generatedAt: new Date().toISOString(),
      version: k.version,
      boot: k.bootInfo,
      services,
      security: this.securitySummary(),
      communications: {
        status: unresponsive ? 'degradado' : 'ok', connected: devices.length, unresponsive, devices,
        deliveryRate: metrics.deliveryRate, messagesIn: metrics.msgIn, messagesOut: metrics.msgOut,
      },
      modules: mods,
      devices: this.devicesSummary(),
      emitter: k.emitter.summary(),
      memory: k.memory.stats(),
      tasks: k.tasks.counts(),
      metrics,
      resources: {
        rssMb: Math.round(mem.rss / 1048576), heapUsedMb: Math.round(mem.heapUsed / 1048576), memoryLimitMb: k.config.supervisor.memoryLimitMb,
        loadAvg: os.loadavg().map((n) => Math.round(n * 100) / 100), cpus: os.cpus().length, memoryState: this.memoryState,
      },
    };
  }

  summary() {
    const s = this.status();
    return { overall: s.overall, services: s.services.map(({ name, status }) => ({ name, status })), modules: s.modules, devices: s.devices, emitter: s.emitter, connectedDevices: s.communications.connected, securityStatus: s.security.status, tasks24h: s.tasks };
  }
}
