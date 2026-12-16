#!/usr/bin/env node
// scinco.dev: a static homepage, Korean at / and English at /en/. No dependencies and no external requests (fonts,
// analytics, CDNs); one small same-origin script (public/site.js) for the demo, tabs and reveals, and the page works
// without it. usage: node build.mjs  → dist/
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { copy, TOOLS } from './content.mjs'
import { brandCss } from './theme/brand-css.mjs'
import { loadBrand } from './theme/load-brand.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const out = join(here, 'dist')
const brand = loadBrand()
const { ko, en } = copy(brand)

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const SCREEN = { w: 576, h: 288 }

/** The 신코 sprite inline (from the kit's mark), with a peach "eyelid" over the eye cells for the blink. */
function sprite(cls = '') {
  const svg = readFileSync(brand.files['/mark.svg'], 'utf8')
  const inner = svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '')
  const peach = brand.tokens.color.peach
  return `<svg class="sprite ${cls}" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true" focusable="false"><g class="sprite-body">${inner}<g class="lid"><rect x="7" y="4" width="2" height="1" fill="${peach}"/><rect x="11" y="4" width="2" height="1" fill="${peach}"/></g></g></svg>`
}

function page(t) {
  const b = brand
  const p = (rel) => (t.lang === 'ko' ? '' : '../') + rel
  const docs = b.urls.docs + (t.lang === 'ko' ? '/' : '/en/')
  const start = docs + 'start/requirements/'
  const soon = t.soon
  const screen = (key, alt, eager = false) =>
    `<figure class="lens"><img src="${p(`screens/${key}.png`)}" width="${SCREEN.w}" height="${SCREEN.h}" alt="${esc(alt)}" loading="${eager ? 'eager' : 'lazy'}" decoding="async"></figure>`
  const logo = () => `<img class="scinco-pixel" src="/logo-on-dark.svg" alt="${esc(b.name)}" width="132" height="32">`
  const github = (cls) => b.urls.github
    ? `<a class="${cls}" href="${b.urls.github}">GitHub</a>`
    : `<span class="${cls} is-off" title="${esc(soon)}">GitHub · ${esc(soon)}</span>`
  const href = (h) => (/^[#/]/.test(h) ? h : docs + h)

  // The static first frame of the demo doubles as the no-JS / reduced-motion view.
  const first = t.demo.scripts.talk[t.demo.scripts.talk.length - 1]
  const demoData = JSON.stringify(t.demo.scripts).replace(/</g, '\\u003c')

  const tools = TOOLS.map(([name, s]) => `<li class="chip chip-${s}"><span>${esc(name)}</span><span class="badge badge-${s}">${esc(t.tools.badges[s])}</span></li>`).join('')
  const mark = (v) => (v === 1 ? '<span class="yes" aria-label="✓">✓</span>' : v ? `<span class="part">${esc(t.compare.partial)}</span>` : '<span class="no" aria-label="–">–</span>')

  return `<!doctype html>
<html lang="${t.lang}" class="no-js" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(t.title)}</title>
<meta name="description" content="${esc(t.description)}">${b.noindex ? '\n<meta name="robots" content="noindex">' : ''}
<meta name="theme-color" content="${b.tokens.theme.dark.bg}">
<meta name="color-scheme" content="dark">
<link rel="canonical" href="${b.urls.site}${t.path}">
<link rel="alternate" hreflang="ko" href="${b.urls.site}/">
<link rel="alternate" hreflang="en" href="${b.urls.site}/en/">
<link rel="alternate" hreflang="x-default" href="${b.urls.site}/">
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
<meta property="og:locale" content="${t.locale}">
<meta name="twitter:card" content="summary_large_image">
<link rel="preload" href="/fonts/Pretendard-Regular.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/Pretendard-Bold.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/brand.css">
<link rel="stylesheet" href="/site.css">
<script src="/site.js" defer></script>
</head>
<body>
<a class="skip" href="#main">${esc(t.skip)}</a>
<header class="top">
  <div class="wrap top-in">
    <a class="logo" href="${t.path}">${logo()}</a>
    <nav aria-label="${t.lang === 'ko' ? '주 메뉴' : 'Main'}">
      <ul>
        <li><a href="#features">${esc(t.nav.features)}</a></li>
        <li><a href="#tools">${esc(t.nav.tools)}</a></li>
        <li><a href="#security">${esc(t.nav.security)}</a></li>
        <li><a href="#faq">${esc(t.nav.faq)}</a></li>
        <li><a href="${docs}">${esc(t.nav.docs)}</a></li>
      </ul>
    </nav>
    <div class="top-right">
      <a class="lang" href="${t.other.href}" hreflang="${t.lang === 'ko' ? 'en' : 'ko'}" lang="${t.lang === 'ko' ? 'en' : 'ko'}"><span aria-hidden="true">${t.lang === 'ko' ? '<b>KO</b> · EN' : 'KO · <b>EN</b>'}</span><span class="sr">${esc(t.other.label)}</span></a>
      <a class="btn btn-small btn-primary" href="${start}">${esc(t.final.cta)}</a>
    </div>
  </div>
</header>

<main id="main">
<section class="hero">
  <div class="wrap hero-in">
    <a class="pill rise" href="${docs}${t.pill.href}"><span class="pill-tag">${esc(t.pill.tag)}</span>${esc(t.pill.text)} <span aria-hidden="true">→</span></a>
    <p class="eyebrow rise">${esc(t.hero.eyebrow)}</p>
    <h1 class="rise">${esc(t.hero.title)}</h1>
    <p class="lead rise">${esc(t.hero.lead)}</p>
    <div class="cta-row rise">
      <a class="btn btn-primary" href="${start}">${esc(t.hero.cta)}</a>
      <a class="btn btn-ghost" href="${docs}">${esc(t.hero.cta2)}</a>
    </div>
    <p class="note rise">${esc(t.heroNote)}</p>
  </div>

  <div class="wrap stage rise">
    <div class="stage-top">
      <p class="bubble">${sprite('bob')}<span>${esc(t.hero.say)}</span></p>
      <div class="tabs" role="tablist" aria-label="${esc(t.demo.label)}">
        ${t.demo.tabs.map(([k, label], i) => `<button type="button" role="tab" class="tab" data-tab="${k}" aria-selected="${i === 0}">${esc(label)}</button>`).join('')}
      </div>
    </div>
    <div class="g2" role="img" aria-label="${esc(t.hero.alt)}">
      <div class="g2-screen" data-demo>
        <div class="g2-head"><span class="g2-h">${esc(first.head)}</span><span class="g2-r"></span></div>
        <div class="g2-main">
          <div class="g2-body">${first.body.map((l) => `<p>${esc(l)}</p>`).join('')}</div>
          <ul class="g2-btns">${first.buttons.map((x, i) => `<li${i === first.focus ? ' class="on"' : ''}>${esc(x)}</li>`).join('')}</ul>
        </div>
        <div class="g2-hint">${esc(first.hint)}</div>
      </div>
    </div>
    <script type="application/json" id="demo-data">${demoData}</script>
  </div>

  <ul class="wrap trio">
    ${t.trio.map(([h, body]) => `<li class="reveal"><h3>${esc(h)}</h3><p>${esc(body)}</p></li>`).join('')}
  </ul>
</section>

<section id="features" class="loop">
  <div class="wrap">
    <h2 class="reveal center">${esc(t.loop.title)}</h2>
    <p class="section-lead center reveal">${esc(t.loop.lead)}</p>
    <div class="loop-in reveal">
      <ol class="loop-list" role="tablist" aria-label="${esc(t.loop.title)}">
        ${t.features.map(([key, h, body], i) => `<li><button type="button" role="tab" class="loop-item" data-shot="${key}" aria-selected="${i === 0}" aria-controls="shot-${key}"><span class="num">${String(i + 1).padStart(2, '0')}</span><span class="loop-h">${esc(h)}</span><span class="loop-b">${esc(body)}</span></button></li>`).join('')}
      </ol>
      <div class="loop-shots">
        ${t.features.map(([key, , , alt], i) => `<div class="shot${i === 0 ? ' on' : ''}" id="shot-${key}" role="tabpanel">${screen(key, alt)}</div>`).join('')}
      </div>
    </div>
  </div>
</section>

<section id="tools">
  <div class="wrap center">
    <h2 class="reveal">${esc(t.agents.title)}</h2>
    <p class="section-lead center reveal">${esc(t.agents.lead)}</p>
    <ul class="chips reveal">${tools}</ul>
    <p class="legend reveal">${esc(t.tools.legend)}</p>
  </div>
</section>

<section id="how" class="band">
  <div class="wrap">
    <h2 class="reveal">${esc(t.how.title)}</h2>
    <div class="how-in">
      <ol class="steps">
        ${t.how.steps.map(([h, body], i) => `<li class="reveal"><span class="step-n" aria-hidden="true">${i + 1}</span><div><h3>${esc(h)}</h3><p>${esc(body)}</p></div></li>`).join('')}
      </ol>
      <div class="term reveal" aria-hidden="true">
        <div class="term-bar"><i></i><i></i><i></i><span>~</span></div>
        <pre><code><span class="c-p">$</span> scinco pair
<span class="c-dim">${t.lang === 'ko' ? 'PC 주소' : 'PC address'}</span>   abcd-efgh-jkmn
<span class="c-dim">${t.lang === 'ko' ? '연결 코드' : 'Pairing code'}</span> <b class="c-code">482 913</b>  <span class="c-dim">(${t.lang === 'ko' ? '5분' : '5 min'})</span>
<span class="c-ok">✓</span> ${t.lang === 'ko' ? '안경 앱 · iPhone 연결됨' : 'Glasses app · iPhone paired'}<span class="caret"></span></code></pre>
      </div>
    </div>
  </div>
</section>

<section id="security">
  <div class="wrap">
    <h2 class="reveal center">${esc(t.bento.title)}</h2>
    <p class="section-lead center reveal">${esc(t.bento.lead)}</p>
    <ul class="bento">
      ${t.security.items.map(([h, body], i) => `<li class="reveal b${i}"><h3>${esc(h)}</h3><p>${esc(body)}</p></li>`).join('')}
      ${t.extras.slice(1).map(([h, body]) => `<li class="reveal"><h3>${esc(h)}</h3><p>${esc(body)}</p></li>`).join('')}
    </ul>
    <p class="center reveal"><a class="more" href="${docs}security/">${esc(t.security.more)} →</a></p>
  </div>
</section>

<section id="compare" class="band">
  <div class="wrap">
    <div class="compare-head">
      <h2 class="reveal">${esc(t.compare.title)}</h2>
      <p class="section-lead reveal">${esc(t.compare.lead)}</p>
    </div>
    <div class="table-wrap reveal">
      <table class="compare">
        <thead><tr>${t.compare.cols.map((c, i) => `<th scope="col"${i === 1 ? ' class="us"' : ''}>${esc(c)}</th>`).join('')}</tr></thead>
        <tbody>${t.compare.rows.map(([label, ...v]) => `<tr><th scope="row">${esc(label)}</th>${v.map((x, i) => `<td${i === 0 ? ' class="us"' : ''}>${mark(x)}</td>`).join('')}</tr>`).join('')}</tbody>
      </table>
    </div>
  </div>
</section>

<section id="open">
  <div class="wrap">
    <h2 class="reveal center">${esc(t.open.title)}</h2>
    <p class="section-lead center reveal">${esc(t.open.lead)}</p>
    <div class="plans">
      ${[t.open.free, t.open.oss].map(([h, items]) => `<div class="plan reveal">
        <h3>${esc(h)}</h3>
        <ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      </div>`).join('')}
    </div>
    <div class="cta-row center reveal">
      ${github('btn btn-ghost')}
      <a class="btn btn-ghost" href="${docs}contributing/">${esc(t.open.contribute)}</a>
    </div>
    <p class="plan-note">${esc(t.open.note)}</p>
  </div>
</section>

<section id="faq" class="band">
  <div class="wrap narrow">
    <h2 class="reveal center">${esc(t.faq.title)}</h2>
    ${t.faq.items.map(([q, a]) => `<details class="reveal"><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}
  </div>
</section>

<section class="final">
  <div class="wrap center">
    ${sprite('big bob')}
    <h2 class="reveal">${esc(t.final.title)}</h2>
    <p class="section-lead center reveal">${esc(t.final.lead)}</p>
    <div class="cta-row center reveal">
      <a class="btn btn-primary" href="${start}">${esc(t.final.cta)}</a>
      <a class="btn btn-ghost" href="${docs}">${esc(t.final.cta2)}</a>
    </div>
  </div>
</section>
</main>

<footer class="foot">
  <div class="wrap foot-in">
    <div class="foot-brand">
      ${logo()}
      <p>${esc(b.tagline[t.lang])}</p>
      <p class="fine">${esc(t.heroNote)}</p>
    </div>
    ${Object.values(t.cols).map(([h, links]) => `<div><h3>${esc(h)}</h3><ul>${links.map(([l, h2]) => `<li><a href="${href(h2)}">${esc(l)}</a></li>`).join('')}${h === t.cols.community[0] ? `<li>${github('soon-link')}</li><li>${b.contact ? `<a href="mailto:${b.contact}">${esc(t.footer.contact)}</a>` : `<span class="is-off">${esc(t.footer.contact)} · ${esc(soon)}</span>`}</li>` : ''}</ul></div>`).join('')}
    <div><h3>${t.lang === 'ko' ? '언어' : 'Language'}</h3><ul><li><a href="/" lang="ko">한국어</a></li><li><a href="/en/" lang="en">English</a></li></ul></div>
  </div>
  <div class="wrap foot-fine">
    <p class="fine">${esc(t.footer.disclaimer)}</p>
    <p class="fine">© ${new Date().getFullYear()} ${esc(b.name)}</p>
  </div>
</footer>
</body>
</html>
`
}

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
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/brand.css">
<link rel="stylesheet" href="/site.css">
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
mkdirSync(join(out, 'en'), { recursive: true })
mkdirSync(join(out, 'screens'), { recursive: true })
cpSync(join(here, 'public'), out, { recursive: true })
for (const [path, file] of Object.entries(brand.files)) cpSync(file, join(out, path))
for (const [key, file] of Object.entries(brand.screens)) cpSync(file, join(out, 'screens', key + '.png'))
writeFileSync(join(out, 'brand.css'), brandCss(brand))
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
  : `User-agent: *\nAllow: /\n\nSitemap: ${brand.urls.docs}/sitemap-index.xml\n`)
// Pages serves 404.html for unknown paths (without it, every path falls back to the homepage).
writeFileSync(join(out, '404.html'), `<!doctype html><html lang="ko" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>404 · ${brand.name}</title><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/brand.css"><link rel="stylesheet" href="/site.css"></head><body><main class="final"><div class="wrap center"><img class="scinco-pixel sprite big" src="/mark.svg" width="96" height="96" alt=""><h2>404</h2><p class="section-lead center">페이지를 찾을 수 없어요. · Page not found.</p><div class="cta-row center"><a class="btn btn-primary" href="/">홈으로</a><a class="btn btn-ghost" href="/en/">Home</a></div></div></main></body></html>`)
writeFileSync(join(out, 'index.html'), page(ko))
writeFileSync(join(out, 'en/index.html'), page(en))
for (const name of ['privacy', 'terms']) {
  writeFileSync(join(out, name + '.html'), legal(name, 'ko'))
  writeFileSync(join(out, 'en', name + '.html'), legal(name, 'en'))
}
if (!existsSync(join(out, 'fonts/Pretendard-Regular.woff2'))) console.warn('missing fonts: run tools/subset-fonts.sh')
console.log('built', out)
