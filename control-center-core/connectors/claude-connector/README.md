# Claude Connector

Puente entre **Claude** y **Control Center Core** basado en el [Model Context Protocol](https://modelcontextprotocol.io) (transporte stdio).
El conector se ejecuta en el dispositivo donde está Claude y se conecta al Hub por Internet (WSS) como un
dispositivo de tipo `assistant`. No necesita red local compartida ni conexión directa con otros dispositivos.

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

## 2. Configurar Claude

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

## Ejemplo de traducción de intención

> Usuario: «Busca información del proyecto Alpha»

Claude llama a `ejecutar_intencion` con:

```json
{ "accion": "buscar", "destino": "sistema_documental", "contexto": "proyecto Alpha", "prioridad": "normal" }
```

El Hub resuelve `sistema_documental` → módulo `documents`, `buscar` → acción `buscar`, asigna
`contexto` al parámetro `query`, valida permisos y parámetros, ejecuta, audita y devuelve el resultado.
