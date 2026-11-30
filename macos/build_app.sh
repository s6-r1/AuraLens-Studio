#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
BUILD_DIR="$ROOT_DIR/build"
DIST_DIR="$ROOT_DIR/dist"
APP_NAME="AuraLens Studio"
APP_BUNDLE="$DIST_DIR/$APP_NAME.app"
ICONSET_DIR="$BUILD_DIR/AppIcon.iconset"
ICNS_PATH="$BUILD_DIR/AppIcon.icns"
DMG_STAGING="$BUILD_DIR/dmg_staging"
DMG_PATH="$DIST_DIR/AuraLens-Studio.dmg"

echo "==> Cleaning previous build artifacts..."
rm -rf "$BUILD_DIR" "$APP_BUNDLE" "$DMG_PATH"
mkdir -p "$BUILD_DIR" "$DIST_DIR" "$ICONSET_DIR"
mkdir -p "$APP_BUNDLE/Contents/MacOS" "$APP_BUNDLE/Contents/Resources/backend"

echo "==> Generating macOS app icon (.icns)..."
swift "$SCRIPT_DIR/GenerateIcon.swift" "$ICONSET_DIR"
iconutil -c icns "$ICONSET_DIR" -o "$ICNS_PATH"

echo "==> Compiling native Swift macOS application..."
swiftc -O \
  -framework AppKit \
  -framework WebKit \
  -framework UniformTypeIdentifiers \
  -framework Security \
  "$SCRIPT_DIR/AppMain.swift" \
  -o "$APP_BUNDLE/Contents/MacOS/AuraLensStudio"

echo "==> Compiling native Spatial Audio muxer (spatial_muxer)..."
swiftc -O \
  -framework Foundation \
  -framework AVFoundation \
  -framework CoreMedia \
  "$ROOT_DIR/spatial_muxer.swift" \
  -o "$APP_BUNDLE/Contents/MacOS/spatial_muxer"
cp "$APP_BUNDLE/Contents/MacOS/spatial_muxer" "$ROOT_DIR/spatial_muxer"

echo "==> Bundling Info.plist, icon, and backend resources..."
cp "$SCRIPT_DIR/Info.plist" "$APP_BUNDLE/Contents/Info.plist"
cp "$ICNS_PATH" "$APP_BUNDLE/Contents/Resources/AppIcon.icns"

BACKEND_FILES=(
  "server.py"
  "style_porter.py"
  "video_spatial_engine.py"
  "index.html"
  "style.css"
  "app.js"
  "metadata-engine.js"
  "audio-engine.js"
  "piexif.js"
  "jszip.min.js"
  "pako.min.js"
  "heic2any.min.js"
)

for f in "${BACKEND_FILES[@]}"; do
  cp "$ROOT_DIR/$f" "$APP_BUNDLE/Contents/Resources/backend/$f"
done

echo "==> Ad-hoc code signing $APP_NAME.app..."
codesign --force --deep --sign - "$APP_BUNDLE"

echo "==> Packaging DMG installer ($DMG_PATH)..."
rm -rf "$DMG_STAGING"
mkdir -p "$DMG_STAGING"
cp -R "$APP_BUNDLE" "$DMG_STAGING/"
ln -s /Applications "$DMG_STAGING/Applications"
hdiutil create -volname "$APP_NAME" -srcfolder "$DMG_STAGING" -ov -format UDZO "$DMG_PATH"

echo "==> Done!"
echo "    App Bundle : $APP_BUNDLE"
echo "    Installer  : $DMG_PATH"
