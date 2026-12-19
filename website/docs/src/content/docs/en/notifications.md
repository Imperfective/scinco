---
title: Glasses notifications and Widget
description: Get a notification on your glasses when work is done or needs your answer.
---

News about your work pops up on the glasses without Scinco being open. A notification shows the **session title and a one-line summary**.

## You need

- The Even app **2.5.0 or newer**
- A PC connected through the relay (the default). It does not work with `--no-relay` or your own relay, because the Even app checks one fixed address.

## Turn it on

1. Open Scinco on your phone once. **Glasses notifications** in its settings should say “Ready”.
2. In the Even app, turn on **Settings → General → Notifications → Glasses → Glasses notifications**.
3. On the same screen, turn on Scinco under **Sources → Plugins**.
4. On the same screen, turn on **Display → Notification pop-ups**.

## When it pops up

| Kind | When |
|---|---|
| Needs your answer | a bot or session waits for you; always first |
| Failed | work ended in a failure |
| Done | work is done |
| Bot's report | a bot tells you something on its own |

Each kind can be turned off in the phone settings.

- It is checked about once a minute, so it can take a moment.
- Nothing pops up while a plugin is open on the glasses. The banner inside the app tells you then.
- Questions you answered and news you saw in the app do not pop up. Work that ends all at once becomes one notification.
- Of a command, only the program name is shown.

## Widget

Add the Scinco Widget to the glasses dashboard to see your work as one board. It updates about every 5 minutes.

<img class="screen wide" src="/screens/en/widget.png" width="952" height="288" alt="The Widget: the card on the left, opened on the right. A line per work with its mark, name and time; the limit left on the last line" />

- Each piece of work has a line with its mark, name and time: how long it has been working (“12m”), or how long ago it asked or finished (“4m ago”).
- Work waiting for you comes first. When not everything fits, the last line counts the rest.
- The bottom line is what is left of your AI account (with “!” at 25% or less). With several PCs, the lowest one.
- Opened, each piece of work has its latest words under its name.

The glasses draw the Widget themselves. The picture above is the relay's text laid out and drawn with the app's own code, so the glasses may differ a little.

## Nothing pops up

- The Even app cannot check while it is fully closed on your phone.
- A PC that is off sends no news.
- After reinstalling the app or changing glasses, open Scinco once and leave it open for a minute. It connects again.
