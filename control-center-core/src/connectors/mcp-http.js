// Claude Connector remoto: MCP sobre HTTPS ("Streamable HTTP", respuestas JSON) servido por el propio Hub.
//
// Permite conectar Claude en la tablet, el móvil o claude.ai, que no pueden ejecutar el conector local (stdio):
// se añade como "conector personalizado" con la URL  https://<hub>/mcp/<credencial del dispositivo>
// (o POST /mcp con "Authorization: Bearer <credencial>"). Las peticiones llegan desde la nube de Anthropic,
// por lo que el Hub debe ser accesible desde Internet con HTTPS.
//
// Zero Trust: cada petición vuelve a autenticar la credencial del dispositivo (estado, propietario, permisos);
// las operaciones pasan por el mismo catálogo y las mismas comprobaciones que REST y WebSocket.
import { randomUUID } from 'node:crypto';
import { createConnector } from '../../connectors/claude-connector/mcp-server.js';
import { runOperation } from '../hub/operations.js';

const PROVIDER_STATE = { status: 'disponible', metrics: { connector: 'claude-connector', provider: 'anthropic-claude', protocol: 'mcp-http' } };

export class McpHttpEndpoint {
  constructor(k) {
    this.k = k;
    this.sessions = new Map(); // sessionId -> { id, deviceId, principal, connector, createdAt, lastUsed, ip }
    this.idleMs = k.config.security.sessionIdleMinutes * 60000; // RT-012
    this.maxPerDevice = 20;
    this.timer = setInterval(() => this.sweep(), 60000);
    this.timer.unref?.();
    this.unsub = k.bus.subscribe('device.revoked', ({ data }) => this.dropDevice(data.deviceId, 'revocado'));
  }

  static credentialFrom(req, pathname) {
    const m = /^\/mcp\/([^/]+)$/.exec(pathname);
    if (m) return decodeURIComponent(m[1]);
    const h = String(req.headers.authorization ?? '');
    return h.startsWith('Bearer ') ? h.slice(7).trim() : null;
  }

