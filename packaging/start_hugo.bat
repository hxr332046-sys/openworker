@echo off
REM Double-click / Desktop shortcut entry for Hugo.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start_hugo.ps1"
if errorlevel 1 pause
