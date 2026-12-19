# Every PC in one place (multi-PC)

Status: A (hub) and B (direct PCs) are built. 2026-12-16.

The glasses get one level above the bots: **PC → bot → session**. Every line carries the PC's name
and its state. There are two ways a PC gets on the list, and one model for both.

| | A. Hub | B. Direct PC |
|---|---|---|
| What the PC runs | Orca only | Orca (or Claude Code, Codex) and its own Scinco bridge |
| Who talks to it | the hub bridge, through Orca's own pairing | the phone, directly |
| Registered | once, on the PC (one script) | once, on the phone (PC address and 6-digit code) |
| Works when the hub is off | no | yes |

## The model (one code path)

`PcCard` (`bridge/src/pcs.ts`, mirrored in `plugin/src/pcs.ts`):

```
{ id, name, kind: here|env|client|ssh|direct, state: on|limited|off,
  note?, lastSeen?, lastBot?, bots: BotCard[], live, asks }
```

- The bridge answers `GET /pcs` with its own card (`here`) and one card per computer its Orca reaches.
- The phone asks `/pcs` on every bridge it is paired with, and `mergePcs()` puts the cards in one list.
  A direct PC is simply another bridge's `here` card with `kind: direct`.
- A PC seen both ways (same name) is one line. The direct connection wins when it is up.
- A bot on another PC is addressed as `?bot=pc-<hex8>.<bot>`, and all of that PC's sessions as
  `?bot=pc-<hex8>`. Every other route stays the same, so the bot, reader, session and voice screens
  are the ones the local bots use.

## A. What the hub can reach

Orca pairing has a direction, and the direction decides what is possible.

| Link | Made by | Gives | State |
|---|---|---|---|
| **The hub has the PC as a server** (`env`) | a pairing link from `orca pair` on the PC, saved here with `orca environment add` | bots, every session, talking, direct instructions, stopping workers | `on` |
| **The PC has this server as its server** (`client`) | the PC added this server in its Orca | only the bots that PC exposes; sending them mail | `limited` |
| **SSH machine** (`ssh`) | an SSH target registered in this Orca | the sessions this Orca runs there | `on` |

`limited` needs two things on the PC: an active bot under Orca's Bots, and always-allow turned on at
Settings → Bots → Messages from other computers. With always-allow off the PC lists no bots. Mail can
still be sent to a bot whose id is known, and the PC then asks its owner each time, so a bot that was
seen before stays on the list, marked as needing a tap on that PC.

The owner's bot on a PC is **never a fixed default**. The glasses show what each PC exposes, the owner
picks one, and the last choice is remembered per PC (`lastBot`).

### Mail needs a sender

Orca refuses mail from a process that is not an Orca terminal or chat (`no_active_sender_terminal`),
and the bridge is a service. So the bridge opens one terminal of its own per remote bot, running
`cat > /dev/null` so nothing that arrives there is ever executed, sends with `--from <that terminal>`,
and reads the answers from its mailbox.

### Getting through the home router

The hub has to reach the PC's Orca. The PC opens an SSH reverse tunnel to the hub, so no port is
opened on the router, nothing new is public, and no extra account is needed:

`PC 127.0.0.1:<Orca port>  ←ssh -R←  hub 127.0.0.1:<port>`

`scripts/add-pc.sh` (macOS, Linux) or `scripts/add-pc.ps1` (Windows) does the whole thing once, on the PC. `scinco add-pc` on the
hub prints the line to paste for each system, with the hub's address filled in and no secret in it.

## What the owner does once per PC

1. Orca is installed and running on the PC, and `ssh <user>@<hub>` works with a key. On Windows `add-pc.ps1` makes a key if there is
   none (`~/.ssh/scinco_hub`) and asks for the hub's password once.
2. Paste the line from `scinco add-pc`. It keeps the tunnel running (launchd, systemd or a Windows sign-in task), asks Orca
   for a pairing link, and saves it on the hub over SSH.
3. The PC is on the glasses within half a minute. The same line also starts the limits job (below): a few minutes later
   its bots show what is left of its AI accounts.

A PC the hub already reaches another way (paired by hand in Orca) gets only the limits job: the same line with
`--limits-only`. The plain line refuses such a PC rather than add it a second time.

