#!/usr/bin/env bash
# Adds THIS computer to a Scinco hub, so its Orca bots and sessions show up on the glasses
# (docs/design/multi-pc.md). Run it once, on the computer to add:
#
#   curl -fsSL https://scinco.dev/add-pc.sh | bash -s -- <user>@<hub> ["PC name"] [--port <Orca port here>] [--ssh-port <port>]
#   … --remove          undoes it: the tunnel, the pairing, the hub's entry and the limits job
#   … --limits-only     for a PC the hub already reaches some other way: only the limits job (below)
#   (`scinco add-pc` on the hub prints this line with the hub filled in. Windows: add-pc.ps1.
#   The same file: https://raw.githubusercontent.com/Imperfective/scinco/main/scripts/add-pc.sh)
#
# Needs: Orca running here, Orca on the hub, and `ssh <user>@<hub>` with a key (no password).
# What it does: keeps an SSH tunnel from here to the hub (launchd on macOS, systemd on Linux), asks
# the Orca here for a pairing link, and saves it in the hub's Orca. No port is opened on the router:
# the tunnel ends on the hub's own loopback address. The link is only sent over that SSH connection.
# It also starts a small job that sends the hub what is left of this computer's AI accounts every 5 minutes
# (percentages, window lengths, reset times; never an account's name or email), with a key of its own that can only
# write that one report on the hub. It needs Node.js (Orca brings its own); without it, add-pc says so and the glasses
# show no limit for this computer's bots.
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
usage() { say 'add-pc.sh <user>@<hub> ["PC name"] [--port <Orca port here>] [--ssh-port <port>] [--limits-only]'; say 'add-pc.sh --remove'; exit 2; }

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

# Ends the process in a pid file only while it still is the one started here (one of the patterns is in its command
# line): after a restart that number may belong to anything else.
kill_pidfile() { # pidfile pattern...
  local f=$1 p args pat
  shift
  p=$(cat "$f" 2>/dev/null) || return 0
  rm -f "$f"
  case "$p" in ''|*[!0-9]*) return 0 ;; esac
  if [ -r "/proc/$p/cmdline" ]; then args=$(tr '\0' ' ' <"/proc/$p/cmdline"); else args=$(ps -p "$p" -o args= 2>/dev/null || true); fi
  for pat; do case "$args" in *"$pat"*) kill "$p" 2>/dev/null || true; return 0 ;; esac; done
}

stop_tunnel() {
  if [ -f "$PLIST" ]; then launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true; rm -f "$PLIST"; fi
  if [ -f "$UNIT" ]; then systemctl --user disable --now scinco-hub-tunnel.service >/dev/null 2>&1 || true; rm -f "$UNIT"; systemctl --user daemon-reload || true; fi
  [ ! -f "$CONF.pid" ] || kill_pidfile "$CONF.pid" "127.0.0.1:$(conf hport):127.0.0.1:" "$RUN"
  rm -f "$RUN"
}

# The conf file holds plain `key=value` lines and is read, never executed.
conf() { [ -f "$CONF" ] && sed -n "s/^$1=//p" "$CONF" | head -n1 || true; }

