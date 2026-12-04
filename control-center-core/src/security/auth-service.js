// Usuarios, autenticación, sesiones y MFA (RS-001, RS-005, RS-006, RS-010, RS-011, RT-011, RT-012).
import { newId, nowIso } from '../core/ids.js';
import { badRequest, unauthorized, locked, notFound, conflict, forbidden } from '../core/errors.js';
import { hashPassword, verifyPassword, DUMMY_HASH, randomToken, sha256 } from './crypto.js';
import { generateSecret, verifyTotp, otpauthUri } from './totp.js';
import { ROLES, rolePermissions } from './rbac.js';
import { plain } from '../data/database.js';

const USERNAME_RE = /^[a-zA-Z0-9._-]{3,64}$/;

export class AuthService {
  constructor({ db, audit, bus, guard, config, secretBox }) {
    Object.assign(this, { db, audit, bus, guard, secretBox });
    this.sec = config.security;
  }

  publicUser(u) {
    if (!u) return null;
    return {
      id: u.id, username: u.username, role: u.role, disabled: !!u.disabled, mfaEnabled: !!u.mfa_enabled,
      lockedUntil: u.locked_until && u.locked_until > nowIso() ? u.locked_until : null,
      failedAttempts: u.failed_attempts, createdAt: u.created_at, lastLoginAt: u.last_login_at,
    };
  }

  getUser(id) { return plain(this.db.prepare('SELECT * FROM users WHERE id = ?').get(id)); }
  getUserByName(username) { return plain(this.db.prepare('SELECT * FROM users WHERE username = ?').get(username)); }
  listUsers() { return this.db.prepare('SELECT * FROM users ORDER BY created_at').all().map((u) => this.publicUser(u)); }
  countUsers() { return this.db.prepare('SELECT COUNT(*) AS n FROM users').get().n; }

  validatePassword(pw) {
    if (typeof pw !== 'string' || pw.length < this.sec.passwordMinLength) throw badRequest(`La contraseña debe tener al menos ${this.sec.passwordMinLength} caracteres`);
    if (pw.length > 256) throw badRequest('Contraseña demasiado larga');
  }

