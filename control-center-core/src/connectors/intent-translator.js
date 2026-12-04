// Traducción de intenciones: formato operativo estructurado → tarea validada por el núcleo.
// El asistente (p. ej. Claude) interpreta el lenguaje natural; el núcleo valida y decide.
//
// Intención: { accion, destino, contexto, prioridad, parametros }
//   accion:     verbo operativo ("buscar", "consultar", "ejecutar"...)
//   destino:    módulo (id o alias, p. ej. "sistema_documental") o agente (id o nombre)
//   contexto:   texto/objeto con el contexto de la solicitud ("proyecto Alpha")
//   prioridad:  baja | normal | alta | critica
//   parametros: parámetros explícitos para la acción
import { validate } from '../core/schema.js';
import { badRequest, notFound } from '../core/errors.js';
import { PRIORITIES } from '../hub/task-service.js';

export const INTENT_SCHEMA = {
  type: 'object',
  required: ['accion', 'destino'],
  additionalProperties: false,
  properties: {
    accion: { type: 'string', minLength: 1, maxLength: 100 },
    destino: { type: 'string', minLength: 1, maxLength: 100 },
    contexto: { type: ['string', 'object'], maxLength: 4000 },
    prioridad: { type: 'string', enum: PRIORITIES },
    parametros: { type: 'object' },
    origen_texto: { type: 'string', maxLength: 4000 },
  },
};

export const normalize = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().replace(/[\s-]+/g, '_');

export function normalizeIntent(raw) {
  if (!raw || typeof raw !== 'object') throw badRequest('La intención debe ser un objeto');
  // Acepta también claves en inglés o mayúsculas (ACCION, action, target...).
  const pick = (...keys) => { for (const k of keys) for (const v of [k, k.toUpperCase()]) if (raw[v] !== undefined) return raw[v]; return undefined; };
  const intent = {
    accion: pick('accion', 'acción', 'action'),
    destino: pick('destino', 'target', 'destination'),
    contexto: pick('contexto', 'context'),
    prioridad: pick('prioridad', 'priority'),
    parametros: pick('parametros', 'parámetros', 'params', 'parameters'),
    origen_texto: pick('origen_texto', 'utterance'),
  };
  for (const k of Object.keys(intent)) if (intent[k] === undefined) delete intent[k];
  if (typeof intent.prioridad === 'string') intent.prioridad = normalize(intent.prioridad);
  intent.prioridad ??= 'normal';
  const errors = validate(INTENT_SCHEMA, intent);
  if (errors.length) throw badRequest('Intención inválida', { errors });
  return intent;
}

export class IntentTranslator {
  constructor({ modules, devices }) {
    Object.assign(this, { modules, devices });
  }

  resolve(rawIntent) {
    const intent = normalizeIntent(rawIntent);
    const dest = normalize(intent.destino);
    const accion = normalize(intent.accion);
    const catalog = this.modules.catalog();

    const mod = catalog.find((m) => normalize(m.id) === dest || m.aliases.some((a) => normalize(a) === dest) || normalize(m.name) === dest);
    if (mod) {
      const action = mod.actions.find((a) => normalize(a.name) === accion || a.intents.some((i) => normalize(i) === accion));
      if (!action) throw notFound(`El destino "${intent.destino}" no admite la acción "${intent.accion}". Acciones: ${mod.actions.map((a) => `${a.name}${a.intents.length ? ` (${a.intents.join(', ')})` : ''}`).join('; ')}`);
      const params = { ...(intent.parametros ?? {}) };
      if (intent.contexto !== undefined && action.contextParam && params[action.contextParam] === undefined) params[action.contextParam] = intent.contexto;
      return { intent, task: { target: { type: 'module', id: mod.id }, action: action.name, params, priority: intent.prioridad } };
    }

    const agents = this.devices.list().filter((d) => d.kind === 'agent' && d.status === 'approved');
    const agent = agents.find((d) => normalize(d.id) === dest || normalize(d.name) === dest);
    if (agent) {
      const caps = agent.capabilities ?? [];
      const cap = caps.find((c) => normalize(c.action) === accion);
      if (!cap) throw notFound(`El agente "${agent.name}" no anuncia la acción "${intent.accion}". Acciones: ${caps.map((c) => c.action).join(', ') || 'ninguna'}`);
      const params = { ...(intent.parametros ?? {}) };
      if (intent.contexto !== undefined && params.contexto === undefined && cap.params?.properties?.contexto) params.contexto = intent.contexto;
      return { intent, task: { target: { type: 'agent', id: agent.id }, action: cap.action, params, priority: intent.prioridad } };
    }

    const known = [...catalog.flatMap((m) => [m.id, ...m.aliases]), ...agents.map((a) => a.name)];
    throw notFound(`Destino desconocido o inactivo: "${intent.destino}". Destinos disponibles: ${known.join(', ') || 'ninguno'}`);
  }
}
