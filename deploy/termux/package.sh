#!/bin/bash
set -eu
umask 077
cd "$(dirname "$0")/../.."
npm run build
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
mkdir -p "$out/src" "$out/data/yoosee-test/yoosee_cloud/gwell"
cp -r dist package.json package-lock.json "$out/"
cp src/yoosee.py src/yoosee_ptz.py src/discover.py "$out/src/"
cp deploy/termux/sd_session.py "$out/data/yoosee-test/"
cloud=data/yoosee-test/yoosee_cloud
cp "$cloud"/{const.py,login.py,cloud_devices.py,app_keys.json} "$out/$cloud/"
cp "$cloud"/gwell/*.py "$out/$cloud/gwell/"
cp deploy/termux/{start.sh,install.sh,boot.sh,lan-cert.py,guard.py,install-guard.sh,alerts.py,install-alerts.sh} "$out/"
node_modules/.bin/esbuild $(find src -maxdepth 1 -name "*.ts" ! -name "*.test.ts") scripts/recorders.ts --platform=node --format=esm --target=node22 --outdir="$out" --outbase=.
(cd "$out" && npm ci --offline --ignore-scripts --omit=dev --no-audit --no-fund)
install -Dm700 data/termux-build/go2rtc-android "$out/bin/go2rtc"
tar -C "$out" -czf data/sentinela-termux.tar.gz .
