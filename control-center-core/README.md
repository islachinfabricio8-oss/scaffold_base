# Control Center Core

Núcleo central de **comunicación, administración, automatización y orquestación** de sistemas.
Control Center Core no es una aplicación especializada: es la plataforma matriz sobre la que se
integran futuras aplicaciones, servicios y herramientas mediante **módulos independientes**, y está
preparada para que asistentes como **Claude** sean la interfaz principal del usuario.

```
            Internet (HTTPS / WSS — sin red local compartida ni conexiones directas entre dispositivos)

 Clientes emisores        ┌──────────────────────── CONTROL CENTER HUB ────────────────────────┐        Agentes receptores
 (CLI, UI web, apps)  ──▶ │  Seguridad (Zero Trust) · Sesiones · Permisos · Auditoría          │ ◀────▶ (equipos remotos:
                          │  Gateway en tiempo real · Enrutamiento · Tareas · Supervisión      │         ejecutan tareas
 Claude (vía Claude   ──▶ │  Gestor de módulos ──▶ [módulo] [módulo] [módulo]  (aislados)      │         autorizadas)
 Connector / MCP)         └────────────────────────────────────────────────────────────────────┘
```

El núcleo actúa solo como **Administrador → Orquestador → Centro de comunicaciones → Gestor de
módulos → Supervisor**. Ninguna funcionalidad de negocio vive en el núcleo.

## Contenido

| Ruta | Rol |
|---|---|
| `src/core/` | Kernel, configuración, bus de eventos, logger, validación de esquemas |
| `src/hub/` | Servidor HTTP(S), gateway WebSocket, protocolo, dispositivos, tareas, supervisor, catálogo de operaciones |
| `src/modules/` | Descubrimiento, manifiestos, integridad/firma, host aislado (worker) y ciclo de vida de módulos |
| `src/security/` | Contraseñas, sesiones, MFA (TOTP), RBAC, detección de actividad sospechosa, cifrado en reposo |
| `src/audit/` | Registro y auditoría (incluye usuario y dispositivo en cada evento) |
| `src/memory/` | Memoria operativa centralizada: conversaciones, datos recordados y notas (independiente de la IA) |
| `src/data/` | SQLite embebido (WAL), migraciones, respaldos |
| `src/connectors/` | Traductor de intenciones y proveedor de contexto para asistentes |
| `src/sdk/` | SDK de conexión persistente (reconexión, acks, cola de salida) |
| `connectors/claude-connector/` | **Claude Connector** (servidor MCP stdio) |
| `agent/` | Agente receptor de referencia |
| `client/` | Cliente emisor (CLI `ccc`) |
| `ui/` | Interfaz web (estado, conexiones y conectores, módulos, eventos, tareas, memoria, administración) |
| `modules/` | Módulos instalados (incluye `system-info` y `documents` de referencia) |
| `settings/` | Configuración y claves públicas de editores de confianza |
| `docs/` | [Arquitectura](docs/ARCHITECTURE.md) · [Protocolo](docs/PROTOCOL.md) · [Módulos](docs/MODULES.md) · [Seguridad](docs/SECURITY.md) · [Trazabilidad de requisitos](docs/REQUIREMENTS.md) |

Requisitos: **Node.js ≥ 22.13**. Única dependencia de ejecución: `ws`.

## Inicio rápido (desarrollo local)

```bash
cd control-center-core
npm install
CCC_ADMIN_PASSWORD='cambie-esta-clave' npm start      # http://localhost:8443
```

Si no se define `CCC_ADMIN_PASSWORD`, el primer arranque crea el usuario `admin` con una contraseña
aleatoria que se muestra **una sola vez** en la consola.

```bash
# Cliente emisor
node client/ccc.js login --hub http://localhost:8443
node client/ccc.js modules enable documents
node client/ccc.js intent buscar sistema_documental "proyecto Alpha"
node client/ccc.js status

# Agente receptor (en cualquier equipo con Internet)
node client/ccc.js devices enroll "Servidor Madrid" agent     # muestra la credencial una vez
node client/ccc.js devices approve dev_xxxxxxxx               # RS-003: aprobación obligatoria
CCC_HUB_URL=http://localhost:8443 CCC_DEVICE_CREDENTIAL=dev_xxx.SECRETO node agent/agent.js
node client/ccc.js task agent dev_xxxxxxxx system.info --wait 5000
```

La interfaz web (mismo puerto) muestra estado general (servicios, módulos, dispositivos, memoria), conexiones
(conectados / desconectados / bloqueados y gestión de conectores de IA), módulos, eventos (con usuario y
dispositivo), tareas, memoria y administración, actualizándose cada segundo.

## Claude-first

El **Claude Connector** (`connectors/claude-connector/`) es un servidor MCP que se ejecuta junto a Claude
(Claude Desktop, Claude Code o una tablet con un cliente MCP) y se conecta al Hub como dispositivo de tipo
`assistant`. Claude interpreta el lenguaje natural y lo traduce a una **intención estructurada**:

```
"Busca información del proyecto Alpha"
        ▼  (Claude)
{ accion: "buscar", destino: "sistema_documental", contexto: "proyecto Alpha", prioridad: "normal" }
        ▼  (Hub: valida permisos, resuelve destino/acción, valida parámetros, audita)
módulo documents → acción buscar({ query: "proyecto Alpha" })
        ▼
resultado → Hub → Claude → usuario
```

La IA no reemplaza al núcleo: el Hub conserva la autoridad sobre ejecución, seguridad y auditoría, y el
asistente opera con el mínimo privilegio (intersección de su tipo y del rol de su propietario).

