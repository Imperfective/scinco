#!/usr/bin/env bash
# Adds THIS computer to a Scinco hub, so its Orca bots and sessions show up on the glasses
# (docs/design/multi-pc.md). Run it once, on the computer to add:
#
#   curl -fsSL https://scinco.dev/add-pc.sh | bash -s -- <user>@<hub> ["PC name"] [--port <Orca port here>] [--ssh-port <port>]
#   … --remove          undoes it: the tunnel, the pairing and the hub's entry
#   (`scinco add-pc` on the hub prints this line with the hub filled in. Windows: add-pc.ps1.
#   The same file: https://raw.githubusercontent.com/Imperfective/scinco/main/scripts/add-pc.sh)
#
# Needs: Orca running here, Orca on the hub, and `ssh <user>@<hub>` with a key (no password).
# What it does: keeps an SSH tunnel from here to the hub (launchd on macOS, systemd on Linux), asks
# the Orca here for a pairing link, and saves it in the hub's Orca. No port is opened on the router:
# the tunnel ends on the hub's own loopback address. The link is only sent over that SSH connection.
set -euo pipefail

# All of it is one function: with `curl … | bash` the script itself is on stdin, and ssh would read the rest of it.
main() {
CONF="${SCINCO_CONFIG:-$HOME/.config/scinco}/hub-tunnel"
LABEL=dev.scinco.hub-tunnel
RUN="$CONF.sh"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
UNIT="$HOME/.config/systemd/user/scinco-hub-tunnel.service"
say() { printf '%s\n' "$*"; }
fail() { printf '✗ %s\n' "$*" >&2; exit 1; }
usage() { say 'add-pc.sh <user>@<hub> ["PC name"] [--port <Orca port here>] [--ssh-port <port>]'; say 'add-pc.sh --remove'; exit 2; }

export PATH="$PATH:$HOME/.local/bin:$HOME/.orca/cli/bin:/usr/local/bin:/opt/homebrew/bin"
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=15)
# The hub's login shell may not have orca on its PATH for a plain command.
HUB_PATH='PATH="$PATH:$HOME/.local/bin:$HOME/.orca/cli/bin:/usr/local/bin:/opt/homebrew/bin"; export PATH;'
# After a network drop the hub keeps the dead SSH session for many minutes, and with it the tunnel's port, so every new
# tunnel fails with "Address already in use". So the tunnel's session writes down itself (its sshd process and when that
# started) and the next try closes exactly that one first. add-pc.ps1 has the same lines (a test compares them).
# No quotes in here: they go through the hub's login shell as exec sh -c '...'. /proc is Linux, ps is for macOS.
started='st() { if [ -r /proc/$1/stat ]; then cut -d\  -f22 /proc/$1/stat; else LC_ALL=C ps -o lstart= -p $1; fi | tr -cd 0-9A-Za-z; }'
hold='cd; umask 077; mkdir -p .config/scinco; '"$started"'; echo $PPID $(st $PPID) > .config/scinco/tunnel-PORT.pid; while kill -0 $PPID 2>/dev/null; do sleep 20; done; exit 1'
close='cd; '"$started"'; f=.config/scinco/tunnel-PORT.pid; if read p s < $f && [ x$s != x ] && [ x$(st $p) = x$s ]; then kill $p; sleep 1; fi 2>/dev/null; rm -f $f'
on_hub() { printf "exec sh -c '%s'" "${1//PORT/$2}"; }
field() { sed -n "s/.*\"$1\": *\"\([^\"]*\)\".*/\1/p" | head -n1; }

stop_tunnel() {
  if [ -f "$PLIST" ]; then launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true; rm -f "$PLIST"; fi
  if [ -f "$UNIT" ]; then systemctl --user disable --now scinco-hub-tunnel.service >/dev/null 2>&1 || true; rm -f "$UNIT"; systemctl --user daemon-reload || true; fi
  if [ -f "$CONF.pid" ]; then kill "$(cat "$CONF.pid")" 2>/dev/null || true; rm -f "$CONF.pid"; fi
  rm -f "$RUN"
}

# The conf file holds plain `key=value` lines and is read, never executed.
conf() { [ -f "$CONF" ] && sed -n "s/^$1=//p" "$CONF" | head -n1 || true; }

