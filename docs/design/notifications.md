# Glasses notifications and the Widget

Sources: https://hub.evenrealities.com/docs/build/notifications and /docs/build/widgets.

## What the platform gives

The Even app (2.5.0+) asks one fixed address, declared in the package, about once a minute while no plugin is open
and the glasses are connected. It sends `X-EvenHub-Recipient-Id` and the ids it accepted; it gets at most one
notification back. There is no push, no second address, and no credential besides the recipient id. The Widget's
data request carries the same id plus query values taken from the plugin's storage. That is where a phone can be tied to a PC.

## Path

```
Even app ── GET /even/widget?code=…  ─┐
         ── POST /even/notify ────────┤ relay (Worker) ── /notify/widget, /notify/poll ── bridge (queue)
plugin   ── /notify/bind, /notify/seen (device token) ───────────────────────────────────────┘
```

- **The bridge owns everything readable**: events, texts, what each phone has had (`notify.json`, mode 600).
- **The relay only routes**: `n:<sha256(recipient)>` → bridge ids, 60 days. No text is stored or logged.
- **Code**: `<bridge id>.<256-bit secret>`, made for a paired device, kept as a hash on the PC. The first recipient
  that uses it owns it; another one is refused and the plugin gets a new code at its next sync (reinstall, new glasses).
  Revoking the device ends it at once; the relay forgets the PC at the next poll.
- **A PC never sees the recipient id**, only `sha256("<bridge id>:<recipient>")`, so it cannot ask for the phone's other PCs.
- `/notify/widget` and `/notify/poll` need the relay key and a mark the relay strips from everything it forwards.

## Events

Found by comparing bots and sessions with the last look, only when a phone asks (looks are shared for 5 s).
Kinds: `answer` (12 h), `failed` (3 h), `done` and `report` (2 h). One event keeps one id until that id comes back.
A question that was answered, a session that went on, and whatever was seen in the app (`/notify/seen`) leave the queue.
Three or more results at once, or a report together with its session, become one notification. Questions come first. After
three offers without an acknowledgement an event goes behind the others: the Even app may have shown it and lost the acknowledgement.
A command is shown as its program name only; texts lose markdown and anything that looks like a secret.

## The Widget's text

The platform (docs/build/widgets): one font, size 20, 28 px per line, top-left; text wraps at the container
width and is clipped at its bottom; no scrolling and no tap actions in a Widget. At most 8 text containers per
view, 512 UTF-8 bytes per container for live data (32 only for `defaultData` and layout `content`). Card 352×288,
expanded 576×288; both views share one response, and a container name may appear in one view only.

- **The relay makes every line** (`relay/worker.js`, `WIDGET_LAYOUT`): it measures in pixels with the firmware
  font's widths (`@evenrealities/pretext`), wraps each line itself with 16 px to spare, and cuts on a character
  (NFC first) with "…". The glasses never wrap on their own, so nothing is clipped silently at a container's bottom.
- **Nothing is lined up with spaces.** 1.0.3 padded each card line with spaces to put the time at the right edge;
  on the glasses the times did not line up, so spaces are not drawn as pretext measures them (5 px). Now a space
  counts as 8 px wherever the relay measures, so a line still fits when the glasses draw spaces wider, and no
  position depends on how wide a space is: what must line up starts a container of its own.
- **A board, not paragraphs.** The card has one line per work: its mark (● asks, ○ works, ■ done), its name (cut
  with "…" only when the name itself is too long) and how long: asking and done "5분 전" / "5m ago", working "12분" /
  "12m" since it started. Questions first, then working, then finished, newest first. When more works exist than
  lines, the last line says how many and of which kind ("외 3건 (완료 3)", "+3 more (3 done)"), from the counts, so
  nothing disappears silently. Order and mark tell the states apart; group labels would cost lines.
- **Columns** (apps after 1.0.3, `layout.json`): each view has three board containers side by side over the same
  8 lines: the marks (28 px wide, one glyph a line), the names (and the words under them), the times (100 px). A
  container's text starts at its left edge, so names and times start at the same x on every line. The relay fills
  them line for line: a mark and a time on the lines that name a work, empty lines elsewhere; a time the PC does
  not know is "-", so the time column never starts with an empty line. A time wider than its column drops "전" /
  "ago" ("23시간"). The names column touches the time column; its own 16 px spare keeps them apart.
- **Apps 1.0.2 and 1.0.3** (`LAYOUT_102`, `LAYOUT_103`, one container for the board): the time follows the name,
  "○ 이름 · 12분", the name cut so that the time always fits; nothing when the time is not known. The words under a
  name are indented by two spaces, which reads as an indent whether the glasses draw them narrower or wider.
- **The expanded view** is the same board with the works' latest words under their names. Every plan from "all
  works, one line each" to "the first work only" is laid out and the best taken: questions shown whole (at least
  their last question sentence), then every work on the board when they all fit, else words under the first two
  works, then the most works, then the most words. A question gets all of its text when all of it fits, else its
  question sentence first, then the first two works a line each, then what leads up to the question. Text that
  does not fit ends where a sentence ends (when that keeps a third of the room), else where a clause ends with "…"
  (half), else between words or characters with "…".
- **Where and whose**: the expanded view names the PC (several PCs, or a row another PC lists) and the bot (only
  when the board has works of more than one) after the work's name, when they fit without cutting the name short
  (the bot gives way first). The card does not: its line is for the name.
- **Head**: the counts, one line that fits the card. PCs that are off go into it when they fit, else on the
  board's last line ("PC 2대 꺼짐").
