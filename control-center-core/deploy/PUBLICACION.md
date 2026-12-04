# Publicación del Hub en Internet (RT-028 / RT-029 / RS-019 / RS-020)

Claude en la tablet (Emisor Principal) se comunica con el Hub **a través de Internet**: las peticiones del
conector remoto salen de la nube de Anthropic, no de la tablet. Por eso el Hub necesita una **dirección
pública HTTPS** con certificado válido. No se usan redes locales, IP privadas ni VPN, y la tablet y la laptop
pueden estar en redes, ciudades o países distintos.

```
Usuario → Claude Tablet → Internet → Hub público (HTTPS) → Agente de la laptop (conexión saliente WSS) → recursos locales
```

Los dos modos usan el mismo núcleo, sin cambios de código; solo cambia la configuración.

## Modo local publicado (Hub en la laptop + Cloudflare Tunnel)

Funciona **solo mientras la laptop esté encendida**. No abre puertos en el router: `cloudflared` crea una
conexión saliente cifrada hacia Cloudflare, que entrega el tráfico HTTPS al Hub en `127.0.0.1`.

1. Instale cloudflared: `winget install --id Cloudflare.cloudflared`
2. Desde `control-center-core`:
   ```powershell
   powershell -ExecutionPolicy Bypass -File deploy\windows\publicar-hub.ps1
   ```
   Para pruebas, el script muestra una dirección temporal `https://xxxx.trycloudflare.com`, que cambia en cada
   arranque. Para una dirección fija (`https://hub.midominio.com`), cree un túnel con nombre en el panel de
   Cloudflare (Zero Trust → Networks → Tunnels), apúntelo a `http://127.0.0.1:8443` y ejecute:
   ```powershell
   powershell -ExecutionPolicy Bypass -File deploy\windows\publicar-hub.ps1 -TunnelToken "<token>" -PublicUrl "https://hub.midominio.com"
   ```
3. La consola sigue disponible en la propia laptop en `http://127.0.0.1:8443`.

## Modo cloud (Hub en un servidor)

En cualquier VM con Docker (Azure, AWS, Google Cloud, DigitalOcean, Oracle Cloud...) y un dominio apuntando a ella:

```bash
cd deploy
CCC_DOMAIN=hub.midominio.com CCC_ADMIN_PASSWORD='...' docker compose up -d
```

Caddy obtiene y renueva el certificado automáticamente. Sin abrir puertos: `--profile tunnel` con
`CCC_TUNNEL_TOKEN` (Cloudflare Tunnel).

## Seguridad del Hub público (RS-019)

| Control | Cómo |
|---|---|
| HTTPS obligatorio, certificados válidos | `CCC_REQUIRE_HTTPS=true`: se rechaza (426) todo tráfico externo que no llegó por HTTPS/WSS; certificados de Caddy (Let's Encrypt) o Cloudflare. Solo se exime la consola local directa (`127.0.0.1` sin proxy). |
| Autenticación previa y tokens | Toda ruta exige sesión o credencial de dispositivo; las sesiones caducan a los 30 min; el conector remoto reautentica cada petición. |
| Renovación de credenciales | El panel avisa de las credenciales con más de `security.deviceCredentialMaxAgeDays` (180) días; *Rotar credencial* emite una nueva e invalida la anterior. |
| Accesos automatizados | Límite de peticiones por IP, bloqueo de IP tras fallos de autenticación repetidos, bloqueo de cuentas, detección de mensajes inválidos. Con Cloudflare se usa la IP real del cliente (`CF-Connecting-IP`). |

## Aislamiento de recursos privados (RS-020)

- El agente de la laptop **no abre ningún puerto**: inicia una conexión saliente WSS hacia el Hub.
- En modo local publicado el Hub escucha solo en `127.0.0.1`: el túnel es la única entrada externa.
- Los archivos, procesos y servicios de la laptop solo se alcanzan mediante tareas autorizadas
  (Hub → Agente → recurso) o tareas delegadas a Claude Desktop, siempre auditadas.

## Conectar los dispositivos con la dirección pública

| Dispositivo | Configuración |
|---|---|
| Claude Tablet (Emisor Principal) | Conector personalizado: `https://<dirección pública>/mcp/<credencial>` |
| Agente de la laptop | `CCC_HUB_URL=http://127.0.0.1:8443` si corre en la misma laptop que el Hub; en otro caso, la dirección pública |
| Claude Desktop (laptop) | Conector local con `CCC_HUB_URL` como el agente |