if [ "${1:-}" = --remove ]; then
  [ -f "$CONF" ] || fail "this computer is not on a hub (no $CONF)"
  hub=$(conf hub); env_id=$(conf env); device=$(conf device); sshport=$(conf sshport); hport=$(conf hport)
  [ -z "$sshport" ] || SSH+=(-p "$sshport")
  stop_tunnel
  "${SSH[@]}" -n "$hub" "$(on_hub "$close" "$hport")" 2>/dev/null || true
  if [ -n "$env_id" ]; then
    "${SSH[@]}" "$hub" "$HUB_PATH orca environment rm --environment '$env_id' >/dev/null" \
      && say "✓ removed from $hub" || say "! could not reach $hub: run there: orca environment rm --environment '$(conf name)'"
  fi
  if [ -n "$device" ]; then
    orca pair revoke "$device" >/dev/null 2>&1 && say "✓ pairing revoked here" || say "! could not revoke the pairing: run: orca pair devices"
  fi
  rm -f "$CONF"
  say "✓ tunnel removed"
  exit 0
fi

hub="" name="" port=6768 sshport=""
while [ $# -gt 0 ]; do
  case "$1" in
    --port) port="${2:-}"; shift 2 || usage ;;
    --ssh-port) sshport="${2:-}"; [ -n "$sshport" ] || usage; shift 2 ;;
    -*) usage ;;
    *) if [ -z "$hub" ]; then hub="$1"; elif [ -z "$name" ]; then name="$1"; else usage; fi; shift ;;
  esac
done
[ -n "$hub" ] || usage
case "$hub" in *[!A-Za-z0-9@._:-]*|-*) fail "hub must look like user@host" ;; esac
case "$port" in ''|*[!0-9]*) fail "--port must be a number" ;; esac
case "$sshport" in *[!0-9]*) fail "--ssh-port must be a number" ;; esac
old_sshport=$(conf sshport); old_ssh=("${SSH[@]}")
[ -z "$old_sshport" ] || old_ssh+=(-p "$old_sshport")
[ -z "$sshport" ] || SSH+=(-p "$sshport")
if [ -z "$name" ]; then
  name=$(scutil --get ComputerName 2>/dev/null || hostname)
fi
# The name goes through the hub's shell inside single quotes.
name=$(printf '%s' "$name" | tr -d "'\"\\\\\`\$\n" | cut -c1-60)
[ -n "$name" ] || fail "give this computer a name"

command -v orca >/dev/null || fail "orca is not on this computer's PATH. In Orca: Settings → CLI, or install it from https://orca.dev"
orca status --json 2>/dev/null | grep -q '"reachable": *true' || fail "Orca is not running here. Open it, then run this again."
(exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null || fail "nothing listens on port $port here. Find Orca's port in Settings → Remote Orca Servers, then add --port <port>."
"${SSH[@]}" "$hub" true 2>/dev/null || fail "ssh $hub does not work without a password. Run: ssh-copy-id $hub   (no key yet: ssh-keygen -t ed25519)"
"${SSH[@]}" "$hub" "$HUB_PATH command -v orca >/dev/null" || fail "orca was not found on $hub"
say "✓ Orca here, Orca on $hub"

# Running it again (a new name, a new hub) starts clean.
old_env=$(conf env); old_hub=$(conf hub); old_device=$(conf device); hport=""
[ "$old_hub" = "$hub" ] && hport=$(conf hport)
stop_tunnel
[ -n "$old_env" ] && "${old_ssh[@]}" "$old_hub" "$HUB_PATH orca environment rm --environment '$old_env' >/dev/null 2>&1" || true
[ -n "$old_device" ] && orca pair revoke "$old_device" >/dev/null 2>&1 || true

# A free port on the hub's loopback for this computer: ask ssh itself, it fails when the port is taken.
[ -z "$hport" ] || "${SSH[@]}" -n "$hub" "$(on_hub "$close" "$hport")" 2>/dev/null || true
try() { "${SSH[@]}" -o ExitOnForwardFailure=yes -R "127.0.0.1:$1:127.0.0.1:$port" "$hub" true 2>/dev/null; }
if [ -z "$hport" ] || ! try "$hport"; then
  hport=""
  start=$((47600 + $(printf '%s' "$name" | cksum | cut -d' ' -f1) % 300))
  for i in 0 1 2 3 4 5 6 7 8 9; do try $((start + i)) && { hport=$((start + i)); break; }; done
  [ -n "$hport" ] || fail "$hub does not allow the tunnel (AllowTcpForwarding in its sshd_config?)"
fi

mkdir -p "$(dirname "$CONF")"
umask 077
args=(-n -T -o BatchMode=yes -o ConnectTimeout=15 -o ServerAliveInterval=15 -o ServerAliveCountMax=3)
[ -z "$sshport" ] || args+=(-p "$sshport")
{ # one try; launchd or systemd starts it again when it ends
  printf '# Scinco: the tunnel to the hub (written by add-pc.sh)\n'
  printf '%q ' "$(command -v ssh)" "${args[@]}" "$hub" "$(on_hub "$close" "$hport")"
  printf '2>/dev/null\nexec '
  printf '%q ' "$(command -v ssh)" "${args[@]}" -o ExitOnForwardFailure=yes -R "127.0.0.1:$hport:127.0.0.1:$port" "$hub" "$(on_hub "$hold" "$hport")"
  printf '\n'
} >"$RUN"
bash=$(command -v bash)
if [ -n "${SCINCO_NO_SERVICE:-}" ]; then how=none; elif [ "$(uname -s)" = Darwin ]; then how=launchd
elif command -v systemctl >/dev/null && systemctl --user show-environment >/dev/null 2>&1; then how=systemd; else how=none; fi
case $how in
  launchd)
    mkdir -p "$(dirname "$PLIST")"
    {
      printf '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n'
      printf '<plist version="1.0"><dict>\n<key>Label</key><string>%s</string>\n<key>ProgramArguments</key><array>\n' "$LABEL"
      printf '<string>%s</string>\n' "$bash" "$RUN"
      printf '</array>\n<key>RunAtLoad</key><true/>\n<key>KeepAlive</key><true/>\n<key>ThrottleInterval</key><integer>15</integer>\n</dict></plist>\n'
    } >"$PLIST"
    launchctl bootstrap "gui/$(id -u)" "$PLIST" ;;
  systemd)
    mkdir -p "$(dirname "$UNIT")"
    printf '[Unit]\nDescription=Scinco: tunnel to the hub\nStartLimitIntervalSec=0\n\n[Service]\nExecStart="%s" "%s"\nRestart=always\nRestartSec=15\n\n[Install]\nWantedBy=default.target\n' "$bash" "$RUN" >"$UNIT"
    systemctl --user daemon-reload
    systemctl --user enable --now scinco-hub-tunnel.service >/dev/null 2>&1
    # Keeps running while nobody is logged in, where the system allows it.
    loginctl enable-linger >/dev/null 2>&1 || true ;;
  none)
    nohup "$bash" "$RUN" </dev/null >/dev/null 2>&1 &
    echo $! >"$CONF.pid"
    say "! no launchd or systemd here: the tunnel runs until this computer restarts" ;;
