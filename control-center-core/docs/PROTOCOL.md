# Protocolo de comunicaciones (v1)

Transporte: WebSocket sobre TLS (`wss://<hub>/ws`). Mensajes JSON con el sobre:

```json
{ "v": 1, "id": "uuid", "type": "rpc", "ts": 1733280000000, "ref": "id-de-mensaje-relacionado", "payload": {} }
```

- `id` único por mensaje (deduplicación en ambos extremos).
- `ref` relaciona respuestas y confirmaciones con el mensaje original.
- Sobres y `payload` se validan contra esquemas; campos desconocidos en el sobre se rechazan.
- Tamaño máximo por mensaje: `comms.maxMessageBytes` (1 MiB por defecto).

## Sesión

1. El dispositivo abre el WebSocket y envía `auth { credential, agentVersion }` en menos de 5 s.
2. El Hub responde `auth.ok { deviceId, name, kind, permissions, heartbeatIntervalMs, serverTime }` o
   `auth.error` y cierra (4402 pendiente de aprobación, 4403 rechazado).
3. El dispositivo envía `heartbeat` cada `heartbeatIntervalMs` (3 s). Sin latido durante 9 s queda
   marcado *sin respuesta*; con 27 s de silencio se cierra la conexión.
4. Cada mensaje posterior vuelve a verificar que el dispositivo sigue aprobado (Zero Trust).

Una conexión nueva del mismo dispositivo reemplaza a la anterior (4409).

## Tipos de mensaje

| Dirección | Tipo | Confiable (ack) | Descripción |
|---|---|---|---|
| D → H | `auth` | | Autenticación con credencial de dispositivo |
| D → H | `heartbeat` | | Latido, opcionalmente con métricas |
| D → H | `state.report` | | Estado operativo; los agentes anuncian aquí sus `capabilities` |
| D → H | `rpc { method, params }` | | Invoca una operación del catálogo (mismo permiso que REST) |
| D → H | `task.result { taskId, ok, result, error }` | ✔ | Resultado de una tarea (solo agentes, solo tareas propias) |
| D → H | `task.progress` | | Progreso de una tarea |
| D → H | `subscribe { topics }` | | `tasks`, `modules`, `devices`, `alerts` (según permisos) |
| ambos | `ack` (`ref`) | | Confirmación de recepción |
| H → D | `auth.ok` / `auth.error` | | Resultado de autenticación |
| H → D | `heartbeat.ok` | | Respuesta al latido |
| H → D | `rpc.result { ok, data \| error }` | | Respuesta a `rpc` (`ref` = id de la solicitud) |
| H → D | `task.dispatch { taskId, action, params, priority }` | ✔ | Orden para un agente |
| H → D | `task.update` | ✔ (final) | Cambio de estado de una tarea enviada por el dispositivo |
| H → D | `event { topic, event, data }` | | Notificaciones suscritas |
| H → D | `session.end { reason }` | | Aviso previo a una desconexión remota |
| H → D | `error { code, message }` | | Mensaje inválido o no permitido |

## Entrega confiable

Los mensajes confiables se reenvían cada `ackTimeoutMs` (3 s) hasta recibir `ack` o agotar `maxRetries`.
El receptor confirma **antes** de procesar y descarta duplicados por `id`, de modo que la entrega es
*al-menos-una-vez* con procesamiento idempotente. El SDK conserva en su bandeja de salida los mensajes
confiables durante desconexiones y los reenvía tras reconectar. La tasa de entrega se expone en
`status.communications.deliveryRate`.

## Reconexión (SDK)

Primer reintento a los 2 s (< 5 s) y luego cada 10 s (RT-006). No se reconecta tras revocación (4403),
desconexión remota por un administrador (4001) o reemplazo de sesión (4409). En estado pendiente de
aprobación (4402) se sigue reintentando, de forma que el dispositivo entra en cuanto se aprueba.

## Códigos de cierre

| Código | Significado |
|---|---|
| 4001 | Desconexión remota por un administrador |
| 4400 | Mensajes inválidos |
| 4401 | Autenticación ausente o fuera de plazo |
| 4402 | Dispositivo pendiente de aprobación |
| 4403 | Credencial rechazada / dispositivo revocado o no autorizado |
| 4409 | Sesión reemplazada por otra conexión del mismo dispositivo |
| 4010 | Cambió el rol o el estado del propietario: el SDK se reconecta y obtiene los permisos vigentes |
| 1001 | Hub detenido |

## Sesiones por dispositivo

Un agente mantiene una sola sesión (la nueva reemplaza a la anterior con el código 4409). Asistentes y
clientes admiten hasta `comms.maxSessionsPerDevice` (5) sesiones simultáneas con la misma credencial; al
superarlo se cierra la más antigua. Cambiar el Emisor Principal fuerza la reautenticación (4010) de
asistentes y clientes para aplicar los nuevos permisos.

## Métodos RPC

Los mismos nombres que el catálogo de operaciones (`src/hub/operations.js`): `status.get`,
`capabilities.list`, `context.get`, `context.note`, `devices.list`, `modules.list`, `tasks.submit`,
`tasks.get`, `tasks.list`, `tasks.cancel`, `intents.submit`, `audit.query`, `memory.get`,
`memory.conversations.(list|start|get|append|close)`, `memory.facts.(list|set|delete)`, `connectors.list`,
`devices.primary.(get|set|clear)`, `tasks.delegated`, `tasks.claim`, `tasks.report` (destino de tarea `assistant`), y los administrativos
(`devices.*`, `modules.*`, `users.*`, `sessions.*`, `backups.*`) que los tipos de dispositivo actuales no
pueden invocar por diseño.

## API REST

Equivalente para clientes HTTP (UI, CLI, integraciones). Autenticación: `Authorization: Bearer <token de
sesión>` o `Authorization: Device <credencial>`. Rutas principales:

```
POST /api/auth/login | /api/auth/logout | /api/auth/password | /api/auth/mfa/setup | /api/auth/mfa/enable
GET  /api/auth/me     GET /api/status     GET /api/capabilities     GET /api/context   POST /api/context/notes
GET|POST /api/devices      POST /api/devices/:id/(approve|revoke|rotate|disconnect)   DELETE /api/devices/:id
GET  /api/modules   POST /api/modules/rescan   POST /api/modules/:id/(enable|disable|reload)   PUT /api/modules/:id/config   DELETE /api/modules/:id
GET|POST /api/tasks   GET /api/tasks/:id?wait=ms   POST /api/tasks/:id/cancel   POST /api/intents
GET  /api/audit?from&to&event&eventPrefix&severity&source&actor&user&device&result&before&limit
GET  /api/memory?conversations&notes   GET|POST /api/memory/conversations   GET /api/memory/conversations/:id?limit&before
POST /api/memory/conversations/:id/(messages|close)   GET /api/memory/facts   PUT|DELETE /api/memory/facts/:key
GET  /api/connectors   GET /api/emitter   POST /api/devices/:id/primary {password}   POST /api/emitter/clear {password}
POST /mcp/<credencial> | POST /mcp (Authorization: Bearer <credencial>)   — Claude Connector remoto (MCP Streamable HTTP, respuestas JSON)
GET|POST /api/users   PATCH /api/users/:id   POST /api/users/:id/(unlock|reset-password|mfa/disable)   GET /api/roles
GET  /api/sessions   DELETE /api/sessions/:id   POST /api/security/unblock-ip
GET|POST /api/backups   GET /api/settings
```

Errores: `{ "error": { "code", "message", "details" } }` con códigos HTTP 400/401/403/404/409/413/415/423/429/503/504.
