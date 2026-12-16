// Brand kit tokens (brand/tokens.json) → the CSS both sites use: subset @font-face rules (fonts in /fonts, see tools/subset-fonts.sh)
// and short variables per theme (light by default, dark by prefers-color-scheme or data-theme="dark").
export const FONTS = [
  // [family, weight, file in /fonts]
  ['Pretendard', 400, 'Pretendard-Regular.woff2'],
  ['Pretendard', 600, 'Pretendard-SemiBold.woff2'],
  ['Pretendard', 700, 'Pretendard-Bold.woff2'],
  ['Pretendard JP', 400, 'PretendardJP-Regular.woff2'],
  ['Pretendard JP', 700, 'PretendardJP-Bold.woff2'],
  ['JetBrains Mono', 400, 'JetBrainsMono-Regular.woff2'],
]

/** `font` gives the address of a font file, with its hash (asset-urls.mjs). */
export function brandCss(b, fontUrl) {
  const { color: c, theme, font, radius, shadow } = b.tokens
  const vars = (th, dark) => `
  --bg: ${th.bg}; --surface: ${th.surface}; --surface-2: ${th.surfaceAlt}; --border: ${th.border};
  --text: ${th.text}; --muted: ${th.muted}; --accent: ${th.accent}; --accent-ink: ${c.ink}; --link: ${th.link};
  --brand: ${th.brand}; --hero: ${dark ? th.surfaceAlt : c.mint}; --line: ${dark ? th.border : '#E8DFD3'};
  --shadow: ${dark ? shadow.pixelDark : shadow.pixel};`
  return `/* Generated from the brand kit (brand/tokens.json) by site/theme/brand-css.mjs. Do not edit. */
${FONTS.map(([f, w, file]) => `@font-face { font-family: '${f}'; src: url('${fontUrl(`/fonts/${file}`)}') format('woff2'); font-weight: ${w}; font-style: normal; font-display: swap; }`).join('\n')}
:root {
  --ink: ${c.ink}; --peach: ${c.peach}; --cream: ${c.cream}; --tail: ${c.tail}; --tail-deep: ${c.tailDeep};
  --blush: ${c.blush}; --mint: ${c.mint}; --night: ${c.night}; --lilac: ${c.lilac}; --lens: #000;
  /* The owner chose Pretendard for all text (2026-12-16); Galmuri stays only inside the outlined logo. */
  --font-display: ${font.body}; --font-sans: ${font.body}; --font-mono: ${font.mono};
  --radius-sm: ${radius.sm}; --radius: ${radius.md}; --radius-lg: ${radius.lg};
  color-scheme: light dark;${vars(theme.light, false)}
}
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {${vars(theme.dark, true)}
} }
:root[data-theme="dark"] {${vars(theme.dark, true)}
}
.scinco-pixel { image-rendering: pixelated; }
`
}
