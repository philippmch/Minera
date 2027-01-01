@echo off
rem Starts Minera and opens it in the browser. Minera stops when this window is closed.
cd /d "%~dp0"
start "" /min cmd /c "ping -n 2 127.0.0.1 >nul & start http://localhost:8484"
minera_server.exe --port 8484
if errorlevel 1 pause
