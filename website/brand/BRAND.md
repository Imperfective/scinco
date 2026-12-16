# Scinco brand

**Scinco (신코)**: talk to the AI agent bots on your own PC from Even Realities G2 glasses, and code, review and deploy
hands-free. It is free and open source. The domain is scinco.dev.

- Tagline: **Your IDE. Beyond the screen.** / **내 IDE, 화면 너머로.**
- Wake phrase: **헤이 신코** / Hey Scinco. Always write it as one string, because the pronunciation isn't final.
- No pricing anywhere.

## The character

신코 is a chibi skink drawn as a 16×16 pixel sprite. It has a big round head, a peach body with a cream belly,
tiny legs and a little blue tail that curls up.

- Use the sprite as drawn. Don't redraw, rotate, stretch, outline or add effects to it.
- Scale only by whole numbers: 16, 32, 48, 64, 128, 256 px and so on.
- On the web, use `image-rendering: pixelated` (the `.scinco-pixel` class in `tokens.css`).
- At 32 px and below use `logo/scinco-mark-small.svg`, the simplified cut without the eye shine and blush.
- Give the mark at least 2 sprite cells of clear space (2/16 of its width) on every side.

## Logo files (`logo/`)

| File | Use |
|---|---|
| `scinco-mark.svg`, `-16…-1024.png` | the sprite alone (app, avatar, favicon source) |
| `scinco-lockup.svg` / `-on-dark.svg` | sprite + **SCINCO** wordmark, the main logo |
| `scinco-lockup-ko.svg` / `-on-dark.svg` | sprite + **신코**, for Korean-first places |
| `scinco-stacked.svg` / `-on-dark.svg` | sprite over the wordmark, for square spaces |
| `scinco-wordmark*.svg` | wordmark only, as outlined paths |

In the horizontal lockups the gap between 신코 and the wordmark is **6 sprite cells** (6/16 of the mark height, so 12 px at a 32 px header). In tokens this is `lockup.gapCells`, `--lockup-gap-ratio` and `--lockup-gap-32`. The glasses lockup keeps a 2-cell gap to fit the 288 px image budget.

The wordmark is Galmuri11 Bold, outlined so that one font pixel equals one sprite cell. Don't retype it.

Colour rules:
- On light backgrounds (Paper, Mint, white), use the ink wordmark.
- On Night or other dark backgrounds, use the `-on-dark` files (cream wordmark).
- Never put the logo on busy photos.

## Icons

| Path | What |
|---|---|
| `icon/evenhub-fg-*.png`, `evenhub-bg-*.png` (+ SVG) | Even Hub store icon |
| `icon/evenhub-preview-*.png` | how the two Even Hub layers look stacked |
| `web/` | colour icons on Mint: `favicon.svg`, `favicon-16/32/48.png`, `apple-touch-icon.png`, `icon-192/512.png`, `icon-maskable-512.png`, plus `og-image.png` (1200×630) |

**Even Hub store icon (Create project form): `icon/evenhub-store-24.png`.** It is 24×24, true 1-bit, lit = white.
`-inverted.png` is the same with lit = black, and `-preview-10x.png` is a 240 px preview. It is hand-drawn on a
12×12 grid and doubled, so every lit pixel is part of a 2×2 block, as the portal's validator requires. It fills the
canvas edge to edge, and the eyes are cut out. `tools/build-evenhub-24.mjs` draws it and checks those rules.

The Even Hub layers follow the store rules: both layers are greyscale only and non-empty. The foreground is the
sprite in greys and the background is a dark grey gradient. They come at 1024/512/256/128/64/32 px. The docs give
no pixel size, so use the size the developer portal asks for.

## On the glasses (`glasses/`)

The G2 shows green only, at 576×288. Images there can be at most 288×144.

- Use the **filled sprite with the face cut out**. The body is solid green, the eyes and smile are black holes,
  the eye shine is a green pixel, and the tail is half-level green (`scinco-glasses-*.png`, 32 to 144 px).
- `scinco-glasses-32.png` uses the simplified cut.
- The outline-only version (`scinco-glasses-outline*`) was tested and reads worse, so keep it as a fallback only.
- `scinco-glasses-lockup-248x64.png` is the splash logo.
- `screen-splash.png` and `screen-home.png` are mockups, quantized to the display's green levels.

## Colour

| Name | Hex | Use |
|---|---|---|
| Peach | `#FFB27E` | 신코's body, brand colour |
| Cream | `#FFF0E0` | belly, text on dark |
| Tail Blue | `#3EC5FF` | the tail, accents and buttons (fill, not text, on light backgrounds) |
| Tail Deep | `#0870A8` | links and accent text on light backgrounds (≥ 4.5:1 on Paper) |
| Ink | `#2B2540` | outline, text, borders |
| Blush | `#FF7FA8` | cheeks, small highlights |
| Mint | `#CFF3EC` | brand background, icon tiles |
| Paper | `#FFFBF5` | light page background |
| Night | `#1C1830` | dark background |
| Lilac | `#A9A3C4` | muted text on dark |
| Muted | `#5E5A73` | muted text on light |
| G2 Green | `#39FF5C` | glasses assets only; not a UI colour |

## Type

| Font | Role |
|---|---|
| Galmuri11 (Bold) | logo, headings, numbers |
| Galmuri14 | Korean pixel text when Galmuri11 is too dense |
| Pretendard | body text and UI, Korean and Latin |
| JetBrains Mono | code |

All four are SIL OFL 1.1, with licenses in `fonts/`. Galmuri reads best at multiples of 12 px. Use Pretendard for
anything longer than a short heading.

## Voice

Friendly and short, developer-credible. Write Korean first and English second.

- Say what 신코 does ("테스트 돌리고 결과를 띄워요"), not what it is.
- No hype, no prices, no "AI-powered".

## For the site (`tokens.css`, `tokens.json`)

`tokens.css` defines:
- the `@font-face` rules (paths relative to `brand/`)
- the raw colours as `--scinco-*`
- semantic colours as `--color-*` for light and dark (`prefers-color-scheme`, or `data-theme="dark"|"light"` on `<html>`)
- `--font-display`, `--font-body`, `--font-mono`
- radii and a pixel drop shadow

`tokens.json` has the same values, plus the taglines, the wake phrase and the asset paths.

## Promo images (`promo/`)

There are 7 images at 1920×1080. They are the app's own glasses screens with the app renamed (신코 / Scinco),
framed in the brand.

`promo/raw/` are captures from the Even Hub simulator. `tools/build-kit.mjs` builds everything here: logos, icons, glasses assets, promo images, tokens
and `previews/`.

Setup: run `tools/fetch-fonts.sh` once first.
