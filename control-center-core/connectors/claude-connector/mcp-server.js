#!/usr/bin/env node
// CLAUDE CONNECTOR — puente entre Claude y Control Center Core mediante el Model Context Protocol (MCP, stdio).
//
// Claude (Desktop / Code / tablet)  ⇄  este conector (dispositivo "assistant")  ⇄  Control Center Hub  ⇄  módulos / agentes
//
// Claude interpreta el lenguaje natural y lo traduce a intenciones estructuradas; el Hub valida permisos,
// resuelve el destino, ejecuta mediante módulos o agentes y devuelve el resultado. La IA no reemplaza al núcleo.
//
// Variables: CCC_HUB_URL, CCC_DEVICE_CREDENTIAL (credencial de un dispositivo kind=assistant aprobado), CCC_CA_FILE (opcional)
import fs from 'node:fs';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { HubConnection } from '../../src/sdk/hub-connection.js';

const SERVER_INFO = { name: 'control-center-core', version: '0.1.0' };
const SUPPORTED_PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const log = (m) => process.stderr.write(`[claude-connector] ${m}\n`);

const INSTRUCTIONS = `Eres la interfaz conversacional de Control Center Core.
- Tu memoria interna NO se comparte con otras instancias de Claude (p. ej. Claude Tablet y Claude Laptop son independientes).
  La memoria compartida vive en el Hub: al empezar, llama a "memoria" para recuperar datos recordados y conversaciones
  recientes de cualquier dispositivo del usuario, y usa "continuar_conversacion" si el usuario retoma una de ellas.
- Registra los turnos relevantes con "registrar_mensaje" (rol usuario / asistente) y guarda datos estables con "recordar".
- Modelo de emisor único: si el Hub tiene un Emisor Principal (la tablet del propietario), solo ese dispositivo puede
  dar órdenes o administrar. Desde otro dispositivo (p. ej. Claude Desktop en la laptop) solo consultas y registras memoria;
  si el Hub rechaza una orden por "emisor único", indícale al usuario que la dé desde la tablet.
- El Hub es la ÚNICA fuente de verdad (estado, tareas, memoria, identidad). No supongas acceso directo a archivos,
  bases de datos ni sesiones de otros dispositivos: todo se pide al Hub, que lo enruta a agentes, módulos o asistentes.
- Si eres un asistente receptor (p. ej. Claude Desktop), revisa "tareas_delegadas", usa "tomar_tarea" y entrega el resultado
  con "completar_tarea". Si eres el Emisor Principal, puedes delegar trabajo con "delegar_tarea".
- Antes de actuar, consulta "capacidades" para conocer módulos, agentes y acciones disponibles.
- Traduce cada solicitud del usuario a una intención estructurada (accion, destino, contexto, prioridad) y envíala con "ejecutar_intencion".
- Usa "simular": true si no estás seguro de la resolución; el Hub te dirá qué acción y destino usaría.
- El Hub es la autoridad: si rechaza una solicitud (permisos, validación), explícalo al usuario; no intentes eludirlo.
- Registra con "registrar_nota" un resumen breve de decisiones relevantes de la conversación para mantener contexto.`;

const PRIORITY = { type: 'string', enum: ['baja', 'normal', 'alta', 'critica'], description: 'Prioridad operativa' };
const WAIT = { type: 'integer', minimum: 0, maximum: 60000, description: 'Milisegundos a esperar el resultado (por defecto 15000)' };

