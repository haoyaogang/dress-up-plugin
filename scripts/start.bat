@echo off
chcp 65001 >nul
REM 换装小屋 面板启动
REM ★ 端口由宿主注入（LINGXI_PLUGIN_PORT），ui\server.mjs 自己读 ——
REM   不要再把端口写在这里，宿主动态分配后会与写死值不一致。
cd /d "%~dp0.."
start "dressup-studio-panel" /B node "ui\server.mjs"
echo [dressup-studio] panel launching (port from LINGXI_PLUGIN_PORT)
