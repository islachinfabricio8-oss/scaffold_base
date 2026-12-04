# Desarrollo de módulos

Toda capacidad futura de la plataforma se implementa como módulo. El núcleo no cambia.

## Estructura

```
modules/mi-modulo/
├── module.json      # identidad y contrato
├── index.js         # punto de entrada (manifest.main)
└── lib/…            # código adicional (todo archivo de código debe figurar en integrity.files)
```

## Manifiesto (`module.json`)

```jsonc
{
  "id": "inventario",                       // único: [a-z0-9][a-z0-9._-]{1,63}
  "name": "Inventario",
  "version": "1.2.0",                       // semver
  "description": "Consulta y actualiza el inventario.",
  "main": "index.js",
  "aliases": ["almacen", "stock"],          // nombres que un asistente puede usar como destino
  "dependencies": { "documents": "^1.0.0" },// *, x.y.z, ^x.y.z, ~x.y.z, >=x.y.z
  "permissions": ["storage", "events.publish", "audit.write", "files.own"],
  "actions": {
    "consultar": {
      "description": "Existencias de un artículo.",
      "intents": ["consultar", "buscar", "ver"],   // sinónimos para traducción de intenciones
      "contextParam": "articulo",                  // el "contexto" de una intención llena este parámetro
      "permission": "modules.invoke",              // permiso del llamante (por defecto modules.invoke)
      "params": {
        "type": "object",
        "required": ["articulo"],
        "properties": { "articulo": { "type": "string", "maxLength": 100 } },
        "additionalProperties": false
      }
    }
  },
  "config": { "almacen": "central" },         // valores por defecto; el administrador puede sobrescribirlos
  "resources": { "memoryMb": 128, "timeoutMs": 15000 },
  "integrity": { "algorithm": "sha256", "files": { "index.js": "…" } },
  "signature": { "keyId": "mi-editor", "value": "…" }   // opcional; obligatoria con modules.requireSignature
}
```

### Permisos del módulo

| Permiso | Concede |
|---|---|
| `storage` | `ctx.storage.get/set/delete/keys` — almacén clave-valor propio (256 KB por valor, 1000 claves) |
| `events.publish` | `ctx.emit(evento, datos)` — publicar en el bus del núcleo |
| `audit.write` | `ctx.audit({ event, action, result, finalState, details })` — auditoría propia (`module.<id>.<event>`) |
| `files.own` | `ctx.dataDir` — directorio propio `data/modules/<id>/` |

Un módulo no recibe nunca la base de datos, credenciales, sesiones ni variables de entorno del núcleo.

## Código

```js
// index.js
export default {
  async activate(ctx) {
    // ctx.manifest, ctx.config, ctx.log.{debug,info,warn,error}, ctx.storage, ctx.emit, ctx.audit, ctx.dataDir
    return {
      async consultar({ articulo }, { caller, taskId }) {
        const stock = (await ctx.storage.get(`stock:${articulo}`)) ?? 0;
        return { articulo, stock, almacen: ctx.config.almacen };
      },
    };
  },
  async deactivate() { /* liberar recursos */ },
};
```

- Los parámetros llegan ya validados contra `params` (con valores por defecto aplicados).
- Lo que devuelva la acción es el resultado de la tarea (JSON serializable, máx. 1 MB).
- Una excepción convierte la tarea en `failed` con el mensaje de error.

## Integridad y firma

```bash
node scripts/module-integrity.js modules/inventario             # recalcula integrity.files
node scripts/module-integrity.js --keygen mi-editor             # settings/trusted-keys/mi-editor.pem + clave privada local
node scripts/module-integrity.js modules/inventario --sign mi-editor.private.pem --key-id mi-editor
```

Antes de **cada** activación el núcleo comprueba que:
1. cada archivo declarado existe, no es un enlace simbólico y su SHA-256 coincide;
2. no hay archivos de código (`.js .mjs .cjs .node .wasm`) sin declarar;
3. si hay firma, es válida para una clave de `settings/trusted-keys/`; si `modules.requireSignature` está
   activo, la firma es obligatoria.

## Ciclo de vida

| Operación | API | Efecto |
|---|---|---|
| Instalar | copiar el directorio a `modules/` | Se detecta automáticamente (vigilancia del directorio) o con *rescan* |
| Activar | `POST /api/modules/:id/enable` | Verifica dependencias e integridad, inicia el worker (≤ 5 s); activa dependencias si hace falta |
| Desactivar | `POST /api/modules/:id/disable` | Rechaza si otros módulos activos dependen de él, salvo `{ "cascade": true }` |
| Actualizar | sustituir archivos + `POST /api/modules/:id/reload` | Relee manifiesto, verifica y reinicia solo ese módulo |
| Configurar | `PUT /api/modules/:id/config` | Se aplica en la siguiente recarga |
| Eliminar | `DELETE /api/modules/:id` | Lo detiene y mueve su directorio a `data/trash/` |

Estados: `inactive`, `starting`, `active`, `stopping`, `failed`, `invalid`, `missing`.

## Aislamiento y supervisión

- Cada módulo corre en su propio *worker thread* con límite de heap (`resources.memoryMb`).
- Excepciones no controladas, agotamiento de memoria o salida inesperada → `failed`, auditoría y reinicio
  automático con espera creciente (máx. `modules.maxRestarts` en `restartWindowMs`).
- El supervisor envía *ping* periódicos; un módulo bloqueado (bucle infinito) sin responder durante
  `failureThresholdMs` se termina y reinicia.
- Las llamadas en curso a un módulo que falla se rechazan; el resto del sistema sigue operando.
