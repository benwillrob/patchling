#!/bin/sh
# Run once with sudo. Allows Patchling Fixit to raise the graphics memory limit each time it opens, without a password.
# It allows that one command with that one number, nothing else. To undo: sudo rm /etc/sudoers.d/patchling
set -e
[ "$(id -u)" = 0 ] && [ -n "$SUDO_USER" ] && [ "$SUDO_USER" != root ] || { echo "Run this with sudo."; exit 1; }
MB=$(($(/usr/sbin/sysctl -n hw.memsize) / 1048576 * 5 / 6))
F=$(mktemp); trap 'rm -f "$F"' EXIT
echo "$SUDO_USER ALL=(root) NOPASSWD: /usr/sbin/sysctl iogpu.wired_limit_mb\\=$MB" > "$F"
/usr/sbin/visudo -cqf "$F"
mkdir -p /etc/sudoers.d
install -o root -g wheel -m 0440 "$F" /etc/sudoers.d/patchling
echo "Done. Quit and reopen Patchling Fixit to use up to $((MB / 1024)) GB."
