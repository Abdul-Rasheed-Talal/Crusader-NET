@echo off
title CrusaderNet - Server Startup
color 0A
echo.
echo  ===================================
echo   CrusaderNet Server Startup
echo  ===================================
echo.

:: Start Relay Server
echo [1/4] Starting Relay Server (port 4000)...
start "CrusaderNet Relay" /min cmd /c "cd /d %~dp0relay-server && node index.js"
timeout /t 1 >nul

:: Start Lobby Server
echo [2/4] Starting Lobby Server (port 3000)...
start "CrusaderNet Lobby" /min cmd /c "cd /d %~dp0lobby-server && node index.js"
timeout /t 2 >nul

:: Start Ngrok Tunnel
echo [3/4] Starting Ngrok tunnel...
start "CrusaderNet Ngrok" /min cmd /c "%~dp0tools\ngrok.exe http 3000 --url=aloe-unwatched-strongbox.ngrok-free.dev"
timeout /t 3 >nul

:: Start Client
echo [4/4] Launching CrusaderNet...
cd /d %~dp0client
start "" npx electron .

echo.
echo  =============================================
echo   ALL SYSTEMS ONLINE!
echo  =============================================
echo.
echo   Lobby:  ws://localhost:3000
echo   Relay:  ws://localhost:4000
echo   Public: https://aloe-unwatched-strongbox.ngrok-free.dev
echo.
echo   Share this with friends:
echo   aloe-unwatched-strongbox.ngrok-free.dev
echo.
echo   Keep this window open while playing!
echo  =============================================
pause
