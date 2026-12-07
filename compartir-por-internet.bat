@echo off
chcp 65001 >nul
title Sala Musical - link para tus amigos
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 ( echo  Necesitas instalar Node.js: https://nodejs.org & pause & exit /b 1 )

where cloudflared >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Para que tus amigos entren desde su casa necesitas "cloudflared" ^(gratis, sin cuenta^).
  echo  Instalalo abriendo una terminal y escribiendo:
  echo.
  echo      winget install --id Cloudflare.cloudflared
  echo.
  echo  Luego cierra y vuelve a abrir este archivo.
  echo.
  pause
  exit /b 1
)

if not exist node_modules ( call npm install --omit=dev )

start "Sala Musical (servidor)" cmd /k node server\index.js
timeout /t 3 >nul
echo.
echo  Busca abajo una linea con https://....trycloudflare.com
echo  Ese es el link para compartir: tus amigos agregan /r/ y el codigo de la sala,
echo  o simplemente usa el boton "Compartir" dentro de la sala estando en ese link.
echo.
cloudflared tunnel --url http://localhost:3000
pause
