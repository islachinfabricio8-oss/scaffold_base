// RT-026 / RS-017: memoria operativa centralizada, propiedad del núcleo e independiente de cualquier asistente.
//
// La memoria pertenece al USUARIO, no al dispositivo ni a la instancia de IA: Claude Tablet y Claude Laptop
// son entidades independientes que no comparten memoria interna; la continuidad entre ellas la aporta el Hub.
// Contiene: conversaciones autorizadas (con el dispositivo de origen de cada mensaje), datos recordados
// (clave → valor) y notas. El estado de tareas, módulos y dispositivos se compone desde sus servicios.
import { newId, nowIso } from '../core/ids.js';
import { badRequest, notFound } from '../core/errors.js';
import { toJson, fromJson } from '../data/database.js';

const ROLES = { user: 'user', usuario: 'user', assistant: 'assistant', asistente: 'assistant', system: 'system', sistema: 'system' };
const LIMITS = { content: 20000, title: 200, key: 120, value: 8000, messagesPerConversation: 5000, notes: 500, facts: 1000 };

export class MemoryService {
  constructor({ db, audit, bus }) {
    Object.assign(this, { db, audit, bus });
  }

  owner(principal) {
    if (!principal?.userId) throw badRequest('La memoria requiere un usuario propietario');
    return principal.userId;
  }

