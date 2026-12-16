# scinco.dev and docs.scinco.dev

Paths below are relative to `website/`. `store/` holds the Even Hub listing (`store/LISTING.md`) and the privacy policy
and terms, which the homepage build also serves as `/privacy`, `/terms`, `/en/privacy` and `/en/terms`.

| | Source | Build | Pages project → domain |
|---|---|---|---|
| Homepage (KO `/`, EN `/en/`, JA `/ja/`, ZH `/zh/`) | `site/` | `node site/build.mjs` → `site/dist` (no dependencies) | `scinco-site` → scinco.dev |
| Docs (KO `/`, EN `/en/`) | `docs/` (Astro Starlight) | `cd docs && npm ci && npx astro build` → `docs/dist` | `scinco-docs` → docs.scinco.dev |

Stylesheets, scripts, fonts and the hero's drawings are requested as `/name?v=<hash of the file>` (`site/theme/asset-urls.mjs`), because browsers keep
fixed-name files for hours. For the modules that a script loads, the build writes the hash into the script. Both builds fail when a page or stylesheet asks for one without its current hash.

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

The homepage draws them live: `site/public/live.js` is the app's own screen code (`plugin/src/screens.ts`, `i18n.ts` at
the commit `APP` names in `site/tools/live/bundle.mjs`: the released version, and what that comment says) bundled with the demo (`site/tools/live/`), and draws each page as SVG. `build.mjs` uses the same file for the pictures that are in
the HTML before, or without, JavaScript.

- `words.ts`: what the agents say, in four languages. The app itself speaks Korean and English, so on the Japanese and
  Chinese pages its buttons and the voice example are in English.
- `story.ts`: the hero's demo (a request, the question, the answer, the result) and what each gesture does. `scenes.ts`: the
  loops in the other sections. `draw.ts`: the SVG.
- After a release of the app (change `APP` to its tag first; needs the tag in the clone) or a change to the demo:
  `node site/tools/live/bundle.mjs` (needs `npm ci` in `plugin/`),
  then `node --test site/tools/live/live.test.mjs`, which fails when `live.js` is out of date. If the words changed, run
  `site/tools/subset-fonts.sh` too.

The docs use the kit's re-shot app screens (`website/screens/`, 576x288, green on transparent).

## The hero

A drawn person wears the glasses; the button (or scrolling) takes the camera into a lens, and there the visitor drives the app.

- `site/public/hero/art.js`: the drawing (the person, 신코, the glasses, the town, the view through the lens) as plain data, with two
  ways to draw it: `paint` on a canvas and `svg` as a file. `build.mjs` writes `hero/person.svg`, `city.svg` and `view.svg` from it:
  what the page shows before, or without, JavaScript. No picture here comes from anywhere else.
- `site/public/hero/hero.js`: the stage. Camera, pointer and blinking, the touchpad, keys, taps and swipes, the demonstration for
  someone who does nothing, the result and the way back. With `prefers-reduced-motion` nothing moves by itself and the button
  switches between the two pictures.
- The words are `wear` in `site/content/*.mjs`.
- `install(id)` in `build.mjs` is the install command's one component: in the hero, in the result and at the end of the page.
- `node --test site/tools/hero.test.mjs` builds the site and checks the drawing, the camera, the copy in four languages, the page
  without JavaScript and the security policy. `node --test site/tools/hero.browser.test.mjs` opens it in Chrome (skipped where there
  is none) and checks that bringing any control into view, as screen readers do, moves neither the stage nor the camera.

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
