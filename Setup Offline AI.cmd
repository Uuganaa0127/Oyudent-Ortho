@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -File "%~dp0tooth-ai\setup.ps1"
if errorlevel 1 (
 echo Setup did not finish. See the error above.
 pause
 exit /b 1
)
echo Ready. Open Start Offline AI.cmd.
pause
