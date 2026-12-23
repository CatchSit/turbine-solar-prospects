@echo off
rem Opens the Dev copy of the CRM. Keep this window open while you use it.
cd /d "%~dp0"
start "" "http://127.0.0.1:5070/crm.html"
python -m http.server 5070 --bind 127.0.0.1
pause
