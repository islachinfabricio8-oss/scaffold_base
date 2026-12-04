# Claude Connector

Puente entre **Claude** y **Control Center Core** basado en el [Model Context Protocol](https://modelcontextprotocol.io).
Se ofrece de dos formas, con las mismas herramientas:

| Forma | Para | Cómo llega al Hub |
|---|---|---|
| **Remota** (MCP por HTTPS, servida por el Hub en `/mcp`) | Claude en **tablet**, móvil o claude.ai (no pueden ejecutar programas locales) | Las peticiones salen de la nube de Anthropic hacia el Hub: el Hub debe estar publicado en Internet con HTTPS |
| **Local** (stdio, `mcp-server.js`) | Claude Desktop y Claude Code en un ordenador | El conector abre una conexión WSS persistente con el Hub |

En ambos casos el asistente es un dispositivo de tipo `assistant`. No se necesita red local compartida ni
conexión directa con otros dispositivos. Varias sesiones pueden usar la misma credencial a la vez (por
ejemplo el chat de Claude Desktop y Claude Code en la misma laptop); para identificarlas por separado en la
auditoría, registre un dispositivo para cada una.

```
Usuario ⇄ Claude ⇄ Claude Connector (MCP) ⇄ Control Center Hub ⇄ Módulo / Agente
```

## 1. Registrar el dispositivo asistente

```bash
ccc login --hub https://hub.ejemplo.com
ccc devices enroll "Claude Tablet" assistant     # muestra la credencial UNA sola vez
# Un administrador debe aprobarlo (RS-003):
ccc devices approve dev_xxxxxxxx
```

Los permisos efectivos del asistente son la intersección entre los del tipo `assistant` y el rol del usuario
propietario (mínimo privilegio). Un asistente nunca puede gestionar usuarios, módulos ni dispositivos.

## 2a. Claude en la tablet (Emisor Principal) — conector remoto

1. Publique el Hub en Internet con HTTPS: guía en [deploy/PUBLICACION.md](../../deploy/PUBLICACION.md) (modo cloud, o
   modo local publicado con Cloudflare Tunnel desde la laptop).
2. En la app o web de Claude: *Configuración → Conectores → Añadir conector personalizado*, con la URL:

   ```
   https://hub.ejemplo.com/mcp/dev_xxxxxxxx.SECRETO
   ```

   La URL contiene la credencial del dispositivo: trátela como una contraseña. Si se expone, rótela o revóquela
   desde el panel (efecto inmediato). Clientes que permitan cabeceras pueden usar `POST /mcp` con
   `Authorization: Bearer dev_xxxxxxxx.SECRETO`.
3. Designe la tablet como **Emisor Principal** (panel → Administración → *Hacer Emisor Principal*).

Cada petición se vuelve a autenticar; las sesiones MCP caducan tras 30 min de inactividad (RT-012).

## 2b. Claude Desktop / Claude Code en un ordenador — conector local

**Claude Code**

```bash
claude mcp add control-center \
  -e CCC_HUB_URL=https://hub.ejemplo.com \
  -e CCC_DEVICE_CREDENTIAL=dev_xxxxxxxx.SECRETO \
  -- node /ruta/control-center-core/connectors/claude-connector/mcp-server.js
```

**Claude Desktop** (`claude_desktop_config.json`)

```json
{
  "mcpServers": {
    "control-center": {
      "command": "node",
      "args": ["/ruta/control-center-core/connectors/claude-connector/mcp-server.js"],
      "env": {
        "CCC_HUB_URL": "https://hub.ejemplo.com",
        "CCC_DEVICE_CREDENTIAL": "dev_xxxxxxxx.SECRETO"
      }
    }
  }
}
```

## Herramientas expuestas

| Herramienta | Operación del Hub | Uso |
|---|---|---|
| `estado_sistema` | `status.get` | Estado general, servicios, seguridad, comunicaciones |
| `capacidades` | `capabilities.list` | Módulos/agentes disponibles, acciones, alias y formato de intención |
| `contexto` | `context.get` | Contexto controlado (estado, tareas recientes, notas) |
| `ejecutar_intencion` | `intents.submit` | Intención estructurada `{accion, destino, contexto, prioridad}` |
| `ejecutar_tarea` | `tasks.submit` | Tarea explícita a módulo o agente |
| `consultar_tarea` | `tasks.get` | Estado/resultado de una tarea |
| `listar_tareas` | `tasks.list` | Historial de tareas |
| `dispositivos` | `devices.list` | Dispositivos y conexiones |
| `registrar_nota` | `context.note` | Notas de contexto conversacional |
| `memoria` | `memory.get` | Memoria compartida: datos recordados, notas y conversaciones recientes de todos los dispositivos del usuario |
| `recordar` / `olvidar` | `memory.facts.set` / `memory.facts.delete` | Guardar o borrar un dato estable (clave → valor) |
| `conversaciones` | `memory.conversations.list` | Conversaciones registradas en el Hub |
| `iniciar_conversacion` | `memory.conversations.start` | Abre una conversación y la deja activa en esta sesión |
| `continuar_conversacion` | `memory.conversations.get` | Retoma una conversación (aunque empezara en otro dispositivo) |
| `registrar_mensaje` | `memory.conversations.append` | Añade un turno (usuario / asistente) a la conversación activa |
| `delegar_tarea` | `tasks.submit` (destino `assistant`) | Solo el Emisor Principal: encarga trabajo a otro asistente (p. ej. Claude Desktop) |
| `tareas_delegadas` / `tomar_tarea` / `completar_tarea` | `tasks.delegated` / `tasks.claim` / `tasks.report` | El asistente receptor recibe, toma y entrega tareas delegadas |
| `ver_conversacion` | `memory.conversations.get` | Mensajes con el dispositivo desde el que se escribió cada uno |

### Emisor Principal (RT-027 / RS-018)

Cuando hay un Emisor Principal designado, solo ese dispositivo (la tablet) puede ejecutar intenciones, tareas y
operaciones administrativas; actúa con los permisos del rol de su propietario. El resto de asistentes (p. ej.
Claude Desktop en la laptop) son recursos asistidos: consultan estado, contexto y memoria, y registran
conversaciones, pero sus órdenes se rechazan con el motivo «emisor único».

### Sesiones independientes, memoria compartida (RS-017 / RT-026)

Cada instancia de Claude (tablet, laptop, móvil…) es una sesión de IA **independiente**: su memoria interna
no se comparte. La continuidad la da el Hub: cada asistente se registra como su propio dispositivo, pero
todos los del mismo usuario leen y escriben la **misma memoria operativa** (identidad, datos recordados,
conversaciones e historial de tareas). Así, lo empezado en Claude Tablet puede continuarse en Claude Laptop:

```
Tablet:  iniciar_conversacion("Proyecto Alpha") → registrar_mensaje(...) → recordar("proyecto_actual", "Alpha")
Laptop:  memoria() → continuar_conversacion(id) → registrar_mensaje(...)
```

Al conectarse, el conector informa al Hub de su proveedor (`anthropic-claude`) y protocolo (`mcp`); el Hub
lo muestra en *Conexiones → Gestión de conectores*. El núcleo no depende de ningún proveedor de IA: otro
asistente puede usar las mismas operaciones con su propio conector.

## Ejemplo de traducción de intención

> Usuario: «Busca información del proyecto Alpha»

Claude llama a `ejecutar_intencion` con:

```json
{ "accion": "buscar", "destino": "sistema_documental", "contexto": "proyecto Alpha", "prioridad": "normal" }
```

El Hub resuelve `sistema_documental` → módulo `documents`, `buscar` → acción `buscar`, asigna
`contexto` al parámetro `query`, valida permisos y parámetros, ejecuta, audita y devuelve el resultado.
