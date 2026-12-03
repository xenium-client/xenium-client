@echo off
chcp 65001 >nul
title Xenium Client - Crear instalador
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  where winget >nul 2>nul
  if errorlevel 1 (
    echo Node.js no esta instalado. Instalalo desde https://nodejs.org ^(version LTS^) y vuelve a abrir este archivo.
    start "" https://nodejs.org
    pause
    exit /b
  )
  echo Node.js no esta instalado. Instalando con winget...
  winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
  echo.
  echo Cierra esta ventana y vuelve a abrir este archivo para continuar.
  pause
  exit /b
)
if not exist node_modules (
  echo Instalando dependencias, esto tarda unos minutos...
  call npm install
  if errorlevel 1 goto fallo
)
if exist dist rmdir /s /q dist
echo Creando el instalador...
call npm run dist
if errorlevel 1 goto fallo
echo.
echo Listo. Abriendo la carpeta dist...
start "" dist
pause
exit /b
:fallo
echo.
echo Algo fallo. Toma una foto de este mensaje y mandamela.
pause
