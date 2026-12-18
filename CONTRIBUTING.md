# Contributing

Thanks for helping! Scinco is free and open source. Issues, ideas and pull requests are welcome, in Korean or English.
Please follow our [code of conduct](CODE_OF_CONDUCT.md).

## Before you start

- **Bugs**: open an issue with what you did, what you expected, what happened, and `scinco status` / `scinco logs`
  output (remove anything private: PC address, codes, tokens are never needed).
- **Security problems**: never in a public issue: email security@scinco.dev or use private reporting, see [SECURITY.md](SECURITY.md).
- **Bigger changes** (a new integration, a new screen): open an issue first so we can agree on the shape.

## Development

```sh
cd bridge && npm i && npm test          # bridge (Node 22.18+, TypeScript run directly)
cd plugin && npm i && npm test          # glasses app; npm run dev for a browser preview
node relay/test.mjs                     # relay
```

- `bridge/` — the PC side: talks to Orca, the HTTP API the app uses, pairing and devices.
- `plugin/` — the Even Hub app (glasses + phone page). `scripts/pack.sh` builds the `.ehpk`.
- `relay/` — the Cloudflare Worker that gives a PC a fixed address.
- `cli/`, `install.sh`, `install.ps1`, `templates/` — setup and the bots' rules. `scripts/add-pc.sh` / `.ps1` connect a PC to a hub.

The bridge tests also run on Windows (Node 22.18+; Git for Windows gives the `sh` the fake hub needs). Rules that keep it
working there: start programs through `bridge/src/platform.ts` (npm's `.cmd` files are not programs), replace files with its
`replaceFile`, compare paths with `samePath`, and keep the `.ps1` files plain ASCII (Windows PowerShell 5.1).

Run the bridge against a fake backend without Orca: `cd bridge && BRIDGE_TOKEN=dev npm run demo`.

More tools in `scripts/`:

- `scripts/pack.sh [out.ehpk]` — build the Even Hub package from `edition.json` (name, package id, network whitelist).
  Bump `version` (x.y.z) in `plugin/app.json`, `plugin/package.json` and `bridge/package.json` together for every build: the Even app offers an update only for a higher version of the same package id, and `pack.sh` refuses a version that is not above the last `v*` tag.
- `scripts/evenhub-icon.mjs` — the app icon (the Scinco mascot) as the 24x24 PNG Even Hub accepts: `images/evenhub/scinco-icon-24.png`, `#F4F4F4` on transparent, 2x2 blocks. That one is part of the listing, not the `.ehpk`: set it once with `npx evenhub update --icon images/evenhub/scinco-icon-24.png` or in the portal (Edit listing → icon). The same script writes the Widget's status icon that goes into the package, `plugin/public/widget/icon.png` (`"icon"` in `widget/manifest.json`); rerun it after changing the drawing, the tests compare the files with its output. The glasses menu icon comes from neither: 1.0.5 carried this Widget icon and a root `icon.png`, the listing already had the mascot, and the Scinco entry in the glasses menu (Even app 2.5) still showed the four-squares placeholder.
- `scripts/fetch-sim-deps.sh` once, then `scripts/sim.sh <app-url>` — a headless Even Hub simulator without sudo
  (automation API on `127.0.0.1:${SIM_PORT:-9898}`; give each parallel run its own `SIM_PORT` / `SIM_DISPLAY`).
- `scripts/fake-orca.mjs` — a stand-in `orca` CLI for installer and adapter tests without Orca.
- `scripts/i18n-wrap.py` — wraps new Korean UI strings in `tr()`; add the English entry in `plugin/src/i18n.ts`.
- `scripts/wake-eval.sh` — wake-word matcher evaluation.
- `scripts/scan.sh` — secret and private-data scan. Turn it on as a pre-push hook once per clone:
  `git config core.hooksPath .githooks`. Put your own private strings (your domain, server IP, home path, name)
  one regex per line in `~/.config/scinco/private-patterns.txt` — outside the repo — and the hook checks them too.

Design notes: `docs/orca-adapter.md` (which Orca commands the bridge uses), `docs/integrations-design.md`
(Claude Code, Codex, ACP agents, editors).

## Configuration, not code

Everything about one particular setup lives in the bridge's `bridge.env` (written by `scinco setup`), never in
the repository: the default bot's name and folder (`BOT_NAME`, `ORCA_TARGET`), bot folders (`ORCA_BOTS_DIR`),
names for other coordinators (`GLASS_COORDINATOR_NAMES`), your own public URL or reverse proxy (`BRIDGE_PUBLIC_URL`,
`BRIDGE_SOCKET`), download folder, speech model. A pull request must not add anyone's domain, IP, path or name.
`'Orca Glass'` in UI source strings is the historical placeholder for the app name; it is replaced at build time
by `appName` from `edition.json`.

## Pull requests

- Keep them focused; add or update tests for behaviour changes.
- `npm test` in `bridge/` and `plugin/` must pass.
- Glasses screens are 576x288 with a firmware font: check text fits in both Korean and English.
- Never commit tokens, PC addresses, personal paths or logs.

## License of contributions

By contributing you agree that your contribution is licensed under the repository's license ([LICENSE](LICENSE)),
and you confirm you have the right to submit it (your own work, or code under a compatible license that you name in
the pull request). Please sign off your commits (`git commit -s`, [Developer Certificate of Origin](https://developercertificate.org)).

The names "Scinco" and the 신코 mascot are not part of the code license; forks should use their own name and logo.
