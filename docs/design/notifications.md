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
- **Card**: `head` (counts) and `top`, 7 lines: at most 2 rows. **Expanded**: `head` and 8 lines of rows in one
  flow over `item1` (3 lines), `item2` (3), `item3` (2), touching, so a row may continue in the next container.
  At most 3 rows.
- **Order**: questions first. Each row has its title line (who) and at least one line of text (what); the lines
  left over go to the first rows until their whole text shows; a row that asks nothing gives way while a question
  before it would be cut. The bridge sends up to 240 characters of a row's text (`WIDGET_LINE`).
- **Old apps**: the Even app sends `X-EvenHub-Plugin-Version`. Up to 1.0.1 (and without the header) the relay
  answers as before: one row per expanded item, cut in columns (`item1..3` at 46, `top` at 28 + 96). A new app
  with an old relay gets those old fields in its taller boxes: the same text as before, nothing missing.
- Not checked on glasses: that the Widget font is the one pretext measures (its line height is 27, the Widget's 28).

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
