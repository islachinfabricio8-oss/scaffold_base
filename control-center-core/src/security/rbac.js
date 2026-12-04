// RS-007 / RS-013: control de acceso basado en roles con mínimo privilegio.

export const PERMISSIONS = {
  'status.read': 'Consultar estado del sistema',
  'devices.read': 'Consultar dispositivos',
  'devices.enroll': 'Solicitar el registro de un dispositivo propio',
  'devices.manage': 'Aprobar, revocar y desconectar dispositivos',
  'modules.read': 'Consultar módulos',
  'modules.invoke': 'Invocar acciones de módulos',
  'modules.manage': 'Activar, desactivar, actualizar y eliminar módulos',
  'tasks.submit': 'Enviar tareas',
  'tasks.read': 'Consultar tareas',
  'intents.submit': 'Enviar intenciones (lenguaje natural estructurado)',
  'context.read': 'Leer contexto controlado para asistentes',
  'context.write': 'Registrar notas de contexto',
  'memory.read': 'Consultar la memoria operativa propia (conversaciones, datos recordados, notas)',
  'memory.write': 'Registrar en la memoria operativa propia',
  'audit.read': 'Consultar auditoría',
  'users.manage': 'Gestionar usuarios',
  'security.manage': 'Gestionar seguridad (bloqueos, sesiones)',
  'backups.manage': 'Gestionar respaldos',
  'settings.read': 'Consultar configuración',
  'delegated.execute': 'Recibir y completar tareas delegadas (asistentes como recurso asistido)',
  'agent.execute': 'Recibir y ejecutar tareas (agentes)',
  'agent.report': 'Reportar estado (agentes)',
};

export const ROLES = {
  admin: { description: 'Administración completa', permissions: ['*'] },
  operator: {
    description: 'Operación diaria: tareas, intenciones y consulta',
    permissions: ['status.read', 'devices.read', 'devices.enroll', 'modules.read', 'modules.invoke', 'tasks.submit', 'tasks.read', 'intents.submit', 'context.read', 'context.write', 'memory.read', 'memory.write', 'delegated.execute'],
  },
  viewer: {
    description: 'Solo lectura',
    permissions: ['status.read', 'devices.read', 'modules.read', 'tasks.read', 'context.read', 'memory.read'],
  },
};

// Lo que cada tipo de dispositivo puede llegar a hacer como máximo (se intersecta con el rol del propietario).
export const DEVICE_KINDS = {
  client: ['status.read', 'devices.read', 'modules.read', 'modules.invoke', 'tasks.submit', 'tasks.read', 'intents.submit', 'context.read', 'context.write', 'memory.read', 'memory.write', 'audit.read'],
  assistant: ['status.read', 'devices.read', 'modules.read', 'modules.invoke', 'tasks.submit', 'tasks.read', 'intents.submit', 'context.read', 'context.write', 'memory.read', 'memory.write', 'delegated.execute'],
  agent: ['agent.execute', 'agent.report'],
};

export function roleHas(role, perm) {
  const r = ROLES[role];
  if (!r) return false;
  return r.permissions.includes('*') || r.permissions.includes(perm);
}

export function rolePermissions(role) {
  const r = ROLES[role];
  if (!r) return [];
  return r.permissions.includes('*') ? Object.keys(PERMISSIONS) : [...r.permissions];
}

export function devicePermissions(kind, ownerRole) {
  const kindPerms = DEVICE_KINDS[kind] ?? [];
  // Los permisos de agente son propios del tipo de dispositivo; el resto se limita por el rol del propietario.
  return kindPerms.filter((p) => p.startsWith('agent.') || roleHas(ownerRole, p));
}

export const can = (permissions, perm) => !perm || permissions.includes(perm);
