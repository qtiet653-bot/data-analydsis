@echo off
cd /d "%~dp0"
node server.js 8931 --open
if errorlevel 1 pause
