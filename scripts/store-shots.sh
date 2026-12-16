#!/usr/bin/env bash
# Product screenshots for the site and the Even Hub listing, Korean and English, drawn by the Even Hub simulator
# at the glasses' own size (576x288), with made-up content:
#   01-05  `?fixture=promo-*` (plugin/src/promo-fixtures.ts)
#   06     the PC list, from throwaway bridges on this PC (English: the demo's content; Korean: two fake PCs)
# website/store/screenshots/<lang>/NN-*.png are the simulator's PNG files, byte for byte: Even Hub wants the green UI
# on a transparent background and rejects black. website/screens/<lang>/*.png (homepage, docs) are flattened on black.
# usage: PY=python-with-Pillow scripts/store-shots.sh   (own simulator: SIM_PORT/SIM_DISPLAY)
#   APP_DIR=<another checkout, with plugin/node_modules>: draw that app (the submitted version's tag) and write only
#   the store's pictures; the site keeps showing this checkout.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
app="${APP_DIR:-$root}"
export SIM_PORT="${SIM_PORT:-9899}" SIM_DISPLAY="${SIM_DISPLAY:-:98}"
SIM="http://127.0.0.1:$SIM_PORT"
VP="${VITE_PORT:-5179}"
A_PORT="${BRIDGE_PORT:-8805}"
B_PORT=$((A_PORT + 1))
TOK="demo-$(openssl rand -hex 8)"
raw="$(mktemp -d)"
PIDS=()
cleanup() { kill "${PIDS[@]}" 2>/dev/null || true; "$app/scripts/sim.sh" stop; sleep 1; find "$raw" -depth -delete || true; }
trap cleanup EXIT
up() { for _ in $(seq 40); do curl -sf "$1" >/dev/null && return; sleep 0.5; done; echo "$1 did not come up" >&2; exit 1; }
phone() { export XDG_DATA_HOME="$raw/$1/data" XDG_CACHE_HOME="$raw/$1/cache"; } # a phone that was never paired
shot() { # lang name store-number
  curl -sf -o "$raw/shot.png" "$SIM/api/screenshot/glasses"
  if [ -n "${3:-}" ]; then
    cp "$raw/shot.png" "$root/website/store/screenshots/$1/$3-$2.png"
    echo "saved website/store/screenshots/$1/$3-$2.png"
  fi
  if [ "$app" != "$root" ] || [ "$2" = pcs ]; then return; fi
  "${PY:-python3}" - "$raw/shot.png" "$root/website/screens/$1/$2.png" <<'PY'
import sys
from PIL import Image
raw = Image.open(sys.argv[1]).convert('RGBA')
assert raw.size == (576, 288), raw.size
flat = Image.new('RGB', raw.size, (0, 0, 0))
flat.paste(raw, (0, 0), raw.getchannel('A'))
flat.save(sys.argv[2], optimize=True)
PY
  echo "saved website/screens/$1/$2.png"
}
bridge() { # port pc-name extra-env...
  local port="$1" name="$2"; shift 2
  mkdir -p "$raw/$port"
  (cd "$root/bridge" && exec env BRIDGE_TOKEN="$TOK" BRIDGE_PORT="$port" BRIDGE_PUBLIC=1 BRIDGE_PC_NAME="$name" \
    BRIDGE_ADMIN_SOCKET="$raw/$port/admin.sock" BRIDGE_STATE_DIR="$raw/$port" BRIDGE_TRASH_DIR="$raw/$port/trash" \
    "$@" node src/main.ts) >"/tmp/scinco-store-bridge-$port.log" 2>&1 &
  PIDS+=($!)
  up "http://127.0.0.1:$port/healthz"
}
code() { curl -sf --unix-socket "$raw/$1/admin.sock" -X POST -H "authorization: Bearer $TOK" -H 'content-type: application/json' -d '{}' http://bridge/pair | python3 -c 'import json,sys;print(json.load(sys.stdin)["code"])'; }
pcs() { # lang url-parameters: pair, then back twice to the PC list
  phone "pcs-$1"
  "$app/scripts/sim.sh" "http://127.0.0.1:$VP/?lang=$1&$2" >/dev/null
  sleep 12
  for _ in 1 2; do curl -sf -o /dev/null -X POST "$SIM/api/input" -H 'content-type: application/json' -d '{"action":"double_click"}'; sleep 1; done
  sleep 3
  shot "$1" pcs 06
}

(cd "$app/plugin" && GLASS_EDITION=public exec node_modules/.bin/vite --host 127.0.0.1 --port "$VP" --strictPort) >/tmp/scinco-store-vite.log 2>&1 &
PIDS+=($!)
up "http://127.0.0.1:$VP/"
for lang in ko en; do
  mkdir -p "$root/website/screens/$lang" "$root/website/store/screenshots/$lang"
  phone fixtures
  for s in promo-1-chat:chat:01 promo-2-choice:choice:02 promo-3-sessions:sessions:03 promo-4-session:session: promo-5-bots:bots:04 promo-6-speak:speak:05 promo-7-model:model:; do
    IFS=: read -r fixture name n <<<"$s"
    "$app/scripts/sim.sh" "http://127.0.0.1:$VP/?fixture=$fixture&lang=$lang" >/dev/null
    sleep 4
    shot "$lang" "$name" "$n"
  done
done
addr='http%3A%2F%2F127.0.0.1%3A'
bridge "$A_PORT" '서버' BRIDGE_ADAPTER=fake FAKE_PCS=1 BOT_NAME=Scinco
bridge "$B_PORT" '작업실 PC' BRIDGE_ADAPTER=fake BOT_NAME=Scinco
pcs ko "setup_addr=$addr$A_PORT&setup_code=$(code "$A_PORT")&add_addr=$addr$B_PORT&add_code=$(code "$B_PORT")"
D_PORT=$((A_PORT + 2))
bridge "$D_PORT" 'Demo PC' BRIDGE_ADAPTER=demo BRIDGE_LANG=en BOT_NAME=Scinco BOT_PURPOSE='Default bot · coding requests and sessions' \
  DEMO_CODE="$(printf '%06d' $((RANDOM % 1000000)))" DEMO_UNTIL="$(date -u -d '+1 hour' +%FT%TZ)"
pcs en "setup_addr=$addr$D_PORT&setup_code=$(code "$D_PORT")"
node "$root/scripts/check-store-shots.mjs"
