# Arquitectura

## Componentes

| Componente | Dónde se ejecuta | Responsabilidad |
|---|---|---|
| **Control Center Hub** (`src/`) | Servidor/VM/contenedor en la nube | Usuarios, dispositivos, sesiones, permisos, autenticación, auditoría, módulos, supervisión, enrutamiento, coordinación, asistentes |
| **Clientes emisores** (`client/`, `ui/`, cualquier app) | Cualquier dispositivo con Internet | Enviar órdenes, consultar, visualizar, administrar lo autorizado. Sin lógica crítica |
| **Agentes receptores** (`agent/`) | Equipos remotos | Conexión persistente, recibir y ejecutar tareas autorizadas, reportar resultados y estado |
| **Claude Connector** (`connectors/claude-connector/`) | Junto a Claude | Puente MCP ⇄ Hub; Claude traduce lenguaje natural a intenciones |

Toda comunicación pasa por el Hub. Los dispositivos nunca se conectan entre sí: un agente detrás de un NAT
o en otro país solo necesita conexión saliente HTTPS/WSS hacia el Hub.

## Capas del núcleo

```
                ┌───────────────────────────── Interfaces ─────────────────────────────┐
                │  REST /api/*  (http-server.js)     WebSocket /ws  (ws-gateway.js)     │
                └───────────────┬──────────────────────────────┬────────────────────────┘
                                ▼                              ▼
                ┌──────────── Catálogo único de operaciones (operations.js) ────────────┐
                │  permiso requerido por operación · misma lógica para REST y RPC       │
                └───────┬──────────┬──────────┬───────────┬───────────┬────────────────┘
                        ▼          ▼          ▼           ▼           ▼
                   AuthService DeviceService TaskService ModuleManager MemoryService · IntentTranslator / ContextProvider
                        │          │          │           │
                        └──────────┴────┬─────┴───────────┘
                                        ▼
               EventBus (desacoplamiento) · AuditLog · SecurityGuard · Supervisor · Metrics
                                        ▼
                         SQLite (WAL) · Respaldos · Logs JSONL
```

- **Kernel** (`src/core/kernel.js`): ensambla los servicios, aplica la política de transporte, crea el
  administrador inicial, recupera tareas tras una caída, inicia módulos, temporizadores y supervisor.
- **Catálogo de operaciones** (`src/hub/operations.js`): cada operación declara el permiso que exige. REST
  y RPC por WebSocket llaman a la misma función, así que no hay caminos alternativos sin control.
- **Bus de eventos**: los componentes publican hechos (`modules.changed`, `device.revoked`,
  `security.alert`, `task.updated`...) y otros reaccionan sin dependencias directas. Un suscriptor que
  falla no afecta al emisor.

## Flujo operativo

```
Cliente emisor ──rpc tasks.submit / POST /api/tasks──▶ Hub
   Hub: autentica → verifica estado del dispositivo → permiso → valida destino/acción/parámetros → registra (queued) → audita
   ├─ destino módulo: ModuleManager.invoke → worker aislado → resultado
   └─ destino agente: task.dispatch (confiable, con ack y reintentos) ──▶ Agente
                      Agente: lista blanca local + validación → ejecuta → task.result (confiable) ──▶ Hub
   Hub: completa la tarea → audita → task.update al emisor (si está conectado) / disponible por consulta
```

Si el agente está desconectado, la tarea queda en cola (`queued`) y se entrega por prioridad cuando se
reconecta (sincronización de estado). Las tareas sin entregar expiran tras `comms.queuedTaskTtlMs`.

## Intenciones (Claude-first)

```
Usuario ──lenguaje natural──▶ Claude ──intents.submit {accion, destino, contexto, prioridad, parametros}──▶ Hub
Hub (IntentTranslator):
  destino → módulo activo (id, alias del manifiesto o nombre) o agente aprobado (id o nombre)
  accion  → acción del módulo (nombre o sinónimos `intents` declarados) o capacidad del agente
  contexto→ parámetro declarado en `contextParam`
  → TaskService.submit (mismas validaciones que cualquier tarea) → resultado → Claude → usuario
```

