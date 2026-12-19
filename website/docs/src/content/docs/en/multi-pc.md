---
title: Using several PCs
description: Reach the Orca on your server, MacBook and home PC from your glasses, and keep your history when a PC changes.
---

Every PC is in one list, and you go **PC → bot → session**. A PC that waits for your answer comes first. There are two ways to add a PC, and you can use both.

## Add it to a hub

[Install the bridge](/en/start/install/) only on one PC that stays on, the hub. The others only need Orca.

1. On the hub, run `scinco add-pc`. It prints one line for each system with the hub's address filled in. There is no secret in it.
2. On the PC to add, keep Orca open and paste that line into a terminal.
3. The PC is on the glasses within half a minute.

The lines look like this. If you know the address, you can fill it in yourself.

**macOS · Linux**

```sh
curl -fsSL https://scinco.dev/add-pc.sh | bash -s -- <user>@<hub> 'Home PC'
```

`ssh <user>@<hub>` has to work without a password. If it does not, run `ssh-copy-id <user>@<hub>` once first.

**Windows** <span class="beta">Beta</span> (PowerShell and the Command Prompt)

```bat
powershell -ExecutionPolicy Bypass -Command "& ([scriptblock]::Create((irm https://scinco.dev/add-pc.ps1))) <user>@<hub> 'Home PC'"
```

If this PC has no SSH key for the hub, it makes one and asks for the hub's password once. The tunnel starts without a window when you sign in to Windows.

The hub has to be a macOS or Linux PC. A Windows PC can only join one.

To take it off, run the same line with `--remove` in place of `<user>@<hub> 'Home PC'`. No router port is opened: the PC opens an SSH tunnel to the hub, and the tunnel is only visible on the hub itself.

The same line starts a job that sends the hub what is left of that PC's AI accounts every 5 minutes: percentages, window lengths and reset times only, no email or account name. So that PC's bots and sessions show their limit too, at the right end of the header and on the Widget. On macOS and Linux it needs Node.js (Orca brings one). For a PC the hub already reaches another way (paired by hand in Orca), add `--limits-only` at the end of the same line to send only the limits.

You can switch sending the limits off and on for each PC on your phone. In **Switch PC or bot**, pick a bot of that PC, then open **⋯ › Settings › This PC › Send limits**. The switch is there once that PC has sent its limits at least once. Off, that PC's limits are shown nowhere, not on the glasses and not on the Widget, and what it sends is not kept. On again, they show within 5 minutes.

A PC connected with 1.0.7 keeps sending while it is off (nothing is kept). If the settings say “This PC is connected the old way and still sends”, run the command you pasted on that PC when you first connected it, once more, on that PC. From then on it sends nothing while it is off.

## Add it on the phone

Install the bridge on that PC too, then enter its address and 6-digit code under **Add a PC** below the PC list on your phone. It keeps working while the hub is off.

## States in the list

- **on**: talk to its bots, see every session, send direct instructions.
- **talk only**: you can only talk to the bots that PC's Orca exposes. They show up once Settings → Bots → Messages from other computers is set to always allow in Orca on that PC.
- **off**: you see the last known state. Nothing is queued for a PC that is off.

Change the model or effort, and turn off or delete a bot, on the PC the bot lives on.

## Keep your history when a PC changes

With Continuity on, your bots, sessions and conversations are kept in a **private repository on your own GitHub account**. They are encrypted on your PC first, so the repository alone reveals nothing.

```sh
scinco memory connect     # turn it on
scinco memory status      # see the last save
```

On a new or wiped PC, install the bridge and restore:

```sh
scinco restore --repo=<your GitHub account>/scinco-memory
```

:::caution[Keep the passphrase and recovery code]
Lose both and nobody can open the saved history. Put them in a password manager.
:::

- Bots return with their name, rules and memory. Sessions continue as new ones that have read the summary and recent conversation.
- Part of the history also stays on your phone, so you can read it on the glasses while the PC is off.
- Tool output is not saved. Tokens and keys are searched for and masked before upload.
