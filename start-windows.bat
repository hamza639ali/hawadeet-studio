@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Hawadeet 3D Studio
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js is not installed.
  echo  Download the LTS version from https://nodejs.org then run this file again.
  echo.
  start "" https://nodejs.org
  pause
  exit /b
)
if not exist node_modules (
  echo  First run: installing the studio parts, this takes a few minutes...
  call npm install
  if errorlevel 1 ( echo Install failed. Check your internet and try again. & pause & exit /b )
  call npx playwright install chromium
)
if not exist "%LOCALAPPDATA%\ms-playwright" call npx playwright install chromium
start "" http://localhost:4747
node server.js
pause
