// Registro y auditoría (RT-009, RT-010, RT-018, RS-008).
// Cada registro contiene: fecha y hora (ts), evento, origen, acción, resultado y estado final.
import { toJson, fromJson } from '../data/database.js';

export const SEVERITIES = ['info', 'warning', 'error', 'security', 'critical'];

export class AuditLog {
  constructor({ db, bus, logger, retentionDays }) {
    Object.assign(this, { db, bus, logger, retentionDays });
    this.insert = db.prepare(`INSERT INTO audit_log (ts, event, source, action, result, final_state, severity, actor, ip, details)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  }

  record({ event, source = 'core', action, result = 'success', finalState = null, severity = 'info', actor = null, ip = null, details = null }) {
    if (!event || !action) throw new Error('Auditoría: event y action son obligatorios');
    if (!SEVERITIES.includes(severity)) severity = 'info';
    const ts = new Date().toISOString();
    const final = finalState === null || finalState === undefined ? null : String(finalState);
    const info = this.insert.run(ts, event, source, action, result, final, severity, actor, ip, toJson(details));
    const entry = { id: Number(info.lastInsertRowid), ts, event, source, action, result, finalState: final, severity, actor, ip, details };
    const lvl = severity === 'info' ? 'info' : severity === 'warning' || severity === 'security' ? 'warn' : 'error';
    this.logger?.log(lvl, `${event} ${action} → ${result}`, { source, actor, finalState: final });
    this.bus?.publish('audit.recorded', entry);
    return entry;
  }

  // Consulta paginada por cursor (id) apoyada en índices: escala a millones de filas (RT-018).
  query({ from, to, event, eventPrefix, severity, source, actor, result, before, limit = 100 } = {}) {
    const where = [];
    const args = [];
    if (from) { where.push('ts >= ?'); args.push(from); }
    if (to) { where.push('ts <= ?'); args.push(to); }
    if (event) { where.push('event = ?'); args.push(event); }
    if (eventPrefix) { where.push('event >= ? AND event < ?'); args.push(eventPrefix, eventPrefix + '￿'); }
    if (severity) {
      const list = String(severity).split(',');
      where.push(`severity IN (${list.map(() => '?').join(',')})`);
      args.push(...list);
    }
    if (source) { where.push('source = ?'); args.push(source); }
    if (actor) { where.push('actor = ?'); args.push(actor); }
    if (result) { where.push('result = ?'); args.push(result); }
    if (before) { where.push('id < ?'); args.push(Number(before)); }
    const lim = Math.min(Math.max(Number(limit) || 100, 1), 1000);
    const sql = `SELECT * FROM audit_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ${lim + 1}`;
    const rows = this.db.prepare(sql).all(...args);
    const items = rows.slice(0, lim).map((r) => ({
      id: r.id, ts: r.ts, event: r.event, source: r.source, action: r.action, result: r.result,
      finalState: r.final_state, severity: r.severity, actor: r.actor, ip: r.ip, details: fromJson(r.details),
    }));
    return { items, nextCursor: rows.length > lim ? items.at(-1).id : null };
  }

  countSince(sinceIso, severities) {
    const list = severities ?? SEVERITIES;
    return this.db.prepare(`SELECT severity, COUNT(*) AS n FROM audit_log WHERE ts >= ? AND severity IN (${list.map(() => '?').join(',')}) GROUP BY severity`)
      .all(sinceIso, ...list)
      .reduce((acc, r) => ({ ...acc, [r.severity]: r.n }), {});
  }

  purge() {
    const cutoff = new Date(Date.now() - this.retentionDays * 86400000).toISOString();
    const { changes } = this.db.prepare('DELETE FROM audit_log WHERE ts < ?').run(cutoff);
    if (changes) this.record({ event: 'audit.purged', source: 'core:audit', action: 'retention', result: 'success', finalState: `${changes} registros eliminados`, details: { cutoff } });
    return changes;
  }
}
