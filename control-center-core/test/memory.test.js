// RT-026 (memoria operativa centralizada) y RS-017 (independencia de sesiones de IA).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { startKernel, enrollDevice, until } from './helpers.js';
import { createConnector } from '../connectors/claude-connector/mcp-server.js';

const t = await startKernel({ modules: { autoEnable: true } });
const stops = [];
after(async () => { for (const s of stops) await s(); await t.kernel.stop(); });

function connect(dev) {
  const c = createConnector({ url: t.base, credential: dev.credential });
  stops.push(() => c.conn.stop());
  const call = async (name, args = {}) => {
    const r = await c.callTool(name, args);
    if (r.isError) throw new Error(r.content[0].text);
    return r.structuredContent;
  };
  return { c, call };
}

test('RS-017: Claude Tablet y Claude Laptop comparten conversación y memoria a través del Hub', async () => {
  const tablet = connect(await enrollDevice(t, 'Claude Tablet', 'assistant'));
  const laptop = connect(await enrollDevice(t, 'Claude Laptop', 'assistant'));

  // En la tablet se inicia el trabajo.
  const started = await tablet.call('iniciar_conversacion', { titulo: 'Proyecto Alpha' });
  assert.ok(started.activa);
  await tablet.call('registrar_mensaje', { rol: 'usuario', contenido: 'Prepara el informe del proyecto Alpha' });
  await tablet.call('registrar_mensaje', { rol: 'asistente', contenido: 'Informe iniciado: falta la sección de costes' });
  await tablet.call('recordar', { clave: 'proyecto_actual', valor: 'Alpha' });

  // La laptop, con una sesión de IA independiente, recupera el contexto desde el Hub.
  const mem = await laptop.call('memoria', {});
  assert.equal(mem.facts.find((f) => f.key === 'proyecto_actual').value, 'Alpha');
  assert.equal(mem.facts[0].device, 'Claude Tablet');
  const conv = mem.conversations.find((x) => x.title === 'Proyecto Alpha');
  assert.ok(conv, 'la conversación de la tablet es visible en la laptop');
  assert.equal(conv.messageCount, 2);
  assert.deepEqual(conv.devices, ['Claude Tablet']);

  const cont = await laptop.call('continuar_conversacion', { id: conv.id });
  assert.equal(cont.activa, conv.id);
  assert.equal(cont.conversacion.messages[1].content, 'Informe iniciado: falta la sección de costes');
  await laptop.call('registrar_mensaje', { rol: 'asistente', contenido: 'Sección de costes completada' });

  const full = await tablet.call('ver_conversacion', { id: conv.id });
  assert.equal(full.messageCount, 3);
  assert.deepEqual(full.messages.map((m) => m.device.name), ['Claude Tablet', 'Claude Tablet', 'Claude Laptop']);
  assert.deepEqual(full.messages.map((m) => m.role), ['user', 'assistant', 'assistant']);
  assert.equal(full.lastDevice.name, 'Claude Laptop');

  // Actualizar y olvidar datos.
  await laptop.call('recordar', { clave: 'proyecto_actual', valor: { nombre: 'Alpha', fase: 2 } });
  assert.deepEqual((await tablet.call('memoria', {})).facts.find((f) => f.key === 'proyecto_actual').value, { nombre: 'Alpha', fase: 2 });
  await tablet.call('olvidar', { clave: 'proyecto_actual' });
  assert.equal((await laptop.call('memoria', {})).facts.find((f) => f.key === 'proyecto_actual'), undefined);

  // El usuario también la ve desde la web (misma memoria, independiente de la IA).
  const web = await t.admin('GET', '/api/memory/conversations');
  assert.ok(web.body.some((x) => x.id === conv.id));

  // registrar_mensaje sin conversación activa abre una nueva.
  const fresh = connect(await enrollDevice(t, 'Claude Móvil', 'assistant'));
  const m = await fresh.call('registrar_mensaje', { rol: 'usuario', contenido: 'hola' });
  assert.ok(m.activa && m.activa !== conv.id);
});