  async createUser({ username, password, role = 'viewer' }, actor = 'system') {
    if (!USERNAME_RE.test(username ?? '')) throw badRequest('Nombre de usuario inválido (3-64 caracteres: letras, números, . _ -)');
    if (!ROLES[role]) throw badRequest(`Rol desconocido: ${role}`);
    this.validatePassword(password);
    if (this.getUserByName(username)) throw conflict('El usuario ya existe');
    const id = newId('usr');
    const now = nowIso();
    this.db.prepare('INSERT INTO users (id, username, password_hash, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, username, await hashPassword(password), role, now, now);
    this.audit.record({ event: 'user.created', source: 'core:auth', action: 'create_user', actor, result: 'success', finalState: `rol=${role}`, details: { userId: id, username } });
    return this.publicUser(this.getUser(id));
  }

  async ensureBootstrapAdmin(password) {
    if (this.countUsers() > 0) return null;
    const pw = password || randomToken(18);
    const user = await this.createUser({ username: 'admin', password: pw, role: 'admin' }, 'bootstrap');
    return { user, password: password ? null : pw };
  }

  updateUser(id, { role, disabled }, actor) {
    const u = this.getUser(id);
    if (!u) throw notFound('Usuario no encontrado');
    if (role !== undefined && !ROLES[role]) throw badRequest(`Rol desconocido: ${role}`);
    if (u.role === 'admin' && (role && role !== 'admin' || disabled) && this.activeAdminCount() <= 1) throw conflict('Debe existir al menos un administrador activo');
    this.db.prepare('UPDATE users SET role = COALESCE(?, role), disabled = COALESCE(?, disabled), updated_at = ? WHERE id = ?')
      .run(role ?? null, disabled === undefined ? null : disabled ? 1 : 0, nowIso(), id);
    if (disabled) this.revokeUserSessions(id, 'usuario deshabilitado', actor);
    if (role && role !== u.role) this.revokeUserSessions(id, 'cambio de rol', actor);
    if (disabled || (role && role !== u.role)) this.bus.publish('user.privileges_changed', { userId: id });
    this.audit.record({ event: 'user.updated', source: 'core:auth', action: 'update_user', actor, result: 'success', severity: 'security', finalState: `rol=${role ?? u.role} deshabilitado=${disabled ?? !!u.disabled}`, details: { userId: id } });
    return this.publicUser(this.getUser(id));
  }

  activeAdminCount() {
    return this.db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0").get().n;
  }

  unlockUser(id, actor) {
    const { changes } = this.db.prepare('UPDATE users SET failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?').run(nowIso(), id);
    if (!changes) throw notFound('Usuario no encontrado');
    this.audit.record({ event: 'security.account_unlocked', source: 'core:auth', action: 'unlock', actor, result: 'success', severity: 'security', finalState: 'desbloqueado', details: { userId: id } });
  }

  async login({ username, password, totp, ip, userAgent }) {
    const base = { source: 'core:auth', action: 'login', actor: String(username ?? '').slice(0, 64), user: String(username ?? '').slice(0, 64), ip };
    const fail = (reason, finalState = 'sesión no creada', severity = 'security') => {
      this.guard.recordFailure(ip, reason, { username });
      this.audit.record({ ...base, event: 'auth.login', result: 'failure', severity, finalState, details: { reason } });
      return unauthorized('Credenciales inválidas');
    };
    if (typeof username !== 'string' || typeof password !== 'string') throw badRequest('username y password son obligatorios');
    const u = this.getUserByName(username);
    if (!u) {
      await verifyPassword(password, DUMMY_HASH).catch(() => false);
      throw fail('usuario inexistente');
    }
    if (u.disabled) { await verifyPassword(password, u.password_hash); throw fail('usuario deshabilitado'); }
    if (u.locked_until && u.locked_until > nowIso()) {
      this.audit.record({ ...base, event: 'auth.login', result: 'blocked', severity: 'security', finalState: `bloqueado hasta ${u.locked_until}` });
      this.guard.recordFailure(ip, 'cuenta bloqueada', { username });
      throw locked(`Cuenta bloqueada temporalmente hasta ${u.locked_until}`);
    }
    if (!(await verifyPassword(password, u.password_hash))) {
      this.registerFailedAttempt(u, ip);
      throw fail('contraseña incorrecta');
    }
    if (u.mfa_enabled) {
      if (!totp) throw unauthorized('Se requiere código MFA', 'MFA_REQUIRED');
      const step = verifyTotp(this.secretBox.open(u.mfa_secret), totp, { lastStep: u.mfa_last_step });
      if (step === null) { this.registerFailedAttempt(u, ip); throw fail('código MFA inválido'); }
      this.db.prepare('UPDATE users SET mfa_last_step = ? WHERE id = ?').run(step, u.id);
    }
    const now = nowIso();
    this.db.prepare('UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = ? WHERE id = ?').run(now, u.id);
    const token = randomToken(32);
    const sessionId = newId('ses');
    const expiresAt = new Date(Date.now() + this.sec.sessionMaxHours * 3600000).toISOString();
    this.db.prepare('INSERT INTO sessions (id, user_id, token_hash, created_at, last_activity_at, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(sessionId, u.id, sha256(token), now, now, expiresAt, ip ?? null, String(userAgent ?? '').slice(0, 200));
    this.audit.record({ ...base, event: 'auth.login', actor: u.username, user: u.username, result: 'success', finalState: 'sesión activa', details: { sessionId, mfa: !!u.mfa_enabled } });
    this.bus.publish('session.created', { sessionId, userId: u.id });
    return { token, sessionId, expiresAt, idleTimeoutMinutes: this.sec.sessionIdleMinutes, user: this.publicUser(this.getUser(u.id)) };
  }

  registerFailedAttempt(u, ip) {
    const attempts = u.failed_attempts + 1;
    if (attempts >= this.sec.lockoutThreshold) {
      const until = new Date(Date.now() + this.sec.lockoutMinutes * 60000).toISOString();
      this.db.prepare('UPDATE users SET failed_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?').run(attempts, until, nowIso(), u.id);
      this.audit.record({ event: 'security.account_locked', source: 'core:auth', action: 'lockout', actor: u.username, user: u.username, ip, result: 'success', severity: 'critical', finalState: `bloqueado hasta ${until}`, details: { attempts } });
      this.bus.publish('security.alert', { kind: 'account_locked', username: u.username, ip });
    } else {
      this.db.prepare('UPDATE users SET failed_attempts = ?, updated_at = ? WHERE id = ?').run(attempts, nowIso(), u.id);
    }
  }

  // Valida un token de sesión; aplica expiración por inactividad (RT-012) y absoluta.
  authenticate(token, ip) {
    if (!token || typeof token !== 'string' || token.length > 200) return null;
    const s = plain(this.db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(sha256(token)));
    if (!s || s.revoked_at) return null;
    const now = Date.now();
    const idleLimit = Date.parse(s.last_activity_at) + this.sec.sessionIdleMinutes * 60000;
    if (now > idleLimit || now > Date.parse(s.expires_at)) {
      this.closeSession(s.id, now > idleLimit ? 'inactividad' : 'expiración absoluta', 'system');
      return null;
    }
    const u = this.getUser(s.user_id);
    if (!u || u.disabled) return null;
    if (now - Date.parse(s.last_activity_at) > 15000) this.db.prepare('UPDATE sessions SET last_activity_at = ? WHERE id = ?').run(nowIso(), s.id);
    return {
      type: 'user', id: `user:${u.username}`, userId: u.id, username: u.username, role: u.role,
      sessionId: s.id, permissions: rolePermissions(u.role), ip,
    };
  }

  closeSession(sessionId, reason, actor) {
    const { changes } = this.db.prepare('UPDATE sessions SET revoked_at = ?, revoke_reason = ? WHERE id = ? AND revoked_at IS NULL').run(nowIso(), reason, sessionId);
    if (changes) {
      const event = reason === 'logout' ? 'auth.logout' : 'auth.session_closed';
      const owner = this.db.prepare('SELECT u.username FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?').get(sessionId);
      this.audit.record({ event, source: 'core:auth', action: reason === 'logout' ? 'logout' : 'close_session', actor, user: owner?.username ?? null, result: 'success', finalState: 'sesión cerrada', details: { sessionId, reason } });
      this.bus.publish('session.closed', { sessionId, reason });
    }
    return changes > 0;
  }

  revokeUserSessions(userId, reason, actor) {
    const ids = this.db.prepare('SELECT id FROM sessions WHERE user_id = ? AND revoked_at IS NULL').all(userId).map((r) => r.id);
    for (const id of ids) this.closeSession(id, reason, actor);
    return ids.length;
  }

  revokeSession(sessionId, actor) {
    if (!this.closeSession(sessionId, 'revocada por administrador', actor)) throw notFound('Sesión no encontrada o ya cerrada');
  }

  sweepSessions() {
    const idleCut = new Date(Date.now() - this.sec.sessionIdleMinutes * 60000).toISOString();
    const rows = this.db.prepare('SELECT id, expires_at, last_activity_at FROM sessions WHERE revoked_at IS NULL AND (last_activity_at < ? OR expires_at < ?)').all(idleCut, nowIso());
    for (const r of rows) this.closeSession(r.id, r.last_activity_at < idleCut ? 'inactividad' : 'expiración absoluta', 'system');
    return rows.length;
  }

  activeSessions() {
    const idleCut = new Date(Date.now() - this.sec.sessionIdleMinutes * 60000).toISOString();
    return this.db.prepare(`SELECT s.id, s.created_at, s.last_activity_at, s.ip, u.username FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.revoked_at IS NULL AND s.last_activity_at >= ? ORDER BY s.last_activity_at DESC`).all(idleCut).map((r) => ({ ...r }));
  }

  // Reconfirmación de identidad para operaciones críticas (p. ej. designar el Emisor Principal desde la consola).
  async confirmPassword(userId, password) {
    const u = this.getUser(userId);
    const ok = !!u && typeof password === 'string' && (await verifyPassword(password, u.password_hash));
    if (!ok) {
      this.audit.record({ event: 'security.reauth_failed', source: 'core:auth', action: 'confirm_password', actor: u?.username ?? userId, user: u?.username ?? null, result: 'failure', severity: 'security', finalState: 'rechazado' });
      throw forbidden('Contraseña incorrecta: confirme su identidad para esta operación');
    }
  }

  async changePassword(userId, current, next, sessionId) {
    const u = this.getUser(userId);
    if (!u || !(await verifyPassword(current ?? '', u.password_hash))) throw forbidden('Contraseña actual incorrecta');
    this.validatePassword(next);
    this.db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(await hashPassword(next), nowIso(), userId);
    for (const r of this.db.prepare('SELECT id FROM sessions WHERE user_id = ? AND revoked_at IS NULL AND id != ?').all(userId, sessionId ?? '')) this.closeSession(r.id, 'cambio de contraseña', u.username);
    this.audit.record({ event: 'security.password_changed', source: 'core:auth', action: 'change_password', actor: u.username, user: u.username, result: 'success', severity: 'security', finalState: 'otras sesiones revocadas' });
  }

  async resetPassword(userId, next, actor) {
    const u = this.getUser(userId);
    if (!u) throw notFound('Usuario no encontrado');
    this.validatePassword(next);
    this.db.prepare('UPDATE users SET password_hash = ?, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?').run(await hashPassword(next), nowIso(), userId);
    this.revokeUserSessions(userId, 'restablecimiento de contraseña', actor);
    this.audit.record({ event: 'security.password_reset', source: 'core:auth', action: 'reset_password', actor, result: 'success', severity: 'security', finalState: 'sesiones revocadas', details: { userId } });
  }

  mfaSetup(userId) {
    const u = this.getUser(userId);
    if (u.mfa_enabled) throw conflict('MFA ya está activo');
    const secret = generateSecret();
    this.db.prepare('UPDATE users SET mfa_pending_secret = ?, updated_at = ? WHERE id = ?').run(this.secretBox.seal(secret), nowIso(), userId);
    return { secret, otpauthUri: otpauthUri(secret, u.username) };
  }

  mfaEnable(userId, code) {
    const u = this.getUser(userId);
    if (!u.mfa_pending_secret) throw badRequest('Primero inicie la configuración MFA');
    const secret = this.secretBox.open(u.mfa_pending_secret);
    const step = verifyTotp(secret, code);
    if (step === null) throw badRequest('Código MFA inválido');
    this.db.prepare('UPDATE users SET mfa_enabled = 1, mfa_secret = ?, mfa_pending_secret = NULL, mfa_last_step = ?, updated_at = ? WHERE id = ?').run(u.mfa_pending_secret, step, nowIso(), userId);
    this.audit.record({ event: 'security.mfa_enabled', source: 'core:auth', action: 'mfa_enable', actor: u.username, user: u.username, result: 'success', severity: 'security', finalState: 'MFA activo' });
  }

  mfaDisable(userId, actor) {
    const u = this.getUser(userId);
    if (!u) throw notFound('Usuario no encontrado');
    this.db.prepare('UPDATE users SET mfa_enabled = 0, mfa_secret = NULL, mfa_pending_secret = NULL, mfa_last_step = NULL, updated_at = ? WHERE id = ?').run(nowIso(), userId);
    this.audit.record({ event: 'security.mfa_disabled', source: 'core:auth', action: 'mfa_disable', actor, result: 'success', severity: 'security', finalState: 'MFA inactivo', details: { userId } });
  }

  lockedAccounts() {
    return this.db.prepare('SELECT username, locked_until FROM users WHERE locked_until > ?').all(nowIso()).map((r) => ({ ...r }));
  }
}
