// RT-027 / RS-018 / RA-001 / RE-001 — Modelo de Emisor Único.
//
// Cuando hay un Emisor Principal designado (la tablet del propietario con Claude), solo él puede iniciar
// órdenes, automatizaciones y operaciones administrativas. El resto de dispositivos son receptores
// operativos: consultan, ejecutan tareas y reportan, pero no emiten. La consola web queda como consola de
// supervisión y de emergencia (revocar, desconectar, reasignar el emisor, desbloquear) para la recuperación
// ante incidentes (RS-015), p. ej. si se pierde la tablet.
//
// Sin Emisor Principal designado, se aplica solo el control por roles (modo de puesta en marcha).

// Permisos que representan "emitir" (iniciar acciones o administrar).
export const EMITTER_PERMISSIONS = new Set([
  'tasks.submit', 'intents.submit', 'modules.invoke', 'modules.manage',
  'devices.enroll', 'devices.manage', 'users.manage', 'security.manage', 'backups.manage',
]);

// Operaciones que siguen disponibles en la consola (usuarios con el permiso correspondiente) aun con
// Emisor Principal: consultas y acciones de emergencia/recuperación.
export const CONSOLE_ALLOWED = new Set([
  'users.list', 'roles.list', 'sessions.list', 'backups.list',
  'devices.revoke', 'devices.disconnect', 'devices.primary.set', 'devices.primary.clear',
  'sessions.revoke', 'security.unblock_ip', 'users.unlock',
]);

export class EmitterPolicy {
  constructor(k) { this.k = k; }

  enabled() { return this.k.config.security.singleEmitter !== false; }

  primary() { return this.enabled() ? this.k.devices.primary() : null; }

  isPrimary(principal) { return principal?.type === 'device' && principal.primary === true; }

  // Devuelve el motivo del bloqueo o null si la operación está permitida.
  check(name, op, principal, params = {}) {
    if (!op.permission || !EMITTER_PERMISSIONS.has(op.permission)) return null;
    const p = this.primary();
    if (!p) return null;
    if (principal.type === 'device' && principal.deviceId === p.id) return null;
    if (principal.type === 'user' && CONSOLE_ALLOWED.has(name)) return null;
    // Emergencia: deshabilitar una cuenta comprometida (no cambiar roles ni rehabilitar).
    if (principal.type === 'user' && name === 'users.update' && params.disabled === true && params.role === undefined) return null;
    return `Modelo de emisor único: solo el Emisor Principal (${p.name}) puede iniciar esta operación`;
  }

  summary() {
    const p = this.primary();
    return {
      singleEmitter: this.enabled(),
      active: !!p,
      device: p ? { id: p.id, name: p.name, kind: p.kind, owner: p.owner, online: this.k.gateway?.isConnected(p.id) || !!this.k.mcpHttp?.isActive(p.id) } : null,
    };
  }
}