# ---- What is left of this computer's AI accounts, for the hub (docs/design/multi-pc.md "Limits of a paired PC") ----
# A job reads `orca account list --json` here every 5 minutes and sends the hub only percentages, window lengths,
# reset times and when Orca read them, per provider. It signs in with a key of its own (scinco_limits): on the hub
# that key runs one fixed command, which writes this PC's report file and nothing else (no shell, no forwarding).
LCONF="$(dirname "$CONF")/hub-limits"
LRUN="$LCONF.sh"
LJS="$LCONF.cjs"
LKEY="$HOME/.ssh/scinco_limits"
LLABEL=dev.scinco.hub-limits
LPLIST="$HOME/Library/LaunchAgents/$LLABEL.plist"
LUNIT="$HOME/.config/systemd/user/scinco-hub-limits.service"
lconf() { [ -f "$LCONF" ] && sed -n "s/^$1=//p" "$LCONF" | head -n1 || true; }
# The only thing the job's key can do on the hub, run as `exec sh -c '…'` whatever the hub user's login shell is.
# While the owner has switched this PC's limits off in the app (the hub's bridge keeps PCID.off), it keeps nothing,
# marks the time it was asked (on PCID.off) and answers "off"; else it keeps what came, when anything came, and
# answers "on". `touch -c` never makes the file: the bridge may have removed it (switched on) since the test. A write
# that fails (a full disk) leaves no temp file and answers nothing, as before. add-pc.ps1 has the same line (a test
# compares them).
forced='cd && umask 077 && d=.config/scinco/pc-limits && mkdir -p $d && if [ -e $d/PCID.off ]; then touch -c $d/PCID.off; echo off; elif head -c 4097 > $d/PCID.$$; then if [ -s $d/PCID.$$ ]; then mv -f $d/PCID.$$ $d/PCID.json; else rm -f $d/PCID.$$; fi && echo on; else rm -f $d/PCID.$$; false; fi'
# The PC's id on the hub, from its name (bridge/src/pcs.ts pcId; add-pc.ps1 Get-PcId).
PCID_JS='const id = (n) => "pc-" + require("crypto").createHash("sha256").update(String(n).normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase()).digest("hex").slice(0, 8)'

# Nothing else on macOS or Linux is sure to read JSON. Orca brings its own Node.
find_node() {
  node_ok() { "$1" -e 'process.exit(+process.versions.node.split(".")[0] >= 14 ? 0 : 1)' 2>/dev/null; }
  if command -v node >/dev/null 2>&1 && node_ok "$(command -v node)"; then command -v node; return 0; fi
  for shim in "$(command -v orca 2>/dev/null || true)" "$HOME/.orca/cli/bin/orca"; do
    [ -n "$shim" ] && [ -f "$shim" ] || continue
    cand=$(sed -n "s/^exec '\([^']*node\)'.*/\1/p" "$shim" | head -n1)
    if [ -n "$cand" ] && [ -x "$cand" ] && node_ok "$cand"; then printf '%s\n' "$cand"; return 0; fi
  done
}
pc_id() { "$1" -e "$PCID_JS; process.stdout.write(id(process.argv[1]))" "$2"; }
# Whether the hub's Orca already reaches a PC (a paired environment) of this name.
hub_has() { # node pc-id
  "${SSH[@]}" -n "$hub" "$HUB_PATH orca host list --json" 2>/dev/null | "$1" -e "$PCID_JS"'
    let t = ""; process.stdin.on("data", (d) => (t += d)).on("end", () => {
      let h = []; try { const j = JSON.parse(t); h = (j.result || j).hosts || [] } catch (e) {}
      process.exit(h.some((x) => x && x.kind === "environment" && id(x.name) === process.argv[1]) ? 0 : 1)
    })' "$2"
}
# The one way add-pc changes the hub's ~/.ssh/authorized_keys: take out the lines that end with " $M1" or " $M2" (keys
# made by add-pc) and add $LINE. Every byte of anyone else's lines stays as it was: bytes, not characters (LC_ALL=C,
# grep -a), under a lock, through a copy whose lines and bytes are accounted for and that is renamed into place only
# when the file has not changed meanwhile (lines appended meanwhile are added back); nothing to take out: only
# appended. Exits 3 (another run holds the lock: later works) or 4 (refused until something on the hub changes) having
# changed nothing. Plain sh, POSIX tools plus head -c, find -mmin and grep -a (BSD has them; without -a: refused).
# add-pc.ps1 has the same text (a test compares them).
NL='
'
KEYS_SH=$(cat <<'KEYS'
cd || exit 4
umask 077
# Bytes, not characters: no tool may take a line it cannot decode for "binary" (GNU grep in a UTF-8 locale did).
LC_ALL=C
export LC_ALL
say() { echo "scinco: $*" >&2; }
case "$M1$M2" in *[!a-z0-9-]*) say "not a key of add-pc"; exit 4 ;; esac
case "$M1" in scinco-?*) ;; *) say "not a key of add-pc"; exit 4 ;; esac
case "$M2" in scinco-?*) ;; *) say "not a key of add-pc"; exit 4 ;; esac
# Exit 3: another add-pc holds the lock now (later works). Exit 4: refused until something here changes.
mkdir -p .ssh 2>/dev/null && [ -w .ssh ] || { say "~/.ssh cannot be written here: ~/.ssh/authorized_keys was left as it was"; exit 4; }
[ "$(printf 'x\n' | grep -a -c -e x 2>/dev/null)" = 1 ] || { say "grep here has no -a (read every byte as text): ~/.ssh/authorized_keys was left as it was"; exit 4; }
f=.ssh/authorized_keys l=.ssh/.scinco-lock t=.ssh/.scinco-new.$$ o=.ssh/.scinco-old.$$ w=.ssh/.scinco-was.$$ c=.ssh/.scinco-cut.$$
n=0
until mkdir "$l" 2>/dev/null; do
  if [ ! -e "$l" ] && [ ! -L "$l" ]; then
    mkdir "$l" 2>/dev/null && break
    [ -e "$l" ] || { say "could not make ~/.ssh/.scinco-lock: ~/.ssh/authorized_keys was left as it was"; exit 4; }
  fi
  if [ -L "$l" ] || [ ! -d "$l" ]; then say "~/.ssh/.scinco-lock is not add-pc's lock: ~/.ssh/authorized_keys was left as it was"; exit 4; fi
  find "$l" -prune -mmin +2 -exec rmdir {} \; 2>/dev/null
  n=$((n + 1))
  if [ "$n" -gt 60 ]; then say "another add-pc has been changing ~/.ssh/authorized_keys for a minute: it was left as it was"; exit 3; fi
  sleep 1
