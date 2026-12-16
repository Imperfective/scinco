---
title: Pairing
description: Pair your glasses (phone) with your PC using a 6-digit code.
sidebar:
  order: 3
---

1. In the Even app on your phone, install **%NAME%** from **Even Hub** and open it.
2. Enter the **PC address** and the **6-digit code** your PC shows.
3. Done. The first screen appears on your glasses.

- A code works **once, for 5 minutes**. For a new one: `scinco pair` on your PC, or Settings › Add device on an already paired device.
- Pairing gives that device its own **token**. Your PC stores only its hash. More: [Security model](/en/security/).

## In a phone browser

No glasses at hand? Open the `…/chat` URL (or QR) your PC prints in your phone's browser and pair the same way.

## When the PC address changes

- **With the relay (default)**: your PC re-registers its new tunnel URL by itself. The phone always uses the same PC address (a bridge id like `abcd-efgh-jkmn`), so **nothing to redo**.
- **Without the relay** (`scinco setup --no-relay`): the address changes when the tunnel restarts. `scinco url` shows the new one; enter **just the address** in the phone settings (no code; the app checks it is the same PC first).

Next: [Your first conversation](/en/start/first-conversation/)
