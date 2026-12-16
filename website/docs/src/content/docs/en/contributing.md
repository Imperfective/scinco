---
title: Contributing
description: How to report bugs, suggest ideas and contribute code.
---

%NAME% is open source; the code is on %GITHUB%. It is MIT licensed (the repository's `LICENSE`).

## Bugs and ideas

- Open a **GitHub issue**. For bugs, say what you did, what you expected, what happened, plus your OS and the output of `scinco status`.
- Skim logs before you attach them. Tokens are never logged, but paths or repository names may be.
- **Never report security problems as issues.** See [Security model › Reporting a vulnerability](/en/security/#reporting-a-vulnerability).

## Code

1. Discuss big changes in an issue first.
2. Fork the repository and create a branch.
3. Tests: `cd bridge && npm i && npm test`, `cd plugin && npm i && npm test`.
4. Keep changes small; one-line commit subjects that say what and why.
5. In the pull request, say how you checked it. If a glasses screen changes, attach a simulator screenshot.

Rules: no secrets (tokens, keys) or personal data in code, tests or logs. New integrations are accepted after checking that tool's API and terms.

## Proposing an integration

Want a tool that is not in [Integrations](/en/integrations/)? Open an issue, and say how the tool exposes agent status, approvals and commands (API, CLI, extension); that speeds things up.

## Docs

Found a typo or something missing in these docs? Tell us in a GitHub issue.
