// Distribución y seguimiento de tareas: Cliente → Hub → (Módulo | Agente | Asistente delegado) → Hub → Cliente.
import { newId, nowIso } from '../core/ids.js';
import { badRequest, forbidden, notFound, conflict, unavailable } from '../core/errors.js';
import { can } from '../security/rbac.js';
import { validate } from '../core/schema.js';
import { toJson, fromJson, plain } from '../data/database.js';

export const PRIORITIES = ['baja', 'normal', 'alta', 'critica'];
const PRIORITY_ORDER = `CASE priority WHEN 'critica' THEN 0 WHEN 'alta' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END`;
const FINAL = new Set(['completed', 'failed', 'timeout', 'cancelled', 'expired']);

export class TaskService {
  constructor({ db, audit, bus, modules, devices, config, logger }) {
    Object.assign(this, { db, audit, bus, modules, devices });
    this.cfg = config;
    this.logger = logger.child({ component: 'tasks' });
    this.gateway = null; // se inyecta tras crear el gateway
    this.waiters = new Map(); // taskId -> Set<fn>
    this.stats = { submitted: 0, completed: 0, failed: 0 };
  }

  view(t) {
    if (!t) return null;
    return {
      id: t.id, target: { type: t.target_type, id: t.target_id }, action: t.action, params: fromJson(t.params, {}), priority: t.priority,
      status: t.status, result: fromJson(t.result), error: t.error, origin: { userId: t.origin_user_id, deviceId: t.origin_device_id },
      intent: fromJson(t.intent), attempts: t.attempts, createdAt: t.created_at, updatedAt: t.updated_at, finishedAt: t.finished_at,
    };
  }