done
trap 'rm -f "$t" "$o" "$w" "$c"; rmdir "$l" 2>/dev/null' EXIT
# What a run that was killed left: only add-pc's own names, plain files of this user, over 2 minutes old, of a
# process that is gone (this run holds the lock, so no other run is busy with them).
for x in .ssh/.scinco-new.* .ssh/.scinco-old.* .ssh/.scinco-was.* .ssh/.scinco-cut.*; do
  p=${x##*.}
  case "$p" in ''|*[!0-9]*) continue ;; esac
  [ -f "$x" ] && [ ! -L "$x" ] && [ -O "$x" ] || continue
  ! kill -0 "$p" 2>/dev/null || continue
  [ -n "$(find "$x" -prune -mmin +2 2>/dev/null)" ] && rm -f "$x"
done
cr=$(printf '\r')
mine() { m=$1; shift; grep -a "$@" -e " $M1\$" -e " $M2\$" -e " $M1$cr\$" -e " $M2$cr\$" "$m"; }
found=1
if [ -e "$f" ] || [ -L "$f" ]; then
  mine "$f" -q
  found=$?
  [ "$found" -le 1 ] || { say "could not read ~/.ssh/authorized_keys: it was left as it was"; exit 4; }
fi
if [ "$found" = 0 ] || [ -n "$LINE" ]; then
  if [ -L "$f" ] || { [ -e "$f" ] && [ ! -O "$f" ]; }; then say "~/.ssh/authorized_keys is a link or not yours: it was left as it was"; exit 4; fi
