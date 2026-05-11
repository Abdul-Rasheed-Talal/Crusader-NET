@echo off
title CrusaderNet - Full Stack Startup
color 0A
echo.
echo  ===================================
echo   CrusaderNet Combined Startup
echo  ===================================
echo.

:: Start Combined Server (Lobby + Relay)
echo [1/3] Starting CrusaderNet Server (port 3000)...
start "CrusaderNet Server" /min cmd /c "cd /d %~dp0lobby-server && node index.js"
timeout /t 2 >nul

:: Start Ngrok Tunnel
echo [2/3] Starting Ngrok Tunnel...
:: Note: Using your specific static domain
start "CrusaderNet Ngrok" /min cmd /c "ngrok http 3000 --url=aloe-unwatched-strongbox.ngrok-free.dev"
timeout /t 3 >nul

:: Start Client
echo [3/3] Starting CrusaderNet Client...
start "CrusaderNet Client" /min cmd /c "cd /d %~dp0client && npm start"

echo.
echo  ===================================
echo   CrusaderNet is now RUNNING!
echo   Server: aloe-unwatched-strongbox.ngrok-free.dev
echo  ===================================
echo.
pause
