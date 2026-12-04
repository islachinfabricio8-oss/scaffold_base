// RS-009: detección automática de actividad sospechosa y limitación de tasa por origen.
export class SecurityGuard {
  constructor({ config, audit, bus }) {
    this.cfg = config.security.suspicious;
    Object.assign(this, { audit, bus });
    this.failures = new Map(); // ip -> [timestamps]
    this.blocked = new Map(); // ip -> until
    this.rate = new Map(); // key -> {window, count, flagged}
  }

  isBlocked(ip) {
    const until = this.blocked.get(ip);
    if (!until) return false;
    if (until > Date.now()) return true;
    this.blocked.delete(ip);
    return false;
  }

  recordFailure(ip, reason, details = {}) {
    if (!ip) return;
    const now = Date.now();
    const windowMs = this.cfg.windowSeconds * 1000;
    const list = (this.failures.get(ip) ?? []).filter((t) => now - t < windowMs);
    list.push(now);
    this.failures.set(ip, list);
    if (list.length >= this.cfg.maxFailuresPerIp && !this.isBlocked(ip)) {
      this.block(ip, `${list.length} fallos de autenticación en ${this.cfg.windowSeconds}s (último: ${reason})`, details);
    }
  }

  block(ip, reason, details = {}) {
    const until = Date.now() + this.cfg.ipBlockMinutes * 60000;
    this.blocked.set(ip, until);
    this.flag('ip_blocked', { ip, reason, until: new Date(until).toISOString(), ...details }, 'critical', `IP bloqueada hasta ${new Date(until).toISOString()}`);
  }

  unblock(ip) {
    this.failures.delete(ip);
    return this.blocked.delete(ip);
  }

  flag(kind, details, severity = 'security', finalState = 'detectado') {
    this.audit.record({ event: 'security.suspicious_activity', source: 'core:guard', action: kind, result: 'flagged', severity, ip: details.ip ?? null, actor: details.actor ?? null, finalState, details });
    this.bus.publish('security.alert', { kind, ...details });
  }

  // Devuelve false si se excede la tasa; marca la actividad una vez por ventana.
  allow(key, limit, kind = 'rate_limit', ip = null) {
    const minute = Math.floor(Date.now() / 60000);
    let r = this.rate.get(key);
    if (!r || r.window !== minute) { r = { window: minute, count: 0, flagged: false }; this.rate.set(key, r); }
    r.count++;
    if (r.count <= limit) return true;
    if (!r.flagged) { r.flagged = true; this.flag(kind, { key, ip, limit }, 'security', 'solicitudes rechazadas'); }
    return false;
  }

  sweep() {
    const now = Date.now();
    const minute = Math.floor(now / 60000);
    for (const [k, r] of this.rate) if (r.window < minute) this.rate.delete(k);
    for (const [ip, until] of this.blocked) if (until <= now) this.blocked.delete(ip);
    const windowMs = this.cfg.windowSeconds * 1000;
    for (const [ip, list] of this.failures) {
      const fresh = list.filter((t) => now - t < windowMs);
      if (fresh.length) this.failures.set(ip, fresh); else this.failures.delete(ip);
    }
  }

  snapshot() {
    return { blockedIps: [...this.blocked].map(([ip, until]) => ({ ip, until: new Date(until).toISOString() })) };
  }
}
