@echo off
setlocal
cd /d "%~dp0"
set "DEEPSEEK_API_KEY="
set "INSIGHT_SCRIPT_TOKEN="
echo PR10 offline. Close previous Insight on 8931 first.
echo Use the original browser profile. Do not share the terminal or login URL.
node server.js 8931 --offline --open
if errorlevel 1 pause