**Emisor Principal (RT-027 / RS-018):** la tablet del propietario, con Claude, puede designarse como único
origen de órdenes y administración. Se conecta con el **conector remoto** (`https://<hub>/mcp/<credencial>`,
para la app de Claude en tablet o móvil); la laptop y demás equipos quedan como agentes y recursos asistidos,
y la consola web como supervisión y emergencia. Claude Desktop actúa como **recurso asistido**: la tablet
le delega tareas a través del Hub (`delegar_tarea`) y él entrega los resultados (`completar_tarea`).

**Memoria centralizada (RT-026 / RS-017):** cada instancia de Claude (tablet, laptop…) es una sesión de IA
independiente; la continuidad vive en el Hub. Conversaciones, datos recordados, notas e historial de tareas
pertenecen al usuario y los ve cualquiera de sus dispositivos, de modo que un trabajo empezado en Claude
Tablet se continúa en Claude Laptop. El Hub no depende de ningún proveedor de IA. Ver
[connectors/claude-connector/README.md](connectors/claude-connector/README.md).

## Módulos

Un módulo es un directorio en `modules/` con un `module.json` (identidad, versión, dependencias, permisos,
acciones, integridad) y su código. El Hub lo **descubre, valida, verifica (SHA-256 y firma opcional
Ed25519), activa, desactiva, actualiza y elimina en caliente**, sin recompilar, reinstalar ni modificar el
núcleo. Cada módulo se ejecuta en un hilo aislado con límite de memoria, sin acceso a la base de datos, a
credenciales ni a las variables de entorno del núcleo; si falla o se cuelga, el supervisor lo detecta y lo
reinicia sin afectar a nada más. Guía completa: [docs/MODULES.md](docs/MODULES.md).

```bash
node scripts/module-integrity.js modules/mi-modulo            # calcula hashes de integridad
node scripts/module-integrity.js --keygen mi-editor            # par de claves de firma
node scripts/module-integrity.js modules/mi-modulo --sign mi-editor.private.pem --key-id mi-editor
```

## Publicación en Internet

El Hub debe tener una dirección pública HTTPS para que Claude en la tablet lo alcance desde cualquier lugar
(RT-028). Dos modos, sin cambiar el núcleo: **local publicado** (Hub en la laptop + Cloudflare Tunnel,
`deploy/windows/publicar-hub.ps1`; solo mientras la laptop esté encendida) y **cloud** (servidor con Docker).
Guía: [deploy/PUBLICACION.md](deploy/PUBLICACION.md).

## Despliegue en la nube

```bash
cd deploy
CCC_DOMAIN=hub.ejemplo.com CCC_ADMIN_PASSWORD='...' docker compose up -d
```

`deploy/docker-compose.yml` levanta el Hub con reinicio automático y **Caddy** como terminador TLS con
certificados automáticos. En producción (`NODE_ENV=production`) el Hub **se niega a arrancar** sin TLS
propio (`CCC_TLS_CERT`/`CCC_TLS_KEY`) o un terminador TLS declarado (`CCC_TRUST_PROXY=true`).

Variables principales: `CCC_HOME`, `CCC_CONFIG`, `CCC_PORT`, `CCC_HOST`, `CCC_TLS_CERT`, `CCC_TLS_KEY`,
`CCC_TRUST_PROXY`, `CCC_PUBLIC_URL`, `CCC_REQUIRE_HTTPS`, `CCC_DATA_DIR`, `CCC_LOG_DIR`, `CCC_MODULES_DIR`, `CCC_ADMIN_PASSWORD`, `CCC_LOG_LEVEL`.
Configuración completa: `settings/config.example.json` → copiar a `settings/config.json`.

## Pruebas

```bash
npm test
```

50 pruebas automatizadas cubren seguridad (bloqueo, MFA, sesiones, RBAC, revocación, bloqueo de IP),
módulos (integridad, aislamiento ante excepciones, cuelgues y agotamiento de memoria, gestión en caliente,
dependencias, capacidad 50/25, tiempos de arranque), comunicaciones extremo a extremo (agente, cola sin
conexión, reconexión, desconexión remota, 20 dispositivos concurrentes), Claude Connector (en proceso y
como proceso MCP real), memoria compartida entre asistentes y su aislamiento por usuario, Emisor Principal, conector remoto MCP por HTTPS, varias sesiones por asistente, tareas delegadas a Claude Desktop, HTTPS obligatorio tras un terminador TLS, recuperación tras reinicio, consultas sobre 1 millón de registros de auditoría y
HTTPS/WSS con certificado propio. Detalle requisito por requisito: [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md).

## Estado y límites conocidos de esta primera versión

- **Aislamiento de módulos**: los hilos aislados contienen fallos, cuelgues y consumo de memoria, y no
  exponen secretos por API ni por variables de entorno; no son un sandbox frente a código malicioso (un
  módulo podría usar `fs` directamente). La defensa actual es la verificación de integridad y la firma
  obligatoria (`modules.requireSignature`) de editores de confianza. Siguiente paso previsto: ejecutar
  módulos en procesos/contenedores con permisos del sistema operativo restringidos.
- **Escala**: un Hub único con SQLite cubre los objetivos actuales (20–100 dispositivos, 100 sol/min). Para
  escalar horizontalmente, el diseño aísla la persistencia y el bus de eventos para sustituirlos por
  PostgreSQL y un broker (NATS/Redis) sin cambiar los módulos ni el protocolo.
- **Disponibilidad 99,5 %** (RT-002): depende del despliegue (reinicio automático, monitorización externa,
  respaldos); el núcleo aporta arranque < 1 s, recuperación de tareas y reconexión automática.
