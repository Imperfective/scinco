# Security policy

Scinco gives a phone control over coding agents on your PC, so security reports matter a lot to us.

## Reporting a vulnerability

Please **do not open a public issue** for a security problem. Use GitHub's private vulnerability reporting
("Security" tab → "Report a vulnerability") on this repository. We aim to answer within 7 days and to fix
confirmed issues before they are disclosed.

Helpful: what an attacker needs (network position, a paired device, the PC address …), what they can do, and steps to reproduce.

## What we consider in scope

- The bridge (`bridge/`): authentication, pairing codes, device tokens, rate limits, the admin socket, anything
  that lets someone without a paired device reach a bot or the PC.
- The relay (`relay/`): forwarding to the wrong PC, reading or keeping data that passes through it, taking over a bridge id.
- The glasses app (`plugin/`): sending a token to a PC it was not paired with, leaking tokens or voice.
- The installer and CLI (`install.sh`, `cli/`): file permissions, secrets in logs or output.

Out of scope: what a bot does with the permissions you give it in Orca (that is Orca's and your agent's
permission model), and attacks that need control of your PC or phone already.

## How it is built (short)

- Every phone pairs with a single-use 6-digit code (5 minutes) made on the PC (`scinco pair`) or by a paired device.
  Wrong codes and wrong tokens are rate-limited per client IP and lock it out for 15 minutes.
- Each device has its own token; the PC stores only SHA-256 hashes (`~/.config/scinco/devices.json`, 600).
  Devices can be revoked from the PC or a paired device and are locked out at once.
- The PC's master token only works on a local admin socket (600), never over the network.
- The phone checks the PC's bridge id before it sends its token.
- No analytics, no telemetry. The relay keeps no request logs.

See the README's "Security model" for details.
