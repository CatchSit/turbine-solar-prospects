@echo off
rem Opens the Dev copy of the CRM. Keep this window open while you use it.
cd /d "%~dp0"
start "" "http://127.0.0.1:5070/crm.html"
rem no-cache: the browser asks for changes every time, so new work always shows.
python -c "import http.server as h; H=h.SimpleHTTPRequestHandler; E=H.end_headers; H.end_headers=lambda s:(s.send_header('Cache-Control','no-cache'),E(s))[1]; h.ThreadingHTTPServer(('127.0.0.1',5070),H).serve_forever()"
pause