El asistente recibe errores explicativos (acciones y destinos disponibles) para corregirse a sí mismo, y
puede simular (`dryRun`) la resolución sin ejecutar.

## Memoria operativa y conectores de IA (RT-026 / RS-017)

`MemoryService` (`src/memory/`) guarda en el Hub, por **usuario** (no por dispositivo ni por IA):
conversaciones con sus mensajes (rol, dispositivo de origen, tarea asociada), datos recordados (clave →
valor JSON) y notas de contexto. Las sesiones de IA son independientes entre sí; todas las del mismo
usuario sincronizan identidad, contexto, memoria e historial de tareas a través del Hub. Otro usuario no
puede verla (404), un dispositivo solo accede con `memory.read` / `memory.write` (tipo ∩ rol del
propietario) y cada escritura queda auditada con usuario y dispositivo.

Los asistentes se conectan como dispositivos `assistant` mediante **conectores** independientes del
núcleo. El conector informa de su proveedor y protocolo (`connectors.list`); cambiar o añadir un proveedor
de IA no requiere tocar el núcleo, los módulos ni la memoria.

## Modelo de Emisor Único (RT-027 / RS-018 / RA-001 / RE-001)

```
Usuario → Claude Tablet (Emisor Principal, conector MCP por HTTPS) → Hub → agentes (laptop, servidores) → recursos
```

`EmitterPolicy` (`src/security/emitter-policy.js`) se aplica en `runOperation`, después del control por
roles: si hay un Emisor Principal designado, las operaciones que emiten o administran solo se aceptan desde
él. Los demás dispositivos son receptores operativos; la consola web, de supervisión y emergencia.

## Arquitectura cloud pública (v1.1: RT-028 / RT-029 / RT-030 / RS-019 / RS-020 / RE-002)

```
Usuario → Claude Tablet (único emisor) → Internet → Hub (fuente de verdad, HTTPS) → Agente (laptop) → recursos locales
                                                       └→ Claude Desktop (recurso asistido: tareas delegadas)
```

- El Hub se publica con HTTPS en modo cloud o en modo local publicado (Cloudflare Tunnel), sin cambios del
  núcleo ([deploy/PUBLICACION.md](../deploy/PUBLICACION.md)).
- Claude Tablet no accede a nada de la laptop directamente: todo pasa por el Hub, que enruta a agentes,
  módulos o asistentes. Claude Desktop recibe tareas delegadas (`target.type = "assistant"`), las toma y
  entrega resultados; nunca tiene autoridad de control.
- La memoria del Hub (`memory.get`) incluye estado operativo y tareas: ningún asistente es fuente oficial.

## Persistencia

SQLite embebido (`node:sqlite`) en modo WAL: usuarios, sesiones, dispositivos, auditoría (con índices por
fecha, evento, severidad, origen, actor, usuario y dispositivo), módulos, almacenamiento clave-valor por
módulo, tareas y memoria operativa (conversaciones, mensajes, datos recordados y notas). Respaldos en caliente con `VACUUM INTO` cada 24 h y bajo demanda. Secretos sensibles (semillas
MFA) cifrados con AES-256-GCM usando una clave maestra local (`data/keys/master.key`, permisos 0600).

## Escalabilidad

- **Vertical**: límites configurables (conexiones, módulos activos, memoria por módulo).
- **Horizontal (evolución)**: el estado compartido está concentrado en la base de datos y el bus de
  eventos. Sustituir SQLite por PostgreSQL y el `EventBus` en memoria por un broker permite ejecutar
  varias instancias del Hub detrás de un balanceador con afinidad de WebSocket, sin tocar módulos,
  agentes, clientes ni el protocolo.