fi
if [ "$found" = 0 ]; then
  ok=
  for try in 1 2 3 4 5; do
    # All is worked out from one snapshot; the file is replaced only if it is that snapshot, or that and more after it.
    rm -f "$t" "$o" "$w" "$c"
    cp -p "$f" "$w" || break
    size=$(wc -c <"$w" | tr -d ' ')
    end=$(tail -c 1 "$w" | wc -l | tr -d ' ')
    keep=$(mine "$w" -c -v)
    ours=$(mine "$w" | wc -c | tr -d ' ')
    case "$keep$size$end$ours" in ''|*[!0-9]*) break ;; esac
    cp -p "$w" "$t" || break
    mine "$w" -v >"$t"
    [ $? -le 1 ] || break
    # Every byte accounted for: the lines kept and ours make up the snapshot exactly (grep ends each with a newline).
    kept=$(wc -c <"$t" | tr -d ' ')
    [ "$((kept + ours))" = "$((size + 1 - end))" ] || break
    [ "$(wc -l <"$t" | tr -d ' ')" = "$keep" ] || break
    # A last line without a newline that is not ours keeps having none (when nothing is added after it).
    if [ "$end" = 0 ] && [ -z "$LINE" ] && [ "$kept" -gt 0 ]; then
      tail -n 1 "$w" | mine - -q
      case $? in 0) ;; 1) head -c "$((kept - 1))" "$t" >"$c" && cat "$c" >"$t" || break ;; *) break ;; esac
    fi
    if [ -n "$LINE" ]; then printf '%s\n' "$LINE" >>"$t" || break; fi
    ln "$f" "$o" 2>/dev/null || o=
    if [ -n "$o" ]; then
      [ "$(head -c "$size" "$o" | cksum)" = "$(cksum <"$w")" ] || continue
    else
      [ "$(cksum <"$f")" = "$(cksum <"$w")" ] || continue
    fi
    mv -f "$t" "$f" && ok=1
    # Lines someone else appended meanwhile (ssh-copy-id) are in the old file: they go on the end of the new one.
    if [ -n "$ok" ] && [ -n "$o" ] && [ "$(wc -c <"$o" | tr -d ' ')" -gt "$size" ]; then tail -c +$((size + 1)) "$o" >>"$f"; fi
    break
  done
  if [ -z "$ok" ]; then say "could not change ~/.ssh/authorized_keys safely: it was left as it was"; exit 4; fi
elif [ -n "$LINE" ]; then
  if [ -s "$f" ] && [ "$(tail -c 1 "$f" | wc -l | tr -d ' ')" = 0 ]; then printf '\n' >>"$f" || { say "could not add to ~/.ssh/authorized_keys"; exit 4; }; fi
  printf '%s\n' "$LINE" >>"$f" || { say "could not add to ~/.ssh/authorized_keys"; exit 4; }
