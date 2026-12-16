---
title: Using several PCs
description: Reach the Orca on your server, MacBook and home PC from your glasses, and keep your history when a PC changes.
---

If you run Orca on a server, a MacBook and a PC at home, install the bridge on each and use them all from your glasses.

:::note[Coming]
One list of every PC, where you go **PC → bot → session**, is in development. The [changelog](/en/changelog/) will say when it is out. Below is what works today.
:::

## Install on each PC and switch

1. [Install the bridge](/en/start/install/) on every PC you want to use.
2. In the %NAME% settings on your phone, enter the address and 6-digit code of the PC you want. The glasses connect to one PC at a time.
3. Use its bots and sessions as usual.

A Linux server you only reach over SSH works the same way. Keep the Orca runtime up there with `orca serve`.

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
