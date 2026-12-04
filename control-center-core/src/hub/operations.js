// Catálogo único de operaciones del Hub. REST (clientes/UI) y RPC por WebSocket (dispositivos/asistentes)
// invocan exactamente las mismas operaciones, con la misma validación de permisos (Zero Trust).
import { forbidden, badRequest } from '../core/errors.js';
import { can, ROLES, PERMISSIONS } from '../security/rbac.js';
import { INTENT_SCHEMA } from '../connectors/intent-translator.js';

const userOnly = (principal) => { if (principal.type !== 'user') throw forbidden('Operación reservada a usuarios autenticados'); };
const id = (p) => { if (typeof p.id !== 'string' || !p.id) throw badRequest('id requerido'); return p.id; };
const waitMs = (v) => Math.min(Math.max(Number(v) || 0, 0), 60000);

export function buildOperations(k) {
  const ops = {
    'auth.me': { permission: null, handler: (_p, pr) => ({ principal: { id: pr.id, type: pr.type, username: pr.username, role: pr.role, deviceId: pr.deviceId ?? null, permissions: pr.permissions }, user: pr.userId ? k.auth.publicUser(k.auth.getUser(pr.userId)) : null }) },

    'status.get': { permission: 'status.read', handler: () => k.supervisor.status() },

    'capabilities.list': {
      permission: 'modules.read',
      handler: () => ({
        modules: k.modules.catalog(),
        agents: k.devices.list().filter((d) => d.kind === 'agent' && d.status === 'approved').map((d) => ({ id: d.id, name: d.name, online: k.gateway.isConnected(d.id), capabilities: d.capabilities })),
        intentSchema: INTENT_SCHEMA,
        priorities: ['baja', 'normal', 'alta', 'critica'],
      }),
    },

    'context.get': { permission: 'context.read', handler: (p, pr) => k.context.get(pr, p) },
    'context.note': { permission: 'context.write', handler: (p, pr) => k.memory.addNote(pr, p.text) },

    // RT-026 / RS-017: memoria operativa centralizada, compartida entre todos los dispositivos del mismo usuario.
    // RT-030 / RE-002: el Hub es la fuente única de verdad; la memoria incluye también el estado operativo
    // (tareas activas, delegadas pendientes y resumen del ecosistema) para que ningún asistente dependa de su memoria interna.
    'memory.get': {
      permission: 'memory.read',
      handler: (p, pr) => {
        const snap = k.memory.snapshot(pr, p);
        if (can(pr.permissions, 'tasks.read')) {
          const active = ['queued', 'dispatched', 'running'].flatMap((status) => k.tasks.list({ status, limit: 20 }, pr));
          snap.tasks = { active, recent: k.tasks.list({ limit: 10 }, pr) };
        }
        if (pr.type === 'device' && can(pr.permissions, 'delegated.execute')) snap.delegatedToMe = k.tasks.delegated(pr);
        if (can(pr.permissions, 'status.read')) snap.system = k.supervisor.summary();
        snap.source = 'control-center-core';
        return snap;
      },
    },
    'memory.conversations.list': { permission: 'memory.read', handler: (p, pr) => k.memory.listConversations(pr, p) },
    'memory.conversations.start': { permission: 'memory.write', handler: (p, pr) => k.memory.startConversation(pr, p) },
    'memory.conversations.get': { permission: 'memory.read', handler: (p, pr) => k.memory.getConversation(pr, id(p), p) },
    'memory.conversations.append': { permission: 'memory.write', handler: (p, pr) => k.memory.appendMessage(pr, { conversationId: p.conversationId ?? p.id, role: p.role, content: p.content, taskId: p.taskId }) },
    'memory.conversations.close': { permission: 'memory.write', handler: (p, pr) => k.memory.closeConversation(pr, id(p)) },
    'memory.facts.list': { permission: 'memory.read', handler: (_p, pr) => k.memory.facts(pr) },
    'memory.facts.set': { permission: 'memory.write', handler: (p, pr) => k.memory.remember(pr, p.key, p.value) },
    'memory.facts.delete': { permission: 'memory.write', handler: (p, pr) => k.memory.forget(pr, p.key) },

    // Gestión de conectores: asistentes (de cualquier proveedor) registrados como dispositivos "assistant".
    'connectors.list': {
      permission: 'devices.read',
      handler: () => k.devices.list().filter((d) => d.kind === 'assistant').map((d) => {
        const c = k.gateway.connectionInfo(d.id);
        const reported = k.gateway.reportedState(d.id) ?? k.mcpHttp.reportedState(d.id);
        return { id: d.id, name: d.name, status: d.status, owner: d.owner, primary: d.primary, online: c.online, sessions: c.sessions ?? 0, transport: c.transport ?? null, uptimeSeconds: c.uptimeSeconds ?? null, connector: reported?.metrics?.connector ?? d.metadata?.connector ?? null, provider: reported?.metrics?.provider ?? d.metadata?.provider ?? null, protocol: reported?.metrics?.protocol ?? null, lastSeenAt: d.lastSeenAt };
      }),
    },

    'devices.list': { permission: 'devices.read', handler: () => k.devices.list().map((d) => ({ ...d, connection: k.gateway.connectionInfo(d.id) })) },
    'devices.enroll': { permission: 'devices.enroll', handler: (p, pr) => { userOnly(pr); return k.devices.enroll({ name: p.name, kind: p.kind, metadata: p.metadata }, pr); } },
    'devices.approve': { permission: 'devices.manage', handler: (p, pr) => k.devices.approve(id(p), pr.id) },
    'devices.revoke': { permission: 'devices.manage', handler: (p, pr) => k.devices.revoke(id(p), pr.id, p.reason) },
    'devices.rotate': { permission: 'devices.manage', handler: (p, pr) => k.devices.rotateCredential(id(p), pr.id) },
    'devices.delete': { permission: 'devices.manage', handler: (p, pr) => { k.devices.remove(id(p), pr.id); return { deleted: true }; } },
    // RT-027 / RS-018: designación del Emisor Principal. Desde la consola exige reconfirmar la contraseña.
    'devices.primary.get': { permission: 'devices.read', handler: () => k.emitter.summary() },
    'devices.primary.set': {
      permission: 'devices.manage',
      handler: async (p, pr) => {
        if (pr.type === 'user') await k.auth.confirmPassword(pr.userId, p.password);
        return k.devices.setPrimary(id(p), pr.id);
      },
    },
    'devices.primary.clear': {
      permission: 'devices.manage',
      handler: async (p, pr) => {
        if (pr.type === 'user') await k.auth.confirmPassword(pr.userId, p.password);
        return k.devices.clearPrimary(pr.id);
      },
    },
    'devices.disconnect': { permission: 'devices.manage', handler: (p, pr) => ({ disconnected: k.gateway.disconnect(id(p), `desconectado por ${pr.username}`, pr.id) }) },

    'modules.list': { permission: 'modules.read', handler: () => k.modules.list() },
    'modules.rescan': { permission: 'modules.manage', handler: () => k.modules.rescan() },
    'modules.enable': { permission: 'modules.manage', handler: (p, pr) => k.modules.enable(id(p), pr.id) },
    'modules.disable': { permission: 'modules.manage', handler: (p, pr) => k.modules.disable(id(p), pr.id, { cascade: !!p.cascade }) },
    'modules.reload': { permission: 'modules.manage', handler: (p, pr) => k.modules.reload(id(p), pr.id) },
    'modules.uninstall': { permission: 'modules.manage', handler: async (p, pr) => { await k.modules.uninstall(id(p), pr.id); return { uninstalled: true }; } },
    'modules.config': { permission: 'modules.manage', handler: (p, pr) => k.modules.setConfig(id(p), p.config, pr.id) },

    'tasks.submit': {
      permission: 'tasks.submit',
      handler: async (p, pr) => {
        const t = k.tasks.submit({ target: p.target, action: p.action, params: p.params ?? {}, priority: p.priority ?? 'normal' }, pr);
        return p.wait ? k.tasks.wait(t.id, waitMs(p.wait)) : t;
      },
    },
    'tasks.get': { permission: 'tasks.read', handler: async (p, pr) => { const t = k.tasks.get(id(p), pr); return p.wait ? k.tasks.wait(t.id, waitMs(p.wait)) : t; } },
    'tasks.list': { permission: 'tasks.read', handler: (p, pr) => k.tasks.list({ status: p.status, limit: p.limit, targetId: p.targetId }, pr) },
    // Tareas delegadas a asistentes (recurso asistido, sin autoridad de control).
    'tasks.delegated': { permission: 'delegated.execute', handler: (p, pr) => k.tasks.delegated(pr, { includeDone: !!p.includeDone, limit: p.limit }) },
    'tasks.claim': { permission: 'delegated.execute', handler: (p, pr) => k.tasks.claim(id(p), pr) },
    'tasks.report': { permission: 'delegated.execute', handler: (p, pr) => k.tasks.report(id(p), pr, { ok: p.ok, result: p.result, error: p.error }) },
    'tasks.cancel': { permission: 'tasks.submit', handler: (p, pr) => k.tasks.cancel(id(p), pr) },

    'intents.submit': {
      permission: 'intents.submit',
      handler: async (p, pr) => {
        const { intent, task } = k.intents.resolve(p.intent ?? p);
        k.audit.record({ event: 'intent.resolved', source: pr.id, action: `${intent.accion} → ${task.target.type}:${task.target.id}.${task.action}`, principal: pr, result: 'success', finalState: p.dryRun ? 'simulación' : 'tarea creada', details: { intent } });
        if (p.dryRun) return { intent, task, dryRun: true };
        const created = k.tasks.submit({ ...task, intent }, pr);
        const final = p.wait ? await k.tasks.wait(created.id, waitMs(p.wait)) : created;
        return { intent, task: final };
      },
    },

    'audit.query': { permission: 'audit.read', handler: (p) => k.audit.query(p) },

    'users.list': { permission: 'users.manage', handler: () => k.auth.listUsers() },
    'users.create': { permission: 'users.manage', handler: (p, pr) => k.auth.createUser({ username: p.username, password: p.password, role: p.role }, pr.id) },
    'users.update': { permission: 'users.manage', handler: (p, pr) => k.auth.updateUser(id(p), { role: p.role, disabled: p.disabled }, pr.id) },
    'users.unlock': { permission: 'users.manage', handler: (p, pr) => { k.auth.unlockUser(id(p), pr.id); return { unlocked: true }; } },
    'users.reset_password': { permission: 'users.manage', handler: async (p, pr) => { await k.auth.resetPassword(id(p), p.password, pr.id); return { reset: true }; } },
    'users.mfa_disable': { permission: 'users.manage', handler: (p, pr) => { k.auth.mfaDisable(id(p), pr.id); return { disabled: true }; } },
    'roles.list': { permission: 'users.manage', handler: () => ({ roles: ROLES, permissions: PERMISSIONS }) },

    'sessions.list': { permission: 'security.manage', handler: () => k.auth.activeSessions() },
    'sessions.revoke': { permission: 'security.manage', handler: (p, pr) => { k.auth.revokeSession(id(p), pr.id); return { revoked: true }; } },
    'security.unblock_ip': {
      permission: 'security.manage',
      handler: (p, pr) => {
        const ok = k.guard.unblock(String(p.ip ?? ''));
        k.audit.record({ event: 'security.ip_unblocked', source: 'core:guard', action: 'unblock_ip', actor: pr.id, result: ok ? 'success' : 'noop', severity: 'security', finalState: ok ? 'desbloqueada' : 'no estaba bloqueada', details: { ip: p.ip } });
        return { unblocked: ok };
      },
    },

    'backups.list': { permission: 'backups.manage', handler: () => ({ last: k.backups.lastBackup, items: k.backups.list() }) },
    'backups.create': { permission: 'backups.manage', handler: (_p, pr) => k.backups.create({ actor: pr.id, reason: 'manual' }) },

    'settings.get': {
      permission: 'settings.read',
      handler: () => {
        const c = structuredClone(k.config);
        return { env: c.env, hub: { ...c.hub, tls: { enabled: !!(c.hub.tls.certFile && c.hub.tls.keyFile) } }, security: c.security, audit: c.audit, backup: c.backup, modules: c.modules, supervisor: c.supervisor, comms: c.comms, tasks: c.tasks };
      },
    },
  };
  return ops;
}

export async function runOperation(k, name, params, principal) {
  const op = k.operations[name];
  if (!op) throw badRequest(`Operación desconocida: ${name}`);
  if (op.permission && !can(principal.permissions, op.permission)) {
    k.audit.record({ event: 'security.access_denied', source: principal.id, action: name, principal, result: 'denied', severity: 'security', finalState: 'rechazado', details: { required: op.permission } });
    throw forbidden(`Permiso requerido: ${op.permission}`);
  }
  const blocked = k.emitter?.check(name, op, principal, params ?? {});
  if (blocked) {
    k.audit.record({ event: 'security.emitter_denied', source: principal.id, action: name, principal, result: 'denied', severity: 'security', finalState: 'rechazado', details: { reason: 'emisor único' } });
    throw forbidden(blocked);
  }
  return op.handler(params ?? {}, principal);
}