fi
KEYS
)
keys_script() { # mark other-mark [line]
  # Only add-pc's own marks and one line go in (the hub runs this): anything else, the hub is told to change nothing.
  case "$1$2" in ''|*[!a-z0-9-]*) printf '%s\n' "echo 'scinco: not a key of add-pc' >&2; exit 4"; return ;; esac
  case "${3:-}" in *"$NL"*) printf '%s\n' "echo 'scinco: not a key of add-pc' >&2; exit 4"; return ;; esac
  printf 'M1=%s\nM2=%s\nLINE=$(cat <<'"'"'SCINCO_LINE'"'"'\n%s\nSCINCO_LINE\n)\n%s\n' "$1" "$2" "${3:-}" "$KEYS_SH"
}
# For the hub's sh: the job key's line (`mark`, and an earlier one) out, `line` in, and the report files away.
limits_hub() { # mark old-mark pc-id old-pc-id [line]
  # The report first: it goes also when the hub then refuses to change authorized_keys. Taken out (no line): the
  # owner's switch for this PC goes too; an id this PC had before keeps none.
  local d=.config/scinco/pc-limits off=''
  [ -n "${5:-}" ] || off=" $d/$3.off $d/$3.on"
  [ "$4" = "$3" ] || off="$off $d/$4.off $d/$4.on"
  printf 'cd && rm -f %s/%s.json %s/%s.json%s\n' "$d" "$3" "$d" "$4" "$off"
  keys_script "$1" "$2" "${5:-}"
}
# The job key's line in the hub's authorized_keys, for this computer's id and the key's public half.
limits_line() { printf '%s' "restrict,command=\"exec sh -c '${forced//PCID/$1}'\" $2"; }
limits_stop() {
  if [ -f "$LPLIST" ]; then launchctl bootout "gui/$(id -u)/$LLABEL" 2>/dev/null || true; rm -f "$LPLIST"; fi
  if [ -f "$LUNIT" ]; then systemctl --user disable --now scinco-hub-limits.service >/dev/null 2>&1 || true; rm -f "$LUNIT"; systemctl --user daemon-reload || true; fi
  [ ! -f "$LCONF.pid" ] || kill_pidfile "$LCONF.pid" "$LRUN"
  rm -f "$LRUN" "$LJS" "$LCONF.off"
}
lssh() { # the hub's sign-in as saved for the job (hub, SSH port)
  l=(ssh -o BatchMode=yes -o ConnectTimeout=15)
  [ -z "$(lconf sshport)" ] || l+=(-p "$(lconf sshport)")
  "${l[@]}" "$@"
}
# The job stops in any case. Returns 3 when another add-pc on the hub held its authorized_keys (the key and the conf
# stay here: --remove again takes the line out), 2 when the hub refused to change it (its line is said, to delete by
# hand; nothing stays here), 0 otherwise.
limits_remove() {
  local h mark id rc=0 pub
  h=$(lconf hub); mark=$(lconf keymark); id=$(lconf pcid)
  pub=$(cat "$LKEY.pub" 2>/dev/null || true)
  limits_stop
  [ -n "$mark" ] && { limits_hub "$mark" "$mark" "$id" "$id" | lssh "$h" sh -s; } || rc=$?
  [ -n "$mark" ] || rc=255
  case $rc in
    0) say "✓ limits job removed, here and on $h" ;;
    3) say "! the limits job stopped here, but another add-pc on $h was changing ~/.ssh/authorized_keys: its line is still there. Run --remove again in a minute."; return 3 ;;
    4) say "! the limits job stopped here, but $h would not change ~/.ssh/authorized_keys (above). Delete this line from ~/.ssh/authorized_keys on $h by hand:"
       if [ -n "$pub" ]; then printf '%s\n' "$(limits_line "$id" "$pub")" >&2; else say "  the line that ends with $mark"; fi
       rm -f "$LKEY" "$LKEY.pub" "$LCONF"; return 2 ;;
    *) say "! could not reach $h: there, delete the line that ends with $mark from ~/.ssh/authorized_keys, and ~/.config/scinco/pc-limits/$id.json" ;;
  esac
  rm -f "$LKEY" "$LKEY.pub" "$LCONF"
}
# Starts (again) the job that sends this computer's limits to $hub as `$1`. Says what went wrong, then returns 1, or 2
# when the hub refused to change its authorized_keys (nothing was changed there).
limits_install() {
  local node id mark pub line old_hub old_mark old_id
  node=$(find_node)
  [ -n "$node" ] || { say "! no Node.js here: the glasses will not show the limits of this computer's AI accounts. Install Node.js 14 or newer (or update Orca), then run this again."; return 1; }
  id=$(pc_id "$node" "$1")
  case "$id" in pc-[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]) ;; *) say "! could not work out this computer's id for the hub"; return 1 ;; esac
  old_hub=$(lconf hub); old_mark=$(lconf keymark); old_id=$(lconf pcid)
  # Running it again: one job, one line on the hub. Another hub: the old one's line goes first.
  if [ -f "$LCONF" ] && [ "$old_hub" != "$hub" ]; then
    # Refused there: the line to delete by hand is said, and the job moves on. Busy there: try again in a minute.
    local moved=0
    limits_remove || moved=$?
    [ "$moved" != 3 ] || { say "! run this again in a minute"; return 2; }
    old_mark=""; old_id=""
  fi
  limits_stop
  mkdir -p "$(dirname "$LCONF")"
  umask 077
  if [ ! -f "$LKEY" ]; then
    mkdir -p "$HOME/.ssh"
    ssh-keygen -q -t ed25519 -N '' -C "scinco-limits-$(od -An -N6 -tx1 /dev/urandom | tr -d ' \n')" -f "$LKEY" </dev/null >/dev/null \
      || { say "! ssh-keygen failed: the glasses will not show the limits of this computer's AI accounts"; return 1; }
  fi
  pub=$(cat "$LKEY.pub")
  case "$pub" in "ssh-ed25519 "*" scinco-limits-"*) ;; *) say "! $LKEY.pub was not made by add-pc. Move it away, then run this again."; return 1 ;; esac
  mark=${pub##* }
  line=$(limits_line "$id" "$pub")
  local rc=0
  limits_hub "$mark" "${old_mark:-$mark}" "$id" "${old_id:-$id}" "$line" | "${SSH[@]}" "$hub" sh -s || rc=$?
  case $rc in
    0) ;;
    3) say "! another add-pc on $hub was changing ~/.ssh/authorized_keys: the limits job was not added. Run this again in a minute."; return 2 ;;
    4) say "! $hub would not change its ~/.ssh/authorized_keys (above): nothing was changed there, and the limits job was not added."; return 2 ;;
    *) say "! could not save the limits key on $hub"; return 1 ;;
  esac
  printf 'hub=%s\npcid=%s\nkeymark=%s\n' "$hub" "$id" "$mark" >"$LCONF"
  [ -z "$sshport" ] || printf 'sshport=%s\n' "$sshport" >>"$LCONF"
  cat >"$LJS" <<'JS'
