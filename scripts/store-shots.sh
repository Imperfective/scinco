#!/usr/bin/env bash
# Product screenshots for the site and the Even Hub listing, Korean and English: this checkout's app drawn by the Even Hub simulator
# (`?fixture=promo-*`, plugin/src/promo-fixtures.ts, made-up content), at the glasses' own size (576x288),
# flattened onto black. Writes website/screens/<lang>/*.png (homepage and docs) and copies the listing's five to
# website/store/screenshots/<lang>/NN-*.png.
# usage: PY=python-with-Pillow scripts/store-shots.sh   (own simulator: SIM_PORT/SIM_DISPLAY)
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
export SIM_PORT="${SIM_PORT:-9899}" SIM_DISPLAY="${SIM_DISPLAY:-:98}"
VP="${VITE_PORT:-5179}"
raw="$(mktemp -d)"
cleanup() { kill ${VITE_PID:-} 2>/dev/null || true; "$root/scripts/sim.sh" stop; rm -rf "$raw"; }
trap cleanup EXIT
(cd "$root/plugin" && GLASS_EDITION=public exec node_modules/.bin/vite --host 127.0.0.1 --port "$VP" --strictPort) >/tmp/scinco-store-vite.log 2>&1 &
VITE_PID=$!
for _ in $(seq 30); do curl -sf "http://127.0.0.1:$VP/" >/dev/null && break; sleep 0.5; done
for lang in ko en; do
  mkdir -p "$root/website/screens/$lang" "$root/website/store/screenshots/$lang"
  for pair in promo-1-chat:chat promo-2-choice:choice promo-3-sessions:sessions promo-4-session:session promo-5-bots:bots promo-6-speak:speak promo-7-model:model; do
    "$root/scripts/sim.sh" "http://127.0.0.1:$VP/?fixture=${pair%%:*}&lang=$lang" >/dev/null
    sleep 4
    curl -sf -o "$raw/shot.png" "http://127.0.0.1:$SIM_PORT/api/screenshot/glasses"
    "${PY:-python3}" - "$raw/shot.png" "$root/website/screens/$lang/${pair##*:}.png" <<'PY'
import sys
from PIL import Image
raw = Image.open(sys.argv[1]).convert('RGBA')
assert raw.size == (576, 288), raw.size
flat = Image.new('RGB', raw.size, (0, 0, 0))
flat.paste(raw, (0, 0), raw.getchannel('A'))
flat.save(sys.argv[2], optimize=True)
PY
    echo "saved website/screens/$lang/${pair##*:}.png"
  done
  n=0
  for k in chat choice sessions bots speak; do n=$((n + 1)); cp "$root/website/screens/$lang/$k.png" "$root/website/store/screenshots/$lang/0$n-$k.png"; done
done
