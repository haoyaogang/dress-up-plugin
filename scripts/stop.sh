#!/bin/sh
# 换装小屋 · 面板停止（macOS / Linux）
# ★ 不杀干净会端口占用，下次启动面板白屏（实测踩过）
# ★ 端口由宿主注入（LINGXI_PLUGIN_PORT / COWART_PORT），43995 只是兜底
PORT="${LINGXI_PLUGIN_PORT:-${COWART_PORT:-43995}}"
# 优先按端口找，找不到再按进程名兜底
PIDS=$(lsof -ti:$PORT 2>/dev/null)
if [ -n "$PIDS" ]; then
  # shellcheck disable=SC2086
  kill $PIDS 2>/dev/null
  sleep 1
  # 还没死就强杀
  PIDS=$(lsof -ti:$PORT 2>/dev/null)
  # shellcheck disable=SC2086
  [ -n "$PIDS" ] && kill -9 $PIDS 2>/dev/null
fi
# 兜底：占用该端口的 node server.mjs
pkill -f "dressup-studio/ui/server.mjs" 2>/dev/null
echo "[dressup-studio] panel stopped (port $PORT)"
