#!/data/data/com.termux/files/usr/bin/sh
set -eu
umask 077
ROOT=${SENTINELA_DIR:-$HOME/sentinela-connect}
cd "$ROOT"
export SENTINELA_TERMUX=1 PORT=${PORT:-8765}
if [ -f deploy/termux/install-guard.sh ]; then
  SENTINELA_DIR="$ROOT" sh deploy/termux/install-guard.sh
elif [ -f install-guard.sh ]; then
  sh install-guard.sh
fi
if [ -f deploy/termux/install-alerts.sh ]; then
  SENTINELA_DIR="$ROOT" sh deploy/termux/install-alerts.sh
else
  SENTINELA_DIR="$ROOT" sh install-alerts.sh
fi
mkdir -p data/services/web/log/events
if [ ! -e data/services/web/run ]; then
  if [ -f src/server.js ]; then
    printf '#!%s/bin/sh\nexec 2>&1\ncd ../../..\nexport SENTINELA_TERMUX=1 PORT=%s\nexec node src/server.js\n' "$PREFIX" "$PORT" >data/services/web/run
  else
    printf '#!%s/bin/sh\nexec 2>&1\ncd ../../..\nexport SENTINELA_TERMUX=1 PORT=%s\nexec node_modules/.bin/tsx src/server.ts\n' "$PREFIX" "$PORT" >data/services/web/run
  fi
  printf '#!%s/bin/sh\nexec svlogd -tt events\n' "$PREFIX" >data/services/web/log/run
  printf 's250000\nn3\n' >data/services/web/log/events/config
  chmod 700 data/services/web/run data/services/web/log/run
fi
if [ -f data/supervisor.pid ] && kill -0 "$(cat data/supervisor.pid)" 2>/dev/null && sv status "$PWD/data/services/web" >/dev/null 2>&1; then exit 0; fi
nohup runsvdir "$PWD/data/services" </dev/null >>data/supervisor.log 2>&1 &
echo "$!" >data/supervisor.pid
