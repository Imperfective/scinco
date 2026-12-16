#!/usr/bin/env node
// scinco.dev: a static homepage in Korean (/), English (/en/), Japanese (/ja/) and Simplified Chinese (/zh/). No dependencies and no external requests (fonts,
// analytics, CDNs); one small same-origin script (public/site.js) for the demo, tabs and reveals, and the page works
// without it. usage: node build.mjs  → dist/
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEMO, LANGS, MULTI_PC_SHIPPED, TOOLS } from './content/index.mjs'
import { checkAssetUrls, versioned } from './theme/asset-urls.mjs'
import { brandCss } from './theme/brand-css.mjs'
import { loadBrand } from './theme/load-brand.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const out = join(here, 'dist')
const brand = loadBrand()
/** The address of a built stylesheet, script or font: new exactly when the file is. */
const asset = (path) => versioned(out, path)

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const SCREEN = { w: 576, h: 288 }

/** The 신코 sprite inline (from the kit's mark), with a peach "eyelid" over the eye cells for the blink. */
function sprite(cls = '') {
  const svg = readFileSync(brand.files['/mark.svg'], 'utf8')
  const inner = svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '')
  const peach = brand.tokens.color.peach
  return `<svg class="sprite ${cls}" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true" focusable="false"><g class="sprite-body">${inner}<g class="lid"><rect x="7" y="4" width="2" height="1" fill="${peach}"/><rect x="11" y="4" width="2" height="1" fill="${peach}"/></g></g></svg>`
}

/** A title's "\n" is a line break; English lines are long, so there it applies on wide screens only. */
const title = (s, lang) => esc(s).replace('\n', lang === 'en' ? ' <br class="wide">' : '<br>')

const alternates = (path) => LANGS.map((l) => `<link rel="alternate" hreflang="${l.code}" href="${brand.urls.site}${path(l)}">`).join('\n') +
  `\n<link rel="alternate" hreflang="x-default" href="${brand.urls.site}${path(LANGS.find((l) => l.code === 'en'))}">`

