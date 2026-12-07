@echo off
chcp 65001 >nul
title Sala Musical
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Necesitas instalar Node.js primero: https://nodejs.org  ^(version LTS^)
  echo  Despues de instalarlo, vuelve a abrir este archivo.
  echo.
  pause
  exit /b 1
)

if not exist node_modules (
  echo  Instalando por primera vez ^(tarda un minuto^)...
  call npm install --omit=dev
  if errorlevel 1 ( echo  Algo fallo al instalar. Revisa tu internet. & pause & exit /b 1 )
)

echo.
node server\index.js
echo.
pause
