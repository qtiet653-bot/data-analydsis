@echo off
setlocal
cd /d "%~dp0.." || exit /b 1
echo OPTIONAL - DeepSeek cloud gateway for CNY accounts. Real calls can cost money.
echo Use synthetic data only. Do NOT share your API key, terminal, or session link.
echo Close this window to cancel. This does not run the verification suite.
set "DEEPSEEK_API_KEY="
set "INSIGHT_SCRIPT_TOKEN="
set "INSIGHT_DEEPSEEK_MODEL=deepseek-flash"
choice /C FPN /N /M "[F] Flash  [P] V4 Pro  [N] Cancel: "
if errorlevel 3 exit /b 0
if errorlevel 2 set "INSIGHT_DEEPSEEK_MODEL=deepseek-v4-pro"
set "INSIGHT_DAILY_CNY=0"
set /p "INSIGHT_DAILY_CNY=Daily limit in CNY (default 0, reservation Flash 2.0992 / Pro 9.444096): "
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; $s=Read-Host 'DeepSeek API key (hidden, this process only)' -AsSecureString; $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); try { $env:DEEPSEEK_API_KEY=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr); $s.Dispose() }; try { node server.js 8939 --deepseek --open; $rc=$LASTEXITCODE } finally { Remove-Item Env:DEEPSEEK_API_KEY -ErrorAction SilentlyContinue }; exit $rc"
if errorlevel 1 echo Failed. Check Node version, API key format, daily limit and port 8939.
pause
