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

%NAME% has no accounts and no payments. The only thing stored is routing info, when you use the relay.

| What | Why | Where |
|---|---|---|
| Bridge id, current tunnel URL, hash of the registration secret, relay key, last registration time (deleted after 60 days without a registration) | so your phone can find your PC (only with the relay) | relay |

The relay does not log the content of requests passing through (logs and observability off). Turn it off with `scinco setup --no-relay`.

## Tracking

The homepage and these docs have no analytics, ads, trackers or third-party fonts, and set no cookies.

## Contact

%CONTACT%
