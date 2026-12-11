@echo off
cd /d "%~dp0"
title QuotaPilot Launcher

echo [QuotaPilot] Checking local server on http://localhost:3000 ...
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:3000/api/health' -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }"
if %errorlevel%==0 (
  echo [QuotaPilot] Server is already running. Opening browser...
  start "" "http://localhost:3000"
  exit /b 0
)

echo [QuotaPilot] Starting local server window (keep it open)...
start "QuotaPilot Server" /D "%~dp0" cmd /k "pnpm dev"

echo [QuotaPilot] Waiting for server ready (up to 30s)...
powershell -NoProfile -Command "$ok = $false; for ($i=0; $i -lt 30; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:3000/api/health' -TimeoutSec 2; if ($r.StatusCode -eq 200) { $ok = $true; break } } catch {}; Start-Sleep -Seconds 1 }; if ($ok) { Start-Process 'http://localhost:3000'; exit 0 } else { exit 1 }"
if %errorlevel% neq 0 (
  echo [QuotaPilot] Startup timed out. Please check the QuotaPilot Server window.
  pause
)
