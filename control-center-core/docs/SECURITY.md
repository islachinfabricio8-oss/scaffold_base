# Seguridad

Modelo **Zero Trust — "Trust Nothing, Verify Everything"**: cada solicitud HTTP y cada mensaje WebSocket se
autentica y autoriza de nuevo; ninguna ubicación de red otorga confianza.

## Controles

| Control | Implementación |
|---|---|
| Autenticación de usuarios | Contraseña (scrypt, sal aleatoria, mín. 12 caracteres) + MFA TOTP opcional; tokens de sesión opacos de 256 bits, almacenados solo como hash SHA-256 |
| Sesiones | Expiración por inactividad (30 min) y absoluta (12 h); revocación individual o por usuario; cierre de otras sesiones al cambiar contraseña o rol |
| Bloqueo de cuentas | 5 fallos → bloqueo 15 min (el bloqueo se mantiene aunque la contraseña sea correcta) |
| Enumeración de usuarios | Mismo mensaje y tiempo de respuesta para usuario inexistente o contraseña errónea |
| Dispositivos | Identidad única (`dev_…`) + secreto de 256 bits (solo hash en servidor); registro solo por usuarios autenticados; aprobación obligatoria de un administrador; rotación y revocación inmediata con corte de conexión |
| Autorización | RBAC (`admin`, `operator`, `viewer`); permisos de dispositivo = permisos de su tipo ∩ rol de su propietario; acciones de módulo con permiso propio |
| Actividad sospechosa | Ventana de fallos por IP → bloqueo automático de IP; límite de solicitudes por IP; inundación de mensajes inválidos; intentos con dispositivos revocados; resultados de tareas ajenas |
| Transporte | HTTPS/WSS (TLS ≥ 1.2) propio o tras terminador TLS; HSTS; el Hub no arranca en producción sin cifrado |
| Cabeceras | CSP estricta sin scripts ni estilos inline, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`, sin CORS |
| Datos en reposo | Semillas MFA cifradas con AES-256-GCM; clave maestra con permisos 0600 |
| Módulos | Integridad SHA-256 y firma Ed25519 opcional/obligatoria; ejecución aislada sin acceso a BD, secretos ni entorno |
| Auditoría | Todo acceso denegado, inicio/cierre de sesión, conexión/desconexión, cambio de dispositivo/usuario/módulo, error y alerta se registra con fecha, evento, origen, acción, resultado y estado final |

## Emisor Principal (RT-027 / RS-018)

Con un Emisor Principal designado, solo él emite órdenes y administra. La consola web conserva únicamente
consultas y acciones de emergencia: revocar y desconectar dispositivos, revocar sesiones, deshabilitar
cuentas comprometidas, desbloquear usuarios e IPs y designar o retirar el emisor (con reconfirmación de contraseña). Si se pierde la tablet:
**revóquela desde la consola**; el control vuelve al modelo por roles y puede designarse una tablet nueva.
La política puede desactivarse con `security.singleEmitter: false`.

## Respuesta a incidentes (objetivo ≤ 30 min, RS-015)

| Situación | Acción | Tiempo |
|---|---|---|
| Credencial de dispositivo comprometida | `ccc devices revoke <id>` (corta la conexión al instante) o `rotate` | segundos |
| Cuenta de usuario comprometida | `PATCH /api/users/:id {"disabled":true}` (revoca sus sesiones); `reset-password`; desactivar MFA y reconfigurar | < 5 min |
| Sesión sospechosa | `DELETE /api/sessions/:id` | segundos |
| Ataque desde una IP | bloqueo automático; revisión en Eventos → `security.*`; `POST /api/security/unblock-ip` para revertir | automático |
| Módulo comprometido | `disable` + `uninstall`; revisar `module.*` en auditoría; reinstalar versión firmada | < 10 min |
| Corrupción o pérdida del Hub | detener, restaurar el último `data/backups/ccc-*.db` como `data/ccc.db` (con `data/keys/master.key`), arrancar; los agentes se reconectan solos | < 30 min |

Revise periódicamente: `ccc audit --severity security,critical`.

## Recomendaciones de despliegue

- Use `modules.requireSignature: true` en producción y mantenga las claves privadas de firma fuera del servidor.
- Respalde `data/keys/master.key` por separado de los respaldos de la base de datos.
- Active MFA para todos los administradores.
- Exponga solo el puerto 443 del terminador TLS; el Hub no necesita puertos de entrada adicionales y los agentes solo conexiones salientes.
