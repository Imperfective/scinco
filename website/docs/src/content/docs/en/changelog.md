---
title: Changelog
description: What changed in each Scinco version.
---

What each version changed, in short. These docs describe the newest version. %NAME% in Even Hub moves to a new version after Even's review. The full record: [history.md on GitHub](%GITHUB%/blob/main/docs/history.md)

## 1.0.8

- The phone's settings have a **Send limits** switch (Settings › This PC). You can switch the limits of a PC connected to the hub off and on, one PC at a time. Off, they are shown nowhere and not kept. [Using several PCs](/en/multi-pc/)
- The phone's **Switch PC or bot** lists the bots under their PC (PC › bot), in the same order as the settings page.
- In English, one step reads “1 step”.

## 1.0.7

- A bot or session on a PC connected to the hub shows that PC's own AI account limit in the header, and the Widget's last line counts those PCs too. Run the command you pasted on each PC when you first connected it, once more. [Using several PCs](/en/multi-pc/)

## 1.0.6

- The glasses screens read at a glance. One meaning per mark (● needs you, ○ working, ■ done), the first sentence of the answer, a line per session, three bots at a time, Read turns pages at paragraphs.
- What is left of the AI account is always at the right end of the header, and on the Widget's last line (“!” at 25% or less).

## 1.0.2 – 1.0.4

- The Widget is a board of your work: a line each with its mark, name and time, the times in a column on the right. [Notifications and Widget](/en/notifications/)
- `scinco update` and setting up again keep the settings they find. The file before a change is `bridge.env.bak`.

## 1.0.0 – 1.0.1

- Phone: a theme (default, light or black), a microphone button in the message box, switches in the settings.
- The phone settings show where you are as PC › bot › session, and group the rest under this bot and this phone.

## 0.9

- Glasses notifications and a Widget (Even app 2.5.0 or newer). Questions from Orca Items show under “Needs you”. Windows (beta).
- The phone is a messenger with your own bot: messages with a name and time, reply buttons in the chat, a bot list like a chat list. The work status is pinned above the chat.
- Free text or speech never allows a bot's command. In a session only a plain “yes” or “allow” by itself does.

## 0.8.10

- The first version published in Even Hub (December 17, 2026).

## Preview (December 2026)

The first public preview of %NAME%, grown out of Orca Glass (a personal prototype).

- **Orca integration** (supported). Claude Code, Codex, ACP agents and editors are in beta.
- Talk to a bot and get answers on your glasses; long answers page through
- Live speech-to-text, confirm before sending
- Numbered choice buttons; risky choices take two taps
- Every PC in one list: PC → bot → session (0.8.9). [Hub and direct PCs](/en/multi-pc/)
- Bot → sessions → content, direct instructions to a session
- Several bots: create, turn off, delete (7-day trash)
- Model and effort picker
- A token per device, pairing codes, lockouts, paired-device management
- Wake word “%WAKE_EN%” / “%WAKE_KO%” (off by default)
- English and Korean
- Installers for macOS, Linux and Windows (beta). [Install on Windows](/en/start/install/#windows-beta)
- `scinco add-pc` on a hub: one line to paste on another PC (macOS, Linux, Windows beta)
- `scinco update`: install the newest version
