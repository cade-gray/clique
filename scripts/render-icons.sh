#!/bin/sh
# Renders public/icons/icon.svg to the PNG icons the manifest and iOS use.
# Needs Google Chrome (headless) and sips, so run it on a Mac:  sh scripts/render-icons.sh
# iPhones keep the icon they saw when the app was added to the Home Screen; remove and re-add
# it to see a new one.
set -eu
cd "$(dirname "$0")/../public/icons"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cat > "$tmp/page.html" <<HTML
<!doctype html><style>html,body{margin:0;background:#000}img{display:block;width:512px;height:512px}</style>
<img src="file://$PWD/icon.svg">
HTML
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --hide-scrollbars \
  --force-device-scale-factor=1 --virtual-time-budget=2000 --window-size=512,512 \
  --allow-file-access-from-files --screenshot="$tmp/raw.png" "file://$tmp/page.html" 2>/dev/null
sips -c 512 512 --cropOffset 0 0 "$tmp/raw.png" --out icon-512.png >/dev/null
cp icon-512.png icon-maskable-512.png
sips -z 192 192 icon-512.png --out icon-192.png >/dev/null
sips -z 180 180 icon-512.png --out apple-touch-icon.png >/dev/null
sips -g pixelWidth -g pixelHeight icon-512.png icon-192.png apple-touch-icon.png
