// Gateway de comunicaciones en tiempo real. Toda comunicación pasa por el Hub:
// los dispositivos nunca se comunican entre sí directamente.
import { WebSocketServer } from 'ws';
import { createMessage, parseMessage, DedupeWindow, RELIABLE_TYPES } from './protocol.js';
import { clientIp, transportAllowed } from './http-server.js';
import { runOperation } from './operations.js';
import { can } from '../security/rbac.js';
import { CccError } from '../core/errors.js';

const TOPICS = { tasks: 'tasks.read', modules: 'modules.read', devices: 'devices.read', alerts: 'status.read' };

export class WsGateway {
  constructor(k, server) {
    this.k = k;
    this.cfg = k.config.comms;
    this.devs = new Map(); // deviceId -> Set<conn> (agentes: 1 sesión; asistentes/clientes: hasta maxSessionsPerDevice)
    this.sockets = new Set();
    this.wss = new WebSocketServer({
      server,
      path: '/ws',
      maxPayload: this.cfg.maxMessageBytes,
      verifyClient: (info, cb) => {
        const ip = clientIp(info.req, k.config.hub.trustProxy);
        if (!transportAllowed(info.req, k.config)) return cb(false, 426, 'Se requiere WSS (RS-019)');
        if (k.guard.isBlocked(ip)) return cb(false, 403, 'Origen bloqueado');
        if (this.sockets.size >= this.cfg.maxConnections) return cb(false, 503, 'Capacidad máxima de conexiones');
        cb(true);
      },
    });
    this.wss.on('connection', (ws, req) => this.onConnection(ws, req));
    this.unsubs = [
      k.bus.subscribe('device.revoked', ({ data }) => this.disconnect(data.deviceId, data.reason, 'system')),
      // Cambio de rol o deshabilitación del propietario: se fuerza una nueva autenticación con los permisos vigentes.
      k.bus.subscribe('user.privileges_changed', ({ data }) => this.reauthenticateOwner(data.userId)),
      // RS-018: al cambiar el Emisor Principal cambian los permisos de todos los dispositivos emisores.
      k.bus.subscribe('device.primary_changed', () => this.reauthenticateAll((c) => c.principal.deviceKind !== 'agent')),
      k.bus.subscribe('modules.changed', ({ data }) => this.broadcast('modules', 'modules.changed', data)),
      k.bus.subscribe('security.alert', ({ data }) => this.broadcast('alerts', 'security.alert', { kind: data.kind })),
      k.bus.subscribe('device.connected', ({ data }) => this.broadcast('devices', 'device.connected', data)),
      k.bus.subscribe('device.disconnected', ({ data }) => this.broadcast('devices', 'device.disconnected', data)),
    ];
    this.pingTimer = setInterval(() => this.tcpPing(), 15000);
  }

  onConnection(ws, req) {
    const conn = {
      ws, ip: clientIp(req, this.k.config.hub.trustProxy), authed: false, principal: null, connectedAt: Date.now(), lastHeartbeat: Date.now(),
      dedupe: new DedupeWindow(2000), pending: new Map(), state: {}, unresponsive: false, alive: true, subscriptions: new Set(), closed: false,
    };
    this.sockets.add(conn);
    conn.authTimer = setTimeout(() => this.closeConn(conn, 4401, 'Autenticación no recibida a tiempo'), this.cfg.authTimeoutMs);
    ws.on('message', (raw) => this.onMessage(conn, raw).catch((err) => this.k.logger.error(`ws: ${err.stack}`)));
    ws.on('close', (code) => this.onClose(conn, code));
    ws.on('pong', () => { conn.alive = true; });
    ws.on('error', () => {});
  }

  *allConns() { for (const set of this.devs.values()) yield* set; }

  // Sesión más reciente del dispositivo (destino de los envíos dirigidos).
  latest(deviceId) {
    const set = this.devs.get(deviceId);
    if (!set) return null;
    let last = null;
    for (const c of set) if (c.ws.readyState === 1) last = c;
    return last;
  }

  oldest(deviceId) { const set = this.devs.get(deviceId); return set ? set.values().next().value ?? null : null; }

  rawSend(conn, msg) {
    if (conn.ws.readyState !== 1) return false;
    conn.ws.send(JSON.stringify(msg));
    this.k.metrics.inc('msgOut');
    return true;
  }

  reply(conn, type, payload, ref) { return this.rawSend(conn, createMessage(type, payload, ref ? { ref } : {})); }

  closeConn(conn, code, reason) {
    if (conn.closed) return;
    try { conn.ws.close(code, reason.slice(0, 120)); } catch { conn.ws.terminate(); }
  }