  row(id) { return plain(this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id)); }

  get(id, principal) {
    const t = this.row(id);
    if (!t || !this.canSee(t, principal)) throw notFound('Tarea no encontrada');
    return this.view(t);
  }

  canSee(t, principal) {
    if (!principal || principal.role === 'admin') return true;
    return t.origin_user_id === principal.userId;
  }

  list({ status, limit = 50, targetId } = {}, principal) {
    const where = [];
    const args = [];
    if (status) { where.push('status = ?'); args.push(status); }
    if (targetId) { where.push('target_id = ?'); args.push(targetId); }
    if (principal && principal.role !== 'admin') { where.push('origin_user_id = ?'); args.push(principal.userId); }
    const lim = Math.min(Math.max(Number(limit) || 50, 1), 500);
    return this.db.prepare(`SELECT * FROM tasks ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC LIMIT ${lim}`).all(...args).map((t) => this.view(t));
  }

  submit({ target, action, params = {}, priority = 'normal', intent = null }, principal) {
    if (!can(principal.permissions, 'tasks.submit')) throw forbidden('Permiso tasks.submit requerido');
    if (!target || !['module', 'agent', 'assistant'].includes(target.type) || typeof target.id !== 'string') throw badRequest('target debe ser { type: "module" | "agent" | "assistant", id }');
    if (typeof action !== 'string' || !action || action.length > 100) throw badRequest('action inválida');
    if (!PRIORITIES.includes(priority)) throw badRequest(`prioridad inválida (${PRIORITIES.join(', ')})`);
    if (params === null || typeof params !== 'object' || Array.isArray(params)) throw badRequest('params debe ser un objeto');
    if (Buffer.byteLength(JSON.stringify(params)) > 256 * 1024) throw badRequest('params demasiado grande');

    let finalParams = params;
    if (target.type === 'module') {
      const def = this.modules.describeAction(target.id, action);
      const mod = this.modules.get(target.id);
      if (mod.status !== 'active') throw unavailable(`El módulo ${target.id} no está activo (estado: ${mod.status})`);
      const needed = def.permission ?? 'modules.invoke';
      if (!can(principal.permissions, needed)) throw forbidden(`Permiso ${needed} requerido para ${target.id}.${action}`);
      finalParams = this.modules.validateParams(target.id, action, params);
    } else if (target.type === 'assistant') {
      // Tarea delegada a un asistente (p. ej. Claude Desktop en la laptop, recurso asistido): queda en cola
      // hasta que el asistente la toma y reporta su resultado. El asistente no tiene autoridad de control.
      const d = this.resolveAssistant(target.id);
      if (d.id === principal.deviceId) throw badRequest('Un asistente no puede delegarse tareas a sí mismo');
      if (typeof params.instrucciones !== 'string' || !params.instrucciones.trim() || params.instrucciones.length > 20000) throw badRequest('params.instrucciones (texto, máx. 20000) es obligatorio para tareas delegadas');
      target = { type: 'assistant', id: d.id };
    } else {
      const d = this.devices.get(target.id);
      if (!d || d.kind !== 'agent') throw notFound(`Agente no encontrado: ${target.id}`);
      if (d.status !== 'approved') throw conflict(`El agente ${target.id} no está autorizado (estado ${d.status})`);
      const caps = fromJson(d.capabilities, []);
      const cap = caps.find((c) => c.action === action);
      if (!cap) throw badRequest(`El agente no anuncia la acción "${action}". Disponibles: ${caps.map((c) => c.action).join(', ') || 'ninguna'}`);
      if (cap.params) {
        const errors = validate({ type: 'object', ...cap.params }, params, '$.params');
        if (errors.length) throw badRequest('Parámetros inválidos', { errors });
      }
    }

    const id = newId('tsk');
    const now = nowIso();
    this.db.prepare(`INSERT INTO tasks (id, target_type, target_id, action, params, priority, status, origin_user_id, origin_device_id, intent, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?)`)
      .run(id, target.type, target.id, action, toJson(finalParams), priority, principal.userId ?? null, principal.deviceId ?? null, toJson(intent), now, now);
    this.stats.submitted++;
    this.audit.record({ event: 'task.submitted', source: principal.id, action: `${target.type}:${target.id}.${action}`, principal, result: 'accepted', finalState: 'queued', details: { taskId: id, priority } });
    this.changed(id);
    if (target.type === 'module') setImmediate(() => this.runModuleTask(id, principal));
    else if (target.type === 'agent') this.dispatchToAgent(id);
    else this.bus.publish('task.delegated', { taskId: id, deviceId: target.id });
    return this.view(this.row(id));
  }

  resolveAssistant(ref) {
    const all = this.devices.list().filter((d) => d.kind === 'assistant');
    const d = all.find((x) => x.id === ref) ?? all.find((x) => x.name.toLowerCase() === String(ref).trim().toLowerCase());
    if (!d) throw notFound(`Asistente no encontrado: ${ref}. Disponibles: ${all.filter((x) => x.status === 'approved').map((x) => x.name).join(', ') || 'ninguno'}`);
    if (d.status !== 'approved') throw conflict(`El asistente ${d.name} no está autorizado (estado ${d.status})`);
    return d;
  }

  // ---- Lado del asistente delegado (recurso asistido) ----
  delegated(principal, { includeDone = false, limit = 20 } = {}) {
    if (principal.type !== 'device') throw forbidden('Solo dispositivos asistentes reciben tareas delegadas');
    const lim = Math.min(Math.max(Number(limit) || 20, 1), 100);
    return this.db.prepare(`SELECT * FROM tasks WHERE target_type = 'assistant' AND target_id = ? ${includeDone ? '' : "AND status IN ('queued', 'running')"} ORDER BY ${PRIORITY_ORDER}, created_at LIMIT ${lim}`)
      .all(principal.deviceId).map((t) => this.view(t));
  }

  ownDelegated(id, principal) {
    const t = this.row(id);
    if (!t || t.target_type !== 'assistant' || t.target_id !== principal.deviceId) throw notFound('Tarea delegada no encontrada');
    return t;
  }

  claim(id, principal) {
    const t = this.ownDelegated(id, principal);
    if (t.status !== 'queued') throw conflict(`La tarea no está en cola (${t.status})`);
    this.update(id, { status: 'running', attempts: t.attempts + 1 });
    this.audit.record({ event: 'task.claimed', source: principal.id, action: t.action, principal, result: 'success', finalState: 'running', details: { taskId: id } });
    return this.view(this.row(id));
  }

  report(id, principal, { ok = true, result = null, error = null } = {}) {
    const t = this.ownDelegated(id, principal);
    if (FINAL.has(t.status)) throw conflict(`La tarea ya finalizó (${t.status})`);
    this.complete(id, ok !== false, result, ok === false ? String(error ?? 'sin detalle').slice(0, 2000) : null);
    return this.view(this.row(id));
  }

  async runModuleTask(id, principal) {
    const t = this.row(id);
    this.update(id, { status: 'running', attempts: t.attempts + 1 });
    try {
      const result = await this.modules.invoke(t.target_id, t.action, fromJson(t.params, {}), {
        taskId: id, caller: { id: principal.id, username: principal.username, role: principal.role }, timeoutMs: this.cfg.tasks.timeoutMs,
      });
      this.complete(id, true, result);
    } catch (err) {
      this.complete(id, false, null, err.message, err.code === 'TIMEOUT' ? 'timeout' : 'failed');
    }
  }

  dispatchToAgent(id) {
    const t = this.row(id);
    if (!t || t.status !== 'queued') return false;
    if (!this.gateway?.isConnected(t.target_id)) return false;
    const sent = this.gateway.send(t.target_id, 'task.dispatch', { taskId: t.id, action: t.action, params: fromJson(t.params, {}), priority: t.priority }, {
      reliable: true,
      onAck: () => { const cur = this.row(id); if (cur?.status === 'dispatched') this.update(id, { status: 'running' }); },
      onFail: () => { const cur = this.row(id); if (cur && !FINAL.has(cur.status)) this.update(id, { status: 'queued' }); },
    });
    if (sent) this.update(id, { status: 'dispatched', attempts: t.attempts + 1 });
    return sent;
  }

  // Sincronización de estado al reconectar un agente: se entregan las tareas pendientes por prioridad.
  onAgentConnected(deviceId) {
    const rows = this.db.prepare(`SELECT id FROM tasks WHERE target_type = 'agent' AND target_id = ? AND status IN ('queued', 'dispatched', 'running') ORDER BY ${PRIORITY_ORDER}, created_at`).all(deviceId);
    for (const r of rows) {
      const t = this.row(r.id);
      if (t.status !== 'queued') this.update(r.id, { status: 'queued' });
      this.dispatchToAgent(r.id);
    }
  }

  handleAgentResult(principal, { taskId, ok, result, error }) {
    const t = this.row(taskId);
    // Zero Trust: un agente solo puede resolver tareas que se le asignaron.
    if (!t || t.target_type !== 'agent' || t.target_id !== principal.deviceId) {
      this.audit.record({ event: 'security.suspicious_activity', source: principal.id, action: 'foreign_task_result', principal, result: 'rejected', severity: 'security', finalState: 'ignorado', details: { taskId } });
      return false;
    }
    if (FINAL.has(t.status)) return true; // duplicado idempotente
    this.complete(taskId, !!ok, ok ? result ?? null : null, ok ? null : String(error ?? 'error desconocido'));
    return true;
  }

  handleAgentProgress(principal, { taskId, progress, message }) {
    const t = this.row(taskId);
    if (!t || t.target_id !== principal.deviceId || FINAL.has(t.status)) return;
    this.bus.publish('task.progress', { taskId, progress, message });
    this.notifyOrigin(t, { taskId, status: t.status, progress, message }, false);
  }

  complete(id, ok, result, error = null, failStatus = 'failed') {
    const status = ok ? 'completed' : failStatus;
    let json = toJson(result);
    if (json && json.length > 1024 * 1024) { json = toJson({ truncated: true, note: 'Resultado mayor a 1 MB descartado' }); }
    const now = nowIso();
    this.db.prepare('UPDATE tasks SET status = ?, result = ?, error = ?, updated_at = ?, finished_at = ? WHERE id = ?').run(status, json, error, now, now, id);
    ok ? this.stats.completed++ : this.stats.failed++;
    const t = this.row(id);
    const originUser = t.origin_user_id ? this.db.prepare('SELECT username FROM users WHERE id = ?').get(t.origin_user_id)?.username : null;
    this.audit.record({ event: ok ? 'task.completed' : 'task.failed', source: `${t.target_type}:${t.target_id}`, action: t.action, user: originUser, device: t.target_type === 'module' ? t.origin_device_id : t.target_id, result: ok ? 'success' : 'failure', severity: ok ? 'info' : 'warning', finalState: status, details: { taskId: id, error } });
    this.changed(id);
    this.notifyOrigin(t, this.view(t), true);
    for (const fn of this.waiters.get(id) ?? []) fn(this.view(t));
    this.waiters.delete(id);
  }

  notifyOrigin(t, payload, reliable) {
    if (t.origin_device_id && this.gateway?.isConnected(t.origin_device_id)) this.gateway.send(t.origin_device_id, 'task.update', payload, { reliable });
  }

  update(id, fields) {
    const sets = Object.keys(fields).map((k) => `${k} = ?`);
    this.db.prepare(`UPDATE tasks SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(fields), nowIso(), id);
    this.changed(id);
  }

  changed(id) { this.bus.publish('task.updated', { taskId: id }); }

  // Espera (acotada) a que la tarea finalice; útil para asistentes y CLI.
  wait(id, timeoutMs = 10000) {
    const t = this.row(id);
    if (!t) return Promise.reject(notFound('Tarea no encontrada'));
    if (FINAL.has(t.status)) return Promise.resolve(this.view(t));
    return new Promise((resolve) => {
      const done = (v) => { clearTimeout(timer); resolve(v); };
      const timer = setTimeout(() => { this.waiters.get(id)?.delete(done); resolve(this.view(this.row(id))); }, Math.min(timeoutMs, 60000));
      if (!this.waiters.has(id)) this.waiters.set(id, new Set());
      this.waiters.get(id).add(done);
    });
  }

  cancel(id, principal) {
    const t = this.row(id);
    if (!t || !this.canSee(t, principal)) throw notFound('Tarea no encontrada');
    if (FINAL.has(t.status)) throw conflict(`La tarea ya finalizó (${t.status})`);
    this.complete(id, false, null, `cancelada por ${principal.username}`, 'cancelled');
    return this.view(this.row(id));
  }

  sweep() {
    const now = Date.now();
    const runCut = new Date(now - this.cfg.tasks.timeoutMs).toISOString();
    for (const r of this.db.prepare("SELECT id FROM tasks WHERE status IN ('dispatched', 'running') AND target_type != 'assistant' AND updated_at < ?").all(runCut)) {
      this.complete(r.id, false, null, 'Tiempo de ejecución excedido', 'timeout');
    }
    const queueCut = new Date(now - this.cfg.comms.queuedTaskTtlMs).toISOString();
    for (const r of this.db.prepare("SELECT id FROM tasks WHERE status = 'queued' AND target_type != 'assistant' AND created_at < ?").all(queueCut)) {
      this.complete(r.id, false, null, 'El destino no estuvo disponible a tiempo', 'expired');
    }
    // Tareas delegadas a asistentes: dependen de que alguien abra el asistente; plazo más amplio.
    const delegCut = new Date(now - (this.cfg.tasks.delegatedTtlHours ?? 24) * 3600000).toISOString();
    for (const r of this.db.prepare("SELECT id FROM tasks WHERE target_type = 'assistant' AND status IN ('queued', 'running') AND created_at < ?").all(delegCut)) {
      this.complete(r.id, false, null, 'El asistente no completó la tarea delegada a tiempo', 'expired');
    }
  }

  purge() {
    const cut = new Date(Date.now() - this.cfg.tasks.retentionDays * 86400000).toISOString();
    return this.db.prepare('DELETE FROM tasks WHERE created_at < ?').run(cut).changes;
  }

  counts() {
    return this.db.prepare("SELECT status, COUNT(*) AS n FROM tasks WHERE created_at >= ? GROUP BY status").all(new Date(Date.now() - 86400000).toISOString())
      .reduce((a, r) => ({ ...a, [r.status]: r.n }), {});
  }
}