test('RT-026: la memoria es privada por usuario y respeta permisos', async () => {
  await t.admin('POST', '/api/users', { username: 'ana', password: 'Ana-Password-1234', role: 'operator' });
  await t.admin('POST', '/api/users', { username: 'vera', password: 'Vera-Password-1234', role: 'viewer' });
  const ana = t.client(await t.login('ana', 'Ana-Password-1234'));

  const mine = await t.admin('POST', '/api/memory/conversations', { title: 'Privada del admin' });
  assert.equal(mine.status, 200);
  await t.admin('PUT', '/api/memory/facts/secreto', { value: 'solo admin' });

  // Otro usuario no ve ni puede leer la memoria ajena.
  assert.equal((await ana('GET', `/api/memory/conversations/${mine.body.id}`)).status, 404);
  assert.equal((await ana('POST', `/api/memory/conversations/${mine.body.id}/messages`, { role: 'user', content: 'x' })).status, 404);
  const anaMem = await ana('GET', '/api/memory');
  assert.equal(anaMem.body.facts.length, 0);
  assert.ok(!anaMem.body.conversations.some((c) => c.id === mine.body.id));

  // Asistente de un usuario de solo lectura: puede leer su memoria, no escribirla (mínimo privilegio).
  const dev = await enrollDevice(t, 'Asistente de Vera', 'assistant');
  const vera = t.kernel.db.prepare('SELECT id FROM users WHERE username = ?').get('vera');
  t.kernel.db.prepare('UPDATE devices SET owner_user_id = ? WHERE id = ?').run(vera.id, dev.id);
  const { call } = connect(dev);
  assert.deepEqual((await call('memoria', {})).facts, []);
  await assert.rejects(call('recordar', { clave: 'a', valor: 'b' }), /Permiso requerido/);

  // Validación de entradas.
  assert.equal((await t.admin('POST', `/api/memory/conversations/${mine.body.id}/messages`, { role: 'user', content: '' })).status, 400);
  assert.equal((await t.admin('POST', `/api/memory/conversations/${mine.body.id}/messages`, { role: 'hacker', content: 'x' })).status, 400);
});

test('Auditoría con usuario y dispositivo; gestión de conectores y estado de dispositivos', async () => {
  const dev = await enrollDevice(t, 'Claude Auditado', 'assistant');
  const { c, call } = connect(dev);
  await call('recordar', { clave: 'auditable', valor: 1 });

  const q = await t.admin('GET', `/api/audit?event=memory.fact_saved&device=${dev.id}`);
  assert.equal(q.status, 200);
  assert.equal(q.body.items.length, 1);
  assert.equal(q.body.items[0].user, 'admin');
  assert.equal(q.body.items[0].device, dev.id);

  const byUser = await t.admin('GET', '/api/audit?user=admin&eventPrefix=auth.');
  assert.ok(byUser.body.items.length >= 1 && byUser.body.items.every((e) => e.user === 'admin'));

  // El conector se identifica con su proveedor; el Hub no depende de él.
  await until(async () => (await t.admin('GET', '/api/connectors')).body.find((x) => x.id === dev.id)?.provider);
  const conn = (await t.admin('GET', '/api/connectors')).body.find((x) => x.id === dev.id);
  assert.equal(conn.provider, 'anthropic-claude');
  assert.equal(conn.protocol, 'mcp');
  assert.equal(conn.online, true);

  // Estado de dispositivos en el panel principal: conectados / desconectados / bloqueados.
  await t.admin('POST', `/api/devices/${dev.id}/revoke`);
  await until(() => !c.conn.ready);
  const s = (await t.admin('GET', '/api/status')).body;
  assert.ok(s.devices.blocked >= 1);
  assert.ok(s.devices.connected >= 1);
  assert.equal(s.devices.registered, s.devices.connected + s.devices.disconnected + s.devices.blocked + s.devices.pending);
  assert.ok(s.memory.messages >= 3);
  assert.ok(Array.isArray(s.modules.list));
});
