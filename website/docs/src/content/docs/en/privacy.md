---
title: Privacy
description: What Scinco stores and what it does not.
---

This page is a summary. The full texts are the [privacy policy](%SITE%/en/privacy) and the [terms](%SITE%/en/terms).

## Not stored

- Conversations, code, files, bot answers
- Voice (speech recognition runs on your PC, the wake word on your phone)
- Raw tokens (even your PC keeps only hashes)

These live **only on your PC and your AI account**. Your AI provider's own policy applies there.

## Stored

%NAME% has no accounts and no payments. The only thing we store is routing info, when you use the relay.

| What | Why | Where |
|---|---|---|
| Bridge id, current tunnel URL, hash of the registration secret, relay key, last registration time (deleted after 60 days without a registration) | so your phone can find your PC (only with the relay) | relay |
| With glasses notifications: a hash of the Even app's recipient id, the bridge ids of your PCs, the time (deleted after 60 days without use) | so your glasses only get news from your own PCs | relay |

The title and one-line summary of a notification pass through the relay to the Even app and your glasses, and so does the Widget's limit line (percentage left, window, reset time, the PC's name). The relay does not store them.

A PC connected to a hub sends the hub what is left of its AI accounts every 5 minutes over SSH (percentages, windows, reset times). No account name or email; the hub (your own PC) keeps only the last one per PC. Switch it off in the phone's **Settings › This PC › Send limits**, and the hub deletes that PC's limits and keeps no more.

The relay does not log the content of requests passing through (logs and observability off). Turn it off with `scinco setup --no-relay`.

## Tracking

The homepage and these docs have no analytics, ads, trackers or third-party fonts, and set no cookies.

## Contact

%CONTACT%
