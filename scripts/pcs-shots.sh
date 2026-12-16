#!/usr/bin/env bash
# 0.8.8 in the simulator, end to end: the PC level above the bots. Two throwaway fake bridges: the hub
# (FAKE_PCS=1: a home PC that is on, a MacBook that only exposes a bot, a laptop that is off) and a
# second PC with its own bridge, added on the phone with an address and a code. Then the hub goes
# away, and /chat shows the same list.  Output: shots/pcs-*.png, shots/chat-pcs-*.png
# usage: scripts/pcs-shots.sh   (own simulator: SIM_PORT/SIM_DISPLAY, default 9895 / :95)
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
shots="$root/shots"
mkdir -p "$shots"
export SIM_PORT="${SIM_PORT:-9895}" SIM_DISPLAY="${SIM_DISPLAY:-:95}"
SIM="http://127.0.0.1:$SIM_PORT"
VP="${VITE_PORT:-5185}"
A_PORT="${BRIDGE_PORT:-8795}"
B_PORT=$((A_PORT + 1))
UI_LANG="${UI_LANG:-ko}"
TOK="demo-$(openssl rand -hex 8)"
TMP="$(mktemp -d)"
export XDG_DATA_HOME="$TMP/xdg" XDG_CACHE_HOME="$TMP/cache" # a phone that was never paired
cleanup() { kill ${A_PID:-} ${B_PID:-} ${VITE_PID:-} 2>/dev/null || true; "$root/scripts/sim.sh" stop; rm -rf "$TMP"; }
trap cleanup EXIT
shot() { sleep "${2:-1}"; curl -sf -o "$shots/$1.png" "$SIM/api/screenshot/glasses"; echo "saved shots/$1.png"; }
phone() { sleep "${2:-0.5}"; curl -sf -o "$shots/$1.png" "$SIM/api/screenshot/webview"; echo "saved shots/$1.png"; }
tap() { for a in "$@"; do curl -sf -o /dev/null -X POST "$SIM/api/input" -H 'content-type: application/json' -d "{\"action\":\"$a\"}"; sleep 0.8; done; }
bridge() { # port name extra-env...
  local port="$1" name="$2"; shift 2
  mkdir -p "$TMP/$port/static"
  cat >"$TMP/$port/static/shot.html" <<'HTML'
<script>const h = new URLSearchParams(location.hash.slice(1)); localStorage.setItem('glass_token', h.get('t')); location.replace('/chat#' + (h.get('go') || ''))</script>
HTML
  (cd "$root/bridge" && exec env BRIDGE_TOKEN="$TOK" BRIDGE_PORT="$port" BRIDGE_ADAPTER=fake BRIDGE_PUBLIC=1 BRIDGE_PC_NAME="$name" BRIDGE_ADMIN_SOCKET="$TMP/$port/admin.sock" \
    BRIDGE_APPROVAL_TIMEOUT_S=0 FAKE_STEP_MS=50 BRIDGE_STATE_DIR="$TMP/$port" BRIDGE_TRASH_DIR="$TMP/$port/trash" \
    BRIDGE_STATIC_DIR="$TMP/$port/static" "$@" node src/main.ts) >"/tmp/g2-pcs-bridge-$port.log" 2>&1 &
}
# The shared token works only on the admin socket (like `scinco pair`); a browser claims its own.
code() { curl -sf --unix-socket "$TMP/$1/admin.sock" -X POST -H "authorization: Bearer $TOK" -H 'content-type: application/json' -d '{}' http://bridge/pair | python3 -c 'import json,sys;print(json.load(sys.stdin)["code"])'; }

(cd "$root/plugin" && exec node_modules/.bin/vite --host 127.0.0.1 --port "$VP" --strictPort) >/tmp/g2-pcs-vite.log 2>&1 &
VITE_PID=$!
bridge "$A_PORT" '서버' FAKE_PCS=1; A_PID=$!
bridge "$B_PORT" '작업실 PC'; B_PID=$!
for p in "$A_PORT" "$B_PORT"; do for _ in $(seq 30); do curl -sf "127.0.0.1:$p/healthz" >/dev/null && break; sleep 0.3; done; done
for _ in $(seq 30); do curl -sf "http://127.0.0.1:$VP/" >/dev/null && break; sleep 0.5; done

q="lang=$UI_LANG&setup_addr=http%3A%2F%2F127.0.0.1%3A$A_PORT&setup_code=$(code "$A_PORT")&add_addr=http%3A%2F%2F127.0.0.1%3A$B_PORT&add_code=$(code "$B_PORT")"
"$root/scripts/sim.sh" "http://127.0.0.1:$VP/?$q" >/dev/null
sleep 12
shot pcs-0-start
tap double_click; shot pcs-1-bots
tap double_click; shot pcs-2-list 3
phone pcs-2-phone
# A paired PC (through the hub): its bots, all of its sessions, one that asks, its bot.
tap down down click; shot pcs-3-home-bots 2
phone pcs-3-phone
tap down down click; shot pcs-4-home-sessions 2
sleep 9 # its banner
tap click click; shot pcs-5-home-ask 2
tap double_click double_click double_click double_click
# The MacBook only exposes a bot; the laptop is off (read only).
tap down click; shot pcs-6-mac 2
tap double_click down click; shot pcs-7-off 2
# The PC with its own bridge.
tap double_click up up up click; shot pcs-8-direct 4
# Back on the hub, which then goes away: the direct PC takes over, the rest is last known.
tap double_click up click; sleep 3; tap click; sleep 2
kill "$A_PID"; sleep 32; shot pcs-9-hub-off 1
tap double_click; sleep 1; tap double_click; shot pcs-9-hub-off-list 2
bridge "$A_PORT" '서버' FAKE_PCS=1; A_PID=$!
for _ in $(seq 30); do curl -sf "127.0.0.1:$A_PORT/healthz" >/dev/null && break; sleep 0.3; done
WEB=$(curl -sf -X POST -H 'content-type: application/json' -d "{\"code\":\"$(code "$A_PORT")\"}" "127.0.0.1:$A_PORT/pair/claim" | python3 -c 'import json,sys;print(json.load(sys.stdin)["token"])')
for g in pcs bots; do
  go="view%3Dpcs"; [ "$g" = bots ] && go="pc%3D$(curl -sf -H "authorization: Bearer $WEB" "127.0.0.1:$A_PORT/pcs" | python3 -c 'import json,sys;print(json.load(sys.stdin)["pcs"][1]["id"])')"
  "$root/scripts/sim.sh" "http://127.0.0.1:$A_PORT/shot.html#t=$WEB&go=$go" >/dev/null
  phone "chat-pcs-$g" 7
done
