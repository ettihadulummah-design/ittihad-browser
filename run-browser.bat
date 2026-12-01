@echo off
cd /d "%~dp0"
if not exist node_modules (
  echo Installing components first...
  call npm install --no-audit --no-fund || (pause & exit /b 1)
)
call npm start
