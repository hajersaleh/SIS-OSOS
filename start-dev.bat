@echo off
REM Starts the SIS_V1 backend (port 3000) and frontend (port 5173) dev servers,
REM each in its own terminal window.

start "SIS Backend"  cmd /k "cd /d %~dp0backend && npm run dev"
start "SIS Frontend" cmd /k "cd /d %~dp0frontend && npm run dev"
