#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BIN_DIR="$HOME/.local/bin"
ICON_DIR="$HOME/.local/share/icons/hicolor/512x512/apps"
APP_DIR="$HOME/.local/share/applications"

echo "==> Building Web UI"
(cd "$ROOT/ui" && pnpm build)

echo "==> Building Soma desktop binary (release)"
(cd "$ROOT/src-tauri" && cargo build --release)

echo "==> Installing soma CLI"
(cd "$ROOT" && cargo install --path .)

echo "==> Installing Soma desktop launcher"
mkdir -p "$BIN_DIR" "$ICON_DIR" "$APP_DIR"
cp "$ROOT/src-tauri/target/release/soma-desktop" "$BIN_DIR/soma-desktop"
chmod +x "$BIN_DIR/soma-desktop"
cp "$ROOT/src-tauri/icons/icon.png" "$ICON_DIR/soma.png"

cat > "$APP_DIR/soma.desktop" <<DESKTOP
[Desktop Entry]
Name=Soma
Comment=Local multi-agent pool for Codex, Claude Code, and Antigravity
Exec=$BIN_DIR/soma-desktop
Icon=soma
Terminal=false
Type=Application
Categories=Development;Utility;
StartupWMClass=soma-desktop
DESKTOP

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$APP_DIR" >/dev/null 2>&1 || true
fi

echo "==> Done! Launch Soma from your app menu or run: $BIN_DIR/soma-desktop"