function page(t) {
  const b = brand
  const docs = b.urls.docs + t.docs
  const start = docs + 'start/requirements/'
  const demo = DEMO[t.ui]
  const order = MULTI_PC_SHIPPED ? ['pcs', 'talk', 'choose'] : ['talk', 'choose', 'pcs']
  const scripts = Object.fromEntries(order.map((k) => [k, demo[k]]))
  const first = scripts[order[0]].at(-1)
  const soon = `<span class="tag-soon">${esc(t.soon)}</span>`
  // Where to paste what: one command per system, each with the start of the line that window shows.
  const commands = [
    ['posix', '$', `curl -fsSL ${b.urls.install} | sh`],
    ['powershell', 'PS>', `irm ${b.urls.installWindows} | iex`],
    ['cmd', 'C:\\>', `powershell -ExecutionPolicy Bypass -Command "irm ${b.urls.installWindows} | iex"`],
  ]
  // As built, all three are shown one below the other, each with its system's name, and need neither script nor style.
  // site.js turns them into tabs (.os-on) and picks the visitor's system.
  const install = (id) => `<div class="os" data-os-box>
      <div class="os-tabs" role="tablist" aria-label="${esc(t.os.pick)}" hidden>${commands.map(([os], i) => `<button type="button" role="tab" class="tab" id="${id}-${os}" aria-controls="${id}-${os}-panel" data-os="${os}" aria-selected="${i === 0}">${esc(t.os.tabs[i])}</button>`).join('')}</div>
      ${commands.map(([os, prompt, command], i) => `<div class="os-panel" role="tabpanel" id="${id}-${os}-panel" aria-labelledby="${id}-${os}" data-os="${os}">
        <p class="os-name">${esc(t.os.tabs[i])}</p>
        <div class="install"><code data-prompt="${esc(prompt)}" tabindex="0">${esc(command)}</code><button type="button" data-copy="${esc(command)}" data-done="${esc(t.hero.copied)}">${esc(t.hero.copy)}</button></div>
        <p class="os-where">${os === 'posix' ? '' : badge('beta') + ' '}${esc(t.os.where[i])}</p>
      </div>`).join('\n      ')}
    </div>`
  const screen = (key, alt) => `<img src="/screens/${t.ui}/${key}.png" width="${SCREEN.w}" height="${SCREEN.h}" alt="${esc(alt)}" loading="lazy" decoding="async">`
  const logo = `<img class="scinco-pixel" src="/logo-on-dark.svg" alt="${esc(b.name)}" width="132" height="32">`
  const ext = (href, label) => `<li><a href="${href}">${esc(label)}</a></li>`
  const badge = (s) => `<span class="badge badge-${s}">${esc(t.tools.badges[s])}</span>`
  const jp = t.code === 'ja'

  return `<!doctype html>
<html lang="${t.code}" class="no-js" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(t.title)}</title>
<meta name="description" content="${esc(t.description)}">${b.noindex ? '\n<meta name="robots" content="noindex">' : ''}
<meta name="theme-color" content="${b.tokens.theme.dark.bg}">
<meta name="color-scheme" content="dark">
<link rel="canonical" href="${b.urls.site}${t.path}">
${alternates((l) => l.path)}
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/favicon-32.png" sizes="32x32" type="image/png">
<link rel="icon" href="/favicon-16.png" sizes="16x16" type="image/png">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(b.name)}">
<meta property="og:title" content="${esc(t.title)}">
<meta property="og:description" content="${esc(t.description)}">
<meta property="og:url" content="${b.urls.site}${t.path}">
<meta property="og:image" content="${b.urls.site}/og-image.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:locale" content="${t.ogLocale}">
<meta name="twitter:card" content="summary_large_image">
<link rel="preload" href="${asset(`/fonts/Pretendard${jp ? 'JP' : ''}-Regular.woff2`)}" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="${asset(`/fonts/Pretendard${jp ? 'JP' : ''}-Bold.woff2`)}" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${asset('/brand.css')}">
<link rel="stylesheet" href="${asset('/site.css')}">
<script src="${asset('/site.js')}" defer></script>
</head>
<body>
<a class="skip" href="#main">${esc(t.skip)}</a>
<header class="top">
  <div class="wrap top-in">
    <a class="logo" href="${t.path}">${logo}</a>
    <nav aria-label="${esc(t.menu)}">
      <a href="#pcs">${esc(t.nav.pcs)}</a>
      <a href="#features">${esc(t.nav.features)}</a>
      <a href="#tools">${esc(t.nav.tools)}</a>
      <a href="#security">${esc(t.nav.security)}</a>
      <a href="${docs}">${esc(t.nav.docs)}</a>
    </nav>
    <div class="top-right">
      <details class="lang">
        <summary aria-label="${esc(t.language)}">${esc(t.label)}</summary>
        <ul>${LANGS.map((l) => `<li><a href="${l.path}" hreflang="${l.code}" lang="${l.code}"${l.code === t.code ? ' aria-current="page"' : ''}>${esc(l.label)}</a></li>`).join('')}</ul>
      </details>
      <a class="btn btn-small btn-primary" href="${start}">${esc(t.start)}</a>
    </div>
  </div>
</header>

<main id="main">
<section class="hero">
  <div class="wrap hero-in">
    <p class="pill rise">${esc(t.hero.pill)}</p>
    <h1 class="rise">${title(t.hero.title, t.code)}</h1>
    <p class="lead rise">${esc(t.hero.lead)}</p>
    <div class="rise" id="install">${install('top')}</div>
    <p class="hero-links rise"><a class="btn btn-primary" href="${start}">${esc(t.start)}</a><a class="btn btn-ghost" href="${docs}">${esc(t.hero.docs)}</a></p>
  </div>

  <div class="wrap stage rise">
    <ul class="pcs-col">${t.hero.pcs.map((name, i) => `<li class="pc pc-${['answer', 'working', 'working', 'done'][i]}"><i aria-hidden="true"></i><b>${esc(name)}</b><span>${esc(t.hero.states[i])}</span></li>`).join('')}</ul>
    <svg class="wires" viewBox="0 0 100 400" preserveAspectRatio="none" aria-hidden="true">${[50, 150, 250, 350].map((y, i) => `<path d="M0 ${y} H50 V200 H100"/><path class="pulse p${i}" d="M0 ${y} H50 V200 H100" pathLength="100"/>`).join('')}</svg>
    <div class="glasses">
      <div class="walker">${sprite('bob')}</div>
      <div class="g2" role="img" aria-label="${esc(t.hero.alt)}">
        <div class="g2-screen" data-demo>${frame(first)}</div>
      </div>
      <div class="tabs" role="tablist" aria-label="${esc(t.hero.alt)}">${order.map((k, i) => `<button type="button" role="tab" class="tab" data-tab="${k}" aria-selected="${i === 0}">${esc(t.hero.tabs[k])}${k === 'pcs' && !MULTI_PC_SHIPPED ? soon : ''}</button>`).join('')}</div>
    </div>
  </div>
  ${MULTI_PC_SHIPPED && !t.hero.uiNote ? '' : `<p class="wrap note">${esc([MULTI_PC_SHIPPED ? '' : t.hero.coming, t.hero.uiNote].filter(Boolean).join(' '))}</p>`}
  <script type="application/json" id="demo-data">${JSON.stringify(scripts).replace(/</g, '\\u003c')}</script>
</section>

<section id="pcs" class="paper">
  <div class="wrap">
    <div class="head reveal"><h2>${title(t.pcs.title, t.code)}</h2><p>${esc(t.pcs.lead)}</p></div>
    <ul class="three">${t.pcs.items.map(([h, body, coming], i) => `<li class="reveal"><span class="glyph g-${['path', 'lock', 'loop'][i]}" aria-hidden="true">${GLYPHS[i]}</span><h3>${esc(h)}${coming && !MULTI_PC_SHIPPED ? soon : ''}</h3><p>${esc(body)}</p></li>`).join('')}</ul>
    <p class="reveal"><a class="more" href="${docs}multi-pc/">${esc(t.pcs.more)} →</a></p>
  </div>
</section>

<section id="features">
  <div class="wrap">
    <div class="head reveal"><h2>${title(t.features.title, t.code)}</h2><p>${esc(t.features.lead)}</p></div>
    <ul class="shots">${t.features.items.map(([key, h, body, alt]) => `<li class="reveal"><div class="lens">${screen(key, alt)}</div><h3>${esc(h)}</h3><p>${esc(body)}</p></li>`).join('')}</ul>
  </div>
</section>

<section id="tools" class="band">
  <div class="wrap split">
    <div class="head reveal"><h2>${title(t.tools.title, t.code)}</h2><p>${esc(t.tools.lead)}</p></div>
    <ul class="toolgrid reveal">${TOOLS.map(([name, s]) => `<li>${esc(name)}${badge(s)}</li>`).join('')}</ul>
  </div>
</section>

<section id="how">
  <div class="wrap split">
    <div>
      <div class="head reveal"><h2>${title(t.how.title, t.code)}</h2></div>
      <ol class="steps">${t.how.steps.map(([h, body]) => `<li class="reveal"><h3>${esc(h)}</h3><p>${esc(body)}</p></li>`).join('')}</ol>
    </div>
    <div class="term reveal" aria-hidden="true"><pre><code>${commands.map(([os, prompt, command], i) => `<span data-os="${os}"${i ? ' hidden' : ''}><span class="c-p">${esc(prompt)}</span> ${esc(command)}
<span class="c-p">${esc(prompt)}</span> scinco pair</span>`).join('')}

<span class="c-dim">${esc(t.how.term[0])}</span>  abcd-efgh-jkmn
<span class="c-dim">${esc(t.how.term[1])}</span>  <b class="c-code">482 913</b> <span class="c-dim">(${esc(t.how.term[2])})</span>

<span class="c-ok">✓</span> ${esc(t.how.term[3])}<span class="caret"></span></code></pre></div>
  </div>
</section>

<section id="security" class="band">
  <div class="wrap">
    <div class="head reveal"><h2>${title(t.security.title, t.code)}</h2><p>${esc(t.security.lead)}</p></div>
    <dl class="facts">${t.security.items.map(([h, body]) => `<div class="reveal"><dt>${esc(h)}</dt><dd>${esc(body)}</dd></div>`).join('')}</dl>
    <p class="reveal links"><a class="more" href="${docsPage(t, 'security/')}">${esc(t.security.more)} →</a><a class="more" href="${b.urls.github}">GitHub →</a></p>
  </div>
</section>

<section id="faq">
  <div class="wrap split">
    <div class="head reveal"><h2>${title(t.faq.title, t.code)}</h2></div>
    <div class="faq">${t.faq.items.map(([q, a]) => `<details class="reveal"><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}</div>
  </div>
