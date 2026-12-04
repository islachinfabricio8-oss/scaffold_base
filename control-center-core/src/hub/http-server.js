// Servidor HTTP(S) del Hub: API REST, interfaz web y punto de entrada WebSocket (/ws).
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { CccError, badRequest, notFound, unauthorized, forbidden, tooMany } from '../core/errors.js';
import { runOperation } from './operations.js';

// [método, ruta, operación | handler, extractor de parámetros]
const q = (req) => Object.fromEntries(req.url_.searchParams);
const b = (req) => req.body ?? {};
const pb = (req, params) => ({ ...(req.body ?? {}), ...params });
const pq = (req, params) => ({ ...q(req), ...params });

const ROUTES = [
  ['GET', '/api/auth/me', 'auth.me', () => ({})],
  ['GET', '/api/status', 'status.get', () => ({})],
  ['GET', '/api/capabilities', 'capabilities.list', () => ({})],
  ['GET', '/api/context', 'context.get', q],
  ['POST', '/api/context/notes', 'context.note', b],
  ['GET', '/api/memory', 'memory.get', q],
  ['GET', '/api/memory/conversations', 'memory.conversations.list', q],
  ['POST', '/api/memory/conversations', 'memory.conversations.start', b],
  ['GET', '/api/memory/conversations/:id', 'memory.conversations.get', pq],
  ['POST', '/api/memory/conversations/:id/messages', 'memory.conversations.append', pb],
  ['POST', '/api/memory/conversations/:id/close', 'memory.conversations.close', pb],
  ['GET', '/api/memory/facts', 'memory.facts.list', () => ({})],
  ['PUT', '/api/memory/facts/:key', 'memory.facts.set', (req, p) => ({ key: p.key, value: req.body.value })],
  ['DELETE', '/api/memory/facts/:key', 'memory.facts.delete', pb],
  ['GET', '/api/connectors', 'connectors.list', () => ({})],
  ['GET', '/api/devices', 'devices.list', () => ({})],
  ['POST', '/api/devices', 'devices.enroll', b],
  ['POST', '/api/devices/:id/approve', 'devices.approve', pb],
  ['POST', '/api/devices/:id/revoke', 'devices.revoke', pb],
  ['POST', '/api/devices/:id/rotate', 'devices.rotate', pb],
  ['POST', '/api/devices/:id/disconnect', 'devices.disconnect', pb],
  ['DELETE', '/api/devices/:id', 'devices.delete', pb],
  ['GET', '/api/modules', 'modules.list', () => ({})],
  ['POST', '/api/modules/rescan', 'modules.rescan', () => ({})],
  ['POST', '/api/modules/:id/enable', 'modules.enable', pb],
  ['POST', '/api/modules/:id/disable', 'modules.disable', pb],
  ['POST', '/api/modules/:id/reload', 'modules.reload', pb],
  ['PUT', '/api/modules/:id/config', 'modules.config', (req, p) => ({ id: p.id, config: req.body })],
  ['DELETE', '/api/modules/:id', 'modules.uninstall', pb],
  ['GET', '/api/tasks', 'tasks.list', q],
  ['POST', '/api/tasks', 'tasks.submit', b],
  ['GET', '/api/tasks/:id', 'tasks.get', pq],
  ['POST', '/api/tasks/:id/cancel', 'tasks.cancel', pb],
  ['POST', '/api/intents', 'intents.submit', b],
  ['GET', '/api/audit', 'audit.query', q],
  ['GET', '/api/users', 'users.list', () => ({})],
  ['POST', '/api/users', 'users.create', b],
  ['PATCH', '/api/users/:id', 'users.update', pb],
  ['POST', '/api/users/:id/unlock', 'users.unlock', pb],
  ['POST', '/api/users/:id/reset-password', 'users.reset_password', pb],
  ['POST', '/api/users/:id/mfa/disable', 'users.mfa_disable', pb],
  ['GET', '/api/roles', 'roles.list', () => ({})],
  ['GET', '/api/sessions', 'sessions.list', () => ({})],
  ['DELETE', '/api/sessions/:id', 'sessions.revoke', pb],
  ['POST', '/api/security/unblock-ip', 'security.unblock_ip', b],
  ['GET', '/api/backups', 'backups.list', () => ({})],
  ['POST', '/api/backups', 'backups.create', () => ({})],
  ['GET', '/api/settings', 'settings.get', () => ({})],
  ['GET', '/api/emitter', 'devices.primary.get', () => ({})],
  ['POST', '/api/devices/:id/primary', 'devices.primary.set', pb],
  ['POST', '/api/emitter/clear', 'devices.primary.clear', b],
].map(([method, pattern, op, params]) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, key) => { keys.push(key); return '([^/]+)'; }) + '$');
  return { method, re, keys, op, params };
});

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };

export function clientIp(req, trustProxy) {
  if (trustProxy) {
    if (req.headers['cf-connecting-ip']) return String(req.headers['cf-connecting-ip']).trim(); // Cloudflare Tunnel
    const fwd = req.headers['x-forwarded-for'];
    if (fwd) return String(fwd).split(',')[0].trim();
  }
  return req.socket.remoteAddress?.replace(/^::ffff:/, '') ?? 'desconocida';
}

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

// RS-019: ¿la petición llegó cifrada? TLS propio, o un terminador TLS de confianza (Caddy, Cloudflare Tunnel)
// que declara https. El acceso local directo (loopback, sin cabeceras de proxy) se admite para la consola local.
export function transportAllowed(req, config) {
  const required = config.hub.requireHttps ?? config.env === 'production';
  if (!required || req.socket.encrypted) return true;
  const proto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim().toLowerCase();
  if (config.hub.trustProxy && proto === 'https') return true;
  const direct = !req.headers['x-forwarded-for'] && !req.headers['x-forwarded-proto'] && !req.headers['cf-connecting-ip'] && !req.headers.forwarded;
  return direct && LOOPBACK.has(req.socket.remoteAddress?.replace(/^::ffff:/, ''));
}

export function createHttpServer(k) {
  const { config } = k;
  const tlsEnabled = !!(config.hub.tls.certFile && config.hub.tls.keyFile);

  async function readBody(req, { allowArray = false } = {}) {
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > config.hub.maxBodyBytes) throw new CccError(413, 'PAYLOAD_TOO_LARGE', 'Cuerpo demasiado grande');
      chunks.push(c);
    }
    if (!size) return {};
    if (!String(req.headers['content-type'] ?? '').includes('application/json')) throw new CccError(415, 'UNSUPPORTED_MEDIA', 'Se requiere application/json');
    try {
      const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (v === null || typeof v !== 'object' || (Array.isArray(v) && !allowArray)) throw new Error();
      return v;
    } catch { throw badRequest('JSON inválido'); }
  }

  function authenticate(req, ip) {
    const h = String(req.headers.authorization ?? '');
    const [scheme, value] = [h.slice(0, h.indexOf(' ')), h.slice(h.indexOf(' ') + 1).trim()];
    if (!h) return null;
    if (scheme === 'Bearer') {
      const pr = k.auth.authenticate(value, ip);
      if (!pr) k.guard.recordFailure(ip, 'token de sesión inválido o expirado');
      return pr;
    }
    if (scheme === 'Device') {
      const r = k.devices.authenticate(value, ip);
      return r.ok ? r.principal : null;
    }
    return null;
  }

  function send(res, status, body, headers = {}) {
    const json = JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(json), ...headers });
    res.end(json);
  }

  function serveStatic(req, res, pathname) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Método no permitido' } });
    const root = config.paths.ui;
    const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
    const file = path.resolve(root, rel);
    if (!file.startsWith(path.resolve(root) + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      return send(res, 404, { error: { code: 'NOT_FOUND', message: 'No encontrado' } });
    }
    const data = fs.readFileSync(file);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream', 'Content-Length': data.length, 'Cache-Control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : data);
  }

  async function handleAuthRoute(req, res, pathname, ip) {
    const ua = req.headers['user-agent'];
    if (req.method === 'POST' && pathname === '/api/auth/login') {
      const body = await readBody(req);
      const r = await k.auth.login({ username: body.username, password: body.password, totp: body.totp, ip, userAgent: ua });
      return send(res, 200, r);
    }
    const pr = authenticate(req, ip);
    if (!pr || pr.type !== 'user') throw unauthorized();
    if (req.method === 'POST' && pathname === '/api/auth/logout') { k.auth.closeSession(pr.sessionId, 'logout', pr.username); return send(res, 200, { ok: true }); }
    if (req.method === 'POST' && pathname === '/api/auth/password') { const body = await readBody(req); await k.auth.changePassword(pr.userId, body.currentPassword, body.newPassword, pr.sessionId); return send(res, 200, { ok: true }); }
    if (req.method === 'POST' && pathname === '/api/auth/mfa/setup') return send(res, 200, k.auth.mfaSetup(pr.userId));
    if (req.method === 'POST' && pathname === '/api/auth/mfa/enable') { const body = await readBody(req); k.auth.mfaEnable(pr.userId, body.code); return send(res, 200, { ok: true }); }
    return false;
  }

  const handler = async (req, res) => {
    const t0 = performance.now();
    const ip = clientIp(req, config.hub.trustProxy);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    if (tlsEnabled || config.hub.trustProxy) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    let status = 200;
    try {
      if (!transportAllowed(req, config)) {
        status = 426;
        k.audit.record({ event: 'security.insecure_transport', source: 'hub:http', action: req.method, ip, result: 'denied', severity: 'security', finalState: 'rechazado: se requiere HTTPS' });
        return send(res, 426, { error: { code: 'HTTPS_REQUIRED', message: 'Se requiere HTTPS (RS-019)' } }, { Upgrade: 'TLS/1.2, HTTP/1.1' });
      }
      if (k.guard.isBlocked(ip)) throw forbidden('Origen bloqueado temporalmente por actividad sospechosa');
      if (!k.guard.allow(`ip:${ip}`, config.security.suspicious.maxRequestsPerMinutePerIp, 'rate_limit', ip)) throw tooMany();
      const url = new URL(req.url, 'http://local');
      req.url_ = url;
      const pathname = url.pathname;

      if (pathname === '/healthz') {
        if (!config.hub.publicHealthcheck) throw notFound();
        return send(res, 200, { status: k.supervisor.overall() });
      }
      // Claude Connector remoto (MCP por HTTPS). La credencial puede ir en la ruta: nunca se registra la URL.
      if (pathname === '/mcp' || pathname.startsWith('/mcp/')) {
        req.url_ = new URL('/mcp', 'http://local');
        return await k.mcpHttp.handle(req, res, { ip, pathname, readBody, send });
      }
      if (!pathname.startsWith('/api/')) return serveStatic(req, res, pathname);
      if (pathname.startsWith('/api/auth/') && pathname !== '/api/auth/me') {
        const handled = await handleAuthRoute(req, res, pathname, ip);
        if (handled !== false) return;
        throw notFound();
      }

      let route = null;
      let params = {};
      for (const r of ROUTES) {
        if (r.method !== req.method) continue;
        const m = r.re.exec(pathname);
        if (m) { route = r; params = Object.fromEntries(r.keys.map((key, i) => [key, decodeURIComponent(m[i + 1])])); break; }
      }
      if (!route) throw notFound('Ruta no encontrada');

      // RT-011 / RS-001: 100 % de las operaciones requieren autenticación.
      const principal = authenticate(req, ip);
      if (!principal) {
        k.audit.record({ event: 'security.access_denied', source: 'hub:http', action: `${req.method} ${pathname}`, ip, result: 'denied', severity: 'security', finalState: 'no autenticado' });
        throw unauthorized();
      }
      req.body = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) ? await readBody(req) : {};
      const result = await runOperation(k, route.op, route.params(req, params), principal);
      return send(res, 200, result ?? { ok: true });
    } catch (err) {
      if (err instanceof CccError) {
        status = err.status;
        return send(res, err.status, { error: { code: err.code, message: err.message, details: err.details } });
      }
      status = 500;
      k.logger.error(`Error no controlado en ${req.method} ${req.url_?.pathname ?? '?'}: ${err.stack}`);
      k.audit.record({ event: 'system.error', source: 'hub:http', action: `${req.method} ${req.url_?.pathname ?? '?'}`, ip, result: 'failure', severity: 'error', finalState: 'error interno', details: { error: err.message } });
      return send(res, 500, { error: { code: 'INTERNAL', message: 'Error interno' } });
    } finally {
      k.metrics.recordRequest(performance.now() - t0, status);
    }
  };

  const server = tlsEnabled
    ? https.createServer({ cert: fs.readFileSync(config.hub.tls.certFile), key: fs.readFileSync(config.hub.tls.keyFile), minVersion: 'TLSv1.2' }, handler)
    : http.createServer(handler);
  server.headersTimeout = 15000;
  server.requestTimeout = 65000;
  server.keepAliveTimeout = 5000;
  server.tlsEnabled = tlsEnabled;
  return server;
}