const TOOLS = [
  { name: 'estado_sistema', description: 'Estado general del Hub: servicios, seguridad, comunicaciones, módulos y recursos.', inputSchema: { type: 'object', properties: {} }, method: 'status.get', annotations: { readOnlyHint: true } },
  { name: 'capacidades', description: 'Catálogo de destinos disponibles (módulos activos con sus acciones y alias; agentes conectados con sus acciones) y el formato de intención.', inputSchema: { type: 'object', properties: {} }, method: 'capabilities.list', annotations: { readOnlyHint: true } },
  { name: 'contexto', description: 'Contexto controlado: estado resumido, módulos, agentes, tareas recientes y notas de conversación.', inputSchema: { type: 'object', properties: { tasks: { type: 'integer', minimum: 1, maximum: 100 }, notes: { type: 'integer', minimum: 1, maximum: 100 } } }, method: 'context.get', annotations: { readOnlyHint: true } },
  {
    name: 'ejecutar_intencion',
    description: 'Envía una intención estructurada al Hub. Ejemplo: "Busca información del proyecto Alpha" → {accion:"buscar", destino:"sistema_documental", contexto:"proyecto Alpha", prioridad:"normal"}.',
    inputSchema: {
      type: 'object',
      required: ['accion', 'destino'],
      properties: {
        accion: { type: 'string', description: 'Verbo operativo (p. ej. buscar, listar, consultar)' },
        destino: { type: 'string', description: 'Módulo (id o alias) o agente (id o nombre)' },
        contexto: { type: 'string', description: 'Contexto o término principal de la solicitud' },
        prioridad: PRIORITY,
        parametros: { type: 'object', description: 'Parámetros explícitos de la acción' },
        origen_texto: { type: 'string', description: 'Frase original del usuario (para auditoría)' },
        simular: { type: 'boolean', description: 'Solo resolver, sin ejecutar' },
        esperar_ms: WAIT,
      },
    },
    build: (a) => ({ intent: { accion: a.accion, destino: a.destino, contexto: a.contexto, prioridad: a.prioridad, parametros: a.parametros, origen_texto: a.origen_texto }, dryRun: !!a.simular, wait: a.esperar_ms ?? 15000 }),
    method: 'intents.submit',
  },
  {
    name: 'ejecutar_tarea',
    description: 'Envía una tarea explícita a un módulo o agente (cuando ya conoces destino y acción exactos).',
    inputSchema: { type: 'object', required: ['tipo', 'destino_id', 'accion'], properties: { tipo: { type: 'string', enum: ['module', 'agent'] }, destino_id: { type: 'string' }, accion: { type: 'string' }, parametros: { type: 'object' }, prioridad: PRIORITY, esperar_ms: WAIT } },
    build: (a) => ({ target: { type: a.tipo, id: a.destino_id }, action: a.accion, params: a.parametros ?? {}, priority: a.prioridad ?? 'normal', wait: a.esperar_ms ?? 15000 }),
    method: 'tasks.submit',
  },
  { name: 'consultar_tarea', description: 'Consulta el estado y resultado de una tarea; puede esperar a que termine.', inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' }, esperar_ms: WAIT } }, build: (a) => ({ id: a.id, wait: a.esperar_ms ?? 0 }), method: 'tasks.get', annotations: { readOnlyHint: true } },
  { name: 'listar_tareas', description: 'Historial de tareas recientes.', inputSchema: { type: 'object', properties: { estado: { type: 'string' }, limite: { type: 'integer', minimum: 1, maximum: 200 } } }, build: (a) => ({ status: a.estado, limit: a.limite ?? 20 }), method: 'tasks.list', annotations: { readOnlyHint: true } },
  { name: 'dispositivos', description: 'Dispositivos registrados y su estado de conexión.', inputSchema: { type: 'object', properties: {} }, method: 'devices.list', annotations: { readOnlyHint: true } },
  { name: 'registrar_nota', description: 'Guarda una nota breve de contexto conversacional (decisiones, preferencias del usuario).', inputSchema: { type: 'object', required: ['texto'], properties: { texto: { type: 'string', maxLength: 4000 } } }, build: (a) => ({ text: a.texto }), method: 'context.note' },

  // ---- Memoria operativa centralizada (RT-026 / RS-017) ----
  { name: 'memoria', description: 'Memoria compartida del usuario guardada en el Hub: datos recordados, notas y conversaciones recientes de TODOS sus dispositivos y asistentes.', inputSchema: { type: 'object', properties: { conversaciones: { type: 'integer', minimum: 1, maximum: 50 } } }, build: (a) => ({ conversations: a.conversaciones ?? 10 }), method: 'memory.get', annotations: { readOnlyHint: true } },
  { name: 'recordar', description: 'Guarda (o actualiza) un dato estable en la memoria compartida, p. ej. preferencias o datos de un proyecto.', inputSchema: { type: 'object', required: ['clave', 'valor'], properties: { clave: { type: 'string', maxLength: 120 }, valor: { description: 'Texto, número u objeto JSON' } } }, build: (a) => ({ key: a.clave, value: a.valor }), method: 'memory.facts.set' },
  { name: 'olvidar', description: 'Elimina un dato de la memoria compartida.', inputSchema: { type: 'object', required: ['clave'], properties: { clave: { type: 'string' } } }, build: (a) => ({ key: a.clave }), method: 'memory.facts.delete' },
  { name: 'conversaciones', description: 'Lista las conversaciones registradas en el Hub (de cualquier dispositivo del usuario).', inputSchema: { type: 'object', properties: { limite: { type: 'integer', minimum: 1, maximum: 100 }, estado: { type: 'string', enum: ['open', 'closed'] } } }, build: (a) => ({ limit: a.limite ?? 20, status: a.estado }), method: 'memory.conversations.list', annotations: { readOnlyHint: true } },
  { name: 'iniciar_conversacion', description: 'Abre una conversación nueva en el Hub y la deja como conversación activa de esta sesión.', inputSchema: { type: 'object', properties: { titulo: { type: 'string', maxLength: 200 } } }, local: 'start' },
  { name: 'continuar_conversacion', description: 'Retoma una conversación existente (aunque se haya iniciado en otro dispositivo): la deja activa y devuelve sus últimos mensajes.', inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' }, limite: { type: 'integer', minimum: 1, maximum: 200 } } }, local: 'continue' },
  { name: 'registrar_mensaje', description: 'Añade un mensaje a la conversación activa (o a la indicada). Si no hay ninguna activa, se abre una.', inputSchema: { type: 'object', required: ['rol', 'contenido'], properties: { rol: { type: 'string', enum: ['usuario', 'asistente'] }, contenido: { type: 'string', maxLength: 20000 }, conversacion_id: { type: 'string' } } }, local: 'append' },
  // ---- Coordinación de tareas con asistentes (Claude Desktop como recurso asistido) ----
  { name: 'delegar_tarea', description: 'Delega una tarea a otro asistente (p. ej. Claude Desktop en la laptop) a través del Hub. Solo el Emisor Principal puede delegar. Devuelve el id para consultarla luego con consultar_tarea.', inputSchema: { type: 'object', required: ['asistente', 'instrucciones'], properties: { asistente: { type: 'string', description: 'Nombre o id del dispositivo asistente' }, instrucciones: { type: 'string', maxLength: 20000 }, prioridad: PRIORITY, esperar_segundos: { type: 'integer', minimum: 0, maximum: 60 } } }, build: (a) => ({ target: { type: 'assistant', id: a.asistente }, action: 'delegada', params: { instrucciones: a.instrucciones }, priority: a.prioridad ?? 'normal', wait: (a.esperar_segundos ?? 0) * 1000 }), method: 'tasks.submit' },
  { name: 'tareas_delegadas', description: 'Tareas que el Hub ha delegado a ESTE asistente y siguen pendientes. Revísalas al empezar.', inputSchema: { type: 'object', properties: { incluir_finalizadas: { type: 'boolean' } } }, build: (a) => ({ includeDone: !!a.incluir_finalizadas }), method: 'tasks.delegated', annotations: { readOnlyHint: true } },
  { name: 'tomar_tarea', description: 'Marca una tarea delegada como en curso antes de trabajar en ella.', inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } }, build: (a) => ({ id: a.id }), method: 'tasks.claim' },
  { name: 'completar_tarea', description: 'Entrega al Hub el resultado de una tarea delegada (o su fallo). El Hub lo hace llegar a quien la pidió.', inputSchema: { type: 'object', required: ['id', 'resultado'], properties: { id: { type: 'string' }, resultado: { description: 'Texto u objeto JSON con el resultado' }, exito: { type: 'boolean' }, error: { type: 'string' } } }, build: (a) => ({ id: a.id, ok: a.exito !== false, result: a.resultado, error: a.error }), method: 'tasks.report' },
  { name: 'ver_conversacion', description: 'Muestra los mensajes de una conversación, indicando desde qué dispositivo se escribió cada uno.', inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' }, limite: { type: 'integer', minimum: 1, maximum: 200 } } }, build: (a) => ({ id: a.id, limit: a.limite ?? 50 }), method: 'memory.conversations.get', annotations: { readOnlyHint: true } },
];

export function createConnector({ url, credential, ca, connection } = {}) {
  const conn = connection ?? new HubConnection({ url, credential, ca, logger: { info: log, warn: log, error: log, debug() {} } });
  if (!connection) conn.start();
  conn.on('fatal', (e) => log(`Error fatal: ${e.message}`));
  // Se identifica ante el Hub como conector; el Hub es independiente del proveedor de IA.
  conn.on('ready', () => conn.reportState({ status: 'disponible', metrics: { connector: 'claude-connector', provider: 'anthropic-claude', protocol: 'mcp' } }));

  // Sesión conversacional de este proceso: la conversación activa vive en el Hub, no en la memoria de Claude.
  const session = { conversationId: null };

  async function local(tool, args) {
    if (tool.local === 'start') {
      const c = await conn.rpc('memory.conversations.start', { title: args.titulo });
      session.conversationId = c.id;
      return { activa: c.id, conversacion: c };
    }
    if (tool.local === 'continue') {
      const c = await conn.rpc('memory.conversations.get', { id: args.id, limit: args.limite ?? 50 });
      session.conversationId = c.id;
      return { activa: c.id, conversacion: c };
    }
    if (tool.local === 'append') {
      let id = args.conversacion_id ?? session.conversationId;
      if (!id) id = session.conversationId = (await conn.rpc('memory.conversations.start', {})).id;
      const r = await conn.rpc('memory.conversations.append', { conversationId: id, role: args.rol, content: args.contenido });
      return { ...r, activa: id };
    }
    throw new Error('herramienta local desconocida');
  }

  async function callTool(name, args = {}) {
    const tool = TOOLS.find((t) => t.name === name);
    if (!tool) return { content: [{ type: 'text', text: `Herramienta desconocida: ${name}` }], isError: true };
    try {
      if (!conn.ready) await conn.waitReady(10000);
      const data = tool.local ? await local(tool, args) : await conn.rpc(tool.method, tool.build ? tool.build(args) : args, 70000);
      return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], structuredContent: Array.isArray(data) ? { items: data } : data ?? {} };
    } catch (err) {
      const detail = err.details?.errors ? `\n- ${err.details.errors.join('\n- ')}` : '';
      return { content: [{ type: 'text', text: `El Hub rechazó o no pudo completar la solicitud: ${err.message}${detail}` }], isError: true };
    }
  }

  async function handle(req) {
    const { id, method, params } = req;
    const ok = (result) => ({ jsonrpc: '2.0', id, result });
    const fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
    switch (method) {
      case 'initialize': {
        const v = SUPPORTED_PROTOCOLS.includes(params?.protocolVersion) ? params.protocolVersion : SUPPORTED_PROTOCOLS[0];
        return ok({ protocolVersion: v, capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS });
      }
      case 'ping': return ok({});
      case 'tools/list': return ok({ tools: TOOLS.map(({ name, description, inputSchema, annotations }) => ({ name, description, inputSchema, ...(annotations ? { annotations } : {}) })) });
      case 'tools/call': return ok(await callTool(params?.name, params?.arguments ?? {}));
      default: return id === undefined ? null : fail(-32601, `Método no soportado: ${method}`);
    }
  }

  return { handle, callTool, conn, tools: TOOLS, session };
}

const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const url = process.env.CCC_HUB_URL;
  const credential = process.env.CCC_DEVICE_CREDENTIAL;
  if (!url || !credential) { log('Defina CCC_HUB_URL y CCC_DEVICE_CREDENTIAL (dispositivo kind=assistant aprobado).'); process.exit(1); }
  const connector = createConnector({ url, credential, ca: process.env.CCC_CA_FILE });
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', async (line) => {
    if (!line.trim()) return;
    let req;
    try { req = JSON.parse(line); } catch { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n'); return; }
    if (req.id === undefined) return; // notificaciones (p. ej. notifications/initialized)
    const res = await connector.handle(req);
    if (res) process.stdout.write(JSON.stringify(res) + '\n');
  });
  rl.on('close', () => { connector.conn.stop(); process.exit(0); });
}
