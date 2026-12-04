# Trazabilidad de requisitos

Estado: **✔ verificado** por prueba automatizada (`npm test`) · **◐ implementado** (sin prueba automatizada específica) · **◇ depende del despliegue**.

Mediciones de referencia en un contenedor Linux de desarrollo (Node 22):
arranque 66 ms sin módulos / 195 ms con 10 / 370 ms con 25 activos; RSS 99 MB / 213 MB / 375 MB;
p95 < 500 ms con 20 dispositivos concurrentes (≈ 70 ms observados en la UI); consultas de auditoría sobre 1 M de registros muy por debajo de 5 s.

## Requisitos técnicos

| ID | Requisito | Implementación | Estado / prueba |
|---|---|---|---|
| RT-001 | Inicio ≤ 5 s (10 módulos), ≤ 10 s (50) | Activación paralela por niveles de dependencia (`ModuleManager.init`) | ✔ `modules.test.js` (10 y 50 módulos) |
| RT-002 | Disponibilidad 99,5 % | Reinicio automático (Docker `restart`), recuperación de tareas, reconexión de agentes, healthcheck TCP | ◇ `deploy/docker-compose.yml` |
| RT-003 | 20 dispositivos (objetivo 100) | `comms.maxConnections = 100` | ✔ 20 concurrentes en `e2e.test.js` |
| RT-004 | Respuesta < 500 ms | Métricas p50/p95/p99 en `status.metrics.latencyMs` | ✔ p95 < 500 ms con 20 dispositivos |
| RT-005 | Entrega ≥ 99,5 % | Mensajes confiables con ack, reintentos, deduplicación, bandeja de salida persistente durante desconexión, cola de tareas para agentes offline; métrica `deliveryRate` | ✔ `e2e.test.js` (cola offline, 120 tareas, tasa ≥ 99,5 %) |
| RT-006 | Reconexión: 1.er intento < 5 s, luego cada 10 s | `HubConnection` (`firstRetryMs` 2 s, `retryMs` 10 s) | ✔ reconexión tras corte < 5 s |
| RT-007 | Carga de módulos media < 2 s, máx. 5 s | `loadMs` por módulo; `loadTimeoutMs` 5 s aborta la carga | ✔ |
| RT-008 | 50 instalados / 25 activos | `maxInstalled`, `maxActive` | ✔ (51.º módulo rechazado, 25 activos) |
| RT-009 | 100 % de eventos auditables | `AuditLog.record` en autenticación, sesiones, conexiones, módulos, tareas, memoria, errores, seguridad, respaldos, sistema; cada registro incluye usuario y dispositivo | ✔ campos obligatorios, eventos clave y filtros por usuario/dispositivo |
| RT-010 | Retención ≥ 365 días | `audit.retentionDays` (la configuración rechaza < 365), purga y rotación de logs diarios | ◐ validación ✔ en `unit.test.js` |
| RT-011 | 100 % autenticado, 0 anónimos | Toda ruta `/api/*` exige sesión o credencial; `/healthz` desactivado por defecto | ✔ `security.test.js` |
| RT-012 | Cierre tras 30 min de inactividad | `sessionIdleMinutes: 30`, verificación en cada uso + barrido periódico | ✔ (con umbral reducido en la prueba) |
| RT-013 | Integridad antes de ejecutar | SHA-256 de todos los archivos de código, sin archivos no declarados ni enlaces, firma Ed25519 opcional/obligatoria; en cada activación | ✔ módulo alterado y archivo infiltrado rechazados |
| RT-014 | RAM ≤ 250 MB (sin módulos), ≤ 1 GB (10), ≤ 2 GB | Límite de heap por módulo; vigilancia de RSS con alertas a 1 GB y 2 GB | ✔ < 1 GB con 10 módulos; medido 99 MB / 213 MB |
| RT-015 | 20 dispositivos, 10 módulos, 100 sol/min | — | ✔ 20 dispositivos × 6 tareas concurrentes |
| RT-016 | Recuperación ≤ 10 s | Arranque < 1 s, re-encolado de tareas de agentes, fallo explícito de tareas de módulos interrumpidas, reconexión automática | ✔ reinicio del núcleo y reconexión del agente < 10 s |
| RT-017 | Respaldos manuales y cada 24 h | `BackupService` (`VACUUM INTO`), retención configurable, respaldo al arrancar si el último es antiguo | ✔ respaldo manual restaurable |
| RT-018 | Consultas < 5 s sobre 1 M registros | Índices por fecha, evento, severidad, origen y actor; paginación por cursor | ✔ 1 M de registros |
| RT-019 | Actualización visual cada 1 s | La UI consulta el estado cada 1000 ms | ◐ `ui/app.js` |
| RT-020 | Sin recompilar/reinstalar/modificar núcleo | Módulos como directorios autodescubiertos | ✔ alta, actualización y baja en caliente |
| RT-021 | Nuevos módulos sin rediseño | Contrato estable: manifiesto + `activate(ctx)` | ✔ |
| RT-022 | ID, nombre, versión, dependencias, permisos | Esquema de manifiesto validado | ✔ |
| RT-023 | Fallo aislado | Worker por módulo con límite de memoria; reinicio con espera creciente | ✔ excepción, cuelgue y agotamiento de memoria |
| RT-024 | Activar/desactivar/actualizar sin reinicio | `enable`, `disable`, `reload` | ✔ |
| RT-025 | Fallos detectados < 10 s | Latidos de dispositivos (umbral 9 s) y ping a módulos (umbral 9 s) | ✔ módulo colgado y dispositivo silencioso |
| RT-027 | Emisor Principal único | `EmitterPolicy` + `devices.primary.set`: con un emisor designado, toda operación que emite o administra (`tasks.submit`, `intents.submit`, `modules.*`, `devices.*`, `users.*`, `security.*`, `backups.*`) solo se acepta desde él; la consola web queda en supervisión y emergencia | ✔ `emitter.test.js` |
| RT-028 | Publicación remota del Hub (HTTPS) | Modo cloud (`deploy/docker-compose.yml`: Caddy o Cloudflare Tunnel) y modo local publicado (`deploy/windows/publicar-hub.ps1`: Cloudflare Tunnel); `CCC_PUBLIC_URL` mostrado en el panel; guía en [deploy/PUBLICACION.md](../deploy/PUBLICACION.md) | ✔ `cloud.test.js` (detrás de terminador TLS) · ◇ certificado según despliegue |
| RT-029 | Operación global (redes, ciudades, países distintos) | Toda comunicación es saliente hacia el Hub (HTTPS/WSS); sin red local, IP privadas ni VPN; reconexión automática | ✔ `e2e.test.js` (dispositivos solo vía Hub) · ◇ red real |
| RT-030 | Sincronización de estado mediante la memoria central | `memory.get` reúne memoria, tareas activas y recientes, tareas delegadas y resumen del ecosistema; tablet, Claude Desktop, agentes y módulos se coordinan solo a través del Hub | ✔ `cloud.test.js` |
| RT-026 | Memoria operativa centralizada, independiente de la IA | `MemoryService`: conversaciones, mensajes, datos recordados y notas por usuario en la BD del Hub; API REST/RPC, herramientas del conector y pestaña *Memoria* | ✔ `memory.test.js` |

