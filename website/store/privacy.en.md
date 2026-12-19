# Scinco privacy policy

Effective 2026-12-19

Scinco (the app `dev.scinco.glasses`, the PC bridge and the relay) lets you **use the AI coding agents on your own PC
from your glasses.** The people who make Scinco ("we") do not collect or store your conversations, code or voice.

## 1. What we do not collect

- There are no accounts. We do not ask for your name, email or phone number.
- No analytics, tracking, advertising or crash reporting.
- Prompts (what you say or type), replies, code and voice are **never stored by us.** If you use
  the relay they pass through it, in memory only, while being forwarded (see 2).

## 2. Where data goes

- **Your PC**: the app talks only to the Scinco bridge on the PC you paired. Conversations and the device list are
  stored on that PC (tokens as hashes only), and so are recent notifications until they expire (at most 12 hours).
- **Your AI accounts**: the bots and agents on your PC (Orca, Claude Code, Codex, …) use those services **with your
  own accounts**, under each provider's own privacy policy.
- **The relay (relay.scinco.dev, a Cloudflare Worker)** gives your PC a fixed address; phone ⇄ PC requests pass
  through it. They (including voice, prompts, replies and the device token) are in memory only while forwarded and are **neither logged nor stored**: the relay stores no
  prompts and no replies. Per PC it stores only: bridge id, current tunnel URL, a hash of the registration secret,
  the relay key, the last registration time; the record expires when the PC has not registered for 60 days. Against abuse it counts requests per IP address in one-minute counters
  only (Cloudflare rate limiting), and for brute-force lockout it forwards the phone's IP address to your PC, which
  keeps it in memory for the lockout period (at most 15 minutes) and writes it to the PC's own local log for pairing
  and device events (on your PC only). You can run without the relay
  (`scinco setup --no-relay`) or host your own.
- **Glasses notifications and the Widget (Even app 2.5.0+)**: the Even app asks the relay for news, and the relay asks
  your PC. The session title and a one-line summary then pass through the relay to the Even app and your glasses, and
  for the Widget also what is left of your AI account's limit (a percentage, the window's length, the reset time, and for
  a model's own limit the model's name) with the name of the PC it is on; the relay neither logs nor stores them. To know which PCs to ask, the relay stores a hash of the recipient id the Even app
  sends, the bridge ids of your PCs and the time, for 60 days after the last use. Your PC gets a different id derived from
  it. How the Even app handles what it shows is covered by Even Realities' privacy policy. You can turn notifications off in the Even app or per kind in Scinco's settings.
- **Limits of a PC connected to a hub (if you use several PCs)**: a PC you connected to a hub (one of your own PCs)
  with the one-line command sends the hub what is left of its AI accounts every 5 minutes, over SSH: per AI service,
  when it was read, and each window's percentage, length and reset time. No account name, email or id, and nothing goes
  through us or the relay. The hub keeps only the last one it received from each PC and can put it on the Widget's limit
  line with that PC's name (which passes through the relay as above). You can switch this off for each PC in the phone's
  Settings → This PC → Send limits. Off, the hub deletes what it has from that PC and keeps nothing that arrives after;
  the PC stops sending at its next check. A PC connected with 1.0.7 keeps sending until the command first used to
  connect it is run again on that PC, but the hub drops what it sends without keeping it.
- **Cloudflare** runs the relay and tunnels and may process connection data to operate its network (see Cloudflare's privacy policy).
- **Continuity (only if you turn it on)**: carrying bots and sessions over to a new PC stores that data **in a
  private repository in your own GitHub account.** We have no access to it. By default it is encrypted on your PC first;
  tool output is left out, and tokens and keys are searched for and masked before upload.
- **Downloads**: during setup your PC downloads from GitHub (the app, cloudflared) and PyPI, and the speech model
  from Hugging Face. Those services see ordinary connection data such as your IP address.

## 3. Permissions

- **Network**: connects only to your own PC (through the relay or a Cloudflare tunnel address); the app cannot reach other addresses.
- **G2 microphone**: only what you say while holding (or, with the wake word on, after "Hey Scinco") is sent to
  **your PC** for speech-to-text, and deleted there once converted. The wake word is off by default, detected on the phone only; your enrolled voice is
  stored on the phone as features (MFCC), never as audio.

**4. Stored on the phone**: the PC address, this device's token, the notification codes of your PCs, language and display settings, (if on) the
wake-word features, and (if Continuity is on) a copy of past conversations, at most 2 MB, readable while the PC is
off. Removing the app removes them.

**5. Your choices**: all data is on your devices and accounts, so you can see and delete it yourself: disconnect a
device with `scinco revoke <id>`, remove the bridge and its settings with `scinco uninstall --purge` (bot folders and
Orca's conversations stay; delete them yourself), remove the app. To remove your
PC's record from the relay, send us its bridge id.

**6. Children**: Scinco is not directed at children under 14.

**7. Changes and contact**: changes are posted here and in the repository with a date. Contact: hello@scinco.dev
