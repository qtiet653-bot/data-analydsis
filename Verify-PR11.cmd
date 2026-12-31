@echo off
setlocal
cd /d "%~dp0"
set "DEEPSEEK_API_KEY="
set "INSIGHT_SCRIPT_TOKEN="
set "NODE_PATH=%TEMP%\pw-pr3\node_modules;%NODE_PATH%"
if not defined INSIGHT_CHROME for %%D in ("%ProgramFiles%" "%ProgramFiles(x86)%" "%LOCALAPPDATA%") do (
  if exist "%%~D\Google\Chrome\Application\chrome.exe" set "INSIGHT_CHROME=%%~D\Google\Chrome\Application\chrome.exe"
)
echo PR11 local regression - no paid calls
node tools\phase3-verify.cjs && node tools\phase4-ui-check.cjs
set "result=%errorlevel%"
if "%result%"=="0" echo PASS PR11 regression
if not "%result%"=="0" echo FAIL PR11 regression
pause
exit /b %result%
