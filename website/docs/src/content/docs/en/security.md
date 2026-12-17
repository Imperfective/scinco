---
title: Security model
description: Tokens, pairing codes, lockouts, and where your data goes.
---

%NAME%'s rule: **agents, code and conversations stay on your PC and your AI account.** The goal is that nobody else can use the AI on your PC.

```
[G2 glasses] ⇄ BLE ⇄ [phone: Scinco in the Even app] ⇄ HTTPS ⇄ (relay) ⇄ Cloudflare tunnel ⇄ [your PC: bridge] ⇄ agent tool ⇄ your AI account
```

## Tokens

- Every phone (or browser) gets **its own token** when it pairs. Your PC stores only its **SHA-256 hash** (`~/.config/scinco/devices.json`, mode 600).
- Tokens are never put in URLs or logs.
- **The phone checks it reached the same PC**: it checks the bridge id before sending its token, so a wrong address never receives it.

## Pairing codes

- Only made on the PC terminal (`scinco pair`) or by an already paired device.
- 6 digits, 5 minutes, single use.

## Lockouts

| What | When | Effect |
|---|---|---|
| Wrong pairing code | 5 times | that address locked out for 15 minutes |
| Wrong token | 10 times in 10 minutes | that address locked out for 15 minutes |
| Guesses at one code | 20 | the code is burned |

## Master token

Your PC's master token only works on the PC's local admin socket (`~/.config/scinco/admin.sock`, 600; on Windows a pipe with a random name made at setup), never through the tunnel.

## Managing devices

**Paired devices** in the phone/browser settings, or `scinco devices` / `scinco revoke <id>`. A revoked device is locked out at once. Revoke a lost phone right away.

## The relay

By default requests pass through the **relay** (a Cloudflare Worker), which lets your phone find your PC even when the tunnel URL changes.

- TLS ends at Cloudflare, so the relay has each request in memory while it passes, but **logs and stores none of it** (logs and observability off).
- The relay stores: bridge id, current tunnel URL, a hash of the registration secret, the relay key, last registration time. With [glasses notifications](/en/notifications/) also: a hash of the Even app's recipient id and the bridge ids of your PCs.
- Notification titles and summaries stay on your PC and pass through the relay only when the Even app asks for them. A 256-bit code that only a paired phone gets ties your glasses to your PC. Revoking the device ends it at once.
- Prefer not? `scinco setup --no-relay`: phone ⇄ Cloudflare tunnel ⇄ your PC.

## What bots may do

Bots act **with your permissions** inside your agent tool. Their rules (`CLAUDE.md`) make them ask before push, deploy, delete and similar, but rules are rules: protect important repositories with your agent tool's own permission settings too.

## Commands that run without asking

When an agent asks to run a command, the bridge allows it by itself only if the command **certainly just reads**. Everything else is asked on your glasses.

- Allowed right away: `ls`, `cat`, `head`, `tail`, `grep`, `rg`, `find`, `wc`, `pwd`, and `git status`, `diff`, `log` and `show`. `2>&1` and `2>/dev/null` are fine.
- Asked: sending output to a file (`>`), `$( )`, backticks, `&`, options that write or run something such as `find -delete`, secret files such as `.env` and keys, tests, builds and commits, and any command that cannot be read with certainty.

Set `BRIDGE_ALLOWLIST` on the bridge to a comma-separated list of command beginnings to use it instead of the default list (for example `ls,cat,git status,npm test`). `none` asks for everything. Even when listed, the shell syntax above, secret files, `rm -rf`, force push, `sudo`, and commands that run other commands (`xargs`, `env`, `bash -c` and so on) are always asked. Listing `npm test` runs your project's test code without asking.

Commands that the agent tool allows by itself never reach the bridge. Those follow that tool's own permission settings.

## Reporting a vulnerability

Do not open a GitHub issue for security problems. Email **%SECURITY%** instead.

- Say what is affected, in which version, and how to reproduce it. Leave out tokens and personal data.
- We acknowledge within 3 business days and tell you the plan for a fix.
- Please keep it private until the fix ships. We credit you in the changelog if you like.
- Do not test against other people's PCs or the shared relay, and do not run denial-of-service tests.
