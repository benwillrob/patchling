#!/bin/sh
# Builds Patchling Fixit.app next to the source, or in the folder given as OUT. Needs the macOS 26 SDK or later for Liquid Glass.
set -e
cd "$(dirname "$0")/.."
# The macOS 27 SDK's @State needs full Xcode; the 26 SDK builds with just the Command Line Tools.
SDK=$(ls -d /Library/Developer/CommandLineTools/SDKs/MacOSX26.*.sdk 2>/dev/null | tail -1)
[ -n "$SDK" ] || SDK=$(xcrun --show-sdk-path)
export SDKROOT="$SDK"
OUT=${OUT:-$(pwd)}
VERSION=$(sed -n 's/.*"version": *"\([0-9.]*\)".*/\1/p' package.json | head -1)
B=$(mktemp -d)
trap 'rm -rf "$B"' EXIT
A="$B/Patchling Fixit.app/Contents"
mkdir -p "$A/MacOS" "$A/Resources/app"
[ -n "$SEAL" ] && EXE="$A/MacOS/Patchling" || EXE="$B/Patchling"
swiftc -O -parse-as-library -target arm64-apple-macos26.0 mac/Store.swift mac/Views.swift mac/ModelsView.swift mac/Shop.swift mac/HistoryView.swift mac/CloseAppsView.swift mac/HuggingFace.swift mac/Claude.swift mac/Stages.swift mac/Code.swift mac/PatchlingApp.swift -o "$EXE"
swiftc mac/icon.swift -o "$B/icon" && "$B/icon" "$B/icon.iconset" && iconutil -c icns "$B/icon.iconset" -o "$A/Resources/AppIcon.icns"
cp -R src package.json "$A/Resources/app/"
cat > "$A/Info.plist" <<'P'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Patchling Fixit</string><key>CFBundleIdentifier</key><string>local.patchling</string>
<key>CFBundleExecutable</key><string>Patchling</string><key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.0</string><key>CFBundleIconFile</key><string>AppIcon</string>
<key>LSMinimumSystemVersion</key><string>26.0</string><key>NSHighResolutionCapable</key><true/>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
P
plutil -replace CFBundleShortVersionString -string "${VERSION:-0.1}" "$A/Info.plist"
# The app used to be called Patchling. The identifier and the program inside keep that name, so settings and permissions carry over.
# macOS ties the Keychain permission for the Claude key to this signature. Signing the whole app would change it with every
# change to the engine, and macOS would ask for the password again. So a build for this Mac signs only the program itself.
# A build to give to others (SEAL=1) is signed whole, because macOS refuses a downloaded app without that.
if [ -n "$SEAL" ]; then codesign --force -s - "$B/Patchling Fixit.app"
else codesign --force -s - -i local.patchling "$B/Patchling" && mv "$B/Patchling" "$A/MacOS/Patchling"; fi
rm -rf "$OUT/Patchling Fixit.app" && mv "$B/Patchling Fixit.app" "$OUT/Patchling Fixit.app"
echo "Built $OUT/Patchling Fixit.app"