- **Layouts**: after 1.0.3 (`layout.json`): card `head` 1 line at y 16, then at y 52 for 8 lines `cmark` (x 16),
  `top` (x 46, 190 wide), `ctime` (x 236, 100); expanded `head`, then `emark` (x 24), `item1..3` (x 54, 398 wide,
  3 + 3 + 2 lines, touching), `etime` (x 452, 100). 1.0.3: card `head` 1 line, `top` 8 lines; 1.0.2: `head` 2
  lines, `top` 7 (its second head line stays empty); both expanded `head` and `item1..3` 528 wide.
- **What is left of the AI account** (1.0.6, owner: "show the limit on the dashboard too"): the board's last
  line, in both views and every layout with measured lines (from 1.0.2; no new container), in the words of the
  glasses' bot screen: the tightest limit, "주간 38% 남음" / "week 38% left", "! 주간 6% 남음" at 25% or less
  (`LIMIT_LOW`, the glasses' `USAGE_LOW`). No model name; a model's own limit drops "주간" in the card's narrow
  names column ("! Fable 0% 남음"). The board gets one line less and its "more" line counts what that leaves out.
  Several PCs: the lowest (the account closest to running out); the expanded view adds the PC when the PCs tell
  different ones ("! 5시간 12% 남음 · 거실 노트북"). A PC reports the lowest of its bots' accounts (bridge
  `usage.ts` `tightest`, `lowest`): only a reading from the last 30 minutes whose window has not reset since; the
  relay checks the same against the view's `now`. Only accounts in use count (`ownLimit`, `IN_USE_MS`): an account is
  the PC's, shared by every agent of its provider there, so it counts when any of them (an Orca bot, a worker, one of
  the bridge's bots; `orca agent list`) is working or waits for the owner, or changed in the last 5 hours (the short
  limit's window). A hub's idle account does not stand in for the one that is used; none in use, no line. A model's
  own window (Fable's weekly) counts only when a bridge bot in use runs that model. Not seen, so not shown: use of an
  account outside Orca (a terminal of its own, claude.ai, the desktop app) does not make it "in use", and a model's own
  window never counts for Orca agents or paired PCs, where the line shows the account's window, which has more left
  (multi-pc.md "Limits of a paired PC", "Not shown"). A PC the hub reaches (`pcs.ts`, no bridge
  of its own) counts through what it sends itself (1.0.7, docs/design/multi-pc.md "Limits of a paired PC"): the
  hub's view carries `limits`, one entry per such PC with its own accounts in use, named; the relay folds them in
  with the hub's `limit`, by the same rules (the lowest; the PC named in the expanded view when they differ). Only
  for apps after 1.0.6: an older app, or a request without a version, gets exactly what it got before. Otherwise, with an older bridge, or up to app 1.0.1: no line.
  A PC whose limits the owner switched off (1.0.8, multi-pc.md "Switched off") has no entry: the hub has nothing of it.
  The relay is unchanged by that; its bytes are those of a PC that sent nothing.
  The number is as old as the bridge's reading (at most 30 minutes) plus the Widget's 5.
- **What the bridge sends** (`Notifier.widget`): up to 12 rows (`WIDGET_ROWS`), each up to 240 characters of text
  (`WIDGET_LINE`); per view `now` (the PC's clock, for the times); per row `since` (a bot's turn start; a session's
  when a look saw it start: not on the first look, not after 10 minutes without one), `bot`, and `pc` for another
  PC's row. Per view `limit` (1.0.6, optional): `{kind, model?, minutes, left, at, resetsAt?}`, only ever the PC's own; `limits` (1.0.7, optional): at most 8 of the same with `pc`, the PCs it reaches (a PC the phone also has its own bridge for is left out). A bridge from before sends 4 rows and none of these: the "more" line counts the rest, and its working
  rows show no time.
- **Times are as old as the data**: the Widget asks every 5 minutes (`interval` 300), so "3분 전" may be up to 5
  minutes behind.
- **Bytes**: every field stays under 512; when the card's names do not, fewer works and the "more" line.
- **Old apps**: the Even app sends `X-EvenHub-Plugin-Version`. Up to 1.0.1 (and without the header) the relay
  answers as before: one row per expanded item, cut in columns (`item1..3` at 46, `top` at 28 + 96). The relay
  answers each version with the fields of its layout only. A new app with an old relay gets no marks and no times
  (the old relay does not send those fields), and the old relay's padded lines wrap in the narrower names
  container: release the relay first.
- Not checked on glasses: that the Widget font is the one pretext measures (its line height is 27, the Widget's 28);
  that empty lines inside a container are kept (the mark and time columns rely on it); that 8 px covers the
  widest space the glasses draw.

## Limits

- The recipient id is the only credential of a poll: whoever captures one in full can poll as that phone. It is 128 bits,
  never logged, and stored only as a hash.
- A code that leaks can read the Widget without a recipient id (the Even app sends none while notifications are off). Revoke the device.
- PCs without the edition's relay (`--no-relay`, own relay) cannot notify: the address is fixed in the package.
  An own relay needs an own build; `scripts/pack.sh` writes `relayOrigin` into the Widget manifest.
- Cost: up to 1,440 polls per phone and day, each with KV reads (one for the phone, one per PC). The relay writes only on change or weekly.
- `min_app_version` stays 2.2.10. The docs advise to declare 2.5.0 when Widgets or notifications are *needed*; that would
  stop everyone below 2.5.0 from opening Scinco. How older apps treat a package with `widget/` is not documented.
- The QR preview never notifies. A Private build on real glasses is needed.

## Turning it off

Per kind in the phone settings, in the Even app per plugin, or `BRIDGE_NOTIFY=0` on the PC.
