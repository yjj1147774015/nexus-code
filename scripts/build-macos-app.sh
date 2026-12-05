#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "1. Generating icons and building all workspace bundles..."
pnpm icons
pnpm build

echo "2. Packaging macOS .app via electron-builder (--dir)..."
cd "$ROOT_DIR/apps/desktop"
ARCH="$(uname -m)"
if [ "$ARCH" = "arm64" ]; then
  CSC_IDENTITY_AUTO_DISCOVERY=false pnpm exec electron-builder --mac --arm64 --dir --config electron-builder.yml
  BUILT_APP="$ROOT_DIR/apps/desktop/release/mac-arm64/NexusCode.app"
else
  CSC_IDENTITY_AUTO_DISCOVERY=false pnpm exec electron-builder --mac --x64 --dir --config electron-builder.yml
  BUILT_APP="$ROOT_DIR/apps/desktop/release/mac/NexusCode.app"
fi

if [ ! -d "$BUILT_APP" ]; then
  BUILT_APP="$(find "$ROOT_DIR/apps/desktop/release" -maxdepth 3 -name "NexusCode.app" | head -n 1)"
fi

if [ -z "${BUILT_APP:-}" ] || [ ! -d "$BUILT_APP" ]; then
  echo "Error: NexusCode.app not found in apps/desktop/release" >&2
  exit 1
fi

TARGET_APP="/Applications/NexusCode.app"
rm -rf "$TARGET_APP"
cp -R "$BUILT_APP" "$TARGET_APP"
/usr/bin/codesign --force --deep --sign - "$TARGET_APP"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$TARGET_APP" || true
touch "$TARGET_APP"

# Prune intermediate release folder to save disk space locally
rm -rf "$ROOT_DIR/apps/desktop/release"

echo "Installed NexusCode.app -> $TARGET_APP"
