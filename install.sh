#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN_ID="antigravity-wallpaper-engine"
PLUGIN_DIR="${HOME}/.gemini/config/plugins/${PLUGIN_ID}"
SIDECAR_DIR="${PLUGIN_DIR}/sidecars/wallpaper"

check_node_ver() {
  local bin="$1"
  [ -x "$bin" ] || return 1
  "$bin" -e "const [maj] = process.versions.node.split('.').map(Number); process.exit(maj >= 22 ? 0 : 1);" >/dev/null 2>&1
}

NODE_BIN=""
for candidate in \
  "$(command -v node 2>/dev/null || true)" \
  "/usr/local/bin/node" \
  "${ANTIGRAVITY_USER_DATA_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/Antigravity}/bin/agy-node" \
  "$HOME/Library/Application Support/Antigravity/bin/agy-node" \
  "$(dirname "$REPO_DIR")/.nodejs/bin/node" \
  "$REPO_DIR/.nodejs/bin/node"; do
  if [ -n "$candidate" ] && check_node_ver "$candidate"; then
    NODE_BIN="$candidate"
    break
  fi
done

if [ -z "$NODE_BIN" ]; then
  echo "错误：未找到 Node.js >= 22。请先安装 Node.js 22+ 或先启动一次 Antigravity。" >&2
  exit 1
fi

echo "使用 Node.js: $NODE_BIN ($("$NODE_BIN" -v))"
mkdir -p "$PLUGIN_DIR" "$SIDECAR_DIR"

for item in src public scripts test imgs plugin.json package.json README.md LICENSE .nvmrc; do
  if [ -e "$REPO_DIR/$item" ]; then
    rm -rf "$PLUGIN_DIR/$item"
    cp -r "$REPO_DIR/$item" "$PLUGIN_DIR/"
  fi
done

cat > "$SIDECAR_DIR/sidecar.json" <<EOF
{
  "command": "$NODE_BIN",
  "args": [
    "$PLUGIN_DIR/src/cli.js"
  ],
  "restart_policy": "always",
  "display_name": "Antigravity Wallpaper Engine",
  "description": "Background Wallpaper Engine Video/Web/Scene & custom wallpaper service with WSL2 CDP auto-bridge.",
  "has_web_ui": false,
  "agent_permissions": {
    "allows_user_interactions": false
  }
}
EOF

echo "已安装 Antigravity Wallpaper Engine 到: $PLUGIN_DIR"
echo "请重启 Antigravity 客户端，插件会自动随客户端启动并注入右下角悬浮按钮。"
