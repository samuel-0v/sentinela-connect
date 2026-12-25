#!/usr/bin/env bash
# Public Linux installer: RTSP path only; private Yoosee files remain optional.
set -Eeuo pipefail
umask 077
REPO_URL="${SENTINELA_REPO_URL:-}"
INSTALL_DIR="${SENTINELA_DIR:-$HOME/sentinela-connect}"
DRY_RUN="${SENTINELA_INSTALL_DRY_RUN:-0}"
NO_SERVICE=0
for arg in "$@"; do
  case "$arg" in
    --dir=*) INSTALL_DIR=${arg#*=} ;;
    --no-service) NO_SERVICE=1 ;;
    --dry-run) DRY_RUN=1 ;;
    -h|--help) echo "Uso: $0 [--dir=PASTA] [--no-service] [--dry-run]"; exit 0 ;;
    *) echo "Argumento desconhecido: $arg" >&2; exit 2 ;;
  esac
done
say() { printf '[sentinela] %s\n' "$*"; }
run() { say "+ $*"; [ "$DRY_RUN" = 1 ] || "$@"; }
need() { command -v "$1" >/dev/null || { echo "Dependência ausente: $1" >&2; exit 1; }; }
if [ -f "$(pwd)/package.json" ] && [ -d "$(pwd)/src" ]; then ROOT=$(pwd)
else
  [ -n "$REPO_URL" ] || { echo 'Execute na raiz do checkout ou defina SENTINELA_REPO_URL para clonar.' >&2; exit 2; }
  run mkdir -p "$(dirname "$INSTALL_DIR")"
  [ -d "$INSTALL_DIR/.git" ] || run git clone --depth=1 "$REPO_URL" "$INSTALL_DIR"
  ROOT=$INSTALL_DIR
fi
if command -v apt-get >/dev/null; then
  if ! command -v node >/dev/null || ! node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a<22 || (a===22 && b<12) ? 1 : 0)' 2>/dev/null; then
    run sudo apt-get update; run sudo apt-get install -y nodejs npm
  fi
  missing=()
  for tool in git curl ffmpeg python3; do command -v "$tool" >/dev/null || missing+=("$tool"); done
  [ "${#missing[@]}" -eq 0 ] || run sudo apt-get install -y "${missing[@]}"
elif command -v dnf >/dev/null; then run sudo dnf install -y git curl ffmpeg python3 nodejs npm
elif command -v pacman >/dev/null; then run sudo pacman -S --needed --noconfirm git curl ffmpeg python nodejs npm
fi
for tool in git node npm ffmpeg ffprobe python3; do need "$tool"; done
node -e 'const [a,b]=process.versions.node.split(".").map(Number); if(a<22 || (a===22 && b<12)) throw Error("Node.js 22.12+ required")'
run mkdir -p "$ROOT/data" "$ROOT/bin"
run chmod 700 "$ROOT" "$ROOT/data"
run npm --prefix "$ROOT" ci --ignore-scripts --no-audit --no-fund
run npm --prefix "$ROOT" run build
if command -v systemctl >/dev/null && systemctl --user show-environment >/dev/null 2>&1 && [ "$NO_SERVICE" = 0 ]; then
  unit_dir=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user
  run mkdir -p "$unit_dir"
  for unit in camera-app-web.service camera-app-recorder.service sentinela-camera@.service sentinela-alerts.service; do
    target="$unit_dir/$unit"
    if [ -e "$target" ] && ! grep -Fxq "WorkingDirectory=$ROOT" "$target"; then
      echo "Não sobrescrevendo unidade existente de outro checkout: $target" >&2; exit 1
    fi
    node_bin=$(command -v node)
    if [ "$DRY_RUN" = 1 ]; then say "+ render $target"
    elif [ "$ROOT" = "$HOME/sentinela-connect" ]; then
      sed -e "s#ExecStart=.*src/server.ts#ExecStart=$node_bin --import tsx src/server.ts#" \
          -e "s#ExecStart=.*src/recording.ts#ExecStart=$node_bin --import tsx src/recording.ts#" \
          -e "s#WorkingDirectory=.*#WorkingDirectory=$ROOT#" "$ROOT/services/$unit" > "$target"
    elif [ "$DRY_RUN" = 1 ]; then say "+ render $target"
    else
      sed -e "s#ExecStart=.*src/server.ts#ExecStart=$node_bin --import tsx src/server.ts#" \
          -e "s#ExecStart=.*src/recording.ts#ExecStart=$node_bin --import tsx src/recording.ts#" \
          -e "s#WorkingDirectory=.*#WorkingDirectory=$ROOT#" "$ROOT/services/$unit" > "$target"
    fi
  done
  run systemctl --user daemon-reload
  run systemctl --user enable --now camera-app-web.service sentinela-alerts.service
  say 'Painel habilitado; configure /setup antes de habilitar os gravadores.'
else say 'systemd de usuário não disponível; execute PORT=8765 npm start para abrir o painel.'; fi
say "Instalação RTSP pronta em $ROOT. Abra http://127.0.0.1:8765/setup."