// Scinco (written by add-pc.sh): reads `orca account list --json` on stdin and prints what the hub may know of it:
// per provider, when Orca read it and each window's percent left, length and reset time. Never a name, email or id.
'use strict'
let t = ''
process.stdin.setEncoding('utf8').on('data', (d) => (t += d)).on('end', () => {
  let j
  try { j = JSON.parse(t) } catch (e) { process.exit(1) }
  if (!j || typeof j !== 'object' || j.ok === false) process.exit(1)
  const r = (j.result || j).rateLimits
  const num = (v) => typeof v === 'number' && isFinite(v)
  const time = (v) => num(v) && v > 1.5e12 && v < 4.2e12
  const out = []
  for (const p of r && typeof r === 'object' ? Object.keys(r) : []) {
    const x = r[p]
    if (out.length >= 8 || !/^[a-z][a-z0-9-]{0,23}$/.test(p) || !x || typeof x !== 'object' || x.status === 'unavailable' || !time(x.updatedAt)) continue
    const w = []
    for (const k of ['session', 'weekly', 'monthly']) {
      const y = x[k]
      if (!y || typeof y !== 'object' || !num(y.usedPercent)) continue
      const left = Math.min(100, Math.max(0, 100 - y.usedPercent))
      const minutes = num(y.windowMinutes) ? Math.round(y.windowMinutes) : 0
      if (minutes < 0 || minutes > 527040) continue
      w.push('{"kind":"' + k + '","left":' + (left > 0 ? Math.max(1, Math.round(left)) : 0) + ',"minutes":' + minutes + ',"resetsAt":' + (time(y.resetsAt) ? Math.round(y.resetsAt) : 'null') + '}')
    }
    if (w.length) out.push('"' + p + '":{"at":' + Math.round(x.updatedAt) + ',"windows":[' + w.join(',') + ']}')
  }
  // `sent`: this computer's clock now. The hub measures the reading's age as sent - at, on this clock only, and adds
  // how long ago the report arrived on its own: a clock that is off by hours changes nothing.
  process.stdout.write('{"v":1,"sent":' + Date.now() + ',"limits":{' + out.join(',') + '}}\n')
})
JS
  local every=${SCINCO_LIMITS_EVERY:-300} send=(ssh -T -o BatchMode=yes -o ConnectTimeout=15 -o IdentitiesOnly=yes -o ClearAllForwardings=yes -o ControlPath=none -i "$LKEY")
  case "$every" in ''|*[!0-9]*|0) every=300 ;; esac
  local mins=$(( every < 60 ? 1 : every / 60 ))
  [ -z "$sshport" ] || send+=(-p "$sshport")
  send[0]=$(command -v ssh)
  {
    printf '# Scinco: sends the hub what is left of this computer'"'"'s AI accounts every few minutes (written by add-pc.sh)\n'
    printf 'off=%q\nread_limits() { %q account list --json 2>/dev/null | %q %q; }\nto_hub() { ' "$LCONF.off" "$(command -v orca)" "$node" "$LJS"
    printf '%q ' "${send[@]}" "$hub" true
    cat <<'JOB'
2>/dev/null; }
# The hub answers "off" (its last line) while the owner has switched this computer's limits off in the app. Then only
# that is asked, with nothing sent, until the answer is something else: then the limits go at once.
said_off() { case "$1" in off|*$'\n'off) return 0 ;; esac; return 1; }
send() {
  if [ -e "$off" ]; then
    a=$(to_hub </dev/null) || return 3
    ! said_off "$a" || return 0
    rm -f "$off"
  fi
  out=$(read_limits) || return 2
  a=$(printf '%s\n' "$out" | to_hub) || return 3
  ! said_off "$a" || : >"$off"
}
JOB
    # The loop ends by itself once add-pc wrote another one here or took it away (no process to look for by number).
    printf '[ "${1:-}" != once ] || { send; exit; }\nwhile grep -q %s "$0" 2>/dev/null; do send || :; sleep %s; done\n' "run-$(od -An -N6 -tx1 /dev/urandom | tr -d ' \n')" "$every"
  } >"$LRUN"
  local first=0
  bash "$LRUN" once || first=$?
  case $first in
    0) if [ -e "$LCONF.off" ]; then say "✓ limits: switched off on $hub (the app's settings). The job asks every $mins minutes and sends them again once they are switched on."
       elif [ "$("${SSH[@]}" -n "$hub" "head -c 7 .config/scinco/pc-limits/$id.json" 2>/dev/null)" = '{"v":1,' ]; then say "✓ limits: sent to $hub, then every $mins minutes"
       else say "! $hub did not keep this computer's limits: its sshd may be older than OpenSSH 7.2 (no \"restrict\"), or read keys from another file than ~/.ssh/authorized_keys (AuthorizedKeysFile). The job keeps trying."; fi ;;
    2) say "! could not read this computer's limits now (is Orca running?). The job tries again every $mins minutes." ;;
    *) say "! could not send this computer's limits to $hub now. The job tries again every $mins minutes." ;;
  esac
  local how bash
  bash=$(command -v bash)
  if [ -n "${SCINCO_NO_SERVICE:-}" ]; then how=none; elif [ "$(uname -s)" = Darwin ]; then how=launchd
  elif command -v systemctl >/dev/null && systemctl --user show-environment >/dev/null 2>&1; then how=systemd; else how=none; fi
  case $how in
    launchd)
      mkdir -p "$(dirname "$LPLIST")"
      {
        printf '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n'
        printf '<plist version="1.0"><dict>\n<key>Label</key><string>%s</string>\n<key>ProgramArguments</key><array>\n' "$LLABEL"
        printf '<string>%s</string>\n' "$bash" "$LRUN"
        printf '</array>\n<key>RunAtLoad</key><true/>\n<key>KeepAlive</key><true/>\n<key>ThrottleInterval</key><integer>60</integer>\n</dict></plist>\n'
      } >"$LPLIST"
      launchctl bootstrap "gui/$(id -u)" "$LPLIST" ;;
    systemd)
      mkdir -p "$(dirname "$LUNIT")"
      printf '[Unit]\nDescription=Scinco: limits of the AI accounts, to the hub\nStartLimitIntervalSec=0\n\n[Service]\nExecStart="%s" "%s"\nRestart=always\nRestartSec=60\n\n[Install]\nWantedBy=default.target\n' "$bash" "$LRUN" >"$LUNIT"
      systemctl --user daemon-reload
      systemctl --user enable --now scinco-hub-limits.service >/dev/null 2>&1
      # Keeps running while nobody is logged in, where the system allows it (also with --limits-only, no tunnel).
      loginctl enable-linger >/dev/null 2>&1 || true ;;
    none)
      nohup "$bash" "$LRUN" </dev/null >/dev/null 2>&1 &
      echo $! >"$LCONF.pid"
      [ -n "${SCINCO_NO_SERVICE:-}" ] || say "! no launchd or systemd here: the limits job runs until this computer restarts" ;;
  esac
}

