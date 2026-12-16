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
3. The PC is on the glasses within half a minute.

To remove a PC: `orca environment rm --environment "<name>"` on the hub and the same line with `--remove`
on the PC. To cut off a PC you no longer hold, run `orca environment rm` on the hub.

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