  async onMessage(conn, raw) {
    const parsed = parseMessage(raw, this.cfg.maxMessageBytes);
    if (!parsed.ok) {
      this.k.metrics.inc('invalidMessages');
      this.reply(conn, 'error', { code: 'INVALID_MESSAGE', message: parsed.error }, parsed.id);
      if (!conn.authed) return this.closeConn(conn, 4400, 'Mensaje inválido');
      if (!this.k.guard.allow(`ws-invalid:${conn.principal.deviceId}`, this.k.config.security.suspicious.maxInvalidMessagesPerMinute, 'invalid_message_flood', conn.ip)) {
        this.closeConn(conn, 4400, 'Demasiados mensajes inválidos');
      }
      return;
    }
    const msg = parsed.msg;
    this.k.metrics.inc('msgIn');
    if (!conn.authed) {
      if (msg.type !== 'auth') return this.closeConn(conn, 4401, 'Se requiere autenticación');
      return this.handleAuth(conn, msg);
    }
    const pr = conn.principal;
    // Zero Trust: el estado del dispositivo se verifica en cada mensaje.
    if (!this.k.devices.isActive(pr.deviceId)) return this.closeConn(conn, 4403, 'Dispositivo no autorizado');

    if (msg.type === 'ack') return this.onAck(conn, msg.ref);
    const reliable = RELIABLE_TYPES.has(msg.type);
    if (conn.dedupe.seen(msg.id)) { if (reliable) this.reply(conn, 'ack', {}, msg.id); return; }
    if (reliable) this.reply(conn, 'ack', {}, msg.id);

    switch (msg.type) {
      case 'heartbeat':
        conn.lastHeartbeat = Date.now();
        if (conn.unresponsive) {
          conn.unresponsive = false;
          this.k.audit.record({ event: 'device.recovered', source: pr.id, action: 'heartbeat', principal: pr, result: 'success', finalState: 'conectado' });
        }
        if (msg.payload.metrics) conn.state.metrics = msg.payload.metrics;
        return this.reply(conn, 'heartbeat.ok', { serverTime: Date.now() }, msg.id);

      case 'state.report':
        conn.lastHeartbeat = Date.now();
        conn.state = { ...conn.state, ...msg.payload, reportedAt: Date.now() };
        if (msg.payload.capabilities) {
          if (pr.deviceKind !== 'agent') return this.reply(conn, 'error', { code: 'FORBIDDEN', message: 'Solo los agentes anuncian capacidades' }, msg.id);
          this.k.devices.setCapabilities(pr.deviceId, msg.payload.capabilities);
        }
        this.k.bus.publish('device.state', { deviceId: pr.deviceId, status: msg.payload.status });
        return;

      case 'rpc': {
        try {
          const data = await runOperation(this.k, msg.payload.method, msg.payload.params ?? {}, pr);
          this.reply(conn, 'rpc.result', { ok: true, data: data ?? null }, msg.id);
        } catch (err) {
          const e = err instanceof CccError ? { code: err.code, status: err.status, message: err.message, details: err.details } : { code: 'INTERNAL', status: 500, message: 'Error interno' };
          if (!(err instanceof CccError)) this.k.logger.error(`rpc ${msg.payload.method}: ${err.stack}`);
          this.reply(conn, 'rpc.result', { ok: false, error: e }, msg.id);
        }
        return;
      }

      case 'task.result':
        if (!can(pr.permissions, 'agent.execute')) return this.denied(conn, msg, 'agent.execute');
        this.k.tasks.handleAgentResult(pr, msg.payload);
        return;

      case 'task.progress':
        if (!can(pr.permissions, 'agent.execute')) return this.denied(conn, msg, 'agent.execute');
        this.k.tasks.handleAgentProgress(pr, msg.payload);
        return;

      case 'subscribe': {
        const accepted = msg.payload.topics.filter((t) => TOPICS[t] && can(pr.permissions, TOPICS[t]));
        accepted.forEach((t) => conn.subscriptions.add(t));
        return this.reply(conn, 'rpc.result', { ok: true, data: { subscribed: accepted } }, msg.id);
      }

      default:
        return this.reply(conn, 'error', { code: 'UNSUPPORTED', message: `Tipo no admitido desde dispositivos: ${msg.type}` }, msg.id);
    }
  }

  denied(conn, msg, perm) {
    this.k.audit.record({ event: 'security.access_denied', source: conn.principal.id, action: msg.type, principal: conn.principal, ip: conn.ip, result: 'denied', severity: 'security', finalState: 'rechazado', details: { required: perm } });
    this.reply(conn, 'error', { code: 'FORBIDDEN', message: `Permiso requerido: ${perm}` }, msg.id);
  }

