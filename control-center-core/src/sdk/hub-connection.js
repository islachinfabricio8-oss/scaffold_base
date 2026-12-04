// SDK de conexión persistente con el Hub para agentes, clientes y conectores.
// - Autenticación por credencial de dispositivo.
// - Reconexión automática: primer intento < 5 s, después cada 10 s (RT-006).
// - Latidos periódicos, confirmación (ack) y reintento de mensajes confiables, deduplicación.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import WebSocket from 'ws';
import { createMessage, parseMessage, DedupeWindow, RELIABLE_TYPES } from '../hub/protocol.js';

export class HubConnection extends EventEmitter {
  constructor({ url, credential, ca, firstRetryMs = 2000, retryMs = 10000, ackTimeoutMs = 3000, maxRetries = 10, agentVersion = '0.1.0', logger = null }) {
    super();
    if (!url || !credential) throw new Error('url y credential son obligatorios');
    Object.assign(this, { url: HubConnection.wsUrl(url), credential, firstRetryMs, retryMs, ackTimeoutMs, maxRetries, agentVersion });
    this.ca = ca ? fs.readFileSync(ca) : undefined;
    this.log = logger ?? { info() {}, warn() {}, error() {}, debug() {} };
    this.ws = null;
    this.ready = false;
    this.stopped = true;
    this.attempt = 0;
    this.outbox = new Map(); // id -> { msg, attempts, timer } (mensajes confiables pendientes de ack)
    this.requests = new Map(); // id -> { resolve, reject, timer }
    this.dedupe = new DedupeWindow(2000);
    this.session = null;
    this.fatal = null;
  }

  static wsUrl(url) {
    const u = new URL(url);
    if (u.protocol === 'https:') u.protocol = 'wss:';
    if (u.protocol === 'http:') u.protocol = 'ws:';
    if (!u.pathname.endsWith('/ws')) u.pathname = u.pathname.replace(/\/$/, '') + '/ws';
    return u.toString();
  }

  start() {
    this.stopped = false;
    this.connect();
    return this;
  }