</section>

<section class="final">
  <div class="wrap">
    ${sprite('big bob')}
    <h2 class="reveal">${title(t.final.title, t.code)}</h2>
    <p class="reveal">${esc(t.final.lead)}</p>
    <div class="reveal">${install('end')}</div>
  </div>
</section>
</main>

<footer class="foot">
  <div class="wrap foot-in">
    <div class="foot-brand">${logo}</div>
    <div><h3>${esc(t.foot.product)}</h3><ul>${ext('#pcs', t.nav.pcs)}${ext('#features', t.nav.features)}${ext('#tools', t.nav.tools)}${ext('#security', t.nav.security)}</ul></div>
    <div><h3>${esc(t.foot.docs)}</h3><ul>${ext(docs + 'start/install/', t.foot.install)}${ext(docs + 'glasses/gestures/', t.foot.gestures)}${ext(docsPage(t, 'changelog/'), t.foot.changelog)}</ul></div>
    <div><h3>${esc(t.foot.community)}</h3><ul>${ext(b.urls.github, 'GitHub')}${ext(docsPage(t, 'contributing/'), t.foot.contribute)}${ext('mailto:' + b.contact, t.foot.contact)}</ul></div>
    <div><h3>${esc(t.language)}</h3><ul>${LANGS.map((l) => `<li><a href="${l.path}" hreflang="${l.code}" lang="${l.code}">${esc(l.label)}</a></li>`).join('')}</ul></div>
  </div>
  <div class="wrap foot-fine">
    <p><a href="${t.legal}/privacy">${esc(t.foot.privacy)}</a> <a href="${t.legal}/terms">${esc(t.foot.terms)}</a></p>
    <p>${esc(t.foot.disclaimer)}</p>
  </div>
