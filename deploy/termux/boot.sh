#!/data/data/com.termux/files/usr/bin/sh
termux-wake-lock
ROOT=${SENTINELA_DIR:-$HOME/sentinela-connect}
export SENTINELA_DIR="$ROOT"
if [ -x "$ROOT/start.sh" ]; then exec sh "$ROOT/start.sh"; fi
exec sh "$ROOT/deploy/termux/start.sh"
