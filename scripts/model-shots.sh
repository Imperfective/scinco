#!/usr/bin/env bash
# 0.8.6/0.8.8 in the simulator: a session's own model / effort (session screen header and "모델·노력",
# the bot's picker for that session, its effort levels, a busy terminal); then /chat with the same
# option, against a throwaway fake bridge.
#   Glasses fixtures (?fixture=lv3-*model*): shots/model-*.png; /chat: shots/chat-model-*.png
# usage: scripts/model-shots.sh   (own simulator: SIM_PORT/SIM_DISPLAY, default 9894 / :94)
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
shots="$root/shots"
mkdir -p "$shots"
export SIM_PORT="${SIM_PORT:-9894}" SIM_DISPLAY="${SIM_DISPLAY:-:94}"
SIM="http://127.0.0.1:$SIM_PORT"
VP="${VITE_PORT:-5184}"
BR_PORT="${BRIDGE_PORT:-8794}"
TOK="demo-$(openssl rand -hex 8)"
STATE="$(mktemp -d)"
STATIC="$(mktemp -d)"
cleanup() { kill ${BR_PID:-} ${VITE_PID:-} 2>/dev/null || true; "$root/scripts/sim.sh" stop; rm -rf "$STATE" "$STATIC"; }
trap cleanup EXIT
(cd "$root/plugin" && exec node_modules/.bin/vite --host 127.0.0.1 --port "$VP" --strictPort) >/tmp/g2-model-vite.log 2>&1 &
VITE_PID=$!
for _ in $(seq 30); do curl -sf "http://127.0.0.1:$VP/" >/dev/null && break; sleep 0.5; done
shot() { sleep "${2:-1}"; curl -sf -o "$shots/$1.png" "$SIM/api/screenshot/glasses"; echo "saved shots/$1.png"; }
phone() { sleep "${2:-0.5}"; curl -sf -o "$shots/$1.png" "$SIM/api/screenshot/webview"; echo "saved shots/$1.png"; }

for f in v087-3-session v087-4-session-set lv3-model lv3-effort lv3-model-busy; do
  "$root/scripts/sim.sh" "http://127.0.0.1:$VP/?fixture=$f&lang=ko" >/dev/null
  shot "model-${f#*-}" 4
done

cat >"$STATIC/shot.html" <<'HTML'
<script>const h = new URLSearchParams(location.hash.slice(1)); localStorage.setItem('glass_token', h.get('t')); location.replace('/chat#' + (h.get('go') || ''))</script>
HTML
(cd "$root/bridge" && env BRIDGE_TOKEN="$TOK" BRIDGE_PORT="$BR_PORT" BRIDGE_ADAPTER=fake BRIDGE_APPROVAL_TIMEOUT_S=0 FAKE_STEP_MS=50 \
  BRIDGE_STATE_DIR="$STATE" BRIDGE_TRASH_DIR="$STATE/trash" BRIDGE_STATIC_DIR="$STATIC" node src/main.ts) >/tmp/g2-model-bridge.log 2>&1 &
BR_PID=$!
for _ in $(seq 30); do curl -sf "127.0.0.1:$BR_PORT/healthz" >/dev/null && break; sleep 0.3; done
"$root/scripts/sim.sh" "http://127.0.0.1:$BR_PORT/shot.html#t=$TOK&go=session%3Dfake-w2%26set%3D1" >/dev/null
phone chat-model-0-set 6
"$root/scripts/sim.sh" "http://127.0.0.1:$BR_PORT/shot.html#t=$TOK&go=session%3Dfake-w2%26model%3D1" >/dev/null
phone chat-model-1-terminal 6
"$root/scripts/sim.sh" "http://127.0.0.1:$BR_PORT/shot.html#t=$TOK&go=session%3Dfake-w1%26model%3D1" >/dev/null
phone chat-model-2-chat 6