</footer>
</body>
</html>
`
}

/** Docs pages that exist only in Korean and English: the others link to the English one. */
const docsPage = (t, p) => brand.urls.docs + (t.code === 'ko' ? '/' : '/en/') + p

/** A demo frame as static HTML: the no-JS and first-paint view (site.js draws the same markup). */
function frame(f) {
  const items = (f.list || f.buttons).map((x, i) => `<li${i === f.focus ? ' class="on"' : ''}>${esc(x)}</li>`).join('')
  const body = (f.body || []).map((l) => `<p>${esc(l)}</p>`).join('')
  return `<div class="g2-head"><span class="g2-h">${esc(f.head)}</span><span class="g2-r">${esc(f.right || '')}</span></div>` +
    (f.list ? `<div class="g2-main full"><div class="g2-body">${body}<ul class="g2-list">${items}</ul></div></div>` : `<div class="g2-main"><div class="g2-body">${body}</div><ul class="g2-btns">${items}</ul></div>`) +
    `<div class="g2-hint">${esc(f.hint)}</div>`
}

/** 12x12 pixel glyphs in the mascot's style, from rows of # cells. */
const pixels = (rows) => `<svg viewBox="0 0 12 12" shape-rendering="crispEdges">${rows.flatMap((r, y) => [...r].map((c, x) => (c === '#' ? `<rect x="${x}" y="${y}" width="1" height="1"/>` : ''))).join('')}</svg>`
const GLYPHS = [
  ['####........', '#..#........', '####........', '.#..........', '.#..####....', '.####..#....', '....####....', '.....#......', '.....#..####', '.....####..#', '........####', '............'],
  ['....####....', '...#....#...', '...#....#...', '...#....#...', '.##########.', '.#........#.', '.#...##...#.', '.#...##...#.', '.#...##...#.', '.#........#.', '.##########.', '............'],
  ['....####..#.', '..##....###.', '.#......###.', '.#..........', '#...........', '............', '...........#', '..........#.', '.###......#.', '.###....##..', '.#..####....', '............'],
].map(pixels)

/** The Markdown subset the legal texts use: #, ##, paragraphs, "- " and "1. " lists with indented continuations, **bold**, `code`. */
function markdown(src) {
  const inline = (s) => esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\b[\w.]+@scinco\.dev\b/g, '<a href="mailto:$&">$&</a>')
  const blocks = []
  for (const line of src.split('\n')) {
    const last = blocks.at(-1)
    const head = /^(#{1,2}) (.*)/.exec(line)
    const item = /^(-|\d+\.) (.*)/.exec(line)
    if (!line.trim()) blocks.push(null)
    else if (head) blocks.push({ tag: 'h' + head[1].length, text: head[2] })
    else if (item) blocks.push({ tag: 'li', list: item[1] === '-' ? 'ul' : 'ol', text: item[2] })
    else if (last && !last.tag.startsWith('h')) last.text += ' ' + line.trim()
    else blocks.push({ tag: 'p', text: line })
  }
  let html = ''
  let list = ''
  for (const b of blocks.filter(Boolean)) {
    if ((b.list || '') !== list) {
      html += (list ? `</${list}>` : '') + (b.list ? `<${b.list}>` : '')
      list = b.list || ''
    }
    html += `<${b.tag}>${inline(b.text)}</${b.tag}>\n`
  }
  return html + (list ? `</${list}>` : '')
}

/** /privacy, /terms (Korean) and /en/privacy, /en/terms from ../store/<name>.<lang>.md, the texts the Even Hub listing links to. */
function legal(name, lang) {
  const src = readFileSync(join(here, '../store', `${name}.${lang}.md`), 'utf8')
  const title = /^# (.*)/m.exec(src)[1]
  const path = (l) => (l === 'ko' ? '' : '/en') + '/' + name
  const other = lang === 'ko' ? 'en' : 'ko'
  return `<!doctype html>
