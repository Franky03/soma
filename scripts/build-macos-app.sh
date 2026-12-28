#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP_DEST="/Applications/Soma.app"

echo "==> Building Web UI"
(cd "$ROOT/ui" && pnpm build)

echo "==> Building Soma desktop binary (release)"
(cd "$ROOT/src-tauri" && cargo build --release)

echo "==> Installing soma CLI"
(cd "$ROOT" && cargo install --path .)

echo "==> Assembling $APP_DEST"
rm -rf "$APP_DEST"
mkdir -p "$APP_DEST/Contents/MacOS" "$APP_DEST/Contents/Resources"

cp "$ROOT/src-tauri/target/release/soma-desktop" "$APP_DEST/Contents/MacOS/Soma"
cp "$ROOT/src-tauri/icons/icon.icns" "$APP_DEST/Contents/Resources/icon.icns"

cat > "$APP_DEST/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleDisplayName</key>
  <string>Soma</string>
  <key>CFBundleExecutable</key>
  <string>Soma</string>
  <key>CFBundleIconFile</key>
  <string>icon</string>
  <key>CFBundleIdentifier</key>
  <string>ai.soma.desktop</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>Soma</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>0.1.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSMinimumSystemVersion</key>
  <string>12.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
</dict>
</plist>
PLIST

codesign --force --deep --sign - "$APP_DEST"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$APP_DEST" || true
mdimport "$APP_DEST" || true
echo "==> Done! Installed $APP_DEST"