  handleAuth(conn, msg) {
    const r = this.k.devices.authenticate(msg.payload.credential, conn.ip);
    if (!r.ok) {
      const pending = r.reason === 'dispositivo pendiente de aprobación';
      this.reply(conn, 'auth.error', { code: pending ? 'PENDING_APPROVAL' : 'AUTH_FAILED', message: pending ? 'Dispositivo pendiente de aprobación por un administrador' : 'Autenticación rechazada' }, msg.id);
      return setTimeout(() => this.closeConn(conn, pending ? 4402 : 4403, 'Autenticación rechazada'), 50);
    }
    clearTimeout(conn.authTimer);
    const { device, principal } = r;
    principal.ip = conn.ip;
    const set = this.devs.get(device.id) ?? new Set();
    // Agentes: una sola sesión (enrutamiento de tareas). Asistentes y clientes: varias sesiones simultáneas
    // (p. ej. el chat de Claude Desktop y Claude Code con la misma credencial); se descarta la más antigua al superar el límite.
    const max = device.kind === 'agent' ? 1 : Math.max(1, this.cfg.maxSessionsPerDevice ?? 5);
    for (const old of [...set].slice(0, Math.max(0, set.size - max + 1))) {
      old.replaced = true;
      set.delete(old);
      this.closeConn(old, 4409, 'Sesión reemplazada por una nueva conexión');
    }
    const firstSession = set.size === 0;
    conn.authed = true;
    conn.principal = principal;
    conn.lastHeartbeat = Date.now();
    set.add(conn);
    this.devs.set(device.id, set);
    this.reply(conn, 'auth.ok', {
      deviceId: device.id, name: device.name, kind: device.kind, permissions: principal.permissions,
      heartbeatIntervalMs: this.k.config.supervisor.heartbeatIntervalMs, serverTime: Date.now(),
    }, msg.id);
    this.k.audit.record({ event: 'device.connected', source: principal.id, action: 'connect', principal, ip: conn.ip, result: 'success', finalState: 'conectado', details: { kind: device.kind, sessions: set.size, agentVersion: msg.payload.agentVersion ?? null } });
    if (firstSession) this.k.bus.publish('device.connected', { deviceId: device.id, name: device.name, kind: device.kind });
    if (device.kind === 'agent') setImmediate(() => this.k.tasks.onAgentConnected(device.id));
  }

  onClose(conn, code) {
    conn.closed = true;
    clearTimeout(conn.authTimer);
    this.sockets.delete(conn);
    for (const [, p] of conn.pending) { clearTimeout(p.timer); p.onFail?.(); }
    conn.pending.clear();
    if (!conn.authed) return;
    const id = conn.principal.deviceId;
    const set = this.devs.get(id);
    set?.delete(conn);
    const last = !set || set.size === 0;
    if (set && last && this.devs.get(id) === set) this.devs.delete(id);
    this.k.devices.touch(id);
    const seconds = Math.round((Date.now() - conn.connectedAt) / 1000);
    this.k.audit.record({ event: 'device.disconnected', source: conn.principal.id, action: 'disconnect', principal: conn.principal, ip: conn.ip, result: 'success', finalState: conn.replaced ? 'reemplazada' : 'desconectado', details: { code, connectedSeconds: seconds } });
    if (last) this.k.bus.publish('device.disconnected', { deviceId: id, code });
  }

  // Entrega confiable: reintento con confirmación (ack) hasta maxRetries (RT-005).
  send(deviceId, type, payload, { reliable = false, onAck, onFail } = {}) {
    const conn = this.latest(deviceId);
    if (!conn || conn.ws.readyState !== 1) return false;
    const msg = createMessage(type, payload);
    if (!this.rawSend(conn, msg)) return false;
    if (reliable) {
      this.k.metrics.inc('reliableSent');
      const entry = { msg, attempts: 1, onAck, onFail };
      const arm = () => { entry.timer = setTimeout(() => this.retry(conn, entry), this.cfg.ackTimeoutMs); };
      entry.arm = arm;
      conn.pending.set(msg.id, entry);
      arm();
    }
    return true;
  }

  retry(conn, entry) {
    if (!conn.pending.has(entry.msg.id)) return;
    if (entry.attempts >= this.cfg.maxRetries || conn.closed) {
      conn.pending.delete(entry.msg.id);
      this.k.metrics.inc('reliableFailed');
      this.k.audit.record({ event: 'comms.delivery_failed', source: 'hub:ws', action: entry.msg.type, actor: conn.principal?.id ?? null, result: 'failure', severity: 'warning', finalState: 'no entregado', details: { messageId: entry.msg.id, attempts: entry.attempts } });
      entry.onFail?.();
      return;
    }
    entry.attempts++;
    this.rawSend(conn, entry.msg);
    entry.arm();
  }