esac
printf 'hub=%s\nname=%s\nhport=%s\n' "$hub" "$name" "$hport" >"$CONF"
[ -z "$sshport" ] || printf 'sshport=%s\n' "$sshport" >>"$CONF"

up=""
for _ in 1 2 3 4 5 6 7 8 9 10; do
  if "${SSH[@]}" "$hub" "bash -c '(exec 3<>/dev/tcp/127.0.0.1/$hport) 2>/dev/null'"; then up=1; break; fi
  sleep 1
done
[ -n "$up" ] || fail "the tunnel did not come up. Try: bash $RUN"
say "✓ tunnel: $hub 127.0.0.1:$hport → here 127.0.0.1:$port"

offer=$(orca pair --address "127.0.0.1:$hport" --json) || fail "Orca here gave no pairing link: orca pair --address 127.0.0.1:$hport"
link=$(printf '%s' "$offer" | field pairingUrl)
device=$(printf '%s' "$offer" | field deviceId)
[ -n "$link" ] || fail "Orca here gave no pairing link. Update Orca, then run this again."
printf 'device=%s\n' "$device" >>"$CONF"
added=$(printf '%s\n' "$link" | "${SSH[@]}" "$hub" "$HUB_PATH read -r link; orca environment add --name '$name' --pairing-code \"\$link\" --json" 2>&1) || true
# The first id that is an environment's (the reply's own id is "local").
env_id=$(printf '%s' "$added" | grep -o '"id": *"[0-9a-f-]\{36\}"' | head -n1 | field id)
if printf '%s' "$added" | grep -q '"ok": *false' || [ -z "$env_id" ]; then
  fail "the hub did not save it: $(printf '%s' "$added" | field message)"
fi
printf 'env=%s\n' "$env_id" >>"$CONF"
"${SSH[@]}" "$hub" "$HUB_PATH orca bot list --environment '$env_id' --json" 2>/dev/null | grep -q '"ok": *true' \
  || fail "the hub saved it but cannot reach the Orca here yet. Check that port $port is Orca's, then run this again."
say "✓ $name is on the hub. It shows up on the glasses under PC within half a minute."
}
main "$@"; exit
