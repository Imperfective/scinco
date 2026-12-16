#!/usr/bin/env bash
# 0.8.2 in the simulator: the bot screen's numbered work items, "확인 필요 (n)", a worker question
# with numbered options; then /chat against a throwaway fake bridge.
#   Glasses fixtures (?fixture=items-*): shots/items-*.png; /chat: shots/chat-items-*.png
# usage: scripts/items-shots.sh   (own simulator: SIM_PORT/SIM_DISPLAY, default 9893 / :93)
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
shots="$root/shots"
mkdir -p "$shots"
export SIM_PORT="${SIM_PORT:-9893}" SIM_DISPLAY="${SIM_DISPLAY:-:93}"
SIM="http://127.0.0.1:$SIM_PORT"
VP="${VITE_PORT:-5183}"
BR_PORT="${BRIDGE_PORT:-8793}"
TOK="demo-$(openssl rand -hex 8)"
STATE="$(mktemp -d)"
STATIC="$(mktemp -d)"
cleanup() { kill ${BR_PID:-} ${VITE_PID:-} 2>/dev/null || true; "$root/scripts/sim.sh" stop; rm -rf "$STATE" "$STATIC"; }
trap cleanup EXIT
(cd "$root/plugin" && exec node_modules/.bin/vite --host 127.0.0.1 --port "$VP" --strictPort) >/tmp/g2-items-vite.log 2>&1 &
VITE_PID=$!
for _ in $(seq 30); do curl -sf "http://127.0.0.1:$VP/" >/dev/null && break; sleep 0.5; done
shot() { sleep "${2:-1}"; curl -sf -o "$shots/$1.png" "$SIM/api/screenshot/glasses"; echo "saved shots/$1.png"; }
phone() { sleep "${2:-0.5}"; curl -sf -o "$shots/$1.png" "$SIM/api/screenshot/webview"; echo "saved shots/$1.png"; }

for f in items-1-bot items-1b-focus items-2-asks items-2b-asks-2 items-3-session-options items-4-group items-5-long-bot items-5b-long-read-top items-5c-long-read-end items-5e-long-bot-item v087-4-session-set v087-4b-session-set-armed v0810-1-bot v0810-2-bot-asks0 v0810-3-bot-noitems v0810-4-working v0810-4b-working-last v0810-5-session v0810-5b-session-long v0810-5c-session-long-end v0810-5d-session-plain v0810-6-set v0810-7-reader v0810-8-group v0810-9-toast v0810-9b-banner; do
  "$root/scripts/sim.sh" "http://127.0.0.1:$VP/?fixture=$f&lang=ko" >/dev/null
  shot "$f" 4
done

cat >"$STATIC/shot.html" <<'HTML'
<script>const h = new URLSearchParams(location.hash.slice(1)); localStorage.setItem('glass_token', h.get('t')); location.replace('/chat#' + (h.get('go') || ''))</script>
HTML
(cd "$root/bridge" && env BRIDGE_TOKEN="$TOK" BRIDGE_PORT="$BR_PORT" BRIDGE_ADAPTER=fake BRIDGE_APPROVAL_TIMEOUT_S=0 FAKE_STEP_MS=50 \
  BRIDGE_STATE_DIR="$STATE" BRIDGE_TRASH_DIR="$STATE/trash" BRIDGE_STATIC_DIR="$STATIC" node src/main.ts) >/tmp/g2-items-bridge.log 2>&1 &
BR_PID=$!
for _ in $(seq 30); do curl -sf "127.0.0.1:$BR_PORT/healthz" >/dev/null && break; sleep 0.3; done
GID=$(curl -sf -H "authorization: Bearer $TOK" "127.0.0.1:$BR_PORT/bots" | python3 -c 'import json,sys;print(([b["id"] for b in json.load(sys.stdin)["bots"] if b.get("group")] or [""])[0])')
"$root/scripts/sim.sh" "http://127.0.0.1:$BR_PORT/shot.html#t=$TOK" >/dev/null
phone chat-items-1-glass 6
[ -n "$GID" ] && { "$root/scripts/sim.sh" "http://127.0.0.1:$BR_PORT/shot.html#t=$TOK&go=bot=$GID" >/dev/null; phone chat-items-2-group 6; }
