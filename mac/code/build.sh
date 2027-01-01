#!/bin/sh
# Builds Patchling Code.app next to the source, or in the folder given as OUT. Needs the macOS 26 SDK or later for Liquid Glass.
set -e
cd "$(dirname "$0")/../.."
# The macOS 27 SDK's @State needs full Xcode; the 26 SDK builds with just the Command Line Tools.
SDK=$(ls -d /Library/Developer/CommandLineTools/SDKs/MacOSX26.*.sdk 2>/dev/null | tail -1)
[ -n "$SDK" ] || SDK=$(xcrun --show-sdk-path)
export SDKROOT="$SDK"
OUT=${OUT:-$(pwd)}
VERSION=$(sed -n 's/.*"version": *"\([0-9.]*\)".*/\1/p' package.json | head -1)
B=$(mktemp -d)
trap 'rm -rf "$B"' EXIT
A="$B/Patchling Code.app/Contents"
H="$A/Helpers/Patchling Hands.app/Contents"
mkdir -p "$A/MacOS" "$A/Resources/app" "$H/MacOS" "$H/Resources"
[ -n "$SEAL" ] && EXE="$A/MacOS/PatchlingCode" || EXE="$B/PatchlingCode"
swiftc -O -parse-as-library -target arm64-apple-macos26.0 mac/Code.swift mac/CloseAppsView.swift mac/Shop.swift mac/Helpers.swift mac/code/Store.swift mac/code/Markdown.swift mac/code/Views.swift mac/code/ModelsView.swift mac/code/TeamServer.swift mac/code/Accessories.swift mac/code/GitPanel.swift mac/code/Hands.swift mac/code/CodeApp.swift -o "$EXE"
swiftc mac/code/icon.swift -o "$B/icon" && "$B/icon" "$B/icon.iconset" && iconutil -c icns "$B/icon.iconset" -o "$A/Resources/AppIcon.icns"
cp -R src package.json "$A/Resources/app/"
# The helper that uses other apps is a program of its own, so the right for it belongs to nothing else. It is built the
# same way each time, so macOS keeps the right for as long as the helper itself does not change.
swiftc -O -parse-as-library -target arm64-apple-macos26.0 mac/hands/hands.swift -o "$H/MacOS/hands"
cp "$A/Resources/AppIcon.icns" "$H/Resources/"
cat > "$H/Info.plist" <<'P'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Patchling Hands</string><key>CFBundleIdentifier</key><string>local.patchling.hands</string>
<key>CFBundleExecutable</key><string>hands</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleIconFile</key><string>AppIcon</string>
<key>CFBundleShortVersionString</key><string>1.0</string><key>LSMinimumSystemVersion</key><string>26.0</string><key>LSUIElement</key><true/>
</dict></plist>
P
codesign --force -s - "$A/Helpers/Patchling Hands.app"
cat > "$A/Info.plist" <<'P'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Patchling Code</string><key>CFBundleIdentifier</key><string>local.patchling.code</string>
<key>CFBundleExecutable</key><string>PatchlingCode</string><key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.0</string><key>CFBundleIconFile</key><string>AppIcon</string>
<key>LSMinimumSystemVersion</key><string>26.0</string><key>NSHighResolutionCapable</key><true/>
<key>NSDocumentsFolderUsageDescription</key><string>To work on the project folder you opened.</string>
<key>NSDesktopFolderUsageDescription</key><string>To work on the project folder you opened.</string>
<key>NSDownloadsFolderUsageDescription</key><string>To work on the project folder you opened.</string>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
P
plutil -replace CFBundleShortVersionString -string "${VERSION:-0.1}" "$A/Info.plist"
# A build for this Mac signs only the program itself, so a change to the engine does not make macOS ask for permissions again.
# A build to give to others (SEAL=1) is signed whole, because macOS refuses a downloaded app without that.
if [ -n "$SEAL" ]; then codesign --force -s - "$B/Patchling Code.app"
else codesign --force -s - -i local.patchling.code "$B/PatchlingCode" && mv "$B/PatchlingCode" "$A/MacOS/PatchlingCode"; fi
rm -rf "$OUT/Patchling Code.app" && mv "$B/Patchling Code.app" "$OUT/Patchling Code.app"
echo "Built $OUT/Patchling Code.app"