## Requisitos de seguridad

| ID | Requisito | Implementación | Estado / prueba |
|---|---|---|---|
| RS-001 | Autenticación obligatoria | Ver RT-011; WebSocket exige `auth` en 5 s | ✔ |
| RS-002 | Identidad única de dispositivos | `dev_<80 bits>` + secreto de 256 bits | ✔ |
| RS-003 | Aprobación para registrar dispositivos | Estado `pending` hasta aprobación de un administrador | ✔ |
| RS-004 | Tráfico cifrado | HTTPS/WSS (TLS ≥ 1.2) o terminador TLS; arranque bloqueado en producción sin cifrado; HSTS | ✔ HTTPS + WSS con certificado; rechazo sin TLS |
| RS-005 | Sesiones seguras | Tokens opacos hasheados, inactividad/absoluta, revocación, rotación al cambiar credenciales | ✔ |
| RS-006 | MFA | TOTP RFC 6238 con protección anti-reutilización; semilla cifrada | ✔ |
| RS-007 | Roles | `admin`, `operator`, `viewer` + permisos por operación | ✔ |
| RS-008 | Auditoría de seguridad | Severidades `security`/`critical`; vista de Eventos | ✔ |
| RS-009 | Detección de actividad sospechosa | `SecurityGuard`: fallos por IP, límites de tasa, mensajes inválidos, dispositivos revocados, tareas ajenas | ✔ bloqueo de IP |
| RS-010 | Bloqueo tras 5 intentos, ≥ 15 min | Configuración validada (≥ 15 min) | ✔ |
| RS-011 | Revocación inmediata | Revocar/rotar corta la conexión activa al instante | ✔ |
| RS-012 | Desconexión remota por administradores | `devices.disconnect` (código 4001, sin reconexión) | ✔ |
| RS-013 | Mínimo privilegio | Permisos de dispositivo = tipo ∩ rol del propietario; asistentes sin permisos administrativos | ✔ |
| RS-014 | Módulos aislados de credenciales y datos sensibles | Sin BD, sesiones, credenciales ni entorno; solo contexto mediado por permisos | ✔ entorno vacío (ver límites en README) |
| RS-015 | Recuperación ante incidentes ≤ 30 min | Procedimientos en [SECURITY.md](SECURITY.md), respaldos, revocación | ◐ |
| RS-016 | Zero Trust | Verificación de identidad, estado y permiso en cada solicitud y cada mensaje | ✔ |
| RS-018 | Protección del Emisor Principal | Designarlo o retirarlo desde la consola exige reconfirmar la contraseña; solo `assistant`/`client` aprobados; auditoría `device.primary_*` y `security.emitter_denied`; revocar el emisor (p. ej. tablet perdida) devuelve el control a los roles (RS-015) | ✔ `emitter.test.js` |
| RS-019 | Protección del Hub público | `hub.requireHttps` (automático en producción): 426 a todo tráfico externo no cifrado, también WebSocket; IP real tras Cloudflare/Caddy; autenticación previa y sesiones con caducidad; aviso de renovación de credenciales (`deviceCredentialMaxAgeDays`) y rotación; límites de tasa y bloqueo de IP | ✔ `cloud.test.js` |
| RS-020 | Aislamiento de recursos privados | El agente no abre puertos (conexión saliente); en modo local publicado el Hub escucha en 127.0.0.1 y el túnel es la única entrada; los recursos solo se alcanzan por tareas autorizadas y auditadas (Hub → Agente / asistente delegado) | ◐ diseño + `e2e.test.js` |
| RS-017 | Independencia de sesiones de IA | Cada asistente es un dispositivo propio con su credencial; el Hub sincroniza identidad, contexto, memoria e historial de tareas entre los del mismo usuario; aislamiento entre usuarios y `memory.write` sujeto al rol | ✔ `memory.test.js` (Tablet → Laptop, usuario ajeno, rol de solo lectura) |

## Requisitos arquitectónicos y estratégicos

| ID | Requisito | Implementación | Estado / prueba |
|---|---|---|---|
| RA-001 | Jerarquía de identidades; control por rol y no solo por dispositivo | Usuario → Emisor Principal → Hub → agentes → recursos. El Emisor Principal opera con los permisos del rol de su propietario; los demás dispositivos con tipo ∩ rol; la política de emisor único se suma a ambos | ✔ `emitter.test.js` |
| RE-002 | Fuente única de verdad | Estado, memoria, contexto, historial, identidad y tareas viven en la BD del Hub; los asistentes solo son interfaces (el conector no tiene autoridad: cada operación se valida en el Hub). Claude Desktop actúa como recurso asistido mediante tareas delegadas (`delegar_tarea` → `tareas_delegadas` / `completar_tarea`) | ✔ `cloud.test.js` |
| RE-001 | Control centralizado desde la tablet | Claude Tablet como Emisor Principal mediante el conector remoto (MCP por HTTPS, `/mcp`); laptop y demás equipos como agentes o asistentes receptores | ✔ `emitter.test.js` (tablet por MCP HTTPS, laptop rechazada al emitir) |
