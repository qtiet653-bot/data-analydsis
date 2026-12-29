@echo off
setlocal
cd /d "%~dp0"
echo Insight Phase 3 preview - local tests only, no real AI
node tools\phase3-verify.cjs
set "result=%errorlevel%"
if not "%result%"=="0" echo Verification stopped. Exit code %result%.
pause
exit /b %result%
