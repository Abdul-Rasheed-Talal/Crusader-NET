@echo off
title CrusaderNet - Local Server Startup
color 0A
echo.
echo  ===================================
echo   CrusaderNet Local Server Startup
echo  ===================================
echo.

:: Start Relay Server
echo [1/3] Starting Relay Server (port 4000)...
start "CrusaderNet Relay" /min cmd /c "cd /d %~dp0relay-server && node index.js"
timeout /t 1 >nul

:: Start Lobby Server
echo [2/3] Starting Lobby Server (port 3000)...
start "CrusaderNet Lobby" /min cmd /c "cd /d %~dp0lobby-server && node index.js"
timeout /t 2 >nul

:: Start Electron Client
echo [3/3] Launching CrusaderNet Client...
cd /d %~dp0client
start "" npx electron .

echo.
echo  All services started!
echo  - Relay:  ws://localhost:4000
echo  - Lobby:  ws://localhost:3000
echo.
echo  Close this window to keep servers running,
echo  or press Ctrl+C to stop everything.
echo.
pause
