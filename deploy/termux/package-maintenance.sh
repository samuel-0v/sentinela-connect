#!/usr/bin/env bash
# Prepare only. Never replace the installation or read camera configuration.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
bash deploy/termux/package-panel.sh
version=$(node -p 'require("./package.json").version')
panel="sentinela-panel-$version.tar.gz"
file="sentinela-maintenance-$version.tar.gz"
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
(cd data && sha256sum -c "$panel.sha256")
tar -C "$stage" -xzf "data/$panel"
cp package.json package-lock.json "$stage/"
cp deploy/termux/{guard.py,start.sh,install-guard.sh} "$stage/"
cp src/yoosee.py "$stage/src/"
node_modules/.bin/esbuild src/recording.ts --bundle --packages=external --platform=node \
  --target=node22 --format=esm --outfile="$stage/src/recording.js"
(
  cd "$stage"
  npm ci --offline --omit=dev --ignore-scripts --no-audit --no-fund
  npm ls --omit=dev --all >/dev/null
  node --check src/recording.js
  node --check src/server.js
  node --input-type=module -e 'await import("./src/recording.js")'
  for name in glob minimatch @fastify/static; do
    test ! -d "node_modules/$name"
  done
  test ! -d data
  test -z "$(find node_modules -name '*.node' -print -quit)"
  tar -czf "$file" dist src alerts.py guard.py start.sh install-guard.sh package.json package-lock.json node_modules
)
mv "$stage/$file" "data/$file"
(cd data && sha256sum "$file" > "$file.sha256")
echo "data/$file"
