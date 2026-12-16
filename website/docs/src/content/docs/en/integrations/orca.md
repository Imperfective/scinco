---
title: Orca
description: Connect Scinco to agents running in Orca (supported).
sidebar:
  order: 1
  badge:
    text: Supported
    variant: success
---

**Status: supported**

[Orca](https://orca.dev) is an IDE that runs many AI agents at once. %NAME% attaches to Orca's runtime and brings your bots (long-lived chats) and the worker sessions they start to your glasses.

## Prepare

1. Install Orca and sign in.
2. Install Claude Code in Orca and sign in with **your own Claude account**.
3. Keep the Orca app open or run `orca serve`. Check with `orca status`.
4. [Install the bridge](/en/start/install/). The installer checks Orca and registers the default bot.

## How it connects

- One bot = one Orca chat with its own folder. Its rules and memory are `CLAUDE.md` and `NOTES.md` in that folder.
- When a bot hands out long work, an Orca worker starts and shows up in the **session list** on your glasses.
- **Direct instruction** goes straight to that worker; **Close session** releases it in Orca.
- The model and effort lists are what the Orca runtime offers.

## Good to know

- Bots act with your permissions inside Orca. Protect important repositories with Orca's permission settings too.
- Deleting a bot only hides its folder in Orca (Orca has no repository removal).
- If a bot does not answer, open its chat in Orca and check your Claude sign-in and usage.
