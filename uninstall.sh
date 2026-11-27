#!/usr/bin/env bash
set -euo pipefail

PLUGIN_DIR="${HOME}/.gemini/config/plugins/antigravity-wallpaper-engine"
if [ -d "$PLUGIN_DIR" ]; then
  rm -rf "$PLUGIN_DIR"
  echo "已卸载 Antigravity Wallpaper Engine（保留其他插件与聊天记录）。"
else
  echo "未检测到已安装的 Antigravity Wallpaper Engine。"
fi
