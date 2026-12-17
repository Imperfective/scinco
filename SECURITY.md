# Security policy

Scinco gives a phone control over coding agents on your PC, so security reports matter a lot to us.

> 한국어: 보안 문제는 공개 이슈에 올리지 말고 **security@scinco.dev** 로 보내거나 GitHub 의 비공개 취약점 신고(Security 탭)를 써 주세요.

## Reporting a vulnerability

Please **do not open a public issue** for a security problem. Either:

- email **security@scinco.dev** (if you want, ask for a key to encrypt the details), or
- use GitHub's private vulnerability reporting on this repository ("Security" tab → "Report a vulnerability").

We aim to acknowledge within 3 days, to give a first assessment within 7 days, and to fix confirmed issues before
they are disclosed. We will credit you in the release notes unless you prefer not to be named. Please give us a
reasonable time (normally up to 90 days) before you publish details.

Helpful: what an attacker needs (network position, a paired device, the PC address …), what they can do, the
version (`scinco status`), and steps to reproduce. Never send us real tokens, pairing codes or PC addresses.

## Supported versions

Scinco is young; only the latest release gets security fixes.

| Version | Supported |
|---|---|
| latest release on `main` (bridge, CLI, relay) and the current Even Hub build of the app | ✓ |
| anything older | ✗ — update with the install command, then `scinco restart` |

## Threat model (summary)

What we protect: access to your bots and agents (they act with your permissions on your PC), your device tokens,
and the content of your conversations, code and voice.

- **Pairing and per-device tokens.** A phone pairs with a single-use 6-digit code (5 minutes) that can only be made
  on the PC (`scinco pair`) or by an already paired device. Each device then has its own token; the PC stores only
  SHA-256 hashes (`~/.config/scinco/devices.json`, mode 600). Any device can be revoked from the PC
  (`scinco revoke <id>`) or a paired device and is locked out at once.
- **Lockout.** 5 wrong codes lock that client out for 15 minutes; a code is burned after 20 wrong guesses in total.
  10 wrong tokens within 10 minutes also lock the client out for 15 minutes. Behind the relay the lockout counts
  per phone IP, as forwarded by the relay with its key.
- **No network master key.** The PC's master token only works on a local admin socket (mode 600), never through
  the tunnel or the relay.
- **The phone checks the PC.** Before it sends its token, the app checks the bridge id it paired with, so a wrong
  or hijacked address never receives the token.
- **The relay stores no content.** The relay (a Cloudflare Worker, code in `relay/`) only maps a bridge id to the
  PC's current tunnel URL. TLS ends at Cloudflare, so the relay has each request in memory while it passes, but it
  logs and stores none of it (Worker logs and observability are off). It stores: bridge id, current tunnel URL, a
  hash of the registration secret, the relay key, the last registration time, and for glasses notifications a hash
  of the Even app's recipient id with the bridge ids to ask. You can run without the relay
  (`scinco setup --no-relay`) or deploy your own.
- **Glasses notifications.** The queue stays on the PC; the relay forwards one title and one-line summary when the Even
  app asks. A phone is tied to a PC by a 256-bit code that only a paired device gets (the PC keeps its hash), locked to
  the first recipient id that uses it and ended when the device is revoked. The Even app authenticates its polls with
  that recipient id alone, so a captured full id can read that phone's notifications; it is never logged, stored only
  hashed, and each PC sees only a value derived from it. Texts are masked for secrets, commands shortened to the program name.
- **No telemetry.** No analytics, tracking or crash reporting anywhere.
- **Least privilege on the PC.** The installer needs no sudo; everything runs as your user. Bots ask before push,
  deploy, delete and similar, and risky choices need a second tap on the glasses — but that is a rule for the
  model, not a sandbox: protect important repositories with Orca's and your agent's permission settings too.

## In scope

- The bridge (`bridge/`): authentication, pairing codes, device tokens, rate limits, the admin socket, anything
  that lets someone without a paired device reach a bot or the PC.
- The relay (`relay/`): forwarding to the wrong PC, reading or keeping data that passes through it, taking over a bridge id,
  getting another user's notifications.
- The glasses app (`plugin/`): sending a token to a PC it was not paired with, leaking tokens or voice.
- The installers and CLI (`install.sh`, `install.ps1`, `scripts/add-pc.*`, `cli/`): file permissions, secrets in logs or output.
- The editor extension (`vscode/`): running commands or reading files without the user's confirmation.

Out of scope: what a bot or agent does with the permissions you give it (that is Orca's and the agent's own
permission model), attacks that need control of your PC or phone already, and Cloudflare's or Even Realities'
own infrastructure (report those to them).
