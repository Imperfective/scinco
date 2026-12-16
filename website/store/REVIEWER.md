# Reviewing Scinco without a PC of your own

Scinco shows the AI coding agents on the user's own PC, so it needs a PC running our open-source bridge. For the review
we run a **demo PC**. Its bots, sessions and answers are made up: no AI, no shell, no files and no real project behind
it, so you can press everything. Its address and code are in the reviewer note of the submission.

## Connect (one minute)

1. Open Scinco in the Even app on the phone, with the G2 connected.
2. Enter the **PC address** and the **6-digit code** from the reviewer note, then connect. Unlike a real PC's code, which
   is single-use and lasts 5 minutes, this one works as often as you need until the date in the note.
3. The glasses show the bot screen of "Demo PC". You can lock the phone now.

## What to try

Swipe up and down to move, tap to select, double-tap to go back, hold to speak.

| Do this | You should see |
|---|---|
| Hold, say "Fix the payment retries", tap **Done speaking**, then send | Your words as text, then the demo story starts |
| Answer "How many times should a failed payment be retried?" | Numbered buttons; a tap answers, then progress [1/4] to [4/4] |
| Answer "Push to main?" with **push** | It asks for a second tap, because a push is a risky choice |
| Say "Give me a long answer", then open **1 Read** | A long text that scrolls |
| **5 All sessions** → "Login bug" | One session's progress; hold to give it an instruction |
| **6 Settings** | Model and effort, turn the bot off |
| Double-tap from the bot screen: bots, then PCs | Three PCs: one that asks, one that works, one that is off |
| Double-tap on the PC list | The system's exit dialog |

The demo always plays the same story, whatever you say. It starts fresh once a day, and other reviewers may share it.

## Good to know

- **Microphone:** used only while you speak. The audio goes to the demo PC, is turned into text there and is not kept.
  The wake word is off by default.
- **Network:** the app talks to `relay.scinco.dev`, which forwards to the demo PC.
- **No account, no payment, no API key.**
- **Without a paired PC** the app shows how to install the bridge and pair. That is the expected first screen.
- **Your own PC instead:** on a Mac or Linux PC with [Orca](https://orca.dev), run
  `curl -fsSL https://scinco.dev/install.sh | sh`, then `scinco pair`. On Windows (beta): `irm https://scinco.dev/install.ps1 | iex` in PowerShell.
- Trouble or a question: hello@scinco.dev

## For the maintainer: the demo PC

`deploy/demo/demo.sh start [days]` runs it (default 14 days, at most 60; run it again to extend), `note` prints the
address, code and end date for the portal, `stop` ends it, `remove` deletes it.

Why this option: a real PC would expose someone's Orca, and a demo inside the app would not show pairing, the relay or
voice. The demo is the normal bridge with `BRIDGE_ADAPTER=demo` (`bridge/src/demo.ts`):

- There is no Orca, agent, folder picker, editor link or Continuity in this mode. Words are only echoed from memory.
- Two containers on their own network: no host folder except the speech model (read-only), no published port, no
  capabilities, a read-only file system, limits on memory, CPU and processes.
- The fixed code works only in this mode, is kept outside the repository, and wrong codes still lock an address out.
- The process stops serving at the end date, also after a restart.
