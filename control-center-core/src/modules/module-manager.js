// Gestor de módulos: descubrimiento, registro, validación, verificación de integridad,
// activación/desactivación/actualización/eliminación en caliente (RT-007, RT-008, RT-013, RT-020..RT-024).
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { loadManifest } from './manifest.js';
import { verifyModule } from './integrity.js';
import { satisfies } from '../core/semver.js';
import { validate, applyDefaults } from '../core/schema.js';
import { nowIso } from '../core/ids.js';
import { badRequest, notFound, conflict, unavailable, CccError } from '../core/errors.js';
import { toJson, fromJson } from '../data/database.js';

const HOST = path.join(path.dirname(fileURLToPath(import.meta.url)), 'module-host.js');
const MAX_STORAGE_VALUE = 256 * 1024;
const MAX_STORAGE_KEYS = 1000;

export class ModuleManager {
  constructor({ config, db, audit, bus, logger }) {
    Object.assign(this, { db, audit, bus });
    this.cfg = config.modules;
    this.sup = config.supervisor;
    this.dir = config.paths.modules;
    this.dataRoot = path.join(config.paths.data, 'modules');
    this.trashDir = path.join(config.paths.data, 'trash');
    this.trustedKeysDir = path.join(config.paths.settings, 'trusted-keys');
    this.logger = logger.child({ component: 'modules' });
    this.rootLogger = logger;
    this.modules = new Map();
    this.watcher = null;
    fs.mkdirSync(this.dir, { recursive: true });
  }

  // ---------- Descubrimiento ----------

  async init() {
    const t0 = Date.now();
    this.discover();
    const enabled = [...this.modules.values()].filter((e) => e.enabled && e.status === 'inactive').map((e) => e.id);
    for (const level of this.levels(enabled)) {
      await Promise.allSettled(level.map((id) => this.activate(id).catch((err) => this.logger.error(`No se pudo activar ${id}: ${err.message}`))));
    }
    if (this.cfg.watch) this.watch();
    return { durationMs: Date.now() - t0, installed: this.installedCount(), active: this.activeCount() };
  }

