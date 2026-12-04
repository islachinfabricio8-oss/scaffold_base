// Gestión de dispositivos (RS-002, RS-003, RS-011, RS-012): registro, aprobación, revocación, credenciales.
import { newId, nowIso } from '../core/ids.js';
import { badRequest, notFound, conflict } from '../core/errors.js';
import { randomToken, sha256, safeEqualHex } from '../security/crypto.js';
import { DEVICE_KINDS, devicePermissions, roleHas } from '../security/rbac.js';
import { toJson, fromJson, plain } from '../data/database.js';

export class DeviceService {
  constructor({ db, audit, bus, guard }) {
    Object.assign(this, { db, audit, bus, guard });
  }

  publicDevice(d) {
    if (!d) return null;
    const owner = this.db.prepare('SELECT username FROM users WHERE id = ?').get(d.owner_user_id);
    return {
      id: d.id, name: d.name, kind: d.kind, status: d.status, owner: owner?.username ?? null, ownerUserId: d.owner_user_id,
      capabilities: fromJson(d.capabilities, []), metadata: fromJson(d.metadata, {}),
      createdAt: d.created_at, approvedAt: d.approved_at, approvedBy: d.approved_by, revokedAt: d.revoked_at, revokeReason: d.revoke_reason,
      lastSeenAt: d.last_seen_at, lastIp: d.last_ip,
    };
  }

  get(id) { return plain(this.db.prepare('SELECT * FROM devices WHERE id = ?').get(id)); }
  list() { return this.db.prepare('SELECT * FROM devices ORDER BY created_at').all().map((d) => this.publicDevice(d)); }

