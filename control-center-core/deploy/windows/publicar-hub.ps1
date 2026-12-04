<#
  MODO LOCAL PUBLICADO (RT-028): ejecuta el Hub en esta laptop y lo publica en Internet con HTTPS mediante
  Cloudflare Tunnel, sin abrir puertos del router ni exponer la red local (RS-020).
  El sistema funciona solo mientras la laptop esté encendida y este script en ejecución.

  Uso (PowerShell, desde la carpeta control-center-core):
    # Prueba rápida: dirección https://xxxx.trycloudflare.com temporal (cambia en cada arranque)
    powershell -ExecutionPolicy Bypass -File deploy\windows\publicar-hub.ps1

    # Dirección fija con un dominio propio en Cloudflare (túnel con nombre creado en el panel de Cloudflare):
    powershell -ExecutionPolicy Bypass -File deploy\windows\publicar-hub.ps1 -TunnelToken "<token>" -PublicUrl "https://hub.midominio.com"

  Requisitos: Node.js >= 22.13 y cloudflared (winget install --id Cloudflare.cloudflared).
#>
param(
  [string]$TunnelToken = $env:CCC_TUNNEL_TOKEN,
  [string]$PublicUrl = $env:CCC_PUBLIC_URL,
  [int]$Port = 8443
)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..\..')

if (-not (Get-Command cloudflared -ErrorAction SilentlyContinue)) {
  Write-Host 'Falta cloudflared. Instálelo con:  winget install --id Cloudflare.cloudflared  y abra una terminal nueva.' -ForegroundColor Red
  exit 1
}

# El Hub escucha solo en esta máquina: el único acceso externo es el túnel cifrado (RS-019 / RS-020).
$env:NODE_ENV = 'production'
$env:CCC_HOST = '127.0.0.1'
$env:CCC_PORT = "$Port"
$env:CCC_TRUST_PROXY = 'true'
$env:CCC_REQUIRE_HTTPS = 'true'
if ($PublicUrl) { $env:CCC_PUBLIC_URL = $PublicUrl }

Write-Host "Iniciando Control Center Hub en http://127.0.0.1:$Port (consola local) ..." -ForegroundColor Cyan
$hub = Start-Process -FilePath 'node' -ArgumentList '--disable-warning=ExperimentalWarning', 'src/index.js' -NoNewWindow -PassThru
Start-Sleep -Seconds 3
if ($hub.HasExited) { Write-Host 'El Hub no pudo arrancar. Revise los mensajes anteriores.' -ForegroundColor Red; exit 1 }

try {
  if ($TunnelToken) {
    Write-Host "Publicando con el túnel de Cloudflare en $PublicUrl ..." -ForegroundColor Cyan
    & cloudflared tunnel --no-autoupdate run --token $TunnelToken
  } else {
    Write-Host 'Publicando con un túnel rápido de Cloudflare. Busque abajo la línea con https://....trycloudflare.com' -ForegroundColor Cyan
    Write-Host 'Esa es la dirección pública del Hub (cambia cada vez que se reinicia el túnel).' -ForegroundColor Yellow
    & cloudflared tunnel --no-autoupdate --url "http://127.0.0.1:$Port"
  }
} finally {
  Write-Host 'Deteniendo el Hub...' -ForegroundColor Cyan
  if (-not $hub.HasExited) { Stop-Process -Id $hub.Id }
}
