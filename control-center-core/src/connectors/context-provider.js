// Gestión de contexto controlado para asistentes inteligentes.
// Solo expone información que el principal tiene permiso de ver; nunca credenciales ni secretos.
import { can } from '../security/rbac.js';
import { nowIso } from '../core/ids.js';

export class ContextProvider {
  constructor({ db, memory, supervisor, modules, tasks, audit, devices, gateway }) {
    Object.assign(this, { db, memory, supervisor, modules, tasks, audit, devices, gateway });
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
    if (can(p, 'context.read')) ctx.notes = this.memory.notes(principal, noteLimit);
    // RS-017: la memoria vive en el Hub; cualquier asistente del usuario retoma donde lo dejó otro.
    if (can(p, 'memory.read')) {
      ctx.memory = { facts: this.memory.facts(principal), conversations: this.memory.listConversations(principal, { limit: 10 }) };
    }
    if (can(p, 'audit.read')) ctx.recentEvents = this.audit.query({ limit: 20, severity: 'warning,error,security,critical' }).items;
    return ctx;
  }
}
