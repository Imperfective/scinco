---
title: Bots and sessions
description: A bot is a long-lived conversation partner; sessions are the work it hands out.
---

## Bots

A **bot** is a long-lived AI chat running in the agent tool on your PC (Orca today). Each bot has its own folder:

- `CLAUDE.md`: the bot's rules (tone, what not to do, always ask before push, deploy, delete …)
- `NOTES.md`: the bot's memory

Installing creates one default bot, “%NAME%”. Make more, like a deploy bot or a review bot.

- **Create**: bot list › **+ New bot** → say the name → say its job → confirm
- **Turn off**: bot screen › **Settings** › **Bot off** (two taps). You can turn it on again.
- **Delete**: bot screen › **Settings** › **Delete bot**, or the bot settings on the phone; read the warning, tap again. The bot's folder and state go to a trash that is emptied after 7 days.

## Sessions

Your bot hands long work to **sessions** (workers). Talk to the bot; when you want details, go down to a session to watch it and instruct it.

| Mark | Meaning |
|---|---|
| ● | needs an answer: the session waits for a decision |
| ○ | working |
| ■ | done |

- **New session**: session list › **+ New session**, or tell the bot “in a new session, …”
- **Direct instruction**: straight to that session, not through the bot
- **Ask the bot**: ask your bot about that session; the answer comes in the bot conversation
- **Stop / Close**: a working session stops; a finished one leaves the list

Sessions your bot did not start (chats you opened yourself) are not listed and cannot be touched from the glasses.

## Model and effort

Bot screen › **Settings** › **Model · effort** (a session: its own **Settings**). The list is what your agent tool offers (for example Fable, Opus, Sonnet, Haiku; effort low to max; some models have no effort). It applies from the next answer.

## What is left of your limit

At the right end of the bot screen's header is what is left of the AI account that bot uses (for example “week 62% left”, with “!” at 25% or less). **Settings** lists each limit with what is left and when it resets. A bot on another PC shows the limit that PC sends: [Using several PCs](/en/multi-pc/).
