@echo off
chcp 65001 >nul
REM 换装小屋 面板停止
REM ★ 不杀干净会端口占用，下次启动面板白屏（实测踩过）
REM ★ 端口由宿主注入（LINGXI_PLUGIN_PORT / COWART_PORT），43995 只是兜底 ——
REM   宿主动态分配端口后，写死端口会杀不到真正在跑的那个进程。
set PORT=%LINGXI_PLUGIN_PORT%
if "%PORT%"=="" set PORT=%COWART_PORT%
if "%PORT%"=="" set PORT=43995
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":%PORT% " ^| findstr "LISTENING"') do (
  taskkill /F /PID %%a >nul 2>&1
)
echo [dressup-studio] panel stopped (port %PORT%)