  discover() {
    const summary = { added: [], invalid: [], missing: [] };
    const seenIds = new Set();
    const dirs = fs.readdirSync(this.dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.'));
    for (const d of dirs) {
      const dir = path.join(this.dir, d.name);
      if (!fs.existsSync(path.join(dir, 'module.json'))) continue;
      const stamp = fs.statSync(path.join(dir, 'module.json')).mtimeMs;
      const res = loadManifest(dir);
      const id = res.manifest?.id ?? `invalid:${d.name}`;
      const prev = this.modules.get(id);
      if (prev && prev.dir === dir && prev.stamp === stamp && prev.status !== 'missing') { seenIds.add(id); continue; }

      const errors = res.ok ? [] : res.errors;
      if (res.ok && seenIds.has(id)) errors.push(`ID duplicado: ${id}`);
      if (res.ok && !prev && this.installedCount() >= this.cfg.maxInstalled) errors.push(`capacidad máxima de módulos instalados alcanzada (${this.cfg.maxInstalled})`);
      seenIds.add(id);

      if (errors.length) {
        if (prev?.status === 'active') { prev.diskError = errors; prev.stamp = stamp; continue; }
        this.modules.set(id, { ...this.blank(id, dir), status: 'invalid', error: errors.join('; '), stamp, manifest: res.manifest ?? null });
        this.audit.record({ event: 'module.invalid', source: 'core:modules', action: 'discover', result: 'rejected', severity: 'warning', finalState: 'no registrado', details: { dir: d.name, errors } });
        summary.invalid.push(id);
        continue;
      }

      if (prev && prev.status !== 'invalid' && prev.status !== 'missing') {
        // El módulo ya está registrado: si cambió en disco queda marcado para actualización (reload).
        prev.stamp = stamp;
        prev.diskVersion = res.manifest.version;
        prev.diskError = null;
        if (prev.status !== 'active' && prev.status !== 'starting') prev.manifest = res.manifest;
        continue;
      }

      const row = this.db.prepare('SELECT * FROM modules WHERE id = ?').get(id);
      const now = nowIso();
      if (!row) {
        this.db.prepare('INSERT INTO modules (id, name, version, enabled, installed_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(id, res.manifest.name, res.manifest.version, this.cfg.autoEnable ? 1 : 0, now, now);
        this.audit.record({ event: 'module.registered', source: 'core:modules', action: 'discover', result: 'success', finalState: this.cfg.autoEnable ? 'habilitado' : 'inactivo', details: { id, version: res.manifest.version } });
        summary.added.push(id);
      } else if (row.version !== res.manifest.version) {
        this.db.prepare('UPDATE modules SET name = ?, version = ?, updated_at = ? WHERE id = ?').run(res.manifest.name, res.manifest.version, now, id);
      }
      const enabled = !!(row ? row.enabled : this.cfg.autoEnable);
      this.modules.set(id, { ...this.blank(id, dir), manifest: res.manifest, stamp, enabled, diskVersion: res.manifest.version, dbConfig: fromJson(row?.config, {}) });
    }
    for (const [id, e] of this.modules) {
      if (seenIds.has(id) || e.status === 'missing') continue;
      if (e.status === 'invalid') { this.modules.delete(id); continue; }
      summary.missing.push(id);
      if (e.worker) this.deactivate(id, 'directorio eliminado').catch(() => {});
      e.status = 'missing';
      e.error = 'El directorio del módulo ya no existe';
      this.audit.record({ event: 'module.missing', source: 'core:modules', action: 'discover', result: 'failure', severity: 'warning', finalState: 'missing', details: { id } });
    }
    if (summary.added.length || summary.invalid.length || summary.missing.length) this.bus.publish('modules.changed', summary);
    return summary;
  }

  // Descubre cambios y activa los módulos habilitados que aún no están en ejecución (p. ej. con autoEnable).
  async rescan() {
    const summary = this.discover();
    const pending = [...this.modules.values()].filter((e) => e.enabled && e.status === 'inactive').map((e) => e.id);
    summary.activated = [];
    for (const level of this.levels(pending)) {
      await Promise.allSettled(level.map((id) => this.activate(id).then(() => summary.activated.push(id)).catch((err) => this.logger.error(`No se pudo activar ${id}: ${err.message}`))));
    }
    return summary;
  }

  blank(id, dir) {
    return {
      id, dir, manifest: null, status: 'inactive', enabled: false, worker: null, error: null, loadMs: null, startedAt: null,
      restarts: [], calls: new Map(), callSeq: 0, lastPong: 0, actions: [], invocations: 0, failures: 0, signedBy: null,
      stopping: false, diskVersion: null, diskError: null, dbConfig: {},
    };
  }

  watch() {
    let timer = null;
    try {
      this.watcher = fs.watch(this.dir, () => {
        clearTimeout(timer);
        timer = setTimeout(() => this.rescan().catch((err) => this.logger.error(`Fallo al reescanear módulos: ${err.message}`)), 1000);
      });
      this.watcher.on('error', () => {});
    } catch (err) { this.logger.warn(`No se puede vigilar el directorio de módulos: ${err.message}`); }
  }

  // Orden topológico por niveles: cada nivel solo depende de los anteriores.
  levels(ids) {
    const set = new Set(ids);
    const done = new Set([...this.modules.values()].filter((e) => e.status === 'active').map((e) => e.id));
    const out = [];
    let remaining = [...set];
    while (remaining.length) {
      const level = remaining.filter((id) => Object.keys(this.modules.get(id).manifest.dependencies ?? {}).every((d) => done.has(d) || !set.has(d)));
      if (!level.length) { this.logger.error(`Dependencias circulares entre: ${remaining.join(', ')}`); out.push(remaining); break; }
      out.push(level);
      level.forEach((id) => done.add(id));
      remaining = remaining.filter((id) => !level.includes(id));
    }
    return out;
  }

  // ---------- Ciclo de vida ----------

  get(id) {
    const e = this.modules.get(id);
    if (!e || e.status === 'invalid') throw notFound(`Módulo no encontrado: ${id}`);
    return e;
  }

  installedCount() { return [...this.modules.values()].filter((e) => e.status !== 'invalid' && e.status !== 'missing').length; }
  activeCount() { return [...this.modules.values()].filter((e) => e.status === 'active' || e.status === 'starting').length; }

  checkDependencies(e) {
    const problems = [];
    for (const [dep, range] of Object.entries(e.manifest.dependencies ?? {})) {
      const d = this.modules.get(dep);
      if (!d || d.status === 'invalid' || d.status === 'missing') problems.push(`${dep} no instalado`);
      else if (!satisfies(d.manifest.version, range)) problems.push(`${dep}@${d.manifest.version} no satisface ${range}`);
    }
    return problems;
  }

  async enable(id, actor = 'system', chain = []) {
    const e = this.get(id);
    if (chain.includes(id)) throw conflict(`Dependencia circular: ${[...chain, id].join(' → ')}`);
    if (e.status === 'active') return this.view(e);
    const problems = this.checkDependencies(e);
    if (problems.length) throw conflict(`Dependencias no satisfechas: ${problems.join('; ')}`, { problems });
    for (const dep of Object.keys(e.manifest.dependencies ?? {})) {
      if (this.modules.get(dep).status !== 'active') await this.enable(dep, actor, [...chain, id]);
    }
    this.setEnabled(id, true);
    try {
      await this.activate(id);
    } catch (err) {
      this.audit.record({ event: 'module.enable', source: 'core:modules', action: 'enable', actor, result: 'failure', severity: 'error', finalState: e.status, details: { id, error: err.message } });
      throw err instanceof CccError ? err : unavailable(`No se pudo activar ${id}: ${err.message}`);
    }
    this.audit.record({ event: 'module.enable', source: 'core:modules', action: 'enable', actor, result: 'success', finalState: 'active', details: { id, loadMs: e.loadMs } });
    return this.view(e);
  }

  async disable(id, actor = 'system', { cascade = false } = {}) {
    const e = this.get(id);
    const dependents = this.activeDependents(id);
    if (dependents.length && !cascade) throw conflict(`Módulos activos dependen de ${id}: ${dependents.join(', ')}`, { dependents });
    for (const d of dependents) await this.disable(d, actor, { cascade: true });
    this.setEnabled(id, false);
    await this.deactivate(id, 'desactivado');
    e.error = null;
    this.audit.record({ event: 'module.disable', source: 'core:modules', action: 'disable', actor, result: 'success', finalState: 'inactive', details: { id, cascade: dependents } });
    return this.view(e);
  }

  activeDependents(id) {
    return [...this.modules.values()].filter((m) => (m.status === 'active' || m.status === 'starting') && m.manifest?.dependencies?.[id]).map((m) => m.id);
  }

  setEnabled(id, enabled) {
    this.modules.get(id).enabled = enabled;
    this.db.prepare('UPDATE modules SET enabled = ?, updated_at = ? WHERE id = ?').run(enabled ? 1 : 0, nowIso(), id);
  }

  async activate(id) {
    const e = this.get(id);
    if (e.status === 'active' || e.status === 'starting') return;
    if (this.activeCount() >= this.cfg.maxActive) throw conflict(`Límite de módulos activos alcanzado (${this.cfg.maxActive})`);
    const problems = this.checkDependencies(e);
    const inactiveDeps = Object.keys(e.manifest.dependencies ?? {}).filter((d) => this.modules.get(d)?.status !== 'active');
    if (problems.length || inactiveDeps.length) {
      e.error = `Dependencias no disponibles: ${[...problems, ...inactiveDeps.map((d) => `${d} inactivo`)].join('; ')}`;
      throw conflict(e.error, { problems, inactiveDeps });
    }
    const t0 = Date.now();
    // RT-013: verificación de integridad en cada activación, antes de ejecutar código.
    const check = verifyModule(e.dir, e.manifest, { trustedKeysDir: this.trustedKeysDir, requireSignature: this.cfg.requireSignature });
    if (!check.ok) {
      e.status = 'failed';
      e.error = `Integridad: ${check.errors.join('; ')}`;
      this.persistError(id, e.error);
      this.audit.record({ event: 'module.integrity_failed', source: 'core:modules', action: 'verify', result: 'failure', severity: 'security', finalState: 'bloqueado', details: { id, errors: check.errors } });
      this.bus.publish('modules.changed', { id, status: e.status });
      throw conflict(`Verificación de integridad fallida para ${id}`, { errors: check.errors });
    }
    e.signedBy = check.signedBy;
    e.status = 'starting';
    e.stopping = false;
    e.error = null;
    const dataDir = path.join(this.dataRoot, id);
    if (e.manifest.permissions?.includes('files.own')) fs.mkdirSync(dataDir, { recursive: true });
    const config = applyDefaults({ properties: Object.fromEntries(Object.entries(e.manifest.config ?? {}).map(([k, v]) => [k, { default: v }])) }, e.dbConfig ?? {});
    const worker = new Worker(HOST, {
      workerData: { entry: path.resolve(e.dir, e.manifest.main), manifest: e.manifest, config, dataDir },
      env: {}, // RS-014: sin variables de entorno (ni secretos) del núcleo
      resourceLimits: { maxOldGenerationSizeMb: e.manifest.resources?.memoryMb ?? this.cfg.memoryLimitMb },
      stdout: true,
      stderr: true,
    });
    e.worker = worker;
    const mlog = this.rootLogger.child({ component: `module:${id}` });
    worker.stdout.on('data', (b) => mlog.info(String(b).trimEnd()));
    worker.stderr.on('data', (b) => mlog.warn(String(b).trimEnd()));

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { cleanup(); worker.terminate(); reject(new Error(`tiempo de carga excedido (${this.cfg.loadTimeoutMs} ms)`)); }, this.cfg.loadTimeoutMs);
      const onMsg = (m) => {
        if (m.type === 'ready') { cleanup(); e.actions = m.actions; resolve(); }
        if (m.type === 'fatal') { cleanup(); worker.terminate(); reject(new Error(m.error.split('\n')[0])); }
      };
      const onExit = (code) => { cleanup(); reject(new Error(`el módulo terminó durante la carga (código ${code})`)); };
      const cleanup = () => { clearTimeout(timer); worker.off('message', onMsg); worker.off('exit', onExit); };
      worker.on('message', onMsg);
      worker.on('exit', onExit);
    }).catch((err) => {
      e.status = 'failed';
      e.worker = null;
      e.error = err.message;
      this.persistError(id, err.message);
      this.audit.record({ event: 'module.load_failed', source: 'core:modules', action: 'activate', result: 'failure', severity: 'error', finalState: 'failed', details: { id, error: err.message } });
      this.bus.publish('modules.changed', { id, status: e.status });
      throw err;
    });

