#!/usr/bin/env bash
# Incremental update for an existing Connect installation. No data or recorder files.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
npm run build
mkdir -p data
stage=$(mktemp -d data/panel-stage.XXXXXXXX)
trap 'rm -rf -- "$stage"' EXIT
mkdir -p "$stage/src"
cp -R dist "$stage/"
node_modules/.bin/esbuild src/server.ts --bundle --packages=external --platform=node \
  --target=node22 --format=esm --minify-syntax --define:PANEL_ONLY=true --outfile="$stage/src/server.js"
node --check "$stage/src/server.js"
if grep -Eq 'runRecorder\(|function runRecorder|function uploadBundle' "$stage/src/server.js"; then
  echo 'O pacote contém código de gravação ou envio.' >&2
  exit 1
fi
if find "$stage" -type l -print -quit | grep -q . || \
   find "$stage" -type f ! \( -name '*.js' -o -name '*.css' -o -name '*.html' -o -name '*.wasm' -o -name 'COPYING*' -o -name 'NOTICE.txt' \
     -o -path "$stage/dist/assets/beiral/LICENCA.txt" \
     -o -path "$stage/dist/assets/beiral/NotoSans-Medium.ttf" \
     -o -path "$stage/dist/assets/beiral/NotoSansMono-Medium.ttf" \
     -o -path "$stage/dist/assets/beiral/connect-claro.svg" \
     -o -path "$stage/dist/assets/beiral/connect-escuro.svg" \
     -o -path "$stage/dist/assets/beiral/local-192.png" \
     -o -path "$stage/dist/assets/beiral/local-512.png" \
     -o -path "$stage/dist/assets/beiral/maskable-192.png" \
     -o -path "$stage/dist/assets/beiral/maskable-512.png" \
     -o -path "$stage/dist/assets/beiral/connect.webmanifest" \
     -o -path "$stage/dist/assets/beiral/local.svg" \) -print -quit | grep -q .; then
  echo 'Arquivo inesperado no painel.' >&2
  exit 1
fi
test -s "$stage/dist/assets/recordings/index.html"
test -s "$stage/dist/connect-sw.js"
test -s "$stage/dist/assets/beiral/connect.webmanifest"
version=$(node -p 'require("./package.json").version')
file="sentinela-panel-$version.tar.gz"
install -m600 deploy/termux/alerts.py "$stage/alerts.py"
tar -C "$stage" -czf "$stage/$file" dist src/server.js alerts.py
mv "$stage/$file" "data/$file"
(cd data && sha256sum "$file" > "$file.sha256")
echo "data/$file"
