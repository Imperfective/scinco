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
- **A board, not paragraphs.** The card has one line per work: its mark (● asks, ○ works, ■ done), its name (cut
  with "…" only when the name itself is too long) and, padded with spaces to the right edge, how long: asking and
  done "5분 전" / "5m ago", working "12분" / "12m" since it started, nothing when the PC does not know. Questions
  first, then working, then finished, newest first. When more works exist than lines, the last line says how many
  and of which kind ("외 3건 (완료 3)", "+3 more (3 done)"), from the counts, so nothing disappears silently.
  Order and mark tell the states apart; group labels would cost lines.
- **The expanded view** is the same board with the works' latest words under their names (indented 25 px, the
  mark and its space). Every plan from "all works, one line each" to "the first work only" is laid out and the
  best taken: questions shown whole (at least their last question sentence, with as much as fits of what comes
  before it), then every work on the board when they all fit, else words under the first two works, then the most
  works, then the most words. Text that does not fit ends where a sentence ends (when that keeps a third of the
  room), else where a clause ends with "…" (half), else between words or characters with "…".
- **Where and whose**: the expanded view names the PC (several PCs, or a row another PC lists) and the bot (only
  when the board has works of more than one) at the right, before the time. The card does not: its line is for the name.
- **Head**: the counts, one line that fits the card in both layouts. PCs that are off go into it when they fit,
  else on the board's last line ("PC 2대 꺼짐").
- **Layouts**: apps after 1.0.2 (`layout.json`): card `head` 1 line at y 16, `top` 8 lines at y 52 (the gap is
  8 px, as in the expanded view); 1.0.2 (`LAYOUT_102`): `head` 2 lines, `top` 7 at y 80 (its second head line
  stays empty). Expanded, both: `head` and 8 lines in one flow over `item1` (3), `item2` (3), `item3` (2), touching.
  Field names are the same, so the board reaches 1.0.2 with the relay alone.
- **What the bridge sends** (`Notifier.widget`): up to 12 rows (`WIDGET_ROWS`), each up to 240 characters of text
  (`WIDGET_LINE`); per view `now` (the PC's clock, for the times); per row `since` (a bot's turn start; a session's
  when a look saw it start: not on the first look, not after 10 minutes without one), `bot`, and `pc` for another
  PC's row. A bridge from before sends 4 rows and none of these: the "more" line counts the rest, and its working
  rows show no time.
- **Times are as old as the data**: the Widget asks every 5 minutes (`interval` 300), so "3분 전" may be up to 5
  minutes behind.
- **Bytes**: a card line padded to the right edge is mostly spaces; when the 8 lines pass 512 bytes the times
  follow the names (" · ") instead, and when that is still too much, fewer works and the "more" line.
- **Old apps**: the Even app sends `X-EvenHub-Plugin-Version`. Up to 1.0.1 (and without the header) the relay
  answers as before: one row per expanded item, cut in columns (`item1..3` at 46, `top` at 28 + 96). A new app
  with an old relay gets that relay's text in its boxes: 1.0.2's running text, and its card head (made for two
  lines) may lose its second line. Release the relay first.
- Not checked on glasses: that the Widget font is the one pretext measures (its line height is 27, the Widget's 28),
  and that runs of spaces (the right-aligned times, the indent) are drawn as measured, not folded.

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
