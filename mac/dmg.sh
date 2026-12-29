#!/bin/sh
# Makes dist/Patchling-Fixit-<version>.dmg: open it, then drag Patchling Fixit onto Applications.
set -e
cd "$(dirname "$0")/.."
V=$(sed -n 's/.*"version": *"\([0-9.]*\)".*/\1/p' package.json | head -1)
D=$(mktemp -d); trap 'rm -rf "$D"' EXIT
mkdir "$D/disk" dist 2>/dev/null || mkdir -p "$D/disk"
SEAL=1 OUT="$D/disk" sh mac/build.sh
ln -s /Applications "$D/disk/Applications"
rm -f "dist/Patchling-Fixit-$V.dmg"
hdiutil create -quiet -volname "Patchling Fixit" -srcfolder "$D/disk" -fs APFS -format ULFO "dist/Patchling-Fixit-$V.dmg"
echo "Made dist/Patchling-Fixit-$V.dmg"