  // RS-003: el dispositivo queda "pending" hasta que un administrador lo apruebe.
  enroll({ name, kind, metadata = {} }, principal) {
    if (!DEVICE_KINDS[kind]) throw badRequest(`Tipo de dispositivo inválido: ${kind} (client | agent | assistant)`);
    if (typeof name !== 'string' || !name.trim() || name.length > 80) throw badRequest('Nombre de dispositivo inválido');
    const id = newId('dev');
    const secret = randomToken(32);
    this.db.prepare('INSERT INTO devices (id, name, kind, owner_user_id, status, secret_hash, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, name.trim(), kind, principal.userId, 'pending', sha256(secret), toJson(metadata), nowIso());
    this.audit.record({ event: 'device.enroll_requested', source: 'core:devices', action: 'enroll', actor: principal.id, ip: principal.ip, device: id, result: 'success', severity: 'security', finalState: 'pendiente de aprobación', details: { deviceId: id, name, kind } });
    this.bus.publish('device.updated', { deviceId: id });
    return { device: this.publicDevice(this.get(id)), credential: `${id}.${secret}` };
  }

  approve(id, actor) {
    const d = this.get(id);
    if (!d) throw notFound('Dispositivo no encontrado');
    if (d.status !== 'pending') throw conflict(`El dispositivo está en estado ${d.status}`);
    this.db.prepare("UPDATE devices SET status = 'approved', approved_at = ?, approved_by = ? WHERE id = ?").run(nowIso(), actor, id);
    this.audit.record({ event: 'device.approved', source: 'core:devices', device: id, action: 'approve', actor, result: 'success', severity: 'security', finalState: 'aprobado', details: { deviceId: id } });
    this.bus.publish('device.updated', { deviceId: id });
    return this.publicDevice(this.get(id));
  }

  // RS-011: revocación inmediata; el gateway escucha 'device.revoked' y corta la conexión.
  revoke(id, actor, reason = 'revocado por administrador') {
    const d = this.get(id);
    if (!d) throw notFound('Dispositivo no encontrado');
    this.db.prepare("UPDATE devices SET status = 'revoked', revoked_at = ?, revoke_reason = ? WHERE id = ?").run(nowIso(), reason, id);
    this.audit.record({ event: 'device.revoked', source: 'core:devices', device: id, action: 'revoke', actor, result: 'success', severity: 'security', finalState: 'revocado', details: { deviceId: id, reason } });
    this.bus.publish('device.revoked', { deviceId: id, reason });
    return this.publicDevice(this.get(id));
  }

  rotateCredential(id, actor) {
    const d = this.get(id);
    if (!d) throw notFound('Dispositivo no encontrado');
    if (d.status === 'revoked') throw conflict('No se puede rotar la credencial de un dispositivo revocado');
    const secret = randomToken(32);
    this.db.prepare('UPDATE devices SET secret_hash = ? WHERE id = ?').run(sha256(secret), id);
    this.audit.record({ event: 'device.credential_rotated', source: 'core:devices', device: id, action: 'rotate_credential', actor, result: 'success', severity: 'security', finalState: 'credencial anterior invalidada', details: { deviceId: id } });
    this.bus.publish('device.revoked', { deviceId: id, reason: 'credencial rotada' });
    return { credential: `${id}.${secret}` };
  }

  remove(id, actor) {
    const d = this.get(id);
    if (!d) throw notFound('Dispositivo no encontrado');
    if (d.status !== 'revoked' && d.status !== 'pending') throw conflict('Revoque el dispositivo antes de eliminarlo');
    this.db.prepare('DELETE FROM devices WHERE id = ?').run(id);
    this.audit.record({ event: 'device.deleted', source: 'core:devices', device: id, action: 'delete', actor, result: 'success', severity: 'security', finalState: 'eliminado', details: { deviceId: id } });
    this.bus.publish('device.updated', { deviceId: id });
  }

  // Zero Trust: cada autenticación verifica identidad, estado del dispositivo y del propietario.
  authenticate(credential, ip) {
    const [id, secret] = String(credential ?? '').split('.');
    const fail = (reason, severity = 'security') => {
      this.guard.recordFailure(ip, reason, { deviceId: id });
      this.audit.record({ event: 'device.auth', source: 'core:devices', action: 'authenticate', actor: id ? `device:${id}` : null, ip, result: 'failure', severity, finalState: 'conexión rechazada', details: { reason } });
      return { ok: false, reason };
    };
    if (!id || !secret || id.length > 64 || secret.length > 128) return fail('credencial malformada');
    const d = this.get(id);
    if (!d || !safeEqualHex(sha256(secret), d.secret_hash)) return fail('credencial inválida');
    if (d.status === 'pending') return fail('dispositivo pendiente de aprobación', 'warning');
    if (d.status === 'revoked') {
      this.guard.flag('revoked_device_attempt', { ip, actor: `device:${id}`, deviceId: id }, 'critical', 'conexión rechazada');
      return fail('dispositivo revocado', 'critical');
    }
    const owner = this.db.prepare('SELECT id, username, role, disabled FROM users WHERE id = ?').get(d.owner_user_id);
    if (!owner || owner.disabled) return fail('propietario deshabilitado');
    this.db.prepare('UPDATE devices SET last_seen_at = ?, last_ip = ? WHERE id = ?').run(nowIso(), ip ?? null, id);
    return {
      ok: true,
      device: d,
      principal: {
        type: 'device', id: `device:${d.id}`, deviceId: d.id, deviceKind: d.kind, deviceName: d.name,
        userId: owner.id, username: owner.username, role: owner.role,
        permissions: devicePermissions(d.kind, owner.role), ip,
      },
    };
  }

  // Zero Trust: el dispositivo debe seguir aprobado y su propietario habilitado.
  isActive(id) {
    const d = this.db.prepare('SELECT d.status, u.disabled FROM devices d JOIN users u ON u.id = d.owner_user_id WHERE d.id = ?').get(id);
    return d?.status === 'approved' && !d.disabled;
  }

  touch(id) { this.db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?').run(nowIso(), id); }

  setCapabilities(id, capabilities) {
    this.db.prepare('UPDATE devices SET capabilities = ? WHERE id = ?').run(toJson(capabilities), id);
  }

  pendingCount() { return this.db.prepare("SELECT COUNT(*) AS n FROM devices WHERE status = 'pending'").get().n; }
  canEnroll(principal) { return principal.type === 'user' && roleHas(principal.role, 'devices.enroll'); }
}