  deviceNames(ids) {
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length) return {};
    return Object.fromEntries(this.db.prepare(`SELECT id, name FROM devices WHERE id IN (${unique.map(() => '?').join(',')})`).all(...unique).map((r) => [r.id, r.name]));
  }

  changed(userId, what) { this.bus.publish('memory.updated', { userId, what }); }

  // ---------- Conversaciones ----------

  startConversation(principal, { title } = {}) {
    const userId = this.owner(principal);
    const t = String(title ?? '').trim() || `Conversación ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`;
    if (t.length > LIMITS.title) throw badRequest(`El título admite como máximo ${LIMITS.title} caracteres`);
    const id = newId('cnv');
    const now = nowIso();
    this.db.prepare('INSERT INTO conversations (id, user_id, title, created_at, updated_at, created_device_id, last_device_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, userId, t, now, now, principal.deviceId ?? null, principal.deviceId ?? null);
    this.audit.record({ event: 'memory.conversation_started', source: principal.id, action: 'start_conversation', principal, result: 'success', finalState: 'abierta', details: { conversationId: id } });
    this.changed(userId, 'conversation');
    return this.getConversation(principal, id, { limit: 0 });
  }

  row(principal, id) {
    const c = this.db.prepare('SELECT * FROM conversations WHERE id = ? AND user_id = ?').get(String(id ?? ''), this.owner(principal));
    if (!c) throw notFound('Conversación no encontrada');
    return { ...c };
  }

  appendMessage(principal, { conversationId, role = 'user', content, taskId = null }) {
    const c = this.row(principal, conversationId);
    if (c.status !== 'open') throw badRequest('La conversación está cerrada');
    const r = ROLES[String(role).toLowerCase()];
    if (!r) throw badRequest('rol inválido (usuario | asistente | sistema)');
    if (typeof content !== 'string' || !content.trim()) throw badRequest('El contenido no puede estar vacío');
    if (content.length > LIMITS.content) throw badRequest(`El mensaje admite como máximo ${LIMITS.content} caracteres`);
    const now = nowIso();
    const info = this.db.prepare('INSERT INTO conversation_messages (conversation_id, ts, role, device_id, content, task_id) VALUES (?, ?, ?, ?, ?, ?)')
      .run(c.id, now, r, principal.deviceId ?? null, content, taskId);
    this.db.prepare('UPDATE conversations SET updated_at = ?, last_device_id = ?, message_count = message_count + 1 WHERE id = ?').run(now, principal.deviceId ?? null, c.id);
    if (c.message_count + 1 > LIMITS.messagesPerConversation) {
      this.db.prepare('DELETE FROM conversation_messages WHERE conversation_id = ? AND id NOT IN (SELECT id FROM conversation_messages WHERE conversation_id = ? ORDER BY id DESC LIMIT ?)').run(c.id, c.id, LIMITS.messagesPerConversation);
    }
    this.audit.record({ event: 'memory.message_added', source: principal.id, action: 'append_message', principal, result: 'success', finalState: `mensajes=${c.message_count + 1}`, details: { conversationId: c.id, role: r, chars: content.length } });
    this.changed(c.user_id, 'conversation');
    return { id: Number(info.lastInsertRowid), conversationId: c.id, ts: now, role: r };
  }

  getConversation(principal, id, { limit = 50, before } = {}) {
    const c = this.row(principal, id);
    const lim = Math.min(Math.max(Number(limit) || 0, 0), 500);
    const msgs = lim ? this.db.prepare(`SELECT * FROM conversation_messages WHERE conversation_id = ? ${before ? 'AND id < ?' : ''} ORDER BY id DESC LIMIT ${lim}`)
      .all(...(before ? [c.id, Number(before)] : [c.id])).reverse() : [];
    const names = this.deviceNames([c.created_device_id, c.last_device_id, ...msgs.map((m) => m.device_id)]);
    return {
      id: c.id, title: c.title, status: c.status, createdAt: c.created_at, updatedAt: c.updated_at, messageCount: c.message_count,
      createdOn: c.created_device_id ? { id: c.created_device_id, name: names[c.created_device_id] ?? null } : null,
      lastDevice: c.last_device_id ? { id: c.last_device_id, name: names[c.last_device_id] ?? null } : null,
      messages: msgs.map((m) => ({ id: m.id, ts: m.ts, role: m.role, content: m.content, taskId: m.task_id, device: m.device_id ? { id: m.device_id, name: names[m.device_id] ?? null } : null })),
    };
  }

  listConversations(principal, { limit = 20, status } = {}) {
    const userId = this.owner(principal);
    const lim = Math.min(Math.max(Number(limit) || 20, 1), 200);
    const rows = this.db.prepare(`SELECT * FROM conversations WHERE user_id = ? ${status ? 'AND status = ?' : ''} ORDER BY updated_at DESC LIMIT ${lim}`).all(...(status ? [userId, status] : [userId]));
    const last = this.db.prepare('SELECT role, content, ts FROM conversation_messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 1');
    const devices = this.db.prepare('SELECT DISTINCT device_id FROM conversation_messages WHERE conversation_id = ? AND device_id IS NOT NULL');
    return rows.map((c) => {
      const lm = last.get(c.id);
      const devIds = devices.all(c.id).map((d) => d.device_id);
      const names = this.deviceNames([...devIds, c.last_device_id]);
      return {
        id: c.id, title: c.title, status: c.status, createdAt: c.created_at, updatedAt: c.updated_at, messageCount: c.message_count,
        lastDevice: c.last_device_id ? names[c.last_device_id] ?? c.last_device_id : null,
        devices: devIds.map((d) => names[d] ?? d),
        lastMessage: lm ? { role: lm.role, ts: lm.ts, preview: lm.content.slice(0, 200) } : null,
      };
    });
  }

  closeConversation(principal, id) {
    const c = this.row(principal, id);
    this.db.prepare("UPDATE conversations SET status = 'closed', updated_at = ? WHERE id = ?").run(nowIso(), c.id);
    this.audit.record({ event: 'memory.conversation_closed', source: principal.id, action: 'close_conversation', principal, result: 'success', finalState: 'cerrada', details: { conversationId: c.id } });
    this.changed(c.user_id, 'conversation');
    return { closed: true };
  }

  // ---------- Datos recordados (clave → valor) ----------

  remember(principal, key, value) {
    const userId = this.owner(principal);
    const k = String(key ?? '').trim();
    if (!k || k.length > LIMITS.key) throw badRequest(`La clave debe tener entre 1 y ${LIMITS.key} caracteres`);
    const json = toJson(value);
    if (json === null) throw badRequest('Falta el valor');
    if (json.length > LIMITS.value) throw badRequest(`El valor admite como máximo ${LIMITS.value} caracteres`);
    const exists = this.db.prepare("SELECT id FROM memory_entries WHERE user_id = ? AND kind = 'fact' AND key = ?").get(userId, k);
    const now = nowIso();
    if (exists) this.db.prepare('UPDATE memory_entries SET value = ?, device_id = ?, updated_at = ? WHERE id = ?').run(json, principal.deviceId ?? null, now, exists.id);
    else {
      const n = this.db.prepare("SELECT COUNT(*) AS n FROM memory_entries WHERE user_id = ? AND kind = 'fact'").get(userId).n;
      if (n >= LIMITS.facts) throw badRequest(`Límite de ${LIMITS.facts} datos recordados alcanzado`);
      this.db.prepare("INSERT INTO memory_entries (user_id, kind, key, value, device_id, created_at, updated_at) VALUES (?, 'fact', ?, ?, ?, ?, ?)").run(userId, k, json, principal.deviceId ?? null, now, now);
    }
    this.audit.record({ event: 'memory.fact_saved', source: principal.id, action: 'remember', principal, result: 'success', finalState: exists ? 'actualizado' : 'creado', details: { key: k } });
    this.changed(userId, 'facts');
    return { key: k, value, updatedAt: now };
  }

  forget(principal, key) {
    const userId = this.owner(principal);
    const { changes } = this.db.prepare("DELETE FROM memory_entries WHERE user_id = ? AND kind = 'fact' AND key = ?").run(userId, String(key ?? ''));
    if (!changes) throw notFound('Dato no encontrado');
    this.audit.record({ event: 'memory.fact_deleted', source: principal.id, action: 'forget', principal, result: 'success', finalState: 'eliminado', details: { key } });
    this.changed(userId, 'facts');
    return { deleted: true };
  }

  facts(principal) {
    const rows = this.db.prepare("SELECT key, value, device_id, updated_at FROM memory_entries WHERE user_id = ? AND kind = 'fact' ORDER BY key").all(this.owner(principal));
    const names = this.deviceNames(rows.map((r) => r.device_id));
    return rows.map((r) => ({ key: r.key, value: fromJson(r.value), updatedAt: r.updated_at, device: r.device_id ? names[r.device_id] ?? r.device_id : null }));
  }

  // ---------- Notas ----------

  addNote(principal, text) {
    const userId = this.owner(principal);
    if (typeof text !== 'string' || !text.trim() || text.length > 4000) throw badRequest('La nota debe tener entre 1 y 4000 caracteres');
    const now = nowIso();
    const info = this.db.prepare("INSERT INTO memory_entries (user_id, kind, key, value, device_id, created_at, updated_at) VALUES (?, 'note', NULL, ?, ?, ?, ?)").run(userId, toJson(text.trim()), principal.deviceId ?? null, now, now);
    this.db.prepare(`DELETE FROM memory_entries WHERE user_id = ? AND kind = 'note' AND id NOT IN (SELECT id FROM memory_entries WHERE user_id = ? AND kind = 'note' ORDER BY id DESC LIMIT ${LIMITS.notes})`).run(userId, userId);
    this.audit.record({ event: 'memory.note_added', source: principal.id, action: 'add_note', principal, result: 'success', finalState: 'guardada' });
    this.changed(userId, 'notes');
    return { id: Number(info.lastInsertRowid) };
  }

  notes(principal, limit = 20) {
    const rows = this.db.prepare("SELECT id, value, device_id, created_at FROM memory_entries WHERE user_id = ? AND kind = 'note' ORDER BY id DESC LIMIT ?").all(this.owner(principal), Math.min(Number(limit) || 20, 100));
    const names = this.deviceNames(rows.map((r) => r.device_id));
    return rows.map((r) => ({ id: r.id, ts: r.created_at, text: fromJson(r.value), device: r.device_id ? names[r.device_id] ?? r.device_id : null }));
  }

  // Vista consolidada de la memoria del usuario (lo que un asistente necesita para retomar el trabajo).
  snapshot(principal, { conversations = 10, notes = 20 } = {}) {
    return {
      owner: principal.username,
      facts: this.facts(principal),
      notes: this.notes(principal, Math.min(Math.max(Number(notes) || 20, 1), 500)),
      conversations: this.listConversations(principal, { limit: conversations }),
    };
  }

  stats() {
    const one = (sql) => this.db.prepare(sql).get().n;
    return {
      conversations: one('SELECT COUNT(*) AS n FROM conversations'),
      openConversations: one("SELECT COUNT(*) AS n FROM conversations WHERE status = 'open'"),
      messages: one('SELECT COUNT(*) AS n FROM conversation_messages'),
      facts: one("SELECT COUNT(*) AS n FROM memory_entries WHERE kind = 'fact'"),
      notes: one("SELECT COUNT(*) AS n FROM memory_entries WHERE kind = 'note'"),
    };
  }
}
