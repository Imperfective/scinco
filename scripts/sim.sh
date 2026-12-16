#!/usr/bin/env bash
# Start a headless EvenHub simulator (Xvfb :97 + automation API on 127.0.0.1:${SIM_PORT:-9898}).
# usage: scripts/sim.sh <app-url>      stop: scripts/sim.sh stop
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
source "$here/sim-env.sh"
DISP="${SIM_DISPLAY:-:97}"
PORT="${SIM_PORT:-9898}"
# Only this port's simulator and this display's Xvfb: other workers may run their own.
stop_sim() { pkill -f "evenhub-simulator --automation-port $PORT( |\$)" || true; }
if [ "${1:-}" = stop ]; then
  stop_sim; pkill -f "Xvfb-g2 $DISP " || true; exit 0
fi
url="${1:?usage: sim.sh <app-url>}"
mkdir -p /tmp/xkb /tmp/g2wk
ln -sf "$G2_SIM_DEPS/root/usr/bin/xkbcomp" /tmp/xkb/xkbcomp
ln -sfn "$G2_SIM_DEPS/root/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1" "/tmp/g2wk/$(printf 'x%.0s' $(seq 30))"
if ! pgrep -f "Xvfb-g2 $DISP " >/dev/null; then
  Xvfb-g2 "$DISP" -screen 0 1280x900x24 -xkbdir "$XKB_CONFIG_ROOT" -nolisten tcp >/tmp/g2-xvfb.log 2>&1 &
  sleep 2
fi
stop_sim
sim="$here/../plugin/node_modules/@evenrealities/sim-linux-x64/bin/evenhub-simulator"
cd "${SIM_SHOT_DIR:-/tmp}"
DISPLAY="$DISP" nohup "$sim" --automation-port "${SIM_PORT:-9898}" "$url" >/tmp/g2-sim.log 2>&1 &
for _ in $(seq 30); do curl -sf "127.0.0.1:${SIM_PORT:-9898}/api/ping" >/dev/null && { echo "simulator up"; exit 0; }; sleep 1; done
echo "simulator did not come up; see /tmp/g2-sim.log" >&2; exit 1
