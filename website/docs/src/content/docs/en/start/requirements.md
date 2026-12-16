---
title: Requirements
description: The glasses, phone, PC and AI account you need for Scinco.
sidebar:
  order: 1
---

## Glasses and phone

- **Even Realities G2** glasses
- The **Even app** on your phone (iPhone or Android). You install %NAME% from **Even Hub** in the Even app.

## PC

| OS | Status |
|---|---|
| macOS | Supported |
| Linux | Supported (systemd user services) |
| Windows | Beta ([what is tested](/en/start/install/#windows-beta)) |

- **[Orca](https://orca.dev)** installed and signed in. %NAME%’s bots run in Orca; for other tools see [Integrations](/en/integrations/).
- Claude Code in Orca signed in with **your own Claude account (subscription)**. Your agents run on your AI usage.
- **Node.js 22.18+** (Orca's bundled Node is used if you have none)
- Voice input: **python3** with venv; on Windows, **Python 3** from [python.org](https://python.org). The speech model downloads on first use (about 500 MB).
- The PC must be on and online. No router ports to open (Scinco uses a Cloudflare tunnel).

## Free

%NAME% is free. Your agents run on your own AI account; usage counts against that account.

Next: [Install the bridge](/en/start/install/)