  onAck(conn, ref) {
    const entry = conn.pending.get(ref);
    if (!entry) return;
    clearTimeout(entry.timer);
    conn.pending.delete(ref);
    this.k.metrics.inc('reliableAcked');
    entry.onAck?.();
  }

  broadcast(topic, event, data) {
    for (const conn of this.allConns()) if (conn.subscriptions.has(topic)) this.reply(conn, 'event', { topic, event, data });
  }

  // RS-012: desconexión remota autorizada.
  disconnect(deviceId, reason = 'desconexión remota', actor = 'system') {
    const conns = [...(this.devs.get(deviceId) ?? [])];
    if (!conns.length) return false;
    for (const conn of conns) this.reply(conn, 'session.end', { reason });
    if (actor !== 'system') this.k.audit.record({ event: 'device.disconnect_forced', source: 'hub:ws', action: 'disconnect', actor, device: deviceId, result: 'success', severity: 'security', finalState: 'desconectado', details: { deviceId, reason } });
    for (const conn of conns) this.closeConn(conn, 4001, reason);
    return true;
  }

  reauthenticateOwner(userId) {
    this.reauthenticateAll((c) => c.principal.userId === userId, 'Privilegios del propietario modificados: vuelva a autenticarse');
  }

  reauthenticateAll(filter = () => true, reason = 'Permisos modificados: vuelva a autenticarse') {
    for (const c of [...this.allConns()]) if (filter(c)) this.closeConn(c, 4010, reason);
  }

  reportedState(deviceId) {
    let state = null;
    for (const c of this.devs.get(deviceId) ?? []) if (c.state?.metrics || c.state?.status) state = c.state;
    return state;
  }

  isConnected(deviceId) { return !!this.latest(deviceId); }

  sessionCount(deviceId) { return this.devs.get(deviceId)?.size ?? 0; }

  connectionInfo(deviceId) {
    const c = this.oldest(deviceId);
    if (!c) {
      // Sesiones MCP por HTTPS (Claude en tablet/móvil/web, sin conexión persistente).
      const h = this.k.mcpHttp?.info(deviceId);
      return h ?? { online: false };
    }
    return {
      online: true, connectedAt: new Date(c.connectedAt).toISOString(), uptimeSeconds: Math.round((Date.now() - c.connectedAt) / 1000),
      lastHeartbeatAgoMs: Date.now() - Math.max(...[...this.devs.get(deviceId)].map((x) => x.lastHeartbeat)), unresponsive: [...this.devs.get(deviceId)].every((x) => x.unresponsive),
      ip: this.latest(deviceId)?.ip ?? c.ip, status: this.reportedState(deviceId)?.status ?? null, pendingMessages: c.pending.size, sessions: this.sessionCount(deviceId), transport: 'websocket',
    };
  }

  list() {
    const out = [];
    for (const [id, set] of this.devs) {
      const c = set.values().next().value;
      if (c) out.push({ deviceId: id, name: c.principal.deviceName, kind: c.principal.deviceKind, owner: c.principal.username, ...this.connectionInfo(id) });
    }
    for (const h of this.k.mcpHttp?.list() ?? []) if (!this.devs.has(h.deviceId)) out.push(h);
    return out;
  }

  // RT-025: un dispositivo sin latido durante failureThresholdMs (< 10 s) se marca como fallido.
  checkHeartbeats() {
    const now = Date.now();
    const threshold = this.k.config.supervisor.failureThresholdMs;
    for (const c of this.allConns()) {
      const silence = now - c.lastHeartbeat;
      if (silence > threshold && !c.unresponsive) {
        c.unresponsive = true;
        this.k.audit.record({ event: 'device.unresponsive', source: c.principal.id, action: 'supervise', principal: c.principal, result: 'failure', severity: 'warning', finalState: 'sin respuesta', details: { silenceMs: silence } });
        this.k.bus.publish('device.unresponsive', { deviceId: c.principal.deviceId });
      }
      if (silence > threshold * 3) c.ws.terminate();
    }
  }

  tcpPing() {
    for (const c of this.sockets) {
      if (!c.alive) { c.ws.terminate(); continue; }
      c.alive = false;
      try { c.ws.ping(); } catch {}
    }
  }

  async close() {
    clearInterval(this.pingTimer);
    this.unsubs.forEach((u) => u());
    for (const c of this.sockets) this.closeConn(c, 1001, 'Hub detenido');
    await new Promise((r) => this.wss.close(() => r()));
  }
}
