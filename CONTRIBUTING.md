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
- `cli/`, `install.sh`, `templates/` — setup and the bots' rules.

Run the bridge against a fake backend without Orca: `cd bridge && BRIDGE_TOKEN=dev npm run demo`.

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