  async handle(req, res, { ip, pathname, readBody, send }) {
    const origin = req.headers.origin;
    if (origin && new URL(origin).host !== req.headers.host) return send(res, 403, { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Origen no permitido' } });
    if (req.method === 'GET') return send(res, 405, { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Este servidor no ofrece flujo SSE; use POST' } }, { Allow: 'POST, DELETE' });

    const auth = this.k.devices.authenticate(McpHttpEndpoint.credentialFrom(req, pathname), ip);
    if (!auth.ok) return send(res, 401, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Credencial de dispositivo inválida, pendiente o revocada' } });
    const { principal, device } = auth;
    if (!['assistant', 'client'].includes(device.kind)) return send(res, 403, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Solo dispositivos assistant o client pueden usar el conector MCP' } });

    const sid = req.headers['mcp-session-id'];
    if (req.method === 'DELETE') {
      const s = sid && this.sessions.get(sid);
      if (s && s.deviceId === device.id) this.end(s, 'cerrada por el cliente');
      res.writeHead(204).end();
      return;
    }
    if (req.method !== 'POST') return send(res, 405, { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Método no permitido' } });

    const body = await readBody(req, { allowArray: true });
    const batch = Array.isArray(body) ? body : [body];
    const isInit = batch.some((m) => m?.method === 'initialize');
    let session = sid ? this.sessions.get(sid) : null;
    if (sid && (!session || session.deviceId !== device.id) && !isInit) {
      return send(res, 404, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Sesión MCP desconocida o expirada: reinicie la conexión' } });
    }
    if (!session || isInit) session = this.start(principal, ip);
    session.principal = principal; // permisos vigentes en cada petición
    session.lastUsed = Date.now();
    session.ip = ip;

    const out = [];
    for (const m of batch) {
      if (!m || typeof m !== 'object' || m.jsonrpc !== '2.0') { out.push({ jsonrpc: '2.0', id: m?.id ?? null, error: { code: -32600, message: 'Invalid Request' } }); continue; }
      if (m.id === undefined) continue; // notificaciones (notifications/initialized, cancelaciones)
      const r = await session.connector.handle(m);
      if (r) out.push(r);
    }
    const headers = { 'Mcp-Session-Id': session.id };
    if (!out.length) { res.writeHead(202, headers).end(); return; }
    return send(res, 200, Array.isArray(body) ? out : out[0], headers);
  }

  start(principal, ip) {
    const deviceId = principal.deviceId;
    const mine = [...this.sessions.values()].filter((s) => s.deviceId === deviceId).sort((a, b) => a.lastUsed - b.lastUsed);
    for (const s of mine.slice(0, Math.max(0, mine.length - this.maxPerDevice + 1))) this.end(s, 'límite de sesiones');
    const first = mine.length === 0 || !this.isActive(deviceId);
    const session = { id: randomUUID(), deviceId, principal, createdAt: Date.now(), lastUsed: Date.now(), ip };
    const k = this.k;
    const connection = {
      ready: true,
      async waitReady() {},
      rpc: (method, params) => runOperation(k, method, params ?? {}, session.principal),
      on() {}, reportState() {}, stop() {},
    };
    session.connector = createConnector({ connection });
    this.sessions.set(session.id, session);
    k.audit.record({ event: 'connector.session_started', source: principal.id, action: 'mcp-http', principal, ip, result: 'success', finalState: 'conectado', details: { transport: 'mcp-http', sessions: mine.length + 1 } });
    if (first) k.bus.publish('device.connected', { deviceId, name: principal.deviceName, kind: principal.deviceKind });
    return session;
  }

  end(s, reason) {
    if (!this.sessions.delete(s.id)) return;
    this.k.audit.record({ event: 'connector.session_ended', source: s.principal.id, action: 'mcp-http', principal: s.principal, ip: s.ip, result: 'success', finalState: reason, details: { transport: 'mcp-http', durationSeconds: Math.round((Date.now() - s.createdAt) / 1000) } });
    if (!this.isActive(s.deviceId)) this.k.bus.publish('device.disconnected', { deviceId: s.deviceId, code: 'mcp-http' });
  }

  dropDevice(deviceId, reason) { for (const s of [...this.sessions.values()]) if (s.deviceId === deviceId) this.end(s, reason); }

  sweep() {
    const cut = Date.now() - this.idleMs;
    for (const s of [...this.sessions.values()]) if (s.lastUsed < cut) this.end(s, 'expirada por inactividad');
  }

  active(deviceId) {
    const cut = Date.now() - this.idleMs;
    return [...this.sessions.values()].filter((s) => s.deviceId === deviceId && s.lastUsed >= cut);
  }

  isActive(deviceId) { return this.active(deviceId).length > 0; }

  reportedState(deviceId) { return this.isActive(deviceId) ? PROVIDER_STATE : null; }

  info(deviceId) {
    const list = this.active(deviceId);
    if (!list.length) return null;
    const first = Math.min(...list.map((s) => s.createdAt));
    const last = list.reduce((a, b) => (a.lastUsed > b.lastUsed ? a : b));
    return {
      online: true, connectedAt: new Date(first).toISOString(), uptimeSeconds: Math.round((Date.now() - first) / 1000), lastHeartbeatAgoMs: Date.now() - last.lastUsed,
      unresponsive: false, ip: last.ip, status: 'disponible', pendingMessages: 0, sessions: list.length, transport: 'mcp-http',
    };
  }

  list() {
    const ids = new Set([...this.sessions.values()].map((s) => s.deviceId));
    return [...ids].filter((id) => this.isActive(id)).map((id) => {
      const p = this.active(id)[0].principal;
      return { deviceId: id, name: p.deviceName, kind: p.deviceKind, owner: p.username, ...this.info(id) };
    });
  }

  close() { clearInterval(this.timer); this.unsub?.(); this.sessions.clear(); }
}
