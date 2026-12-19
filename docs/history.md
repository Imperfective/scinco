# History

Scinco started in December 2026 as a private prototype for one person's Even Realities G2 glasses
("Orca Glass", versions 0.1 to 0.7.4). Every feature of that prototype — the bot list and bot screen, several bots,
session groups, voice input with its speech-to-text filters, device pairing and lockouts — is part of Scinco.

From **0.8.0** this repository is the only codebase: one product, Scinco, developed in the open. The prototype's
repository is kept as a private archive and receives no more changes; its builds (a different Even Hub package)
are discontinued. Version numbers continue from it: 0.7.4 → 0.8.0.

**0.8.1**: Continuity: bots and sessions are kept in the user's own encrypted GitHub repository
(`scinco memory connect`, `scinco restore`), and the glasses and phone keep the saved history readable with
the PC off. Design: [design/continuity.md](design/continuity.md).

**0.8.10**: the first version in the Even Hub store (2026-12-17).

**0.9.0**: glasses notifications and a Widget (Even app 2.5.0 or newer), questions from Orca Items under "Needs you", what is left
of the AI account's limit in the header, the names of buttons out of view, stricter automatic approvals, and Windows (beta).
The phone app has a chat view next to the picture of the glasses, and the wake word ("Hey Scinco") can be turned on and
recorded on the glasses. Free text or speech no longer allows a bot's command: it is denied and the words are
passed on. In a session, only a plain "yes" or "allow" by itself does.

**0.9.1**: the phone app looks and reads like a messenger with your own bot: message rows with a name and time, questions
with reply buttons in the chat, a bot list like a chat list, and the Pretendard typeface. The glasses screens are unchanged.

**0.9.2**: on the phone, the bot's work status is a notice pinned above the chat: one line folded, a list unfolded, and it can
be closed and turned back on.

**0.9.6**: on the glasses, a bot screen without "Read" numbers its buttons from 1 (1 Needs you … 5 Settings) instead of
starting at 2. 0.9.3 to 0.9.5 were test builds in the Even Hub Beta channel only and are not in this repository.

**1.0.0**: the phone app has a theme choice (follow the phone, light, or black), a microphone button in the message box that
starts voice input the way "Hey Scinco" does (enabled once the wake word is on and recorded), and switches instead of
checkboxes in the settings. The black theme uses quiet graphite badges and buttons.

**1.0.1**: the phone settings show where you are as PC › bot › session, and group the rest by what it belongs to (this bot,
this phone).

**1.0.2**: the Widget on the glasses shows more of each text. Opened, it has eight lines in one flow, so a whole question
can be read; the card has seven. Questions come first, and a text that still does not fit ends in "…" on a character.
The relay measures the lines; apps up to 1.0.1 get the text as before.

**1.0.3**: the Widget on the glasses is a board of the works: one line each with its mark, name and time ("12 min" while
working, "3 min ago" for a question or a finished work), questions first, and a last line that counts what does not fit.
Opened, the same board has each work's latest words under its name, cut at the end of a sentence. `scinco update` and
setting up again keep the settings they find (Continuity, the bot's name, the language); the file before a change is
kept as `bridge.env.bak`.

**1.0.4**: on the Widget's board the mark, the name and the time each have their own column, so the times start on one
line down the right side. 1.0.3 lined them up with spaces, which the glasses draw at another width. Apps 1.0.2 and 1.0.3
show the time right after the name instead.

**1.0.5**: a test build for the icon in the glasses menu, which shows a generic icon although the store listing has
Scinco's. The package carries the 24×24 icon as the Widget's status icon and as `icon.png` at its root (mirrored in this
build, to tell which one the menu uses).

**1.0.6**: the glasses screens are easier to read at a glance. One mark has one meaning everywhere (● needs you, ○ working,
■ done); the bot screen shows the first sentence of the answer and one line per session; the bot list shows three bots;
Read turns pages that end at paragraphs; a question comes first on its screen; approvals use the same button column and
plain verbs. What is left of the AI account's limit is always at the right end of the header, and on the last line of the
Widget's board ("!" at 25% or less). The mirrored `icon.png` of the 1.0.5 test is gone: the glasses menu shows the same
generic icon for every Even Hub app.

**1.0.7**: a bot or session on a PC the hub reaches shows that PC's own AI account limit at the right end of the header,
and the last line of the Widget's board counts those PCs too: the lowest of the accounts in use, with the PC named in the
opened view when it is not the hub's. An account counts as in use when any Orca agent of its provider on that PC is
working or changed in the last 5 hours. Orca does not let one PC read another's accounts, so the PC sends the numbers
itself: `add-pc` installs a job that sends what is left and when it resets (no email or account name) to the hub every 5
minutes, with a key that can do nothing else. Run `add-pc` again on each PC to get it (`--limits-only` for a PC paired by
hand in Orca); `--remove` takes it away. Apps up to 1.0.6 get the Widget's line as before.

**1.0.8**: the phone's settings have a switch for the limits of a PC connected to the hub (설정 → 이 PC 의 설정 → 한도
보내기). Off, that PC's limit is shown nowhere and the hub keeps nothing it sends; on, it is back within 5 minutes. A PC
whose `add-pc` was run again also stops sending while it is off and only asks whether it is on again; a PC still on the
1.0.7 job keeps sending and the settings say so. The phone's PC·봇 바꾸기 lists the bots under their PC (PC › 봇), like
the settings page, and a bot of another PC opens with one tap. In English, one step reads "1 step".
