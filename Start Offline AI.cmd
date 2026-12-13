@echo off
setlocal
cd /d "%~dp0"
if not exist "tooth-ai\runtime\python.exe" (
  echo The portable AI runtime is missing. Run Setup Offline AI first.
  pause
  exit /b 1
)
"tooth-ai\runtime\python.exe" -B "tooth-ai\server.py"
if errorlevel 1 pause
