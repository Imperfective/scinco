#!/usr/bin/env bash
# 0.8.10 in the simulator: every button in its own box (fixtures v0810-*), then ●● walked back from each
# screen of a live fake bridge up to the system exit dialog. Output: shots/v0810-*.png, shots/back-*.png
# and the screens the double taps went through (from the plugin's console log).
# usage: scripts/boxes-shots.sh   (own simulator: SIM_PORT/SIM_DISPLAY, default 9911 / :111)
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
shots="$root/shots"
mkdir -p "$shots"
export SIM_PORT="${SIM_PORT:-9911}" SIM_DISPLAY="${SIM_DISPLAY:-:111}"
SIM="http://127.0.0.1:$SIM_PORT"
VP="${VITE_PORT:-5211}"
A_PORT="${BRIDGE_PORT:-8811}"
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
    BRIDGE_STATIC_DIR="$TMP/$port/static" "$@" node src/main.ts) >"/tmp/g2-boxes-bridge-$port.log" 2>&1 &
}
# The shared token works only on the admin socket (like `scinco pair`); a browser claims its own.
code() { curl -sf --unix-socket "$TMP/$1/admin.sock" -X POST -H "authorization: Bearer $TOK" -H 'content-type: application/json' -d '{}' http://bridge/pair | python3 -c 'import json,sys;print(json.load(sys.stdin)["code"])'; }

(cd "$root/plugin" && exec node_modules/.bin/vite --host 127.0.0.1 --port "$VP" --strictPort) >/tmp/g2-boxes-vite.log 2>&1 &
VITE_PID=$!
bridge "$A_PORT" '서버' FAKE_PCS=1; A_PID=$!
bridge "$B_PORT" '작업실 PC'; B_PID=$!
for p in "$A_PORT" "$B_PORT"; do for _ in $(seq 30); do curl -sf "127.0.0.1:$p/healthz" >/dev/null && break; sleep 0.3; done; done
for _ in $(seq 30); do curl -sf "http://127.0.0.1:$VP/" >/dev/null && break; sleep 0.5; done

q="lang=$UI_LANG&setup_addr=http%3A%2F%2F127.0.0.1%3A$A_PORT&setup_code=$(code "$A_PORT")&add_addr=http%3A%2F%2F127.0.0.1%3A$B_PORT&add_code=$(code "$B_PORT")"
"$root/scripts/sim.sh" "http://127.0.0.1:$VP/?$q" >/dev/null
sleep 14
# where: the screen the plugin was on when it got each gesture.
where() { curl -sf "$SIM/api/console" | python3 -c 'import re,sys; print(" > ".join(re.findall(r"gesture double (\w+)", sys.stdin.read())))'; }
# Focus starts on 1 글보기 of the bot screen; N downs reach button N+1.
downs() { local i; for i in $(seq "$1"); do tap down; done; }
shot back-0-bot
tap click; shot back-1-reader; tap double_click; shot back-1-reader-back
downs 3; tap click; shot back-2-status; tap double_click
downs 5; tap click; shot back-3-set; tap click; shot back-3-model; tap double_click; shot back-3-model-back; tap double_click
downs 4; tap click; shot back-4-sessions; tap down click; shot back-4-session; tap double_click double_click; shot back-4-bot
tap double_click; shot back-5-bots; tap double_click; shot back-6-pcs; tap double_click; shot back-7-exit 2
where
"$root/scripts/sim.sh" stop
for f in $(grep -o "'v0810-[a-z0-9-]*'" "$root/plugin/src/fixtures.ts" | tr -d "'"); do
  "$root/scripts/sim.sh" "http://127.0.0.1:$VP/?fixture=$f&lang=$UI_LANG" >/dev/null
  shot "$f" 3
done