To remove a PC: `orca environment rm --environment "<name>"` on the hub and the same line with `--remove`
on the PC. To cut off a PC you no longer hold, run `orca environment rm` on the hub.

## Limits of a paired PC

Orca does not give another PC's account limits (`orca account list` refuses `--environment`), so the PC sends them
(1.0.7). What the owner sees is the 1.0.6 form: on the header of a bot or session that runs on that PC, the tightest
window of that PC's account for that bot's tool (claude for Claude Code, codex for Codex), every window in 설정 and on
the phone's settings page, and "한도 ?" when the reading is more than 30 minutes old by the hub's clock (below). Nothing
when that PC is off, when it sent nothing, or when the bot's tool has no reading.

- **The sender** is a job that add-pc installs on the PC beside the tunnel: launchd, systemd or `nohup` on macOS and
  Linux (`hub-limits.sh`, Node.js reads the JSON: the system's, or the one Orca brings), a sign-in task "Scinco hub
  limits" on Windows (`hub-limits.ps1` in PowerShell 5.1, started without a window by `hub-limits.js`). Every 5 minutes
  it reads `orca account list --json` there and keeps only, per provider, when Orca read it and each window's percent
  left, length and reset time, and when it was sent, all by the PC's clock:
  `{"v":1,"sent":…,"limits":{"claude":{"at":…,"windows":[{"kind":"weekly","left":87,"minutes":10080,"resetsAt":…}]}}}`.
  Emails, account names and ids never leave the PC. A model's own window (Fable) is left out: the hub cannot know which
  model a paired PC's bot runs, so it shows the account's 5-hour, weekly or monthly window instead (see "Not shown").
  Without Node.js (macOS, Linux) add-pc says the limits will not show and adds no job; the PC is still added. With
  systemd, add-pc turns on linger for the user (`loginctl enable-linger`, where allowed), with `--limits-only` too, so
  the job keeps running after logout. With `nohup` (no launchd or systemd, e.g. WSL) the job and the tunnel run until
  the PC restarts; `--remove` and running add-pc again end the process in the pid file only if its command line is still
  the job's or the tunnel's (after a restart that number may belong to anything else), and the job's loop ends by
  itself once its script is replaced or gone.
- **The clock** of a paired PC may be wrong; the hub does not use it to decide whether a reading is fresh. A report
  without `sent`, or whose `sent` is more than a day from the hub's clock, shows nothing. Otherwise the hub takes the
  time it got the file (the file's modification time on the hub, written by the hub's own `mv`) as "now" for that PC:
  a reading Orca made 2 minutes before the PC sent it counts as 2 minutes older than that arrival. So a PC hours ahead
  or behind shows its limit like any other PC, and when its job stops the reading turns "한도 ?" after 30 minutes of hub
  time and drops out of the Widget. A reading the hub still finds dated more than 5 minutes ahead of its own clock is
  not shown. Reset times are not moved: Orca has them from the provider, an instant in true time (checked against a
  real Orca: claude's on whole minutes, codex's on whole seconds, the same instant across reads minutes apart), and the
  hub's clock decides whether a window has reset. A copy or restore of `~/.config/scinco/pc-limits` that does not keep
  file times (`cp` without `-p`, some backup tools) makes the last reports look newly arrived, so old numbers show as
  fresh for up to 30 minutes.
- **The transport** is the add-pc SSH login, with a key of its own (`~/.ssh/scinco_limits`). On the hub its line in
  `authorized_keys` is `restrict,command="exec sh -c '…'"`: whatever the PC asks, sshd runs that one fixed command
  instead, in sh whatever the hub user's login shell is (fish, csh), as the tunnel's. It writes at most 4097 bytes to
  `~/.config/scinco/pc-limits/<pc id>.json` (the id from the PC's name, as `pcId`), or, while the owner has switched
  that PC off (below), only touches `<pc id>.off` (`touch -c`: never makes it, so a switch turned on just then stays
  on), and nothing else; it answers "on" or "off". A write that fails (a full disk) leaves no temp file and answers
  nothing, so the job tries again (the 1.0.7 line left a `<pc id>.<pid>` there each time). `restrict` takes
  away forwarding, a pty and `~/.ssh/rc`. Someone who steals that key can only overwrite that one PC's report, which the
  hub reads as numbers only. No port and no secret is added. When the check after saving fails, add-pc says why it may
  be: an sshd older than OpenSSH 7.2 (no `restrict`), or one that reads keys from another file than
  `~/.ssh/authorized_keys` (`AuthorizedKeysFile`).
- **The hub's `authorized_keys`** is changed by one script that both add-pc scripts send (`KEYS_SH` in add-pc.sh,
  the same text in add-pc.ps1; it also serves the 1.0.6 Windows sign-in key's removal). It takes out only lines that end
  with add-pc's own key comment (also with a CR before the newline) and adds its line; every byte of every other line
  comes out as it went in, or nothing is changed. It reads bytes, not characters (`LC_ALL=C`, `grep -a`: GNU grep 3.4
  and older in a UTF-8 locale took a line with a byte that is not UTF-8 for "binary" and printed "Binary file …
  matches" in its place); a grep without `-a` (BusyBox may be one) is refused before anything is read. Under a lock
  (`~/.ssh/.scinco-lock`, taken over when older than 2 minutes) it works from a snapshot and writes a copy whose lines
  and bytes it accounts for (the lines kept and ours make up the snapshot exactly, so a tool that drops, adds or
  replaces bytes is refused), keeps the file's mode, keeps a last line without a newline as it is, and puts the copy in
  place only if the file is still that snapshot or that with lines appended after it (ssh-copy-id): those are added
  back after. Another tool that rewrites the file by renaming a new one into place in the few milliseconds between
  that check and the swap loses its change; tools that only append do not. With nothing to take out it only appends (on
  a line of its own when the file has no newline at the end; a missing file is made, readable by the user only). Temp
  files a killed run left in `~/.ssh` (`.scinco-new|was|old|cut.<pid>`: plain files of the user, over 2 minutes old, of
  a process that is gone) are removed by the next run; nothing else is. Exit 3: another add-pc holds the lock (a minute
  later works). Exit 4: refused until something on the hub changes, the reason said (a link, a file of someone else's,
  `~/.ssh` that cannot be written, the lock's name taken by something else, no `grep -a`, a step that failed or bytes
  that did not add up); the file is left as it was, on the first run as on any other.
- **The hub** (`bridge/src/pc-limits.ts`) treats a report as untrusted: at most 4096 bytes, 8 providers, 6 windows each,
  integers in range, a known window kind; anything else and that PC shows nothing. A report is parsed again when its
  bytes or its file time change, not its size and time alone: file times step in milliseconds to whole seconds, and two
  reports may be the same size (every new one differs in its bytes: `sent`). `GET /limit?bot=pc-…[&session=…]`
  answers a bot or session on another PC (the app asks; an old bridge answers 404 and the app shows nothing). The
  Widget's view carries `limits` (notifications.md).
- **In use**, for the Widget: a provider counts on a PC when any Orca agent of it there is working or changed in the last
  5 hours (`updatedAt` of `orca agent list --json`, milliseconds; seconds or a date also read). For a paired PC the hub
  sees that in the agent list it already reads from that PC's Orca; nothing more is sent.
- `--remove` on the PC takes out the job, the job's key, its line on the hub and the report. On Windows, a sign-in key
  that add-pc made for `--limits-only` (no tunnel of its own) goes too, with its line on the hub. When the hub refuses
  to change `authorized_keys` (exit 4), the rest still goes (the job, the tunnel, the pairing, the report) and add-pc
  prints each line to delete there by hand, exactly as it is in the file, then ends with an error. When another add-pc
  holds the lock (exit 3), the job stops, its key and settings stay, and add-pc says to run `--remove` again in a minute;
  on Windows nothing else is removed in that run (the sign-in key add-pc made may be the only way into the hub, and the
  next run needs it).
  A plain run or `--limits-only` that the hub refuses adds no job and ends with an error. Moving the job to
  another hub with `--limits-only` keeps that sign-in key, and its line on the old hub stays (add-pc says so). Running
  add-pc again leaves one job and one line, also when several PCs run it at once.
- **Switched off** (1.0.8, the owner: "한도 보내기도 설정에서 토글로 끄고 킬 수 있게해줘"): the phone's settings have,
  under 이 PC 의 설정, a switch 한도 보내기 for a paired PC whose limits the hub has: a report, the switch off, or the
  switch turned on again (`<pc id>.on`, so it stays before the PC's next report and after a restart). A PC that never
  sent and was never switched has none, and turning one on does not make one (nothing is written). A read that fails
  does not take a switch off the phone; an answer without that PC does (its switch went: `--remove`, 목록에서 지우기).
  Not for a bridge's own PC (the hub's, a PC with its own bridge): it reads its own accounts and sends nothing. The
  switch is `~/.config/scinco/pc-limits/<pc id>.off` on the hub, written by the bridge (`PcLimits.set`, `GET` and
  `POST /pcs/limits`), so it survives a restart and an update of the bridge; `--remove`, and 목록에서 지우기 on the phone,
  take it away. Off: the report is deleted at once, nothing of that PC is shown (headers, 설정, the Widget), and a report
  that arrives anyway is deleted when read and by a sweep every 30 seconds. The forced command sees the same file: it
  keeps nothing, touches the file and answers "off" (else "on", after keeping what came, when anything came). A job
  from add-pc 1.0.8 keeps that answer in `hub-limits.off` beside its script and then only asks, with nothing on stdin,
  without reading `orca account list`; the first answer that is not "off" sends the limits at once. So on again shows
  them after the job's next round, at most 5 minutes (plus the hub's 5-second read cache). The phone says what the hub
  knows: the PC stopped (the file was touched after it was turned off and after the last report that came anyway), the
  PC still sends (a report arrived more than 10 seconds after: a job from 1.0.7, whose line has the old command and
  whose output is thrown away; the hub drops what it sends; add-pc run again there makes it stop, and the next touch
  says so), or neither yet (just turned off; or, off for 10 minutes and more, nothing from that PC for a while). What the
  hub heard is kept in memory only: for 6 minutes after a start (one round and a minute) a PC switched off before it
  is not said to be quiet, only that it stops at its next check. "Still
  sends" lasts 15 minutes after the last such report, three rounds of the job, so one lost round does not flip it and
  a PC turned off for good is not said to send for ever. A `.off` that is not a small plain file (made by hand on the
  hub) counts as off, as for the forced command, and is never read; turning that one on answers 409 and leaves it.
  Times read from files leave the bridge in whole milliseconds (ext4 keeps nanoseconds). A new job with an older hub's bridge gets "on" every
  time (no file is ever made) and sends as before. Running add-pc again keeps the switch as it is and says when it is off.
  An app up to 1.0.7 shows no switch and nothing else changes for it; an app with the switch and a bridge up to 1.0.7
  gets 404 for `/pcs/limits` and shows no switch either. The glasses' 설정 has no switch: the owner asked for it on the
  phone. Left as they are (review 29): 목록에서 지우기 resets the switch, so a PC switched off and then taken off the
  list sends and shows its limits again once it is back. A bridge downgraded to 1.0.7 while a PC is off leaves that
  PC off with no switch to turn it on: only `add-pc --remove` there or deleting `<pc id>.off` on the hub helps.
- **The PC's name** gives its id on both sides. On Windows, PowerShell lowers letters differently from the hub's Node.js
  for some names (a dotted capital I, a sigma, ẞ, cased letters outside Latin-1, Latin Extended-A, basic Greek and
  Cyrillic): add-pc.ps1 then stops with a line that says so instead of sending under an id the hub never reads. Korean,
  Japanese, Chinese, Arabic, Hebrew, Thai, Devanagari, emoji and accented Latin names are taken.
- **Not shown** (by design, for now):
  - Use outside Orca: a provider counts only through Orca agents and the bridge's bots. The same account used in a
    terminal outside Orca, on claude.ai or in the desktop app does not make it "in use": with only that use, the Widget
    shows no limit line while the account is being used up.
  - A model's own window (Fable's weekly) for Orca agents and for paired PCs: it counts only for a bridge bot in use that
    runs that model. When that window is the one running out, the Widget and a paired PC's bot show the account's window
    instead, which has more left. The screen does not say so.
- **Not covered:** PCs that only reach the hub by mail (the PC registered the hub, no add-pc). Their bots show no limit.
  PCs reached as SSH hosts of the hub's Orca neither.
- The hub's bridge reads `~/.config/scinco/pc-limits` (`BRIDGE_PC_LIMITS_DIR`): the SSH login used by add-pc must be the
  user the bridge runs as. The job and the hub must both be 1.0.7: the report needs `sent`.

## What works when something is off

| Off | Still works |
|---|---|
| A paired PC | It shows **꺼짐** with its last known bots and sessions, read-only. Everything else works. |
| The hub | PCs registered directly (B) and the saved history on the phone. PCs known only through the hub show their last known state. |
| The phone's network | The saved history on the phone. |

Last known state: the bridge writes `pcs.json` after each successful read. With Continuity on, the same
list goes, encrypted, to the owner's own memory repo (`pcs/<pcId>/paired.json`), so a new hub can still
show it. PCs that only ever synced through Continuity appear as **꺼짐** too.

## Security

- **Same approval rules.** A bot on another PC runs through the same `TurnManager` as a local one: its
  `확인 필요:` questions become numbered buttons and a dangerous choice needs a second tap. Stopping a
  session needs a second tap as well.
- **The hub never answers a permission prompt on another PC.** Text typed into a terminal that waits at
  a prompt could approve it, so a direct instruction to a waiting terminal session is refused, with a
  note to answer on that PC.
- **Off means read-only.** Nothing is queued for a PC that is off; a late instruction could be wrong.
- **One owner.** A hub shows only what its own Orca is paired with. Pairing links and tokens are never
  returned by the bridge. On a shared Orca (`BRIDGE_SHARED_ORCA=1`) the hub part is off, because the
  Orca there belongs to more than one person.
- Each direct PC has its own device token, bound to that bridge's id. The phone checks the id before it
  sends the token, and one PC never receives another PC's token.
- The SSH tunnel ends on the hub's loopback address. Other users logged in to the hub could open that
  port, but Orca still requires the pairing credentials.

## Orca Items that need the owner

A bot's Items in **Needs you** (`bridge/src/items.ts`) are rows of its session list with `item`, so every client lists
them under 확인 필요 and they count in the bot's and the PC's `asks`. They are not sessions: they never count as one.

- **Reading**: `orca bot item list --bot <id> --status needs-you [--environment <id>] --json`. One read per bot, kept
  15 s and renewed behind the list; at most three at once per PC. The first read holds a list up for 2.5 s at most. When
  a read fails the last known items stay for 5 minutes. An Orca without the command is asked again after 10 minutes.
  `BotCard.itemsNote` says in one line why items may be missing.
- **Left out**: snoozed items until `snoozedUntil`, and an item whose question is open in a chat on the same list.
- **Answering**: Orca has no command that writes the owner's answer into an item. `bot item comment` and `bot item set`
  speak as the bot, so the bridge does not use them. The answer goes to the owning bot's Home Chat as the owner's own
  message (`agent send`), naming the item and its question, and the bot changes its item itself.
- **Before sending** the item is read again: a changed question, a handled item or a failed read sends nothing. The same
  answer is never sent twice. An open question in the bot's chat has to be answered first, because a new message would
  close it. A dangerous option needs a second tap.
- **After sending** the item is hidden while the bot works on it. It comes back at once when the message could not be
  delivered, and after 10 minutes when the bot left it unchanged.
- **Where not**: `limited` PCs (their Orca sends no items), PCs that are off, and bots Scinco made itself (chats in a
  folder, not Orca bots). On the hub itself only the bot named in `ORCA_TARGET=bot:<name>` has items here.

## Limits

- Model and effort of a bot on another PC are changed on that PC (Orca has no command for it remotely).
- A `limited` PC shows no sessions and no Orca Items, because its Orca does not send them.
- New bots are made on the PC itself or on its own bridge (B).
- A paired PC's limits need the job from add-pc 1.0.7 (above); a PC reached by mail only, or by hand without
  `--limits-only`, shows none.
