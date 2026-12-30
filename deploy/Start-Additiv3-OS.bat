@echo off
title Additiv3 OS — Standalone Launcher
set PORT=%1
if "%PORT%"=="" set PORT=8000

echo Starting Additiv3 OS (port %PORT%) + Formlabs PreFormServer (port 44388)...
start "Additiv3 OS Server" /MIN powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-additiv3-server.ps1" -Port %PORT%

timeout /t 3 /nobreak >nul
if "%PORT%"=="80" (
    start "" "http://%COMPUTERNAME%.local/"
) else (
    start "" "http://localhost:%PORT%/"
)
