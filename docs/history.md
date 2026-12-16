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
