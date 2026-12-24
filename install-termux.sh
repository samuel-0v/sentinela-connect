#!/data/data/com.termux/files/usr/bin/bash
# Public Android/Termux installer: RTSP path only; no private package required.
set -Eeuo pipefail
umask 077
REPO_URL="${SENTINELA_REPO_URL:-}"
INSTALL_DIR="${SENTINELA_DIR:-$HOME/sentinela-connect}"
DRY_RUN="${SENTINELA_INSTALL_DRY_RUN:-0}"
run() { printf '[sentinela] + %s\n' "$*"; [ "$DRY_RUN" = 1 ] || "$@"; }
if [ -f "$(pwd)/package.json" ] && [ -d "$(pwd)/src" ]; then ROOT=$(pwd)
else
  [ -n "$REPO_URL" ] || { echo 'Execute na raiz do checkout ou defina SENTINELA_REPO_URL para clonar.' >&2; exit 2; }
  run pkg update -y; run pkg install -y git; run mkdir -p "$(dirname "$INSTALL_DIR")"
  [ -d "$INSTALL_DIR/.git" ] || run git clone --depth=1 "$REPO_URL" "$INSTALL_DIR"; ROOT=$INSTALL_DIR
fi
run pkg update -y; run pkg install -y nodejs-lts python ffmpeg runit
command -v node >/dev/null; command -v npm >/dev/null; command -v ffmpeg >/dev/null
node -e 'const n=process.versions.node.split(".").map(Number); if(n[0]<22) throw Error("Node.js 22+ required")'
run chmod 700 "$ROOT"; run mkdir -p "$ROOT/data"; run chmod 700 "$ROOT/data"
run npm --prefix "$ROOT" ci --ignore-scripts --no-audit --no-fund; run npm --prefix "$ROOT" run build
if [ "$DRY_RUN" = 1 ]; then
  printf '[sentinela] (simulação) geraria JS com esbuild\n'
else
  files=$(find "$ROOT/src" -maxdepth 1 -type f -name '*.ts' ! -name '*.test.ts' -print)
  "$ROOT/node_modules/.bin/esbuild" $files "$ROOT/scripts/recorders.ts" --platform=node --format=esm --target=node22 --outdir="$ROOT" --outbase="$ROOT"
fi
run mkdir -p "$ROOT/data/services/web/log/events"
if [ "$DRY_RUN" = 1 ]; then printf '[sentinela] (simulação) criaria o serviço web runit\n'
else rm -f "$ROOT/data/services/web/run"; fi
if [ "$DRY_RUN" = 1 ]; then printf '[sentinela] (simulação) iniciaria deploy/termux/start.sh\n'
else SENTINELA_DIR="$ROOT" SENTINELA_TERMUX=1 PORT=8765 sh "$ROOT/deploy/termux/start.sh"; fi
run mkdir -p "$HOME/.termux/boot"; run install -m 700 "$ROOT/deploy/termux/boot.sh" "$HOME/.termux/boot/50-sentinela"
printf '%s\n' "Instalação RTSP pronta em $ROOT. Abra http://127.0.0.1:8765/setup."
