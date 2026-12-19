---
title: Install the bridge
description: Install the Scinco bridge on macOS, Linux or Windows with one line.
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

## Windows <span class="beta">Beta</span>

No administrator needed. Pick the line for the window you have open.

**PowerShell**: the window whose lines start with `PS C:\>`

```powershell
irm %INSTALL_PS1_URL% | iex
```

**Command Prompt (cmd)**: the window whose lines start with `C:\>`. This line also works in PowerShell.

```bat
powershell -ExecutionPolicy Bypass -Command "irm %INSTALL_PS1_URL% | iex"
```

Without voice input, in PowerShell:

```powershell
& ([scriptblock]::Create((irm %INSTALL_PS1_URL%))) --no-voice
```

It does the same as on macOS and Linux, with these differences:

- The app goes to `%USERPROFILE%\.local\share\scinco` and the command to `%USERPROFILE%\.local\bin`, which is added to your PATH. If you installed from cmd, `scinco` works from the **next window** you open.
- The bridge and the tunnel are the Task Scheduler tasks `Scinco bridge` and `Scinco tunnel`. They start without a window when you sign in to Windows, and start again if they stop.
- Voice input needs [Python 3](https://python.org). Without it, everything but voice is installed. To turn voice on later, install Python and run `scinco setup` in a new window.

:::note[Windows is in beta]
Tested on Windows 11. Not tested yet: a real sign-out and sign-in, Windows 10, ARM PCs and WSL. Please report problems in the [GitHub issues](%GITHUB%/issues).

What does not work yet:

- Nothing starts before you sign in, and it stops when you sign out.
- A Windows PC cannot be the [hub](/en/multi-pc/) for other PCs. It can join a hub, or be added on the phone.
- It does not run where a company policy blocks PowerShell scripts or Windows Script Host.
:::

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
| `scinco setup` | set up again (settings, token and devices are kept; only the options you give change; the file before the change is `bridge.env.bak`) |
| `scinco update` | install the newest version (settings are kept) |
| `scinco add-pc` | on a hub: show the line to paste on another PC |

## Uninstall

```sh
scinco uninstall          # services, app, cloudflared, voice model (settings and devices are kept)
scinco uninstall --purge  # settings and paired devices too
```

The same commands work on Windows. They also remove the Task Scheduler tasks and the folder added to your PATH.

Bot folders are kept: hide them in Orca or delete them yourself.

Next: [Pairing](/en/start/pairing/)