if [ "${1:-}" = --remove ]; then
  [ -f "$CONF" ] || [ -f "$LCONF" ] || fail "this computer is not on a hub (no $CONF)"
  # The hub refusing the job key's line does not stop the rest: the line was said; the end is an error.
  lrm=0
  [ ! -f "$LCONF" ] || limits_remove || lrm=$?
  if [ ! -f "$CONF" ]; then [ "$lrm" = 0 ] || fail "a line of this computer's stays in ~/.ssh/authorized_keys on the hub (above)"; exit 0; fi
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
  [ "$lrm" = 0 ] || fail "a line of this computer's stays in ~/.ssh/authorized_keys on $hub (above)"
  exit 0
fi

hub="" name="" port=6768 sshport="" only=""
while [ $# -gt 0 ]; do
  case "$1" in
    --limits-only) only=1; shift ;;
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
[ -n "$only" ] || (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null || fail "nothing listens on port $port here. Find Orca's port in Settings → Remote Orca Servers, then add --port <port>."
"${SSH[@]}" "$hub" true 2>/dev/null || fail "ssh $hub does not work without a password. Run: ssh-copy-id $hub   (no key yet: ssh-keygen -t ed25519)"
"${SSH[@]}" "$hub" "$HUB_PATH command -v orca >/dev/null" || fail "orca was not found on $hub"
say "✓ Orca here, Orca on $hub"

# A PC the hub already reaches some other way (paired by hand, or an earlier add-pc whose conf is gone): no second
# entry for it. --limits-only adds only the limits job.
node=$(find_node)
if [ -n "$only" ]; then
  [ -n "$node" ] || fail "no Node.js here: it reads this computer's limits. Install Node.js 14 or newer (or update Orca), then run this again."
  hub_has "$node" "$(pc_id "$node" "$name")" || fail "$hub has no PC named '$name'. Give the name exactly as the glasses show it under PC."
  limits_install "$name" || fail "the limits job was not added"
  say "✓ $name: its limits show on the glasses within a few minutes. The connection to the hub was left as it was."
  exit 0
fi
if [ ! -f "$CONF" ] && [ -n "$node" ] && hub_has "$node" "$(pc_id "$node" "$name")"; then
  fail "$hub already has a PC named '$name', added some other way. To send it only this computer's limits, run the same line with --limits-only. (A leftover of an earlier add-pc? Remove it on the hub first: orca environment rm --environment '$name')"
fi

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
lrc=0
limits_install "$name" || lrc=$?
say "✓ $name is on the hub. It shows up on the glasses under PC within half a minute."
# The hub would not change its authorized_keys: said above; not a silent success.
[ "$lrc" != 2 ] || exit 1
}
main "$@"; exit
