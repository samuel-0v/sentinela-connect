#!/bin/bash
set -eu
cd "$(dirname "$0")/../.."
mkdir -p data/termux-build
cd data/termux-build
if [ ! -d source ]; then
  git clone --depth=1 --branch=v1.11.0 https://github.com/AlexxIT/go2rtc.git source
fi
cd source
test "$(git rev-parse HEAD)" = 085d6ab6dbccc86b41f6416ff6dd072ed557ca72
# Android restricts interface enumeration. The viewer only needs IPv4 loopback.
export GOOS=android GOARCH=arm64 CGO_ENABLED=0
go mod vendor
file="$PWD/vendor/github.com/pion/transport/v5/stdnet/net.go"
python3 - "$file" <<'PY'
import json,sys,pathlib
source=pathlib.Path(sys.argv[1])
text=source.read_text().replace('"github.com/wlynxg/anet"','')
start=text.index('ifs := []*transport.Interface{}')
end=text.index('n.interfaces = ifs',start)+len('n.interfaces = ifs')
target=pathlib.Path('../loopback.go').resolve()
target.write_text(text[:start]+'''lo := transport.NewInterface(net.Interface{Index:1,Name:"lo",MTU:65536,Flags:net.FlagUp|net.FlagLoopback})
 lo.AddAddress(&net.IPNet{IP:net.IPv4(127,0,0,1),Mask:net.CIDRMask(8,32)})
 n.interfaces = []*transport.Interface{lo}'''+text[end:])
pathlib.Path('../overlay.json').write_text(json.dumps({'Replace':{str(source):str(target)}}))
PY
go build -overlay ../overlay.json -p 4 -trimpath -ldflags="-s -w" -o ../go2rtc-android .
