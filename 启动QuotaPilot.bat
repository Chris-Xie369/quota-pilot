@echo off
chcp 65001 >nul
cd /d "%~dp0"
title QuotaPilot 本地启动器

echo [QuotaPilot] 正在检查本地服务状态...
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:3000/api/health' -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }"
if %errorlevel%==0 (
  echo [QuotaPilot] 本地服务已在运行，正在打开浏览器...
  start "" "http://localhost:3000"
  exit /b 0
)

echo [QuotaPilot] 正在启动本地服务（关闭新弹窗即停止采集后台）...
start "QuotaPilot Server" cmd /k "cd /d ""%~dp0"" && pnpm dev"

echo [QuotaPilot] 等待服务就绪...
powershell -NoProfile -Command "$ok = $false; for ($i=0; $i -lt 25; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:3000/api/health' -TimeoutSec 2; if ($r.StatusCode -eq 200) { $ok = $true; break } } catch {}; Start-Sleep -Seconds 1 }; if ($ok) { Start-Process 'http://localhost:3000'; exit 0 } else { exit 1 }"
if %errorlevel% neq 0 (
  echo [QuotaPilot] 服务启动超时，请检查弹出窗口报错信息。
  pause
)
