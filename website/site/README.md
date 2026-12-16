# scinco.dev and docs.scinco.dev

Paths below are relative to `website/`. `store/` holds the Even Hub listing (`store/LISTING.md`) and the privacy policy
and terms, which the homepage build also serves as `/privacy`, `/terms`, `/en/privacy` and `/en/terms`.

| | Source | Build | Pages project → domain |
|---|---|---|---|
| Homepage (KO `/`, EN `/en/`, JA `/ja/`, ZH `/zh/`) | `site/` | `node site/build.mjs` → `site/dist` (no dependencies, one small script) | `scinco-site` → scinco.dev |
| Docs (KO `/`, EN `/en/`) | `docs/` (Astro Starlight) | `cd docs && npm ci && npx astro build` → `docs/dist` | `scinco-docs` → docs.scinco.dev |

Stylesheets, scripts and fonts are requested as `/name?v=<hash of the file>` (`site/theme/asset-urls.mjs`), because browsers keep
fixed-name files for hours. Both builds fail when a page or stylesheet asks for one without its current hash.

## Brand

The brand kit in `brand/` (see `brand/BRAND.md`) is the source:
`brand/tokens.json` gives the name, taglines, wake phrase, colours (light and dark), fonts, radii, pixel shadow and
asset paths. `site/theme/load-brand.mjs` reads it plus `site/theme/brand.json` (site-only values: URLs, contact
addresses), and both sites use that: the homepage through `build.mjs`, the docs through `astro.config.mjs`
(generated `brand.css`, copied logos, icons, OG image, glasses screens, and a remark plugin that replaces `%WAKE%`,
`%NAME%`, `%TAGLINE%`, `%SECURITY%`, `%GITHUB%`, `%INSTALL_URL%`, `%INSTALL_PS1_URL%`, `%CONTACT%` in the Markdown).

To update the brand, replace `brand/` with the new kit and deploy. If the copy changed, also run
`site/tools/subset-fonts.sh`, which writes subset WOFF2 fonts (~13–54 KB each instead of ~780 KB) into `site/public/fonts`.

Light theme by default, dark with the system setting (docs: Starlight's theme switch). The pixel art is rendered with
`image-rendering: pixelated` at whole multiples of 16 px.

## Glasses screens

The screens are the kit's re-shot app screens (`brand/promo/raw/promo-*.png`, 576x288, green on transparent, with the
app named 신코), shown over a black lens. They are the Korean UI on the English pages too.

## Deploy

From an up-to-date `main` checkout:

```sh
website/deploy-pages.sh --dry-run --production site   # build only, no Cloudflare calls
website/deploy-pages.sh                               # preview: https://preview.scinco-site.pages.dev, …scinco-docs…
website/deploy-pages.sh --production                  # build and deploy both (or: site | docs)
```

`--production` also serves this repository's `install.sh`, `install.ps1`, `scripts/add-pc.sh` and `scripts/add-pc.ps1` at
`https://scinco.dev/<name>`, so deploy the site again after changing one of them
(`curl -fsSL https://scinco.dev/install.ps1 | diff - install.ps1`).

Needs `CLOUDFLARE_API_TOKEN` in `~/.config/scinco/cloudflare.env` (mode 600; Pages edit + Workers edit and the site's
zone). The script looks up the account id with the token, creates the projects on the first run, uploads with
`wrangler pages deploy`, and attaches the custom domain if missing. Tokens and ids are never in the repository.
`_headers` in each `public/` sets CSP and security headers.
