@echo off
title CrusaderNet - Ngrok Setup
color 0E
echo.
echo  ===================================
echo   CrusaderNet Ngrok Setup
echo  ===================================
echo.
echo  STEP 1: Make sure servers are running (run start.bat first)
echo  STEP 2: Install ngrok from https://ngrok.com (free, no CC)
echo  STEP 3: Run this script to expose your servers
echo.
echo  This will open 2 ngrok tunnels for lobby and relay.
echo.

:: Check if ngrok is installed
where ngrok >nul 2>nul
if %errorlevel% neq 0 (
    echo  ERROR: ngrok not found!
    echo  Download from https://ngrok.com/download
    echo  Extract ngrok.exe and add it to your PATH
    echo.
    pause
    exit /b 1
)

echo  Starting ngrok tunnels...
echo.

:: Start lobby tunnel
start "Ngrok Lobby (3000)" cmd /c "ngrok http 3000"
timeout /t 2 >nul

:: Start relay tunnel
start "Ngrok Relay (4000)" cmd /c "ngrok http 4000"

echo.
echo  =============================================
echo   Two ngrok windows opened!
echo  =============================================
echo.
echo   1. Copy the "Forwarding" URLs from each window
echo   2. Open client\config.json
echo   3. Set "mode" to "ngrok"
echo   4. Paste your URLs in the "ngrok" section:
echo      - Lobby URL from the port 3000 tunnel
echo      - Relay URL from the port 4000 tunnel
echo   5. Restart the client
echo   6. Share the installer with friends!
echo.
echo   IMPORTANT: Use wss:// (not ws://) for ngrok URLs
echo.
pause