<html lang="${lang}" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>${brand.noindex ? '\n<meta name="robots" content="noindex">' : ''}
<link rel="canonical" href="${brand.urls.site}${path(lang)}">
<link rel="alternate" hreflang="ko" href="${brand.urls.site}${path('ko')}">
<link rel="alternate" hreflang="en" href="${brand.urls.site}${path('en')}">
<link rel="alternate" hreflang="x-default" href="${brand.urls.site}${path('en')}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="${asset('/brand.css')}">
<link rel="stylesheet" href="${asset('/site.css')}">
</head>
<body>
<main class="legal">
<p class="legal-top"><a href="${lang === 'ko' ? '/' : '/en/'}"><img class="scinco-pixel" src="/logo-on-dark.svg" alt="${esc(brand.name)}" width="132" height="32"></a><a href="${path(other)}" lang="${other}">${other === 'ko' ? '한국어' : 'English'}</a></p>
${markdown(src)}
</main>
</body>
</html>
`
}

rmSync(out, { recursive: true, force: true })
cpSync(join(here, 'public'), out, { recursive: true })
for (const [path, file] of Object.entries(brand.files)) cpSync(file, join(out, path))
cpSync(join(here, '../screens'), join(out, 'screens'), { recursive: true })
writeFileSync(join(out, 'brand.css'), brandCss(brand, asset))
writeFileSync(join(out, 'manifest.webmanifest'), JSON.stringify({
  name: brand.name, short_name: brand.name, start_url: '/', display: 'browser',
  background_color: brand.tokens.color.mint, theme_color: brand.tokens.theme.light.bg,
  icons: [
    { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
}, null, 2))
if (brand.security) {
  mkdirSync(join(out, '.well-known'), { recursive: true })
  writeFileSync(join(out, '.well-known/security.txt'), `Contact: mailto:${brand.security}\nExpires: ${new Date(Date.now() + 365 * 864e5).toISOString()}\nPreferred-Languages: ko, en\nPolicy: ${brand.urls.docs}/en/security/#reporting-a-vulnerability\n`)
}
writeFileSync(join(out, 'robots.txt'), brand.noindex
  ? 'User-agent: *\nDisallow: /\n'
  : `User-agent: *\nAllow: /\n\nSitemap: ${brand.urls.site}/sitemap.xml\nSitemap: ${brand.urls.docs}/sitemap-index.xml\n`)
writeFileSync(join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${[...LANGS.map((l) => l.path), '/privacy', '/terms', '/en/privacy', '/en/terms'].map((p) => `<url><loc>${brand.urls.site}${p}</loc></url>`).join('')}</urlset>\n`)
// Pages serves 404.html for unknown paths (without it, every path falls back to the homepage).
writeFileSync(join(out, '404.html'), `<!doctype html><html lang="ko" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>404 · ${brand.name}</title><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="${asset('/brand.css')}"><link rel="stylesheet" href="${asset('/site.css')}"></head><body><main class="final"><div class="wrap center"><img class="scinco-pixel sprite big" src="/mark.svg" width="96" height="96" alt=""><h2>404</h2><p class="section-lead center">페이지를 찾을 수 없어요. · Page not found.</p><div class="cta-row center"><a class="btn btn-primary" href="/">홈으로</a><a class="btn btn-ghost" href="/en/">Home</a></div></div></main></body></html>`)
for (const l of LANGS) {
  mkdirSync(join(out, l.path), { recursive: true })
  writeFileSync(join(out, l.path, 'index.html'), page(l))
}
for (const name of ['privacy', 'terms']) {
  writeFileSync(join(out, name + '.html'), legal(name, 'ko'))
  writeFileSync(join(out, 'en', name + '.html'), legal(name, 'en'))
}
console.log('built', out, `(${checkAssetUrls(out)} stylesheet, script and font addresses carry their hash)`)
