#!/usr/bin/env bash
# The footer's "what is out of view" mark in the simulator, Korean and English: the bot screen while it
# works (first and last button) and a long folder list at the top, middle and end.
# usage: scripts/more-shots.sh [output folder, default shots/more]   (own simulator: SIM_PORT/SIM_DISPLAY)
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
out="${1:-$root/shots/more}"
export SIM_PORT="${SIM_PORT:-9913}" SIM_DISPLAY="${SIM_DISPLAY:-:113}"
VP="${VITE_PORT:-5213}"
mkdir -p "$out"
cleanup() { kill ${VITE_PID:-} 2>/dev/null || true; "$root/scripts/sim.sh" stop; }
trap cleanup EXIT
(cd "$root/plugin" && exec node_modules/.bin/vite --host 127.0.0.1 --port "$VP" --strictPort) >/tmp/g2-more-vite.log 2>&1 &
VITE_PID=$!
for _ in $(seq 30); do curl -sf "http://127.0.0.1:$VP/" >/dev/null && break; sleep 0.5; done
for lang in ko en; do
  for f in v0810-4-working v0810-4b-working-last more-1-top more-2-middle more-3-end; do
    "$root/scripts/sim.sh" "http://127.0.0.1:$VP/?fixture=$f&lang=$lang" >/dev/null
    sleep 4
    curl -sf -o "$out/$lang-$f.png" "http://127.0.0.1:$SIM_PORT/api/screenshot/glasses"
    echo "saved $out/$lang-$f.png"
  done
done
