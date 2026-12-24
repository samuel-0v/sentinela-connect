#!/data/data/com.termux/files/usr/bin/sh
set -eu
umask 077
cd "$HOME/sentinela-connect"
chmod 700 . data
for item in node npm ffmpeg ffprobe python3 runsvdir sv svlogd; do command -v "$item" >/dev/null; done
python3 -B -c 'import sys; sys.path.insert(0,"src");import discover'
if [ ! -d node_modules/googleapis ];then npm ci --omit=dev --ignore-scripts --no-audit --no-fund;fi
node --check src/server.js
sh install-guard.sh
sh start.sh
