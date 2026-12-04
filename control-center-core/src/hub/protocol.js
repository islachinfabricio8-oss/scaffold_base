// Protocolo de mensajería estructurada entre dispositivos y Hub (v1).
// Sobre: { v, id, type, ts, ref?, payload }
import crypto from 'node:crypto';
import { validate } from '../core/schema.js';

export const PROTOCOL_VERSION = 1;

// Mensajes con entrega confirmada: el emisor reintenta hasta recibir 'ack' (RT-005).
export const RELIABLE_TYPES = new Set(['task.dispatch', 'task.result', 'task.update']);

const obj = (properties, required = [], extra = {}) => ({ type: 'object', properties, required, ...extra });

export const PAYLOAD_SCHEMAS = {
  // dispositivo → hub
  auth: obj({ credential: { type: 'string', maxLength: 300 }, agentVersion: { type: 'string', maxLength: 40 } }, ['credential']),
  ack: obj({}),
  heartbeat: obj({ metrics: { type: 'object' } }),
  'state.report': obj({
    status: { type: 'string', maxLength: 40 },
    capabilities: { type: 'array', maxItems: 200, items: obj({ action: { type: 'string', maxLength: 100 }, description: { type: 'string', maxLength: 500 }, params: { type: 'object' } }, ['action']) },
    metrics: { type: 'object' },
  }),
  rpc: obj({ method: { type: 'string', maxLength: 80 }, params: { type: 'object' } }, ['method']),
  'task.result': obj({ taskId: { type: 'string', maxLength: 64 }, ok: { type: 'boolean' }, result: { type: 'any' }, error: { type: 'string', maxLength: 4000 } }, ['taskId', 'ok']),
  'task.progress': obj({ taskId: { type: 'string', maxLength: 64 }, progress: { type: 'number', minimum: 0, maximum: 100 }, message: { type: 'string', maxLength: 500 } }, ['taskId']),
  subscribe: obj({ topics: { type: 'array', maxItems: 20, items: { type: 'string', maxLength: 60 } } }, ['topics']),
  // hub → dispositivo
  'auth.ok': obj({}), 'auth.error': obj({}), 'heartbeat.ok': obj({}), 'rpc.result': obj({}),
  'task.dispatch': obj({}), 'task.update': obj({}), event: obj({}), error: obj({}), 'session.end': obj({}),
};

const ENVELOPE = obj({
  v: { type: 'integer', enum: [PROTOCOL_VERSION] },
  id: { type: 'string', minLength: 1, maxLength: 64 },
  type: { type: 'string', enum: Object.keys(PAYLOAD_SCHEMAS) },
  ts: { type: 'number' },
  ref: { type: 'string', maxLength: 64 },
  payload: { type: 'object' },
}, ['v', 'id', 'type', 'ts'], { additionalProperties: false });

export function createMessage(type, payload = {}, extra = {}) {
  return { v: PROTOCOL_VERSION, id: crypto.randomUUID(), type, ts: Date.now(), ...extra, payload };
}

export function parseMessage(raw, maxBytes = 1024 * 1024) {
  const size = typeof raw === 'string' ? Buffer.byteLength(raw) : raw.length;
  if (size > maxBytes) return { ok: false, error: 'Mensaje demasiado grande' };
  let msg;
  try { msg = JSON.parse(raw.toString()); } catch { return { ok: false, error: 'JSON inválido' }; }
  let errors = validate(ENVELOPE, msg);
  if (errors.length) return { ok: false, error: errors.join('; '), id: msg?.id };
  msg.payload ??= {};
  errors = validate(PAYLOAD_SCHEMAS[msg.type], msg.payload, '$.payload');
  if (errors.length) return { ok: false, error: errors.join('; '), id: msg.id };
  return { ok: true, msg };
}

// Ventana de identificadores recientes para descartar duplicados (entrega idempotente).
export class DedupeWindow {
  constructor(size = 1000) { this.size = size; this.set = new Set(); this.queue = []; }
  seen(id) {
    if (this.set.has(id)) return true;
    this.set.add(id);
    this.queue.push(id);
    if (this.queue.length > this.size) this.set.delete(this.queue.shift());
    return false;
  }
}
