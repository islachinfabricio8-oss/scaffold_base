#!/usr/bin/env node
// Cliente Emisor (CLI) de Control Center Core. No ejecuta lógica crítica: envía órdenes al Hub,
// consulta información y muestra resultados. Toda la validación y autorización ocurre en el Hub.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

const SESSION_FILE = process.env.CCC_SESSION_FILE ?? path.join(os.homedir(), '.ccc', 'session.json');
const argv = process.argv.slice(2);
const flags = {};
const pos = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith('--')) { const k = argv[i].slice(2); flags[k] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true; }
  else pos.push(argv[i]);
}

const loadSession = () => { try { return JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8')); } catch { return {}; } };
const saveSession = (s) => { fs.mkdirSync(path.dirname(SESSION_FILE), { recursive: true }); fs.writeFileSync(SESSION_FILE, JSON.stringify(s, null, 2), { mode: 0o600 }); };
const session = loadSession();
const hub = (flags.hub ?? process.env.CCC_HUB_URL ?? session.hub ?? 'http://127.0.0.1:8443').replace(/\/$/, '');

function ask(question, hidden = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) rl._writeToOutput = (s) => { if (s.includes(question)) rl.output.write(s); };
    rl.question(question, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(a); });
  });
}

async function api(method, route, body) {
  const headers = { 'content-type': 'application/json' };
  if (process.env.CCC_DEVICE_CREDENTIAL) headers.authorization = `Device ${process.env.CCC_DEVICE_CREDENTIAL}`;
  else if (session.token) headers.authorization = `Bearer ${session.token}`;
  const res = await fetch(hub + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = data.error ?? {};
    if (res.status === 401 && e.code === 'UNAUTHORIZED') throw new Error('No autenticado o sesión expirada. Ejecute: ccc login');
    throw new Error(`${res.status} ${e.code ?? ''}: ${e.message ?? 'error'}${e.details?.errors ? '\n  - ' + e.details.errors.join('\n  - ') : ''}`);
  }
  return data;
}

const out = (v) => console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 2));
const json = (v, name) => { if (!v) return {}; try { return JSON.parse(v); } catch { throw new Error(`${name} debe ser JSON válido`); } };
const table = (rows, cols) => {
  if (!rows.length) return console.log('(sin elementos)');
  const w = cols.map((c) => Math.max(c.length, ...rows.map((r) => String(r[c] ?? '').length)));
  console.log(cols.map((c, i) => c.toUpperCase().padEnd(w[i])).join('  '));
  for (const r of rows) console.log(cols.map((c, i) => String(r[c] ?? '').padEnd(w[i])).join('  '));
};

const HELP = `Control Center Core — cliente emisor

  ccc login [--hub URL]                       Inicia sesión (usuario, contraseña y MFA si procede)
  ccc logout | whoami | status
  ccc devices [list]                          Dispositivos y conexiones
  ccc devices enroll <nombre> <client|agent|assistant>
  ccc devices approve|revoke|disconnect|rotate|delete <id>
  ccc modules [list] | rescan
  ccc modules enable|disable|reload|uninstall <id>
  ccc task module|agent <id> <acción> ['{"param":1}'] [--priority alta] [--wait 10000]
  ccc intent <accion> <destino> [contexto] [--priority alta] [--params '{...}'] [--dry-run]
  ccc tasks [--status running] | ccc task-get <id> [--wait 10000]
  ccc capabilities | context
  ccc audit [--severity security,critical] [--event auth.login] [--limit 50]
  ccc users [list] | users create <usuario> <admin|operator|viewer> | users unlock <id>
  ccc mfa setup | mfa enable <código>
  ccc password
  ccc backup [list]

Variables: CCC_HUB_URL, CCC_DEVICE_CREDENTIAL (autenticación como dispositivo), CCC_SESSION_FILE`;

