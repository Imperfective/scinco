---
title: Troubleshooting
description: Fix connection, voice and bot problems.
---

Start on your PC with `scinco status` (services, tunnel, relay, bots, devices) and `scinco logs`.

## “Cannot reach the Orca runtime”

Keep the Orca app open or run `orca serve`; check with `orca status`.

## Phone: “Cannot reach your PC”

- Check that the PC is on and online.
- `scinco status` for services and tunnel; `scinco restart` if something stopped.
- Without the relay, the tunnel URL may have changed: enter the new `scinco url` address in the phone settings.

## “This address is not the PC you paired with”

That is another PC's address. Run `scinco pair` on the PC you want for a new code.

## “Locked out” after entering a code

5 wrong codes (or 10 wrong tokens) lock that address out for 15 minutes. Wait, then use a **new code** from your PC. See [Security model](/en/security/).

## Not starting after a reboot (Linux)

Run `sudo loginctl enable-linger $USER` once so user services start without logging in.

## No voice

- Check that `python3 -m venv` works (Debian/Ubuntu: `sudo apt install python3-venv`), then `scinco setup`.
- The first recognition downloads the model (about 500 MB).
- If you keep getting “Didn't catch that”, try a quieter place and speak a little louder and clearer.

## The wake word does not respond

The app must be open. Record your voice again in the phone settings. See [Voice and wake word](/en/voice/).

## No notifications on the glasses

Open Scinco once on your phone and read the line under **Glasses notifications** in its settings, then check the Even app's switches. See [Glasses notifications](/en/notifications/).

## A bot does not answer

Open that bot's chat in your agent tool (Orca) and check your AI account sign-in and usage.

## Still stuck

Send the end of `scinco logs` to %CONTACT%. Logs never contain tokens, but have a look before you send them.
