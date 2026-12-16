#!/usr/bin/env bash
# The reviewer demo PC: a bridge with made-up content in its own containers, for a limited time.
#   deploy/demo/demo.sh start [days]   build and run it (default 14 days; running it again extends it)
#   deploy/demo/demo.sh note           print the PC address and code for the store's reviewer note
#   deploy/demo/demo.sh status | logs | stop | remove   (remove also drops the address and paired phones)
# The code is made once and kept in ~/.config/scinco-demo/env (600), never in the repository.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
conf="${SCINCO_DEMO_CONFIG:-$HOME/.config/scinco-demo}"
env="$conf/env"
dc() { docker compose --env-file "$env" -f "$here/compose.yml" "$@"; }
get() { sed -n "s/^$1=//p" "$env" | head -n1; }
case "${1:-}" in
  start)
    days="${2:-14}"
    case "$days" in ''|*[!0-9]*) echo "days must be a number" >&2; exit 2 ;; esac
    [ "$days" -ge 1 ] && [ "$days" -le 60 ] || { echo "1 to 60 days" >&2; exit 2; }
    mkdir -p "$conf"; chmod 700 "$conf"; umask 077
    code=""; [ -f "$env" ] && code=$(get DEMO_CODE)
    [ -n "$code" ] || code=$(node -e 'process.stdout.write(String(require("crypto").randomInt(0, 1e6)).padStart(6, "0"))')
    models="${DEMO_MODEL_DIR:-$HOME/.local/share/scinco/models}"
    [ -d "$models" ] || { echo "no speech model at $models (set DEMO_MODEL_DIR)" >&2; exit 1; }
    printf 'DEMO_CODE=%s\nDEMO_UNTIL=%s\nDEMO_MODEL_DIR=%s\n' "$code" "$(node -e "process.stdout.write(new Date(Date.now() + $days * 864e5).toISOString())")" "$models" >"$env"
    # A new volume belongs to root; the bridge runs as "node" (uid 1000).
    dc build
    dc run --rm --no-deps -T --user root --cap-add CHOWN --entrypoint chown bridge node:node /state
    dc up -d
    echo "runs until $(get DEMO_UNTIL). Reviewer note: $0 note" ;;
  note)
    id=$(dc exec -T bridge cat /state/bridge-id)
    echo "PC address: $id"; echo "Code: $(get DEMO_CODE)"; echo "Works until: $(get DEMO_UNTIL)" ;;
  status) dc ps; echo "until $(get DEMO_UNTIL)" ;;
  logs) dc logs --tail "${2:-60}" ;;
  stop) dc down ;;
  remove) dc down -v --rmi local; rm -f "$env" ;;
  *) sed -n '2,8p' "$0"; exit 2 ;;
esac