    worker.on('message', (m) => this.onWorkerMessage(e, worker, m));
    worker.on('error', (err) => this.onWorkerCrash(e, worker, err.message));
    worker.on('exit', (code) => { if (!e.stopping && e.worker === worker) this.onWorkerCrash(e, worker, `terminó inesperadamente (código ${code})`); });

    const missing = Object.keys(e.manifest.actions).filter((a) => !e.actions.includes(a));
    if (missing.length) this.logger.warn(`${id}: acciones declaradas sin implementación: ${missing.join(', ')}`);
    e.status = 'active';
    e.loadMs = Date.now() - t0;
    e.startedAt = nowIso();
    e.lastPong = Date.now();
    this.persistError(id, null);
    this.audit.record({ event: 'module.activated', source: 'core:modules', action: 'activate', result: 'success', finalState: 'active', details: { id, version: e.manifest.version, loadMs: e.loadMs, signedBy: e.signedBy } });
    this.bus.publish('modules.changed', { id, status: e.status });
  }

  async deactivate(id, reason = 'desactivado') {
    const e = this.modules.get(id);
    if (!e?.worker) { if (e && e.status !== 'invalid' && e.status !== 'missing') e.status = 'inactive'; return; }
    const worker = e.worker;
    e.stopping = true;
    e.status = 'stopping';
    await new Promise((resolve) => {
      const timer = setTimeout(done, 2000);
      function done() { clearTimeout(timer); resolve(); }
      worker.once('exit', done);
      worker.on('message', (m) => { if (m.type === 'stopped') done(); });
      try { worker.postMessage({ type: 'shutdown' }); } catch { done(); }
    });
    await worker.terminate().catch(() => {});
    e.worker = null;
    this.rejectCalls(e, `módulo detenido: ${reason}`);
    e.status = 'inactive';
    e.startedAt = null;
    this.audit.record({ event: 'module.deactivated', source: 'core:modules', action: 'deactivate', result: 'success', finalState: 'inactive', details: { id, reason } });
    this.bus.publish('modules.changed', { id, status: e.status });
  }

  // Actualización individual en caliente: relee manifiesto y código, verifica y reinicia solo este módulo.
  async reload(id, actor = 'system') {
    const e = this.get(id);
    const res = loadManifest(e.dir);
    if (!res.ok) throw badRequest(`Manifiesto inválido: ${res.errors.join('; ')}`);
    if (res.manifest.id !== id) throw badRequest('El ID del módulo no puede cambiar en una actualización');
    const from = e.manifest.version;
    const wasActive = e.status === 'active' || (e.status === 'failed' && e.enabled);
    if (e.worker) await this.deactivate(id, 'actualización');
    e.manifest = res.manifest;
    e.diskVersion = res.manifest.version;
    e.diskError = null;
    e.restarts = [];
    this.db.prepare('UPDATE modules SET name = ?, version = ?, updated_at = ? WHERE id = ?').run(res.manifest.name, res.manifest.version, nowIso(), id);
    let error = null;
    if (wasActive) {
      const problems = this.checkDependencies(e);
      if (problems.length) error = `Dependencias no satisfechas: ${problems.join('; ')}`;
      else await this.activate(id).catch((err) => { error = err.message; });
    }
    this.audit.record({ event: 'module.updated', source: 'core:modules', action: 'reload', actor, result: error ? 'failure' : 'success', severity: error ? 'error' : 'info', finalState: e.status, details: { id, from, to: res.manifest.version, error } });
    if (error) throw conflict(`Actualización aplicada pero el módulo no pudo iniciar: ${error}`);
    return this.view(e);
  }

  async uninstall(id, actor = 'system') {
    const e = this.modules.get(id);
    if (!e) throw notFound(`Módulo no encontrado: ${id}`);
    const dependents = [...this.modules.values()].filter((m) => m.id !== id && m.status !== 'invalid' && m.manifest?.dependencies?.[id]).map((m) => m.id);
    if (dependents.length) throw conflict(`Otros módulos dependen de ${id}: ${dependents.join(', ')}`, { dependents });
    await this.deactivate(id, 'eliminación');
    if (fs.existsSync(e.dir)) {
      fs.mkdirSync(this.trashDir, { recursive: true });
      fs.renameSync(e.dir, path.join(this.trashDir, `${path.basename(e.dir)}-${Date.now()}`));
    }
    this.db.prepare('DELETE FROM modules WHERE id = ?').run(id);
    this.db.prepare('DELETE FROM module_storage WHERE module_id = ?').run(id);
    this.modules.delete(id);
    this.audit.record({ event: 'module.uninstalled', source: 'core:modules', action: 'uninstall', actor, result: 'success', finalState: 'eliminado (copia en papelera)', details: { id } });
    this.bus.publish('modules.changed', { id, status: 'uninstalled' });
  }

  setConfig(id, config, actor) {
    const e = this.get(id);
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw badRequest('config debe ser un objeto');
    if (Buffer.byteLength(JSON.stringify(config)) > 64 * 1024) throw badRequest('config demasiado grande');
    e.dbConfig = config;
    this.db.prepare('UPDATE modules SET config = ?, updated_at = ? WHERE id = ?').run(toJson(config), nowIso(), id);
    this.audit.record({ event: 'module.config_changed', source: 'core:modules', action: 'set_config', actor, result: 'success', finalState: 'se aplica al recargar', details: { id, keys: Object.keys(config) } });
    return this.view(e);
  }

  persistError(id, error) {
    this.db.prepare('UPDATE modules SET last_error = ? WHERE id = ?').run(error, id);
  }

  // ---------- Fallos y supervisión (RT-023, RT-025) ----------

  onWorkerCrash(e, worker, reason) {
    if (e.worker !== worker) return;
    e.worker = null;
    e.status = 'failed';
    e.error = reason;
    e.failures++;
    worker.terminate().catch(() => {});
    this.rejectCalls(e, `el módulo falló: ${reason}`);
    this.persistError(e.id, reason);
    this.audit.record({ event: 'module.crashed', source: `module:${e.id}`, action: 'supervise', result: 'failure', severity: 'error', finalState: 'failed', details: { id: e.id, reason } });
    this.bus.publish('modules.changed', { id: e.id, status: 'failed' });
    if (!e.enabled) return;
    const now = Date.now();
    e.restarts = e.restarts.filter((t) => now - t < this.cfg.restartWindowMs);
    if (e.restarts.length >= this.cfg.maxRestarts) {
      this.audit.record({ event: 'module.restart_exhausted', source: 'core:modules', action: 'restart', result: 'failure', severity: 'error', finalState: 'failed (requiere intervención)', details: { id: e.id, restarts: e.restarts.length } });
      return;
    }
    e.restarts.push(now);
    const delay = 500 * e.restarts.length;
    setTimeout(() => {
      if (e.status !== 'failed' || !e.enabled || !this.modules.has(e.id)) return;
      this.activate(e.id)
        .then(() => this.audit.record({ event: 'module.restarted', source: 'core:modules', action: 'restart', result: 'success', finalState: 'active', details: { id: e.id, attempt: e.restarts.length } }))
        .catch(() => {});
    }, delay).unref();
  }

  health() {
    const now = Date.now();
    for (const e of this.modules.values()) {
      if (e.status !== 'active' || !e.worker) continue;
      if (now - e.lastPong > this.sup.failureThresholdMs) {
        this.audit.record({ event: 'module.unresponsive', source: `module:${e.id}`, action: 'supervise', result: 'failure', severity: 'error', finalState: 'reiniciando', details: { id: e.id, silenceMs: now - e.lastPong } });
        this.onWorkerCrash(e, e.worker, `sin respuesta durante ${now - e.lastPong} ms`);
        continue;
      }
      try { e.worker.postMessage({ type: 'ping', at: now }); } catch {}
    }
  }

  rejectCalls(e, reason) {
    for (const [, c] of e.calls) { clearTimeout(c.timer); c.reject(unavailable(reason)); }
    e.calls.clear();
  }

  // ---------- Invocación ----------

  describeAction(id, action) {
    const e = this.get(id);
    const def = e.manifest.actions[action];
    if (!def) throw notFound(`El módulo ${id} no tiene la acción "${action}". Disponibles: ${Object.keys(e.manifest.actions).join(', ')}`);
    return def;
  }

  validateParams(id, action, params) {
    const def = this.describeAction(id, action);
    const schema = def.params ?? { type: 'object' };
    const p = applyDefaults(schema, params ?? {});
    const errors = validate({ type: 'object', ...schema }, p, '$.params');
    if (errors.length) throw badRequest(`Parámetros inválidos para ${id}.${action}`, { errors });
    return p;
  }

  invoke(id, action, params, { caller = null, taskId = null, timeoutMs } = {}) {
    const e = this.get(id);
    if (e.status !== 'active' || !e.worker) return Promise.reject(unavailable(`El módulo ${id} no está activo (estado: ${e.status})`));
    this.describeAction(id, action);
    const callId = ++e.callSeq;
    const limit = timeoutMs ?? e.manifest.resources?.timeoutMs ?? this.cfg.invokeTimeoutMs;
    e.invocations++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        e.calls.delete(callId);
        reject(new CccError(504, 'TIMEOUT', `La acción ${id}.${action} excedió ${limit} ms`));
      }, limit);
      e.calls.set(callId, { resolve, reject, timer });
      e.worker.postMessage({ type: 'invoke', callId, action, params, caller, taskId });
    });
  }

  onWorkerMessage(e, worker, m) {
    if (e.worker !== worker) return;
    switch (m.type) {
      case 'result': {
        const c = e.calls.get(m.callId);
        if (!c) return;
        e.calls.delete(m.callId);
        clearTimeout(c.timer);
        m.ok ? c.resolve(m.result) : c.reject(new CccError(422, 'MODULE_ERROR', m.error));
        break;
      }
      case 'pong': e.lastPong = Date.now(); break;
      case 'log': this.rootLogger.child({ component: `module:${e.id}` }).log(['debug', 'info', 'warn', 'error'].includes(m.level) ? m.level : 'info', m.msg.slice(0, 2000), m.data ? { data: m.data } : undefined); break;
      case 'emit':
        if (!e.manifest.permissions?.includes('events.publish')) return;
        this.bus.publish('module.event', { module: e.id, event: m.event.slice(0, 100), data: m.data });
        break;
      case 'audit': {
        if (!e.manifest.permissions?.includes('audit.write')) return;
        const a = m.entry ?? {};
        this.audit.record({ event: `module.${e.id}.${String(a.event ?? 'event').slice(0, 60)}`, source: `module:${e.id}`, action: String(a.action ?? 'action').slice(0, 100), result: String(a.result ?? 'success').slice(0, 40), finalState: a.finalState ?? null, severity: a.severity === 'warning' ? 'warning' : 'info', details: a.details ?? null });
        break;
      }
      case 'storage': this.handleStorage(e, worker, m); break;
    }
  }

  handleStorage(e, worker, m) {
    const reply = (ok, value, error) => worker.postMessage({ type: 'response', reqId: m.reqId, ok, value, error });
    try {
      if (!e.manifest.permissions?.includes('storage')) throw new Error('permiso storage no declarado');
      const key = String(m.key ?? '');
      if (m.op !== 'keys' && (!key || key.length > 200)) throw new Error('clave inválida');
      if (m.op === 'get') {
        const r = this.db.prepare('SELECT value FROM module_storage WHERE module_id = ? AND key = ?').get(e.id, key);
        return reply(true, r ? fromJson(r.value) : null);
      }
      if (m.op === 'set') {
        const json = toJson(m.value);
        if (json && json.length > MAX_STORAGE_VALUE) throw new Error('valor demasiado grande');
        const count = this.db.prepare('SELECT COUNT(*) AS n FROM module_storage WHERE module_id = ?').get(e.id).n;
        const exists = this.db.prepare('SELECT 1 FROM module_storage WHERE module_id = ? AND key = ?').get(e.id, key);
        if (!exists && count >= MAX_STORAGE_KEYS) throw new Error('cuota de claves agotada');
        this.db.prepare('INSERT INTO module_storage (module_id, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(module_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').run(e.id, key, json, nowIso());
        return reply(true, true);
      }
      if (m.op === 'delete') { this.db.prepare('DELETE FROM module_storage WHERE module_id = ? AND key = ?').run(e.id, key); return reply(true, true); }
      if (m.op === 'keys') return reply(true, this.db.prepare('SELECT key FROM module_storage WHERE module_id = ? ORDER BY key').all(e.id).map((r) => r.key));
      throw new Error('operación desconocida');
    } catch (err) { reply(false, null, err.message); }
  }

  // ---------- Vistas ----------

  view(e) {
    return {
      id: e.id, name: e.manifest?.name ?? null, version: e.manifest?.version ?? null, description: e.manifest?.description ?? null,
      status: e.status, enabled: e.enabled, error: e.error, loadMs: e.loadMs, startedAt: e.startedAt,
      dependencies: e.manifest?.dependencies ?? {}, permissions: e.manifest?.permissions ?? [], aliases: e.manifest?.aliases ?? [],
      actions: Object.keys(e.manifest?.actions ?? {}), invocations: e.invocations, failures: e.failures, signedBy: e.signedBy,
      updateAvailable: !!(e.diskVersion && e.manifest && e.diskVersion !== e.manifest.version), diskError: e.diskError,
    };
  }

  list() { return [...this.modules.values()].map((e) => this.view(e)).sort((a, b) => a.id.localeCompare(b.id)); }

  catalog() {
    return [...this.modules.values()].filter((e) => e.status === 'active').map((e) => ({
      id: e.id, name: e.manifest.name, description: e.manifest.description ?? '', aliases: e.manifest.aliases ?? [],
      actions: Object.entries(e.manifest.actions).map(([name, a]) => ({ name, description: a.description ?? '', params: a.params ?? { type: 'object' }, intents: a.intents ?? [], permission: a.permission ?? 'modules.invoke', contextParam: a.contextParam ?? null })),
    }));
  }

  async stop() {
    this.watcher?.close();
    await Promise.allSettled([...this.modules.keys()].map((id) => this.deactivate(id, 'apagado del núcleo')));
  }
}