async function main() {
  const [cmd, sub, ...rest] = pos;
  const wait = flags.wait ? Number(flags.wait) || 10000 : undefined;
  switch (cmd) {
    case 'login': {
      const username = flags.user ?? process.env.CCC_USER ?? (await ask('Usuario: '));
      const password = process.env.CCC_PASSWORD ?? (await ask('Contraseña: ', true));
      let r;
      try { r = await api('POST', '/api/auth/login', { username, password }); }
      catch (err) {
        if (!/MFA_REQUIRED/.test(err.message)) throw err;
        const totp = flags.totp ?? (await ask('Código MFA: '));
        r = await api('POST', '/api/auth/login', { username, password, totp });
      }
      saveSession({ hub, token: r.token, username: r.user.username, expiresAt: r.expiresAt });
      return out(`Sesión iniciada como ${r.user.username} (${r.user.role}) en ${hub}. Cierre automático tras ${r.idleTimeoutMinutes} min de inactividad.`);
    }
    case 'logout': await api('POST', '/api/auth/logout').catch(() => {}); saveSession({ hub }); return out('Sesión cerrada');
    case 'whoami': return out(await api('GET', '/api/auth/me'));
    case 'status': {
      const s = await api('GET', '/api/status');
      out(`Estado general: ${s.overall.toUpperCase()}   (v${s.version}, activo ${s.metrics.uptimeSeconds}s)`);
      table(s.services, ['name', 'status', 'detail']);
      out(`\nSeguridad: ${s.security.status} · sesiones ${s.security.activeSessions} · dispositivos pendientes ${s.security.pendingDevices} · IPs bloqueadas ${s.security.blockedIps.length}`);
      out(`Comunicaciones: ${s.communications.connected} conectados · ${s.communications.unresponsive} sin respuesta · entrega ${s.communications.deliveryRate}%`);
      out(`Módulos: ${s.modules.active} activos / ${s.modules.installed} instalados · ${s.modules.failed} con fallo`);
      return out(`Recursos: ${s.resources.rssMb} MB RAM · latencia p95 ${s.metrics.latencyMs.p95 ?? '-'} ms · ${s.metrics.requestsPerMinute} sol/min`);
    }
    case 'devices': {
      if (!sub || sub === 'list') return table((await api('GET', '/api/devices')).map((d) => ({ ...d, online: d.connection.online ? `sí (${d.connection.uptimeSeconds}s)` : 'no' })), ['id', 'name', 'kind', 'status', 'owner', 'online', 'lastSeenAt']);
      if (sub === 'enroll') {
        const r = await api('POST', '/api/devices', { name: rest[0], kind: rest[1] ?? 'client' });
        return out(`Dispositivo ${r.device.id} registrado (pendiente de aprobación).\nCredencial (se muestra una sola vez):\n\n  ${r.credential}\n`);
      }
      if (sub === 'delete') return out(await api('DELETE', `/api/devices/${rest[0]}`));
      return out(await api('POST', `/api/devices/${rest[0]}/${sub}`, flags.reason ? { reason: flags.reason } : {}));
    }
    case 'modules': {
      if (!sub || sub === 'list') return table(await api('GET', '/api/modules'), ['id', 'version', 'status', 'enabled', 'loadMs', 'invocations', 'error']);
      if (sub === 'rescan') return out(await api('POST', '/api/modules/rescan'));
      if (sub === 'uninstall') return out(await api('DELETE', `/api/modules/${rest[0]}`));
      return out(await api('POST', `/api/modules/${rest[0]}/${sub}`, flags.cascade ? { cascade: true } : {}));
    }
    case 'task': return out(await api('POST', '/api/tasks', { target: { type: sub, id: rest[0] }, action: rest[1], params: json(rest[2], 'params'), priority: flags.priority ?? 'normal', wait }));
    case 'task-get': return out(await api('GET', `/api/tasks/${sub}${wait ? `?wait=${wait}` : ''}`));
    case 'tasks': return table(await api('GET', `/api/tasks${flags.status ? `?status=${flags.status}` : ''}`).then((l) => l.map((t) => ({ ...t, target: `${t.target.type}:${t.target.id}` }))), ['id', 'target', 'action', 'priority', 'status', 'createdAt']);
    case 'intent': return out(await api('POST', '/api/intents', { intent: { accion: sub, destino: rest[0], contexto: rest[1], prioridad: flags.priority ?? 'normal', parametros: json(flags.params, 'params') }, wait: wait ?? 10000, dryRun: !!flags['dry-run'] }));
    case 'capabilities': return out(await api('GET', '/api/capabilities'));
    case 'context': return out(await api('GET', '/api/context'));
    case 'audit': {
      const qs = new URLSearchParams(Object.entries({ severity: flags.severity, event: flags.event, limit: flags.limit ?? 30, source: flags.source }).filter(([, v]) => v)).toString();
      return table((await api('GET', `/api/audit?${qs}`)).items, ['ts', 'severity', 'event', 'source', 'action', 'result', 'finalState']);
    }
    case 'users': {
      if (!sub || sub === 'list') return table(await api('GET', '/api/users'), ['id', 'username', 'role', 'disabled', 'mfaEnabled', 'lockedUntil', 'lastLoginAt']);
      if (sub === 'create') {
        const password = process.env.CCC_NEW_PASSWORD ?? (await ask('Contraseña del nuevo usuario: ', true));
        return out(await api('POST', '/api/users', { username: rest[0], role: rest[1] ?? 'viewer', password }));
      }
      if (sub === 'unlock') return out(await api('POST', `/api/users/${rest[0]}/unlock`));
      if (sub === 'disable' || sub === 'enable') return out(await api('PATCH', `/api/users/${rest[0]}`, { disabled: sub === 'disable' }));
      if (sub === 'role') return out(await api('PATCH', `/api/users/${rest[0]}`, { role: rest[1] }));
      break;
    }
    case 'mfa': {
      if (sub === 'setup') { const r = await api('POST', '/api/auth/mfa/setup'); return out(`Secreto: ${r.secret}\nURI (para app autenticadora): ${r.otpauthUri}\nConfirme con: ccc mfa enable <código>`); }
      if (sub === 'enable') { await api('POST', '/api/auth/mfa/enable', { code: rest[0] }); return out('MFA activado'); }
      break;
    }
    case 'password': {
      const currentPassword = await ask('Contraseña actual: ', true);
      const newPassword = await ask('Nueva contraseña: ', true);
      await api('POST', '/api/auth/password', { currentPassword, newPassword });
      return out('Contraseña actualizada; las demás sesiones fueron cerradas.');
    }
    case 'backup': return out(sub === 'list' ? await api('GET', '/api/backups') : await api('POST', '/api/backups'));
  }
  console.log(HELP);
}

main().catch((err) => { console.error(`Error: ${err.message}`); process.exit(1); });
