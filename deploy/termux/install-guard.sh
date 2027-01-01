#!/data/data/com.termux/files/usr/bin/sh
set -eu
umask 077
cd "${SENTINELA_DIR:-$HOME/sentinela-connect}"
if [ -f deploy/termux/guard.py ]; then
  install -m 700 deploy/termux/guard.py guard.py
fi
mkdir -p data/services
if [ ! -e data/services/guard ]; then
  dir=$(mktemp -d data/new-guard.XXXXXX)
  printf '#!%s/bin/sh\ncd ../../..\nexec python3 -B guard.py >>data/guard.log 2>&1\n' "$PREFIX" > "$dir/run"
  chmod 700 "$dir/run"
  mv "$dir" data/services/guard
fi
