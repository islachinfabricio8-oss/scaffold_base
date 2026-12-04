// Interfaz web de Control Center Core. Solo presenta información y envía órdenes al Hub;
// toda validación y autorización ocurre en el núcleo. Sin innerHTML con datos externos (anti-XSS).
const state = { token: sessionStorage.getItem('ccc.token'), tab: 'overview', me: null, busy: false, auditFilter: { severity: '', event: '' }, deviceFilter: 'all', conversation: null };
const $ = (s, el = document) => el.querySelector(s);

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return el;
}

const pill = (v) => h('span', { class: `pill s-${String(v ?? '').toLowerCase()}` }, v ?? '—');
const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString() : '—');
const fmtDur = (s) => (s == null ? '—' : s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`);
const can = (p) => state.me?.principal.permissions.includes(p);
// RT-027 / RS-018: con Emisor Principal activo, esta consola solo supervisa y atiende emergencias.
const CONSOLE_OK = new Set(['revoke', 'disconnect', 'primary', 'unlock', 'sessions']);
const locked = () => !!state.emitter?.active;
const canEmit = (p, what) => can(p) && (!locked() || CONSOLE_OK.has(what));

async function api(method, path, body) {
  const res = await fetch(path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${state.token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { showLogin(); throw new Error('Sesión expirada'); }
  if (!res.ok) throw new Error(data.error?.message + (data.error?.details?.errors ? '\n' + data.error.details.errors.join('\n') : ''));
  return data;
}

function flash(msg, kind = 'good') {
  const el = $('#flash');
  el.className = `flash ${kind}`;
  el.textContent = msg;
  clearTimeout(flash.t);
  flash.t = setTimeout(() => el.classList.add('hidden'), kind === 'bad' ? 9000 : 4000);
}

async function act(fn, ok) {
  try { const r = await fn(); if (ok) flash(typeof ok === 'function' ? ok(r) : ok); refresh(true); return r; }
  catch (err) { flash(err.message, 'bad'); }
}

function table(cols, rows, empty = 'Sin elementos') {
  if (!rows.length) return h('p', { class: 'muted' }, empty);
  return h('table', {}, h('thead', {}, h('tr', {}, cols.map((c) => h('th', {}, c[0])))), h('tbody', {}, rows.map((r) => h('tr', {}, cols.map((c) => h('td', { class: c[2] ?? '' }, c[1](r)))))));
}

const kpi = (label, value, sub) => h('div', { class: 'kpi' }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value), sub ? h('div', { class: 'sub' }, sub) : null);
const card = (title, ...body) => h('div', { class: 'card' }, h('h2', {}, title), ...body);
const kv = (pairs) => h('dl', { class: 'list-kv' }, pairs.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));

function emitterBanner() {
  if (!locked()) return null;
  return h('div', { class: 'flash warn' }, `Modo Emisor Principal: las órdenes y la administración solo se aceptan desde «${state.emitter.device.name}». Esta consola es de supervisión y emergencia (revocar, desconectar, reasignar el emisor).`);
}

async function setPrimary(r) {
  const password = prompt(`«${r.name}» será el ÚNICO dispositivo que podrá dar órdenes y administrar el sistema. Esta consola quedará en modo supervisión y emergencia.\n\nConfirme su contraseña:`);
  if (password) act(() => api('POST', `/api/devices/${r.id}/primary`, { password }), `«${r.name}» es ahora el Emisor Principal`);
}

// ---------------- Vistas ----------------

const views = {
  overview(s) {
    return [
      emitterBanner(s),
      h('div', { class: 'kpis' },
        kpi('Estado operativo', pill(s.overall), `arranque ${s.boot?.durationMs ?? '—'} ms`),
        kpi('Dispositivos conectados', s.communications.connected, `${s.devices?.disconnected ?? 0} desconectados · ${s.devices?.blocked ?? 0} bloqueados`),
        kpi('Módulos activos', `${s.modules.active}/${s.modules.installed}`, `${s.modules.failed} con fallo`),
        kpi('Seguridad', pill(s.security.status), `${s.security.pendingDevices} dispositivos pendientes`),
        kpi('Solicitudes/min', s.metrics.requestsPerMinute, `p95 ${s.metrics.latencyMs.p95 ?? '—'} ms`),
        kpi('Memoria', `${s.resources.rssMb} MB`, `límite ${s.resources.memoryLimitMb} MB`),
      ),
      h('div', { class: 'grid' },
        card('Estado de servicios', table([['Servicio', (r) => r.name], ['Estado', (r) => pill(r.status)], ['Detalle', (r) => r.detail]], s.services)),
        card('Estado de seguridad', kv([
          ['Estado', pill(s.security.status)], ['Transporte cifrado', s.security.tls ? 'sí' : 'NO (solo desarrollo)'],
          ['Dirección pública', s.security.publicUrl ?? 'no configurada (CCC_PUBLIC_URL)'], ['HTTPS obligatorio', s.security.httpsRequired ? 'sí' : 'no'],
          ['Credenciales por renovar', s.security.credentialsToRenew?.map((d) => d.name).join(', ') || 'ninguna'],
          ['Sesiones activas', s.security.activeSessions], ['Cuentas bloqueadas', s.security.lockedAccounts.map((a) => a.username).join(', ') || 'ninguna'],
          ['IPs bloqueadas', s.security.blockedIps.map((b) => b.ip).join(', ') || 'ninguna'],
          ['Eventos 24 h', `${s.security.events24h.security ?? 0} seguridad · ${s.security.events24h.critical ?? 0} críticos`],
        ])),
        card('Estado de comunicaciones', kv([
          ['Estado', pill(s.communications.status)], ['Conectados', s.communications.connected], ['Tasa de entrega', `${s.communications.deliveryRate}%`],
          ['Mensajes entrada/salida', `${s.communications.messagesIn} / ${s.communications.messagesOut}`], ['Tiempo activo del Hub', fmtDur(s.metrics.uptimeSeconds)],
        ])),
        card('Estado de módulos', table([['Módulo', (r) => r.name ?? r.id], ['Estado', (r) => pill(r.status)], ['Invocaciones', (r) => r.invocations ?? 0, 'num']], s.modules.list ?? [], 'Sin módulos instalados')),
        card('Estado de dispositivos', kv([
          ['Registrados', s.devices?.registered ?? 0], ['Conectados', s.devices?.connected ?? 0], ['Desconectados', s.devices?.disconnected ?? 0],
          ['Bloqueados', s.devices?.blocked ?? 0], ['Pendientes de aprobación', s.devices?.pending ?? 0],
          ['Por tipo', s.devices ? `${s.devices.byKind.agent} agentes · ${s.devices.byKind.client} clientes · ${s.devices.byKind.assistant} asistentes IA` : '—'],
        ])),
        card('Emisor Principal', kv([
          ['Modelo', s.emitter?.singleEmitter ? 'emisor único' : 'control por roles'],
          ['Emisor', s.emitter?.device ? s.emitter.device.name : 'sin designar (todas las cuentas operan según su rol)'],
          ['Conexión', s.emitter?.device ? (s.emitter.device.online ? pill('online') : h('span', { class: 'muted' }, 'offline')) : '—'],
        ])),
        card('Memoria operativa', kv([
          ['Conversaciones', `${s.memory?.conversations ?? 0} (${s.memory?.openConversations ?? 0} abiertas)`], ['Mensajes', s.memory?.messages ?? 0],
          ['Datos recordados', s.memory?.facts ?? 0], ['Notas', s.memory?.notes ?? 0],
        ])),
        card('Tareas (24 h)', kv(Object.entries(s.tasks).length ? Object.entries(s.tasks).map(([k, v]) => [k, v]) : [['—', 'sin tareas']])),
      ),
    ];
  },

  async connections(s) {
    const devices = can('devices.read') ? await api('GET', '/api/devices') : [];
    const connectors = can('devices.read') ? await api('GET', '/api/connectors') : [];
    const group = (d) => (d.status === 'revoked' ? 'blocked' : d.status === 'pending' ? 'pending' : d.connection.online ? 'connected' : 'disconnected');
    const labels = { connected: 'Conectado', disconnected: 'Desconectado', blocked: 'Bloqueado', pending: 'Pendiente' };
    const count = (g) => devices.filter((d) => group(d) === g).length;
    const shown = state.deviceFilter === 'all' ? devices : devices.filter((d) => group(d) === state.deviceFilter);
    const fbtn = (g, label) => h('button', { class: `small ${state.deviceFilter === g ? '' : 'ghost'}`, onclick: () => { state.deviceFilter = g; refresh(true); } }, label);
    return [
      h('div', { class: 'kpis' }, kpi('Conectados', count('connected')), kpi('Desconectados', count('disconnected')), kpi('Bloqueados', count('blocked')), kpi('Pendientes', count('pending'))),
      card('Dispositivos conectados', table([
        ['Dispositivo', (r) => r.name], ['Tipo', (r) => r.kind], ['Propietario', (r) => r.owner], ['Estado', (r) => pill(r.unresponsive ? 'sin respuesta' : r.status ?? 'conectado')],
        ['Tiempo de actividad', (r) => fmtDur(r.uptimeSeconds)], ['Último latido', (r) => `${Math.round(r.lastHeartbeatAgoMs / 1000)} s`], ['IP', (r) => r.ip, 'mono'],
        ['', (r) => canEmit('devices.manage', 'disconnect') ? h('button', { class: 'small danger', onclick: () => act(() => api('POST', `/api/devices/${r.deviceId}/disconnect`), 'Dispositivo desconectado') }, 'Desconectar') : ''],
      ], s.communications.devices, 'No hay dispositivos conectados')),
      h('div', { class: 'spacer' }),
      card('Dispositivos registrados',
        h('div', { class: 'actions mb' }, fbtn('all', 'Todos'), fbtn('connected', 'Conectados'), fbtn('disconnected', 'Desconectados'), fbtn('blocked', 'Bloqueados'), fbtn('pending', 'Pendientes')),
        table([
          ['ID', (r) => r.id, 'mono'], ['Nombre', (r) => h('span', {}, r.name, r.primary ? h('span', { class: 'pill s-primary' }, 'Emisor Principal') : null)], ['Tipo', (r) => r.kind], ['Propietario', (r) => r.owner], ['Estado', (r) => pill(labels[group(r)])],
          ['Sesiones', (r) => (r.connection.online ? `${r.connection.sessions ?? 1} · ${r.connection.transport === 'mcp-http' ? 'MCP HTTPS' : 'WebSocket'}` : '—')],
          ['Visto por última vez', (r) => fmtTime(r.lastSeenAt)],
        ], shown)),
      h('div', { class: 'spacer' }),
      card('Gestión de conectores (asistentes de IA)',
        h('p', { class: 'muted' }, s.security.publicUrl
          ? `Claude en la tablet: añada un conector personalizado con la URL ${s.security.publicUrl}/mcp/<credencial del dispositivo>`
          : 'Para conectar Claude en la tablet, publique el Hub con HTTPS y defina CCC_PUBLIC_URL (ver deploy/PUBLICACION.md).'),
        table([
        ['Conector', (r) => h('span', {}, r.name, r.primary ? h('span', { class: 'pill s-primary' }, 'Emisor Principal') : null)], ['Proveedor', (r) => r.provider ?? '—'], ['Protocolo', (r) => r.protocol ?? '—'], ['Sesiones', (r) => r.sessions, 'num'], ['Propietario', (r) => r.owner],
        ['Autorización', (r) => pill(r.status)], ['Conexión', (r) => (r.online ? pill('online') : h('span', { class: 'muted' }, 'offline'))], ['Tiempo activo', (r) => fmtDur(r.uptimeSeconds)],
      ], connectors, 'No hay asistentes registrados')),
    ];
  },

  async modules() {
    const mods = await api('GET', '/api/modules');
    const manage = canEmit('modules.manage');
    const btn = (label, fn, cls = 'small ghost') => h('button', { class: cls, onclick: fn }, label);
    return [
      h('div', { class: 'kpis' },
        kpi('Instalados', mods.filter((m) => !['invalid', 'missing'].includes(m.status)).length),
        kpi('Activos', mods.filter((m) => m.status === 'active').length),
        kpi('Inactivos', mods.filter((m) => m.status === 'inactive').length),
        kpi('Con fallo / inválidos', mods.filter((m) => ['failed', 'invalid', 'missing'].includes(m.status)).length)),
      card('Gestión de módulos',
        manage ? h('p', {}, btn('Reescanear directorio de módulos', () => act(() => api('POST', '/api/modules/rescan'), (r) => `Nuevos: ${r.added.length} · inválidos: ${r.invalid.length}`), '')) : null,
        table([
          ['Módulo', (r) => h('div', {}, h('strong', {}, r.name ?? r.id), h('div', { class: 'muted mono' }, `${r.id}@${r.version ?? '?'}`))],
          ['Estado', (r) => h('div', {}, pill(r.status), r.updateAvailable ? h('div', { class: 'muted' }, 'actualización disponible') : null)],
          ['Acciones', (r) => r.actions.join(', ')], ['Permisos', (r) => r.permissions.join(', ') || '—'],
          ['Carga', (r) => (r.loadMs != null ? `${r.loadMs} ms` : '—'), 'num'], ['Invocaciones', (r) => r.invocations, 'num'],
          ['Error', (r) => r.error ?? ''],
          ['', (r) => manage ? h('div', { class: 'actions' },
            r.status === 'active' ? btn('Desactivar', () => act(() => api('POST', `/api/modules/${r.id}/disable`), 'Módulo desactivado')) : r.status !== 'invalid' ? btn('Activar', () => act(() => api('POST', `/api/modules/${r.id}/enable`), 'Módulo activado')) : null,
            r.status !== 'invalid' ? btn('Actualizar', () => act(() => api('POST', `/api/modules/${r.id}/reload`), 'Módulo actualizado')) : null,
            r.status !== 'invalid' ? btn('Eliminar', () => confirm(`¿Eliminar el módulo ${r.id}?`) && act(() => api('DELETE', `/api/modules/${r.id}`), 'Módulo eliminado'), 'small danger') : null,
          ) : ''],
        ], mods)),
    ];
  },

  async events() {
    if (!can('audit.read')) return [card('Eventos', h('p', { class: 'muted' }, 'Su rol no permite consultar la auditoría.'))];
    const f = state.auditFilter;
    const qs = new URLSearchParams({ limit: 100, ...(f.severity && { severity: f.severity }), ...(f.event && { eventPrefix: f.event }) });
    const { items } = await api('GET', `/api/audit?${qs}`);
    const alerts = items.filter((e) => ['warning', 'error', 'security', 'critical'].includes(e.severity));
    return [
      h('div', { class: 'kpis' }, kpi('Eventos mostrados', items.length), kpi('Alertas / incidencias', alerts.length), kpi('Críticos', items.filter((e) => e.severity === 'critical').length)),
      card('Actividad reciente y alertas', table([
        ['Fecha y hora', (r) => fmtTime(r.ts)], ['Severidad', (r) => pill(r.severity)], ['Evento', (r) => r.event, 'mono'], ['Origen', (r) => r.source, 'mono'],
        ['Acción', (r) => r.action], ['Resultado', (r) => pill(r.result)], ['Estado final', (r) => r.finalState ?? ''], ['Usuario', (r) => r.user ?? ''], ['Dispositivo', (r) => r.device ?? '', 'mono'],
      ], items)),
    ];
  },

  async memory() {
    if (!can('memory.read')) return [card('Memoria', h('p', { class: 'muted' }, 'Su rol no permite consultar la memoria.'))];
    const m = await api('GET', '/api/memory?conversations=50&notes=20');
    const out = [
      h('p', { class: 'muted' }, 'Memoria operativa compartida: es independiente de cualquier IA. Lo que un asistente o dispositivo guarda aquí lo ven todos los dispositivos de este usuario.'),
      h('div', { class: 'grid' },
        card('Datos recordados', table([['Clave', (r) => r.key, 'mono'], ['Valor', (r) => (typeof r.value === 'string' ? r.value : JSON.stringify(r.value))], ['Desde', (r) => r.device ?? 'web'], ['Actualizado', (r) => fmtTime(r.updatedAt)],
          ['', (r) => can('memory.write') ? h('button', { class: 'small danger', onclick: () => act(() => api('DELETE', `/api/memory/facts/${encodeURIComponent(r.key)}`), 'Dato olvidado') }, 'Olvidar') : '']], m.facts, 'Sin datos recordados')),
        card('Notas de contexto', table([['Fecha', (r) => fmtTime(r.ts)], ['Nota', (r) => (typeof r.text === 'string' ? r.text : JSON.stringify(r.text))], ['Desde', (r) => r.device ?? 'web']], m.notes, 'Sin notas'))),
      h('div', { class: 'spacer' }),
      card('Conversaciones', table([
        ['Título', (r) => r.title ?? '(sin título)'], ['Estado', (r) => pill(r.status)], ['Mensajes', (r) => r.messageCount, 'num'],
        ['Dispositivos', (r) => r.devices?.join(', ') || '—'], ['Último mensaje', (r) => r.lastMessage?.preview ?? ''], ['Actualizada', (r) => fmtTime(r.updatedAt)],
        ['', (r) => h('button', { class: 'small ghost', onclick: () => { state.conversation = r.id; refresh(true); } }, 'Ver')],
      ], m.conversations, 'Sin conversaciones registradas')),
    ];
    if (state.conversation) {
      try {
        const c = await api('GET', `/api/memory/conversations/${encodeURIComponent(state.conversation)}?limit=200`);
        out.push(h('div', { class: 'spacer' }), card(`Conversación: ${c.title ?? c.id}`,
          h('div', { class: 'actions mb' }, h('button', { class: 'small ghost', onclick: () => { state.conversation = null; refresh(true); } }, 'Cerrar vista'),
            c.status === 'open' && can('memory.write') ? h('button', { class: 'small', onclick: () => act(() => api('POST', `/api/memory/conversations/${c.id}/close`), 'Conversación cerrada') }, 'Marcar como cerrada') : null),
          table([['Fecha', (r) => fmtTime(r.ts)], ['Rol', (r) => ({ user: 'usuario', assistant: 'asistente', system: 'sistema' })[r.role] ?? r.role], ['Dispositivo', (r) => r.device?.name ?? r.device?.id ?? 'web'], ['Mensaje', (r) => r.content]], c.messages, 'Sin mensajes')));
      } catch { state.conversation = null; }
    }
    return out;
  },

  async tasks() {
    const list = await api('GET', '/api/tasks?limit=50');
    return [card('Historial de tareas', table([
      ['Creada', (r) => fmtTime(r.createdAt)], ['Destino', (r) => `${r.target.type}:${r.target.id}`, 'mono'], ['Acción', (r) => r.action], ['Prioridad', (r) => r.priority],
      ['Estado', (r) => pill(r.status)], ['Resultado / error', (r) => r.error ?? h('details', {}, h('summary', {}, 'ver'), h('pre', {}, JSON.stringify(r.result, null, 2)))],
    ], list))];
  },

  async admin() {
    const out = [];
    if (can('users.manage')) {
      const users = await api('GET', '/api/users');
      out.push(card('Usuarios', table([
        ['Usuario', (r) => r.username], ['Rol', (r) => r.role], ['Estado', (r) => pill(r.disabled ? 'deshabilitado' : r.lockedUntil ? 'bloqueado' : 'activo')], ['MFA', (r) => (r.mfaEnabled ? 'sí' : 'no')],
        ['Último acceso', (r) => fmtTime(r.lastLoginAt)],
        ['', (r) => h('div', { class: 'actions' },
          r.lockedUntil ? h('button', { class: 'small', onclick: () => act(() => api('POST', `/api/users/${r.id}/unlock`), 'Usuario desbloqueado') }, 'Desbloquear') : null,
          canEmit('users.manage') ? h('button', { class: 'small ghost', onclick: () => act(() => api('PATCH', `/api/users/${r.id}`, { disabled: !r.disabled }), 'Usuario actualizado') }, r.disabled ? 'Habilitar' : 'Deshabilitar') : null)],
      ], users)));
    }
    if (can('devices.manage')) {
      const devices = await api('GET', '/api/devices');
      out.push(Object.assign(card('Dispositivos', table([
        ['ID', (r) => r.id, 'mono'], ['Nombre', (r) => h('span', {}, r.name, r.primary ? h('span', { class: 'pill s-primary' }, 'Emisor Principal') : null)], ['Tipo', (r) => r.kind], ['Propietario', (r) => r.owner], ['Estado', (r) => pill(r.status)],
        ['', (r) => h('div', { class: 'actions' },
          r.status === 'pending' && canEmit('devices.manage') ? h('button', { class: 'small', onclick: () => act(() => api('POST', `/api/devices/${r.id}/approve`), 'Dispositivo aprobado') }, 'Aprobar') : null,
          r.status === 'approved' && canEmit('devices.manage') ? h('button', { class: 'small ghost', onclick: () => act(() => api('POST', `/api/devices/${r.id}/rotate`), (x) => `Nueva credencial (se muestra una vez):\n${x.credential}`) }, 'Rotar credencial') : null,
          r.status === 'approved' && !r.primary && ['assistant', 'client'].includes(r.kind) ? h('button', { class: 'small ghost', onclick: () => setPrimary(r) }, 'Hacer Emisor Principal') : null,
          r.status !== 'revoked' ? h('button', { class: 'small danger', onclick: () => confirm(`¿Revocar ${r.name}?`) && act(() => api('POST', `/api/devices/${r.id}/revoke`), 'Dispositivo revocado') }, 'Revocar') : h('button', { class: 'small ghost', onclick: () => act(() => api('DELETE', `/api/devices/${r.id}`), 'Dispositivo eliminado') }, 'Eliminar'))],
      ], devices)), { className: 'card full' }));
    }
    if (can('security.manage')) {
      const sessions = await api('GET', '/api/sessions');
      out.push(card('Sesiones activas', table([
        ['Usuario', (r) => r.username], ['Inicio', (r) => fmtTime(r.created_at)], ['Última actividad', (r) => fmtTime(r.last_activity_at)], ['IP', (r) => r.ip, 'mono'],
        ['', (r) => h('button', { class: 'small danger', onclick: () => act(() => api('DELETE', `/api/sessions/${r.id}`), 'Sesión revocada') }, 'Revocar')],
      ], sessions)));
    }
    if (can('backups.manage')) {
      const b = await api('GET', '/api/backups');
      out.push(card('Respaldos', table([['Archivo', (r) => r.file, 'mono'], ['Tamaño', (r) => `${Math.round(r.size / 1024)} KB`, 'num'], ['Fecha', (r) => fmtTime(r.createdAt)]], b.items.slice(0, 10))));
    }
    if (state.emitter?.active && can('devices.manage')) {
      out.unshift(card('Emisor Principal', kv([['Dispositivo', state.emitter.device.name], ['Propietario', state.emitter.device.owner]]),
        h('button', { class: 'small danger', onclick: async () => {
          const password = prompt('Quitar el Emisor Principal devuelve el control a la consola. Confirme su contraseña:');
          if (password) act(() => api('POST', '/api/emitter/clear', { password }), 'Emisor Principal retirado');
        } }, 'Quitar Emisor Principal')));
    }
    return out.length ? [emitterBanner(), h('div', { class: 'grid wide' }, out)] : [card('Administración', h('p', { class: 'muted' }, 'Su rol no tiene permisos administrativos.'))];
  },
};

// Formularios estáticos (no se regeneran en cada actualización para no perder lo escrito).
const forms = {
  events() {
    const sev = h('select', { onchange: (e) => { state.auditFilter.severity = e.target.value; refresh(true); } },
      [['', 'Todas las severidades'], ['warning,error,security,critical', 'Alertas e incidencias'], ['security,critical', 'Seguridad'], ['error,critical', 'Errores'], ['info', 'Informativos']].map(([v, l]) => h('option', { value: v }, l)));
    const ev = h('input', { placeholder: 'Prefijo de evento (auth., device., module., task.…)', onchange: (e) => { state.auditFilter.event = e.target.value.trim(); refresh(true); } });
    return h('div', { class: 'card mb' }, h('div', { class: 'row' }, h('label', {}, 'Severidad', sev), h('label', {}, 'Evento', ev)));
  },
  tasks() {
    if (!canEmit('intents.submit')) return null;
    const f = h('form', { class: 'card mb' },
      h('h2', {}, 'Enviar intención'),
      h('div', { class: 'row' },
        h('label', {}, 'Acción', h('input', { name: 'accion', placeholder: 'buscar', required: true })),
        h('label', {}, 'Destino', h('input', { name: 'destino', placeholder: 'sistema_documental', required: true })),
        h('label', {}, 'Contexto', h('input', { name: 'contexto', placeholder: 'proyecto Alpha' })),
        h('label', {}, 'Prioridad', h('select', { name: 'prioridad' }, ['normal', 'baja', 'alta', 'critica'].map((p) => h('option', {}, p)))),
        h('button', { type: 'submit' }, 'Enviar')),
      h('pre', { class: 'hidden', id: 'intent-result' }));
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(f));
      const r = await act(() => api('POST', '/api/intents', { intent: { ...d, contexto: d.contexto || undefined }, wait: 10000 }));
      if (r) { const pre = $('#intent-result'); pre.classList.remove('hidden'); pre.textContent = JSON.stringify(r, null, 2); }
    });
    return f;
  },
  admin() {
    const blocks = [];
    if (canEmit('users.manage')) {
      const f = h('form', { class: 'card' }, h('h2', {}, 'Crear usuario'), h('div', { class: 'row' },
        h('label', {}, 'Usuario', h('input', { name: 'username', required: true })),
        h('label', {}, 'Contraseña (mín. 12)', h('input', { name: 'password', type: 'password', minlength: 12, required: true })),
        h('label', {}, 'Rol', h('select', { name: 'role' }, ['viewer', 'operator', 'admin'].map((r) => h('option', {}, r)))),
        h('button', { type: 'submit' }, 'Crear')));
      f.addEventListener('submit', async (e) => { e.preventDefault(); if (await act(() => api('POST', '/api/users', Object.fromEntries(new FormData(f))), 'Usuario creado')) f.reset(); });
      blocks.push(f);
    }
    if (canEmit('devices.enroll')) {
      const f = h('form', { class: 'card' }, h('h2', {}, 'Registrar dispositivo'), h('div', { class: 'row' },
        h('label', {}, 'Nombre', h('input', { name: 'name', required: true, placeholder: 'Claude Tablet' })),
        h('label', {}, 'Tipo', h('select', { name: 'kind' }, ['client', 'agent', 'assistant'].map((r) => h('option', {}, r)))),
        h('button', { type: 'submit' }, 'Registrar')));
      f.addEventListener('submit', async (e) => { e.preventDefault(); if (await act(() => api('POST', '/api/devices', Object.fromEntries(new FormData(f))), (r) => `Dispositivo ${r.device.id} pendiente de aprobación.\nCredencial (se muestra una sola vez):\n${r.credential}`)) f.reset(); });
      blocks.push(f);
    }
    if (canEmit('backups.manage')) blocks.push(h('div', { class: 'card' }, h('h2', {}, 'Respaldo manual'), h('button', { onclick: () => act(() => api('POST', '/api/backups'), (r) => `Respaldo creado: ${r.file}`) }, 'Crear respaldo ahora')));
    return blocks.length ? h('div', { class: 'grid' }, blocks) : null;
  },
};

// ---------------- Ciclo de vida ----------------

function showLogin() {
  state.token = null;
  sessionStorage.removeItem('ccc.token');
  $('#app').classList.add('hidden');
  $('#login').classList.remove('hidden');
}

async function showApp() {
  state.me = await api('GET', '/api/auth/me');
  $('#login').classList.add('hidden');
  $('#app').classList.remove('hidden');
  $('#whoami').textContent = `${state.me.principal.username} (${state.me.principal.role})`;
  selectTab(state.tab);
}

function selectTab(tab) {
  state.tab = tab;
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('[data-view]').forEach((v) => v.classList.toggle('hidden', v.dataset.view !== tab));
  const view = $(`[data-view="${tab}"]`);
  view.replaceChildren();
  const form = forms[tab]?.();
  if (form) view.append(form);
  view.append(h('div', { 'data-dyn': '' }));
  refresh(true);
}

async function refresh(force = false) {
  if (!state.token || (state.busy && !force)) return;
  state.busy = true;
  try {
    const s = await api('GET', '/api/status');
    const wasLocked = locked();
    state.emitter = s.emitter;
    if (wasLocked !== locked()) { state.busy = false; return selectTab(state.tab); }
    $('#overall').className = `pill s-${s.overall}`;
    $('#overall').textContent = s.overall.toUpperCase();
    $('#version').textContent = `v${s.version}`;
    $('#footer').textContent = `Actualización cada 1 s · último dato ${new Date(s.generatedAt).toLocaleTimeString()}`;
    const dyn = $(`[data-view="${state.tab}"] [data-dyn]`);
    if (dyn) {
      // No re-renderizar mientras el usuario tiene abierto un <details> en la vista.
      if (!dyn.querySelector('details[open]')) dyn.replaceChildren(...(await views[state.tab](s)));
    }
  } catch (err) {
    if (state.token) $('#footer').textContent = `Sin conexión con el Hub: ${err.message}`;
  } finally { state.busy = false; }
}

$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const d = Object.fromEntries(new FormData(e.target));
  $('#login-error').textContent = '';
  const res = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...d, totp: d.totp || undefined }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (data.error?.code === 'MFA_REQUIRED') { $('#totp-field').classList.remove('hidden'); $('#login-error').textContent = 'Introduzca su código MFA'; return; }
    $('#login-error').textContent = data.error?.message ?? 'Error de autenticación';
    return;
  }
  state.token = data.token;
  sessionStorage.setItem('ccc.token', data.token);
  e.target.reset();
  $('#totp-field').classList.add('hidden');
  showApp();
});

$('#logout').addEventListener('click', async () => { await api('POST', '/api/auth/logout').catch(() => {}); showLogin(); });
$('#tabs').addEventListener('click', (e) => { if (e.target.dataset.tab) selectTab(e.target.dataset.tab); });

if (state.token) showApp().catch(showLogin); else showLogin();
setInterval(() => refresh(), 1000); // RT-019
