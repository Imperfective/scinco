---
title: Using several PCs
description: Reach the Orca on your server, MacBook and home PC from your glasses, and keep your history when a PC changes.
---

Every PC is in one list, and you go **PC → bot → session**. A PC that waits for your answer comes first. There are two ways to add a PC, and you can use both.

## Add it to a hub

[Install the bridge](/en/start/install/) only on one PC that stays on, the hub. The others only need Orca.

1. On the PC to add, check that `ssh <user>@<hub>` works without a password. If not, run `ssh-copy-id <user>@<hub>` once.
2. On the PC to add, run this once. It works on macOS and Linux.

```sh
bash <(curl -fsSL https://raw.githubusercontent.com/Imperfective/scinco/main/scripts/add-pc.sh) <user>@<hub> "Home PC"
```

3. The PC is on the glasses within half a minute.

To take it off, run the same command with `--remove`. No router port is opened: the PC opens an SSH tunnel to the hub, and the tunnel is only visible on the hub itself.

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
