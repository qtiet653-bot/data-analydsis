@echo off
setlocal
cd /d "%~dp0.." || exit /b 1
set "DEEPSEEK_API_KEY="
set "INSIGHT_SCRIPT_TOKEN="
echo Close the old gateway on 8939 first. No API key required.
node tools\pr91-session.cjs
if errorlevel 1 pause
