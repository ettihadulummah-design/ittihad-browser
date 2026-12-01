@echo off
setlocal
title Ittihad Browser - Building Windows installer (.exe)
cd /d "%~dp0"

echo.
echo  ==================================================
echo     Ittihad Browser  -  Windows .exe builder
echo  ==================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo  [!] Node.js is not installed.
  echo      Opening the download page. Install the "LTS" version,
  echo      then double-click this file again.
  start https://nodejs.org/en/download
  pause
  exit /b 1
)

for /f "delims=" %%v in ('node -v') do echo  Node.js %%v found.
echo.
echo  [1/2] Downloading components (first time: 5-10 minutes)...
call npm install --no-audit --no-fund
if errorlevel 1 (
  echo.
  echo  [!] npm install failed. Check your internet connection and try again.
  pause
  exit /b 1
)

echo.
echo  [2/2] Building the installer...
call npm run dist:win
if errorlevel 1 (
  echo.
  echo  [!] Build failed. Send the error text above to get help.
  pause
  exit /b 1
)

echo.
echo  ==================================================
echo   DONE!  Installer is in the "dist" folder:
echo   Ittihad-Browser-Setup-*.exe
echo  ==================================================
start "" "%~dp0dist"
pause
