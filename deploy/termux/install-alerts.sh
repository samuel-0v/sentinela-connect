#!/data/data/com.termux/files/usr/bin/sh
# Run from the project root. Publish a complete service to runsvdir atomically.
set -eu
umask 077
cd "${SENTINELA_DIR:-$HOME/sentinela-connect}"
if [ -f deploy/termux/alerts.py ]; then
  monitor=deploy/termux/alerts.py
elif [ -f alerts.py ]; then
  monitor=alerts.py
else
  echo 'Monitor de alertas ausente.' >&2
  exit 1
fi
command -v python3 >/dev/null
mkdir -p data/services data/alerts
chmod 700 data/alerts
if [ ! -e data/services/alerts ]; then
  stage=$(mktemp -d data/new-alerts.XXXXXX)
  printf '#!%s/bin/sh\ncd ../../.. || exit 1\nexport SENTINELA_TERMUX=1\nexec python3 -B %s --root "$PWD"\n' "$PREFIX" "$monitor" > "$stage/run"
  chmod 700 "$stage/run"
  mv -T "$stage" data/services/alerts
fi
