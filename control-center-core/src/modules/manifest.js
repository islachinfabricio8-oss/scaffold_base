// RT-022: identidad de módulos (ID único, nombre, versión, dependencias, permisos).
import fs from 'node:fs';
import path from 'node:path';
import { validate } from '../core/schema.js';
import { isValid, isValidRange } from '../core/semver.js';

export const MODULE_PERMISSIONS = {
  'events.publish': 'Publicar eventos en el bus del núcleo',
  storage: 'Almacenamiento clave-valor propio del módulo',
  'audit.write': 'Registrar eventos de auditoría propios',
  'files.own': 'Acceso a su propio directorio de datos',
};

const ACTION = {
  type: 'object',
  properties: {
    description: { type: 'string', maxLength: 500 },
    params: { type: 'object' },
    permission: { type: 'string', maxLength: 80 },
    intents: { type: 'array', maxItems: 30, items: { type: 'string', maxLength: 60 } },
    contextParam: { type: 'string', maxLength: 60 },
  },
  additionalProperties: false,
};

export const MANIFEST_SCHEMA = {
  type: 'object',
  required: ['id', 'name', 'version', 'main', 'actions', 'integrity'],
  additionalProperties: false,
  properties: {
    id: { type: 'string', pattern: '^[a-z0-9][a-z0-9._-]{1,63}$' },
    name: { type: 'string', minLength: 1, maxLength: 100 },
    version: { type: 'string', maxLength: 40 },
    description: { type: 'string', maxLength: 1000 },
    author: { type: 'string', maxLength: 200 },
    main: { type: 'string', maxLength: 200 },
    coreApi: { type: 'string', maxLength: 20 },
    aliases: { type: 'array', maxItems: 20, items: { type: 'string', maxLength: 60 } },
    dependencies: { type: 'object', additionalProperties: { type: 'string', maxLength: 40 } },
    permissions: { type: 'array', maxItems: 20, items: { type: 'string', enum: Object.keys(MODULE_PERMISSIONS) } },
    actions: { type: 'object', additionalProperties: ACTION },
    config: { type: 'object' },
    resources: {
      type: 'object',
      additionalProperties: false,
      properties: { memoryMb: { type: 'integer', minimum: 16, maximum: 1024 }, timeoutMs: { type: 'integer', minimum: 100, maximum: 600000 } },
    },
    integrity: {
      type: 'object',
      required: ['algorithm', 'files'],
      properties: { algorithm: { type: 'string', enum: ['sha256'] }, files: { type: 'object', additionalProperties: { type: 'string', pattern: '^[a-f0-9]{64}$' } } },
      additionalProperties: false,
    },
    signature: {
      type: 'object',
      required: ['keyId', 'value'],
      properties: { keyId: { type: 'string', pattern: '^[a-zA-Z0-9._-]{1,64}$' }, value: { type: 'string', maxLength: 200 } },
      additionalProperties: false,
    },
  },
};

export function loadManifest(dir) {
  const file = path.join(dir, 'module.json');
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) { return { ok: false, errors: [`module.json ilegible: ${err.message}`] }; }
  const errors = validate(MANIFEST_SCHEMA, manifest);
  if (!errors.length) {
    if (!isValid(manifest.version)) errors.push('version debe ser semver (x.y.z)');
    for (const [dep, range] of Object.entries(manifest.dependencies ?? {})) if (!isValidRange(range)) errors.push(`dependencia ${dep}: rango inválido ${range}`);
    if (manifest.dependencies?.[manifest.id]) errors.push('un módulo no puede depender de sí mismo');
    const main = path.resolve(dir, manifest.main);
    if (!main.startsWith(path.resolve(dir) + path.sep)) errors.push('main debe estar dentro del directorio del módulo');
    if (!Object.keys(manifest.actions).length) errors.push('el módulo debe declarar al menos una acción');
    for (const name of Object.keys(manifest.actions)) if (!/^[a-zA-Z][a-zA-Z0-9._-]{0,63}$/.test(name)) errors.push(`nombre de acción inválido: ${name}`);
  }
  return errors.length ? { ok: false, errors, manifest } : { ok: true, manifest };
}
