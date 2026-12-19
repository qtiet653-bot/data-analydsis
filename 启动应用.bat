@echo off
rem Insight 数据分析 Agent - 双击启动（需已安装 Node.js）
cd /d "%~dp0"
start "" cmd /c "timeout /t 1 >nul & start http://127.0.0.1:8931/index.html"
node server.js 8931
