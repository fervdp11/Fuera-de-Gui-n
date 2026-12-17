@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Instala Node.js 22.13 o posterior desde https://nodejs.org/
  pause
  exit /b 1
)
echo Abre http://localhost:3000 en tu navegador.
echo Para jugar, deja esta ventana abierta.
call npm start
pause
