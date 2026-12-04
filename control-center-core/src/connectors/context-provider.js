// Gestión de contexto controlado para asistentes inteligentes.
// Solo expone información que el principal tiene permiso de ver; nunca credenciales ni secretos.
import { can } from '../security/rbac.js';
import { nowIso } from '../core/ids.js';
import { badRequest } from '../core/errors.js';

export class ContextProvider {
  constructor({ db, supervisor, modules, tasks, audit, devices, gateway }) {
    Object.assign(this, { db, supervisor, modules, tasks, audit, devices, gateway });
  }

  get(principal, { tasks: taskLimit = 20, notes: noteLimit = 20 } = {}) {
    const p = principal.permissions;
    const ctx = { generatedAt: nowIso(), principal: { id: principal.id, username: principal.username, role: principal.role } };
    if (can(p, 'status.read')) ctx.system = this.supervisor.summary();
    if (can(p, 'modules.read')) ctx.modules = this.modules.catalog();
    if (can(p, 'devices.read')) {
      ctx.agents = this.devices.list().filter((d) => d.kind === 'agent' && d.status === 'approved')
        .map((d) => ({ id: d.id, name: d.name, online: this.gateway.isConnected(d.id), capabilities: d.capabilities }));
    }
    if (can(p, 'tasks.read')) {
      ctx.recentTasks = this.tasks.list({ limit: taskLimit }, principal).map((t) => ({
        id: t.id, target: t.target, action: t.action, status: t.status, createdAt: t.createdAt, error: t.error,
        result: t.result && JSON.stringify(t.result).length <= 2000 ? t.result : t.result ? '[resultado extenso omitido]' : null,
      }));
    }
    if (can(p, 'context.read')) ctx.notes = this.notes(principal, noteLimit);
    if (can(p, 'audit.read')) ctx.recentEvents = this.audit.query({ limit: 20, severity: 'warning,error,security,critical' }).items;
    return ctx;
  }

  // "Conversaciones recientes": el asistente registra resúmenes breves de la conversación.
  addNote(principal, text) {
    if (typeof text !== 'string' || !text.trim() || text.length > 4000) throw badRequest('La nota debe tener entre 1 y 4000 caracteres');
    const info = this.db.prepare('INSERT INTO context_notes (ts, user_id, device_id, text) VALUES (?, ?, ?, ?)').run(nowIso(), principal.userId ?? null, principal.deviceId ?? null, text.trim());
    this.db.prepare('DELETE FROM context_notes WHERE user_id = ? AND id NOT IN (SELECT id FROM context_notes WHERE user_id = ? ORDER BY id DESC LIMIT 500)').run(principal.userId, principal.userId);
    return { id: Number(info.lastInsertRowid) };
  }

  notes(principal, limit = 20) {
    return this.db.prepare('SELECT id, ts, device_id AS deviceId, text FROM context_notes WHERE user_id = ? ORDER BY id DESC LIMIT ?')
      .all(principal.userId, Math.min(limit, 100)).map((r) => ({ ...r }));
  }
}