  waitReady(timeoutMs = 10000) {
    if (this.ready) return Promise.resolve(this.session);
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { cleanup(); reject(new Error(this.fatal ?? 'Tiempo de espera agotado conectando con el Hub')); }, timeoutMs);
      const onReady = (s) => { cleanup(); resolve(s); };
      const onFatal = (e) => { cleanup(); reject(new Error(e.message)); };
      const cleanup = () => { clearTimeout(t); this.off('ready', onReady); this.off('fatal', onFatal); };
      this.on('ready', onReady);
      this.on('fatal', onFatal);
    });
  }

  connect() {
    if (this.stopped) return;
    this.attempt++;
    const ws = new WebSocket(this.url, { ca: this.ca, handshakeTimeout: 8000, maxPayload: 4 * 1024 * 1024 });
    this.ws = ws;
    ws.on('open', () => {
      this.raw(createMessage('auth', { credential: this.credential, agentVersion: this.agentVersion }));
    });
    ws.on('message', (data) => this.onMessage(data));
    ws.on('close', (code, reason) => this.onClose(code, String(reason)));
    ws.on('error', (err) => this.log.warn(`Conexión con el Hub: ${err.message}`));
  }

  onClose(code, reason) {
    const was = this.ready;
    this.ready = false;
    clearInterval(this.hbTimer);
    for (const [, p] of this.outbox) clearTimeout(p.timer);
    if (was) this.emit('disconnected', { code, reason });
    if (code === 4402) this.fatal = 'Dispositivo pendiente de aprobación (se reintentará)';
    // Revocación (4403), desconexión remota por un administrador (4001) o sesión reemplazada (4409): no se reconecta.
    if (code === 4403 || code === 4001 || code === 4409) {
      this.fatal = code === 4403 ? 'Credencial rechazada o dispositivo revocado' : code === 4409 ? 'Sesión reemplazada por otra conexión del mismo dispositivo' : `Desconectado por el Hub: ${reason}`;
      this.stopped = true;
      this.emit('fatal', { code, message: this.fatal });
      return;
    }
    if (this.stopped) return;
    // RT-006: primer reintento antes de 5 s, siguientes cada 10 s.
    const delay = was || this.attempt <= 1 ? this.firstRetryMs : this.retryMs;
    this.log.info(`Reconectando en ${delay} ms (código ${code}${reason ? `: ${reason}` : ''})`);
    this.emit('reconnecting', { delay, code });
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => this.connect(), delay);
  }

  raw(msg) {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  onMessage(data) {
    const parsed = parseMessage(data, 8 * 1024 * 1024);
    if (!parsed.ok) return this.log.warn(`Mensaje inválido del Hub: ${parsed.error}`);
    const msg = parsed.msg;
    if (msg.type === 'auth.ok') {
      this.ready = true;
      this.attempt = 0;
      this.fatal = null;
      this.session = msg.payload;
      const hb = Math.max(1000, msg.payload.heartbeatIntervalMs ?? 3000);
      this.hbTimer = setInterval(() => this.raw(createMessage('heartbeat', {})), hb);
      for (const [, p] of this.outbox) this.transmit(p); // sincronización tras reconectar
      this.emit('ready', this.session);
      return;
    }
    if (msg.type === 'auth.error') {
      this.fatal = msg.payload.message;
      this.emit('auth-error', msg.payload);
      return;
    }
    if (msg.type === 'ack') {
      const p = this.outbox.get(msg.ref);
      if (p) { clearTimeout(p.timer); this.outbox.delete(msg.ref); }
      return;
    }
    if (RELIABLE_TYPES.has(msg.type)) {
      this.raw(createMessage('ack', {}, { ref: msg.id }));
      if (this.dedupe.seen(msg.id)) return;
    }
    if ((msg.type === 'rpc.result' || msg.type === 'error') && msg.ref && this.requests.has(msg.ref)) {
      const r = this.requests.get(msg.ref);
      this.requests.delete(msg.ref);
      clearTimeout(r.timer);
      if (msg.type === 'error') return r.reject(Object.assign(new Error(msg.payload.message), { code: msg.payload.code }));
      return msg.payload.ok ? r.resolve(msg.payload.data) : r.reject(Object.assign(new Error(msg.payload.error?.message ?? 'Error'), msg.payload.error ?? {}));
    }
    if (msg.type === 'session.end') this.log.warn(`El Hub finalizó la sesión: ${msg.payload.reason}`);
    this.emit(msg.type, msg.payload, msg);
    this.emit('message', msg);
  }

  // Envío confiable: se conserva en la bandeja de salida hasta recibir ack, incluso a través de reconexiones.
  sendReliable(type, payload) {
    const msg = createMessage(type, payload);
    const p = { msg, attempts: 0, timer: null };
    this.outbox.set(msg.id, p);
    if (this.ready) this.transmit(p);
    return msg.id;
  }

  transmit(p) {
    clearTimeout(p.timer);
    if (!this.ready) return;
    p.attempts++;
    this.raw(p.msg);
    p.timer = setTimeout(() => {
      if (!this.outbox.has(p.msg.id)) return;
      if (p.attempts >= this.maxRetries) { this.outbox.delete(p.msg.id); this.emit('delivery-failed', p.msg); return; }
      this.transmit(p);
    }, this.ackTimeoutMs);
  }

  send(type, payload) { return this.ready && this.raw(createMessage(type, payload)); }

  rpc(method, params = {}, timeoutMs = 30000) {
    if (!this.ready) return Promise.reject(new Error('Sin conexión con el Hub'));
    const msg = createMessage('rpc', { method, params });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.requests.delete(msg.id); reject(new Error(`Tiempo agotado en ${method}`)); }, timeoutMs);
      this.requests.set(msg.id, { resolve, reject, timer });
      this.raw(msg);
    });
  }

  reportState(state) { return this.send('state.report', state); }

  stop() {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    clearInterval(this.hbTimer);
    for (const [, p] of this.outbox) clearTimeout(p.timer);
    for (const [, r] of this.requests) { clearTimeout(r.timer); r.reject(new Error('Conexión detenida')); }
    this.requests.clear();
    try { this.ws?.close(1000, 'cliente detenido'); } catch {}
  }
}
