#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
[ "$(uname -sm)" = 'Linux x86_64' ] || { echo "Instalador para Linux x86_64" >&2; exit 1; }
mkdir -p bin
file=$(mktemp bin/go2rtc.XXXXXX)
trap 'rm -f "$file"' EXIT
curl -fsSL --retry 2 https://github.com/AlexxIT/go2rtc/releases/download/v1.11.0/go2rtc_linux_amd64 -o "$file"
echo "1929e3f41bbb9dae76e0180a25271f019c66e291aef316e225fd044fbb51686c  $file" | sha256sum -c -
chmod 755 "$file"
mv "$file" bin/go2rtc
bin/go2rtc -version
