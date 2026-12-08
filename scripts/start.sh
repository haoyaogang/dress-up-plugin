#!/bin/sh
# 换装小屋 · 面板启动（macOS / Linux）
# ★ 端口由宿主注入（LINGXI_PLUGIN_PORT），不要再写死 ——
#   ui/server.mjs 会自己从环境变量读，43995 只是它内部的兜底值。
cd "$(dirname "$0")/.." || exit 1
# nohup + & ：脱离父进程，宿主关掉终端也不影响面板
nohup node ui/server.mjs >/dev/null 2>&1 &
echo "[dressup-studio] panel launching on ${LINGXI_PLUGIN_PORT:-43995}"
