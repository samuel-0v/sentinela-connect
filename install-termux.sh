#!/data/data/com.termux/files/usr/bin/bash
set -Eeuo pipefail
umask 077
DRY_RUN=${SENTINELA_INSTALL_DRY_RUN:-0}
isolated=0
for arg in "$@"; do
  case "$arg" in
    --isolated) isolated=1 ;;
    --dry-run) DRY_RUN=1 ;;
    *) echo "Uso: bash install-termux.sh [--isolated] [--dry-run]" >&2; exit 2 ;;
  esac
done
run() { printf '[sentinela] + %s\n' "$*"; [ "$DRY_RUN" = 1 ] || "$@"; }
fail() { echo "$*" >&2; exit 1; }
if [[ ! -f scripts/build-termux.mjs ]]; then
  [[ $isolated == 0 && -n ${SENTINELA_REPO_URL:-} ]] || fail 'Execute na raiz do projeto.'
  target=${SENTINELA_DIR:-$HOME/sentinela-connect}
  command -v git >/dev/null || run pkg install -y git
  [[ -d "$target/.git" ]] || run git clone --depth=1 "$SENTINELA_REPO_URL" "$target"
  [[ $DRY_RUN != 1 ]] || exit 0
  cd "$target"
fi
ROOT=$(pwd -P)
[[ -f package-lock.json && -f src/server.ts && -f scripts/build-termux.mjs ]] || fail 'Checkout incompleto.'
if (( isolated )); then
  for item in data node_modules dist .termux-test src/server.js src/recording.js; do
    [[ ! -e "$item" && ! -L "$item" ]] || fail 'Use uma cópia nova para o teste isolado.'
  done
  export HOME="$ROOT/.termux-test" TMPDIR="$ROOT/.termux-test/tmp" npm_config_cache="$ROOT/.termux-test/cache"
  run mkdir -p "$TMPDIR"
fi
missing=()
command -v node >/dev/null || missing+=(nodejs-lts)
command -v npm >/dev/null || missing+=(npm)
command -v python >/dev/null || missing+=(python)
if ! command -v ffmpeg >/dev/null || ! command -v ffprobe >/dev/null; then missing+=(ffmpeg); fi
if ! command -v runsvdir >/dev/null || ! command -v sv >/dev/null || ! command -v svlogd >/dev/null; then missing+=(runit); fi
if (( ${#missing[@]} )); then
  (( ! isolated )) || fail "Pacotes ausentes para teste isolado: ${missing[*]}"
  run pkg install -y "${missing[@]}"
fi
if [[ $DRY_RUN != 1 ]]; then
  node -e 'const [a,b]=process.versions.node.split(".").map(Number); if(a<22 || (a===22 && b<12)) throw Error("Node.js 22.12+ necessário")'
fi
run chmod 700 "$ROOT"
run mkdir -p data
run chmod 700 data
export GOMAXPROCS=2 RAYON_NUM_THREADS=2 npm_config_maxsockets=3
run npm ci --ignore-scripts --no-audit --no-fund
# O servidor é transpilado por arquivo. A checagem completa fica no desenvolvimento.
run node --max-old-space-size=350 node_modules/vite/bin/vite.js build
run node --max-old-space-size=300 scripts/build-termux.mjs
if (( isolated )); then
  echo 'Teste isolado sem serviços. Para abrir, execute PORT=18765 SENTINELA_TERMUX=1 node src/server.js'
  exit 0
fi
run env SENTINELA_DIR="$ROOT" SENTINELA_TERMUX=1 PORT=8765 sh "$ROOT/deploy/termux/start.sh"
run mkdir -p "$HOME/.termux/boot"
if [[ $DRY_RUN != 1 ]]; then
  boot="$HOME/.termux/boot/50-sentinela"
  printf '#!%s/bin/bash\nexport SENTINELA_DIR=%q\nexec sh "$SENTINELA_DIR/deploy/termux/boot.sh"\n' "$PREFIX" "$ROOT" > "$boot"
  chmod 700 "$boot"
fi
echo 'Abra http://127.0.0.1:8765/setup'
