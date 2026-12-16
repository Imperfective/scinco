---
title: Install the bridge
description: Install the Scinco bridge on macOS or Linux; Windows status.
sidebar:
  order: 2
---

The **bridge** is a small program on your PC. It takes requests from your glasses to your PC's agents (Orca) and sends the answers back.

## macOS · Linux

In a terminal:

```sh
curl -fsSL %INSTALL_URL% | sh
```

Without voice input: `| sh -s -- --no-voice`.

What the installer does (no sudo):

1. Checks that Orca is installed, running and signed in, and has the Claude agent
2. Installs the app in `~/.local/share/scinco` and the `scinco` command in `~/.local/bin`
3. Downloads cloudflared and opens a free Cloudflare quick tunnel (no account needed)
4. Installs speech-to-text (faster-whisper) in its own venv
5. Creates the default bot “%NAME%” and registers it in Orca
6. Installs user services (Linux: systemd `--user`, macOS: launchd), so it comes back after a reboot
7. Prints the **PC address** and a **6-digit pairing code**

:::tip[Linux: start without logging in]
Run `sudo loginctl enable-linger $USER` once and the services start after a reboot even before you log in.
:::

## Windows

Not supported yet. The [changelog](/en/changelog/) will say when it is.

## Commands

| Command | |
|---|---|
| `scinco pair` | new 6-digit code (+ PC address, QR for the phone browser) |
| `scinco status` | services, tunnel URL, relay, bots, paired devices |
| `scinco url` | PC address and URLs |
| `scinco devices` / `scinco revoke <id>` | paired devices / disconnect one |
| `scinco logs` | recent logs |
| `scinco start` / `stop` / `restart` | services |
| `scinco run` | run in the foreground without a service manager (containers) |
| `scinco setup` | set up again (token and devices are kept) |

## Uninstall

```sh
scinco uninstall          # services, app, cloudflared, voice model (settings and devices are kept)
scinco uninstall --purge  # settings and paired devices too
```

Bot folders are kept: hide them in Orca or delete them yourself.

Next: [Pairing](/en/start/pairing/)
