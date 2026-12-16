// Scinco brand kit: the pixel 신코 sprite, logo files, Even Hub icon layers, web icons, glasses (G2 green) assets,
// promo images and preview sheets. Every bitmap is drawn at a whole number of pixels per sprite cell, so nothing blurs.
// Needs brand/tools/fetch-fonts.sh once. usage: node brand/tools/build-kit.mjs
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { dirname, join, resolve, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const T = process.env.GLASSBOT_TOOLS || join(homedir(), '.cache/glassbot-tools')
const require = createRequire(join(T, 'package.json'))
const { chromium } = require('playwright')
const opentype = require('opentype.js')
const BRAND = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const P = (...a) => join(BRAND, ...a)
const TMP = join(T, 'tmp')
for (const d of ['logo', 'icon', 'web', 'glasses', 'promo', 'previews']) mkdirSync(P(d), { recursive: true })
mkdirSync(TMP, { recursive: true })

// ---- palette (also written to tokens.css / tokens.json) --------------------------------------------
const C = {
  peach: '#FFB27E', cream: '#FFF0E0', tail: '#3EC5FF', tailDeep: '#0870A8', ink: '#2B2540', blush: '#FF7FA8',
  mint: '#CFF3EC', paper: '#FFFBF5', night: '#1C1830', lilac: '#A9A3C4', muted: '#5E5A73', g2: '#39FF5C', g2dim: '#1D8030',
}
const G = C.g2

// ---- the sprite: 16x16 cells. k outline, y body, c belly, t tail, w eye shine, p blush ------------------------
const N = 16
function sprite({ small = false } = {}) {
  const g = Array.from({ length: N }, () => Array(N).fill('.'))
  const inE = (x, y, cx, cy, rx, ry) => ((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2 <= 1
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    if (inE(x, y, 10.5, 5.5, 4.6, 4.5)) g[y][x] = 'y'                                   // big round head
    else if (inE(x, y, 7.4, 11.1, 4.6, 2.3)) g[y][x] = y >= 12 ? 'c' : 'y'             // short chubby body, belly
    else if (inE(x, y, 5.2, 13.6, 1, 1) || inE(x, y, 9.8, 13.6, 1, 1)) g[y][x] = 'y'   // tiny round legs
  }
  for (const [x, y] of [[2, 11], [2, 10], [1, 10], [1, 9], [1, 8], [1, 7], [2, 6]]) g[y][x] = 't'      // little blue tail, curling up
  const filled = (x, y) => !!g[y]?.[x] && !'.k'.includes(g[y][x])
  const ring = []
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (g[y][x] === '.' && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => filled(x + dx, y + dy))) ring.push([x, y])
  for (const [x, y] of ring) g[y][x] = 'k'
  // face: 2x2 eyes with a shine pixel, blush, a two-pixel smile. The small (<=32 px) cut drops shine and blush.
  const face = [[8, 4, 'w'], [9, 4, 'k'], [8, 5, 'k'], [9, 5, 'k'], [12, 4, 'w'], [13, 4, 'k'], [12, 5, 'k'], [13, 5, 'k'], [7, 6, 'p'], [14, 6, 'p'], [10, 7, 'k'], [11, 7, 'k']]
  for (const [x, y, ch] of face) g[y][x] = small ? (ch === 'w' ? 'k' : ch === 'p' ? 'y' : ch) : ch
  return g
}
const SPRITE = sprite(), SMALL = sprite({ small: true })

// colourways: cell char → fill (null = leave empty)
const WAYS = {
  colour: { k: C.ink, y: C.peach, c: C.cream, t: C.tail, w: '#FFFFFF', p: C.blush },
  grey: { k: '#141414', y: '#CFCFCF', c: '#F2F2F2', t: '#8A8A8A', w: '#FFFFFF', p: '#B4B4B4' },
  // G2: a filled green sprite with the face cut out (black = off). The tail sits at half level.
  glasses: { k: null, y: G, c: G, p: G, t: C.g2dim, w: G },
  // alternative: outline only
  glassesOutline: { k: G, y: null, c: null, p: null, t: C.g2dim, w: null },
}
// sprite → SVG rects (horizontal runs merged), in cell units
function spriteRects(grid, way, ox = 0, oy = 0, u = 1) {
  let out = ''
  grid.forEach((row, y) => {
    let x = 0
    while (x < N) {
      const f = WAYS[way][row[x]]
      if (!f || row[x] === '.') { x++; continue }
      let x1 = x
      while (x1 + 1 < N && WAYS[way][row[x1 + 1]] === f && row[x1 + 1] !== '.') x1++
      out += `<rect x="${ox + x * u}" y="${oy + y * u}" width="${(x1 - x + 1) * u}" height="${u}" fill="${f}"/>`
      x = x1 + 1
    }
  })
  return out
}
const svg = (w, h, inner, { bg = null, vb = null } = {}) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb || `0 0 ${w} ${h}`}" width="${w}" height="${h}" shape-rendering="crispEdges">${bg ? `<rect width="100%" height="100%" fill="${bg}"/>` : ''}${inner}</svg>`
const markSvg = (way = 'colour', small = false, size = 512) => svg(size, size, spriteRects(small ? SMALL : SPRITE, way), { vb: `0 0 ${N} ${N}` })

// ---- wordmark: Galmuri11 Bold, one font pixel (100 units) = one sprite cell --------------------------------
const GAL = opentype.parse(new Uint8Array(readFileSync(join(T, 'fonts/galmuri/Galmuri11-Bold.ttf'))).buffer)
function word(text) {
  const p = GAL.getPath(text, 0, 0, 12) // unitsPerEm 1200 → 12 = one font pixel per unit
  const bb = p.getBoundingBox()
  return { d: p.toPathData(3), x1: bb.x1, y1: bb.y1, w: Math.round(bb.x2 - bb.x1), h: Math.round(bb.y2 - bb.y1) }
}
const WORD = { en: word('SCINCO'), ko: word('신코') }
// lockups in cell units: horizontal (sprite, 2-cell gap, word centred), stacked (sprite over word)
// clear space between 신코 and the wordmark in horizontal lockups: 6 cells (12 px at the 32 px site header)
const LOCKUP_GAP = 6
function lockup(lang = 'en', way = 'colour', wordFill = C.ink, { u = 8, bg = null, pad = 0, gap = LOCKUP_GAP } = {}) {
  const w = WORD[lang], W = N + gap + w.w + pad * 2, H = N + pad * 2, wy = pad + (N - w.h) / 2
  const inner = spriteRects(SPRITE, way, pad, pad) + `<path d="${w.d}" fill="${wordFill}" transform="translate(${pad + N + gap - w.x1} ${wy - w.y1})"/>`
  return { svg: svg(W * u, H * u, inner, { bg, vb: `0 0 ${W} ${H}` }), w: W * u, h: H * u }
}
function stacked(way = 'colour', wordFill = C.ink, { u = 8, bg = null, pad = 2 } = {}) {
  const w = WORD.en, gap = 2, W = Math.max(N, w.w) + pad * 2, H = N + gap + w.h + pad * 2
  const inner = spriteRects(SPRITE, way, (W - N) / 2, pad) + `<path d="${w.d}" fill="${wordFill}" transform="translate(${(W - w.w) / 2 - w.x1} ${pad + N + gap - w.y1})"/>`
  return { svg: svg(W * u, H * u, inner, { bg, vb: `0 0 ${W} ${H}` }), w: W * u, h: H * u }
}
// a sprite centred in a square tile with whole-pixel cells
function tile(size, way, bg, fill = 0.8) {
  const small = size <= 32, u = Math.max(1, Math.floor(size * fill / N)), off = (size - N * u) / 2
  return svg(size, size, spriteRects(small ? SMALL : SPRITE, way, off, off, u), { bg })
}

// ---- render helpers ---------------------------------------------------------------------------------
const browser = await chromium.launch()
const page = await browser.newPage()
const fontCss = `
@font-face{font-family:Galmuri11;src:url("${pathToFileURL(P('fonts/galmuri/Galmuri11-Bold.woff2'))}");font-weight:700}
@font-face{font-family:Galmuri11;src:url("${pathToFileURL(P('fonts/galmuri/Galmuri11.woff2'))}");font-weight:400}
@font-face{font-family:Pretendard;src:url("${pathToFileURL(P('fonts/pretendard/Pretendard-Regular.woff2'))}");font-weight:400}
@font-face{font-family:Pretendard;src:url("${pathToFileURL(P('fonts/pretendard/Pretendard-SemiBold.woff2'))}");font-weight:600}
@font-face{font-family:Pretendard;src:url("${pathToFileURL(P('fonts/pretendard/Pretendard-Bold.woff2'))}");font-weight:700}
@font-face{font-family:'JetBrains Mono';src:url("${pathToFileURL(P('fonts/jetbrains-mono/JetBrainsMono-Regular.woff2'))}");font-weight:400}`
async function render(html, w, h, out, { transparent = false } = {}) {
  const f = join(TMP, 'kit.html')
  writeFileSync(f, `<!doctype html><meta charset="utf-8"><style>${fontCss}body{margin:0}</style>${html}`)
  await page.setViewportSize({ width: w, height: h })
  await page.goto(pathToFileURL(f).href)
  await page.evaluate(() => document.fonts.ready)
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode().catch(() => {}))))
  const buf = await page.screenshot({ omitBackground: transparent, clip: { x: 0, y: 0, width: w, height: h } })
  if (out) writeFileSync(out, buf)
  return buf
}
const uri = (s) => `data:image/svg+xml;base64,${Buffer.from(s).toString('base64')}`
const png = (s, w, h, out, transparent = true) => render(`<img src="${uri(s)}" style="display:block;width:${w}px;height:${h}px">`, w, h, out, { transparent })
const put = (rel, s) => { writeFileSync(P(rel), s); return P(rel) }
const href = (rel) => pathToFileURL(P(rel)).href
// G2 look: luminance → 5 levels of the display green on black
async function quantize(buf, out) {
  const data = await page.evaluate(async (b64) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode()
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height
    const x = c.getContext('2d'); x.drawImage(img, 0, 0)
    const d = x.getImageData(0, 0, c.width, c.height), p = d.data
    for (let i = 0; i < p.length; i += 4) {
      const q = Math.round(Math.max(p[i], p[i + 1], p[i + 2]) / 255 * 4) / 4
      p[i] = Math.round(0x39 * q); p[i + 1] = Math.round(0xFF * q); p[i + 2] = Math.round(0x5C * q); p[i + 3] = 255
    }
    x.putImageData(d, 0, 0); return c.toDataURL('image/png').split(',')[1]
  }, buf.toString('base64'))
  writeFileSync(out, Buffer.from(data, 'base64'))
}

// ---- logo ---------------------------------------------------------------------------------------------
put('logo/scinco-mark.svg', markSvg('colour'))
put('logo/scinco-mark-small.svg', markSvg('colour', true))
put('logo/scinco-mark-grey.svg', markSvg('grey'))
for (const s of [16, 32, 64, 128, 256, 512, 1024]) await png(markSvg('colour', s <= 32, s), s, s, P(`logo/scinco-mark-${s}.png`))
const LOCKUPS = {
  'scinco-lockup': lockup('en', 'colour', C.ink), 'scinco-lockup-on-dark': lockup('en', 'colour', C.cream),
  'scinco-lockup-ko': lockup('ko', 'colour', C.ink), 'scinco-lockup-ko-on-dark': lockup('ko', 'colour', C.cream),
  'scinco-stacked': stacked('colour', C.ink), 'scinco-stacked-on-dark': stacked('colour', C.cream),
}
for (const [name, l] of Object.entries(LOCKUPS)) {
  put(`logo/${name}.svg`, l.svg)
  for (const k of [1, 2]) await png(l.svg.replace(/width="\d+" height="\d+"/, `width="${l.w * k}" height="${l.h * k}"`), l.w * k, l.h * k, P(`logo/${name}-${l.h * k}h.png`))
}
const wsvg = (lang, fill) => { const w = WORD[lang]; return svg(w.w * 8, w.h * 8, `<path d="${w.d}" fill="${fill}" transform="translate(${-w.x1} ${-w.y1})"/>`, { vb: `0 0 ${w.w} ${w.h}` }) }
put('logo/scinco-wordmark.svg', wsvg('en', C.ink)); put('logo/scinco-wordmark-ko.svg', wsvg('ko', C.ink))

// ---- Even Hub icon layers (greyscale only, both non-empty) + preview ---------------------------------------
const HUB_BG = (s) => svg(s, s, `<defs><radialGradient id="g" cx="50%" cy="30%" r="80%"><stop offset="0" stop-color="#4A4A4A"/><stop offset="1" stop-color="#262626"/></radialGradient></defs><rect width="${s}" height="${s}" fill="url(#g)"/>`)
put('icon/evenhub-fg.svg', tile(1024, 'grey', null)); put('icon/evenhub-bg.svg', HUB_BG(1024))
for (const s of [1024, 512, 256, 128, 64, 32]) {
  await png(tile(s, 'grey', null), s, s, P(`icon/evenhub-fg-${s}.png`))
  await png(HUB_BG(s), s, s, P(`icon/evenhub-bg-${s}.png`), false)
  await render(`<div style="position:relative;width:${s}px;height:${s}px"><img src="${uri(HUB_BG(s))}" style="position:absolute;inset:0"><img src="${uri(tile(s, 'grey', null))}" style="position:absolute;inset:0"></div>`, s, s, P(`icon/evenhub-preview-${s}.png`))
}

// ---- web / phone icons (colour) -------------------------------------------------------------------------
put('web/favicon.svg', markSvg('colour', true, 32))
for (const s of [16, 32, 48]) await png(markSvg('colour', true, s).replace(/viewBox="[^"]+"/, `viewBox="0 0 ${N} ${N}"`), s, s, P(`web/favicon-${s}.png`))
for (const [name, s, fill] of [['apple-touch-icon', 180, 0.9], ['icon-192', 192, 0.84], ['icon-512', 512, 0.82], ['icon-maskable-512', 512, 0.63]]) {
  put(`web/${name}.svg`, tile(s, 'colour', C.mint, fill)); await png(tile(s, 'colour', C.mint, fill), s, s, P(`web/${name}.png`), false)
}
const og = `<div style="width:1200px;height:630px;background:${C.mint};display:flex;flex-direction:column;align-items:center;justify-content:center;gap:34px">
  <img src="${uri(lockup('en', 'colour', C.ink).svg)}" style="width:${(N + LOCKUP_GAP + WORD.en.w) * 12}px;image-rendering:pixelated">
  <div style="font:700 44px Pretendard;color:${C.ink}">Your IDE. Beyond the screen.</div>
  <div style="font:400 30px Pretendard;color:${C.muted}">내 IDE, 화면 너머로 · 헤이 신코</div></div>`
await render(og, 1200, 630, P('web/og-image.png'))

// ---- glasses (G2 green) --------------------------------------------------------------------------------
for (const [s, small] of [[32, true], [48, false], [64, false], [96, false], [128, false], [144, false]]) {
  const u = s / N
  await png(svg(s, s, spriteRects(small ? SMALL : SPRITE, 'glasses', 0, 0, u), { bg: '#000' }), s, s, P(`glasses/scinco-glasses-${s}.png`), false)
}
put('glasses/scinco-glasses.svg', svg(512, 512, spriteRects(SPRITE, 'glasses'), { bg: '#000', vb: `0 0 ${N} ${N}` }))
put('glasses/scinco-glasses-outline.svg', svg(512, 512, spriteRects(SPRITE, 'glassesOutline'), { bg: '#000', vb: `0 0 ${N} ${N}` }))
await png(svg(96, 96, spriteRects(SPRITE, 'glassesOutline', 0, 0, 6), { bg: '#000' }), 96, 96, P('glasses/scinco-glasses-outline-96.png'), false)
const GL = lockup('en', 'glasses', G, { u: 4, gap: 2 }) // 248x64 inside the 288x144 image container (kept tight: the glasses budget is narrow)
put('glasses/scinco-glasses-lockup.svg', GL.svg); await png(GL.svg, GL.w, GL.h, P('glasses/scinco-glasses-lockup-248x64.png'), false)
const gcss = `.g{position:relative;width:576px;height:288px;background:#000;color:${G};font-family:Pretendard;font-weight:600;overflow:hidden}.g img{image-rendering:pixelated;position:absolute}`
const SCREENS = {
  splash: `<div class="g"><img src="${uri(GL.svg)}" style="left:164px;top:56px;width:248px;height:64px">
    <div style="position:absolute;left:0;right:0;top:150px;text-align:center;font-size:24px">헤이 신코, 말해 보세요</div>
    <div style="position:absolute;left:0;right:0;top:196px;text-align:center;font-size:18px;opacity:.6">길게 눌러 말하기 · 봇 2개 연결됨</div></div>`,
  home: `<div class="g"><img src="${uri(svg(32, 32, spriteRects(SMALL, 'glasses', 0, 0, 2)))}" style="left:8px;top:2px;width:32px;height:32px">
    <div style="position:absolute;left:46px;top:6px;font-size:20px">신코 · 완료</div><div style="position:absolute;right:12px;top:6px;font-size:20px">Opus 5.5</div>
    <div style="position:absolute;left:10px;top:46px;width:360px;font-size:19px;line-height:28px">테스트 66개 모두 통과했어요. 바뀐 파일 2개는 아직 커밋 전이에요.<br><br>커밋할까요?</div>
    ${['▶ 말하기', '세션 3 ●', '전체 보기'].map((t, i) => `<div style="position:absolute;left:384px;top:${42 + i * 56}px;width:178px;height:44px;border:2px solid;border-radius:9px;font-size:19px;line-height:44px;padding-left:12px;box-sizing:border-box;${i ? 'opacity:.85' : 'border-width:3px'}">${t}</div>`).join('')}
    <div style="position:absolute;left:10px;top:254px;font-size:17px;opacity:.75">▲▼ 이동  ● 선택  ●● 나가기  길게: 말하기</div></div>`,
}
for (const [n, html] of Object.entries(SCREENS)) await quantize(await render(`<style>${gcss}</style>${html}`, 576, 288, null), P(`glasses/screen-${n}.png`))

// ---- promo images (1920x1080): the renamed glasses screens (promo/raw) in a lens panel ---------------------
const SCENES = [
  ['promo-1-chat', '말로 시키면, 안경에 답이 옵니다', '“g2-glasses 테스트 돌려줘” 한마디에 내 PC의 AI 에이전트가 테스트를 돌리고 결과를 안경에 띄워요'],
  ['promo-6-speak', '말하면 바로 받아 적어요', '길게 누르거나 “헤이 신코” 하고 말하면, 듣는 동안 글자가 바로 떠요. 다 말했으면 확인하고 보내기'],
  ['promo-2-choice', '고르기만 하면 됩니다', '에이전트가 물으면 보기 버튼으로. 스와이프로 옮기고 탭으로 선택, 아니면 말로 답하기'],
  ['promo-3-sessions', '여러 작업을 한눈에', '● 답변 필요  ○ 작업 중  ■ 끝남. 새 세션도 말 한마디로 띄워요'],
  ['promo-4-session', '세션에 바로 지시하기', '진행 상황을 보고 직접 지시하거나, 신코에게 묻거나, 세션을 끌 수 있어요'],
  ['promo-5-bots', '여러 봇을 오가며', '신코, 배포봇, 리뷰봇… 봇마다 상태와 세션 수를 보고, 모델·노력도 안경에서 바꿔요'],
  ['promo-7-model', '모델과 노력치도 안경에서', 'Fable·Opus·Sonnet·Haiku 중 고르고 노력도 low부터 max까지. 다음 답부터 바로 적용돼요'],
]
const MARK = (u, small = false) => uri(svg(N * u, N * u, spriteRects(small ? SMALL : SPRITE, 'colour', 0, 0, u)))
const promoFiles = []
for (const [i, [key, title, sub]] of SCENES.entries()) {
  const phone = key === 'promo-7-model'
  const sw = phone ? 960 : 1152, sh = sw / 2, pad = 40, pw = sw + pad * 2, ph = sh + pad * 2
  const px = phone ? 80 : (1920 - pw) / 2, py = phone ? 268 + (656 - ph) / 2 : 268
  const html = `<div style="position:relative;width:1920px;height:1080px;overflow:hidden;background:radial-gradient(ellipse 1100px 700px at 50% 62%, #3A2F63 0%, ${C.night} 70%);font-family:Pretendard">
    <div style="position:absolute;left:120px;top:66px;font:700 34px Galmuri11;color:${C.tail}">${String(i + 1).padStart(2, '0')}<span style="color:#6E6890"> / 07</span></div>
    <div style="position:absolute;left:0;right:0;top:84px;text-align:center;font-weight:700;font-size:66px;color:${C.cream};letter-spacing:-0.01em">${title}</div>
    <div style="position:absolute;left:120px;right:120px;top:186px;text-align:center;font-size:30px;color:${C.lilac};white-space:nowrap;overflow:hidden">${sub}</div>
    <div style="position:absolute;left:${px - 6}px;top:${py - 6}px;width:${pw + 12}px;height:${ph + 12}px;border-radius:54px;background:#2A2440;box-shadow:0 0 80px rgba(62,197,255,.18)"></div>
    <div style="position:absolute;left:${px}px;top:${py}px;width:${pw}px;height:${ph}px;border-radius:48px;background:#000;border:2px solid #3B5A4A;box-sizing:border-box"></div>
    <img src="${href(`promo/raw/${key}.png`)}" style="position:absolute;left:${px + pad}px;top:${py + pad}px;width:${sw}px;height:${sh}px;image-rendering:${phone ? 'auto' : 'pixelated'}">
    <img src="${MARK(6)}" style="position:absolute;left:${px + pw - 70}px;top:${py + ph - 74}px;width:96px;height:96px;image-rendering:pixelated">
    ${phone ? `<div style="position:absolute;right:104px;top:${268 + (656 - 302) / 2}px;width:636px;padding:12px;background:#17151F;border:2px solid #3E3A52;border-radius:28px">
      <div style="width:636px;height:278px;overflow:hidden;border-radius:16px"><img src="${href('promo/raw/promo-7-model-phone.png')}" style="width:636px;display:block"></div></div>
      <div style="position:absolute;right:104px;top:${268 + (656 - 302) / 2 + 318}px;width:660px;font-size:24px;color:#8F89AD">폰 화면에서도 같은 설정</div>` : ''}
    <div style="position:absolute;left:0;right:0;top:996px;display:flex;justify-content:center;align-items:center;gap:14px;font-size:26px;color:#8F89AD">
      <img src="${MARK(2, true)}" style="width:32px;height:32px;image-rendering:pixelated"><span style="font:700 26px Galmuri11;color:${C.cream}">SCINCO</span><span>·  헤이 신코  ·  무료 · 오픈소스  ·  Even Realities G2</span></div></div>`
  const out = P(`promo/${String(i + 1).padStart(2, '0')}-${key.split('-').slice(2).join('-')}.png`)
  await render(html, 1920, 1080, out); promoFiles.push(out)
}

// ---- tokens for the site --------------------------------------------------------------------------------
const tokens = {
  name: 'Scinco', nameKo: '신코', domain: 'scinco.dev',
  tagline: { en: 'Your IDE. Beyond the screen.', ko: '내 IDE, 화면 너머로.' },
  wakePhrase: { ko: '헤이 신코', en: 'Hey Scinco' },
  license: 'free and open source',
  color: {
    peach: C.peach, cream: C.cream, tail: C.tail, tailDeep: C.tailDeep, ink: C.ink, blush: C.blush,
    mint: C.mint, paper: C.paper, night: C.night, lilac: C.lilac, muted: C.muted, g2Green: C.g2, g2GreenDim: C.g2dim,
  },
  theme: {
    light: { bg: C.paper, surface: '#FFFFFF', surfaceAlt: C.mint, text: C.ink, muted: C.muted, accent: C.tail, link: C.tailDeep, brand: C.peach, border: C.ink },
    dark: { bg: C.night, surface: '#262140', surfaceAlt: '#2F2850', text: C.cream, muted: C.lilac, accent: C.tail, link: C.tail, brand: C.peach, border: '#4A4270' },
  },
  font: {
    display: "'Galmuri11', 'Galmuri14', monospace", body: "'Pretendard', -apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif",
    mono: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
    files: { 'Galmuri11 700': 'fonts/galmuri/Galmuri11-Bold.woff2', 'Galmuri11 400': 'fonts/galmuri/Galmuri11.woff2', 'Galmuri14 400': 'fonts/galmuri/Galmuri14.woff2',
      'Pretendard 400': 'fonts/pretendard/Pretendard-Regular.woff2', 'Pretendard 600': 'fonts/pretendard/Pretendard-SemiBold.woff2', 'Pretendard 700': 'fonts/pretendard/Pretendard-Bold.woff2',
      'JetBrains Mono 400': 'fonts/jetbrains-mono/JetBrainsMono-Regular.woff2', 'JetBrains Mono 700': 'fonts/jetbrains-mono/JetBrainsMono-Bold.woff2' },
  },
  radius: { sm: '6px', md: '12px', lg: '20px' },
  lockup: { gapCells: LOCKUP_GAP, markCells: N, gapRatio: LOCKUP_GAP / N, gapAtHeight32: `${LOCKUP_GAP * 2}px`, note: 'Horizontal lockup: the gap between 신코 and the wordmark is 6 of the mark\'s 16 cells (12 px when the mark is 32 px tall).' },
  shadow: { pixel: `4px 4px 0 ${C.ink}`, pixelDark: '4px 4px 0 #0E0B1A' },
  asset: {
    mark: 'logo/scinco-mark.svg', markSmall: 'logo/scinco-mark-small.svg', lockup: 'logo/scinco-lockup.svg', lockupOnDark: 'logo/scinco-lockup-on-dark.svg',
    lockupKo: 'logo/scinco-lockup-ko.svg', stacked: 'logo/scinco-stacked.svg', favicon: 'web/favicon.svg', favicon32: 'web/favicon-32.png',
    appleTouch: 'web/apple-touch-icon.png', icon192: 'web/icon-192.png', icon512: 'web/icon-512.png', maskable512: 'web/icon-maskable-512.png', ogImage: 'web/og-image.png',
    glassesScreens: ['glasses/screen-splash.png', 'glasses/screen-home.png'], promo: promoFiles.map((f) => relative(BRAND, f)),
  },
  note: 'Paths are relative to brand/. Render pixel art with image-rendering: pixelated and at whole multiples of 16 px.',
}
writeFileSync(P('tokens.json'), JSON.stringify(tokens, null, 2) + '\n')
const v = (o, pre) => Object.entries(o).map(([k, val]) => `  --${pre}-${k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())}: ${val};`).join('\n')
const face = Object.entries(tokens.font.files).map(([k, f]) => { const [fam, w] = [k.slice(0, k.lastIndexOf(' ')), k.slice(k.lastIndexOf(' ') + 1)]; return `@font-face { font-family: '${fam}'; src: url('${f}') format('woff2'); font-weight: ${w}; font-style: normal; font-display: swap; }` }).join('\n')
writeFileSync(P('tokens.css'), `/* Scinco brand tokens. Generated by brand/tools/build-kit.mjs; edit there.
   Import: <link rel="stylesheet" href="/brand/tokens.css"> or @import url('../brand/tokens.css');
   Font urls are relative to this file, so serve brand/ (or at least brand/fonts/) next to it. */
${face}

:root {
${v(tokens.color, 'scinco')}
  --font-display: ${tokens.font.display};
  --font-body: ${tokens.font.body};
  --font-mono: ${tokens.font.mono};
${v(tokens.radius, 'radius')}
  --shadow-pixel: ${tokens.shadow.pixel};
  --lockup-gap-cells: ${LOCKUP_GAP}; /* of the mark's ${N} cells */
  --lockup-gap-ratio: ${LOCKUP_GAP / N}; /* gap = mark height × this */
  --lockup-gap-32: ${LOCKUP_GAP * 2}px; /* gap when the mark is 32 px tall (site header) */
${v(tokens.theme.light, 'color')}
  color-scheme: light dark;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
${v(tokens.theme.dark, 'color').replace(/^/gm, '  ')}
    --shadow-pixel: ${tokens.shadow.pixelDark};
  }
}
:root[data-theme="dark"] {
${v(tokens.theme.dark, 'color')}
  --shadow-pixel: ${tokens.shadow.pixelDark};
}
/* Pixel art (the 신코 sprite, Galmuri text) must stay crisp. */
.scinco-pixel { image-rendering: pixelated; }
`)

// ---- previews -------------------------------------------------------------------------------------------
const sw = (n, hex, use, dark) => `<div style="display:flex;gap:12px;align-items:center"><div style="width:54px;height:54px;border-radius:10px;background:${hex};border:2px solid ${dark ? '#4A4270' : C.ink}"></div><div><div style="font-weight:700;font-size:17px">${n}</div><div style="font:400 15px 'JetBrains Mono'">${hex}</div><div style="font-size:13px;opacity:.65">${use}</div></div></div>`
const L = (name, h) => `<img src="${href(`logo/${name}.svg`)}" style="height:${h}px;image-rendering:pixelated">`
const logoSheet = `<div style="width:1920px;height:1080px;background:${C.paper};color:${C.ink};font-family:Pretendard;position:relative;overflow:hidden">
  <div style="position:absolute;left:72px;top:56px;font:700 22px Galmuri11;color:${C.tailDeep}">SCINCO · BRAND KIT</div>
  <div style="position:absolute;left:72px;top:92px;font-weight:700;font-size:46px">Your IDE. Beyond the screen. <span style="color:${C.muted};font-weight:600;font-size:34px">내 IDE, 화면 너머로.</span></div>
  <div style="position:absolute;left:72px;top:156px;font-size:19px;color:${C.muted}">무료 · 오픈소스 · 깨우는 말 “헤이 신코” · scinco.dev</div>
  <div style="position:absolute;left:72px;top:212px;width:1060px;height:340px;border-radius:24px;background:${C.mint};display:flex;align-items:center;justify-content:center;border:3px solid ${C.ink}">${L('scinco-lockup', 176)}</div>
  <div style="position:absolute;left:72px;top:572px;width:520px;height:150px;border-radius:20px;background:${C.night};display:flex;align-items:center;justify-content:center">${L('scinco-lockup-on-dark', 80)}</div>
  <div style="position:absolute;left:612px;top:572px;width:520px;height:150px;border-radius:20px;background:#fff;display:flex;align-items:center;justify-content:center;border:2px solid #E8DFD3">${L('scinco-lockup-ko', 80)}</div>
  <div style="position:absolute;left:1160px;top:212px;width:300px;height:510px;border-radius:20px;background:#fff;display:flex;align-items:center;justify-content:center;border:2px solid #E8DFD3"><img src="${href('logo/scinco-stacked.svg')}" style="width:250px"></div>
  <div style="position:absolute;left:1488px;top:212px;width:360px;height:510px;border-radius:20px;background:#000;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:22px">
    <img src="${href('glasses/scinco-glasses-144.png')}" style="width:144px;image-rendering:pixelated"><img src="${href('glasses/scinco-glasses-lockup-248x64.png')}" style="width:248px;image-rendering:pixelated">
    <div style="color:${G};font-size:15px;text-align:center;opacity:.8">G2 · filled sprite, face cut out<br>tail at half level · real pixels</div></div>
  <div style="position:absolute;left:72px;top:752px;font:700 15px 'JetBrains Mono';letter-spacing:.12em;color:${C.muted}">MARK · ACTUAL SIZE (16/32 PX USE THE SIMPLIFIED CUT)</div>
  <div style="position:absolute;left:72px;top:784px;display:flex;gap:28px;align-items:flex-end">
    ${[256, 128, 64, 32, 16].map((s) => `<div style="text-align:center"><img src="${href(`logo/scinco-mark-${s}.png`)}" style="width:${s}px;display:block;margin:0 auto"><div style="font-size:13px;color:${C.muted};margin-top:6px">${s}</div></div>`).join('')}</div>
  <div style="position:absolute;left:720px;top:752px;font:700 15px 'JetBrains Mono';letter-spacing:.12em;color:${C.muted}">PALETTE</div>
  <div style="position:absolute;left:720px;top:784px;display:grid;grid-template-columns:repeat(4,1fr);gap:14px 26px;width:1130px">
    ${[['Peach', C.peach, '신코 body'], ['Tail Blue', C.tail, 'accent · tail'], ['Ink', C.ink, 'outline · text'], ['Mint', C.mint, 'brand background'],
      ['Cream', C.cream, 'belly · text on dark'], ['Blush', C.blush, 'cheeks · highlights'], ['Night', C.night, 'dark background'], ['G2 Green', C.g2, 'glasses only']].map(([n, h, u]) => sw(n, h, u)).join('')}</div>
  <div style="position:absolute;left:720px;top:960px;display:flex;gap:40px;align-items:baseline">
    <div><span style="font:700 30px Galmuri11">SCINCO 신코</span><div style="font-size:13px;color:${C.muted}">Galmuri11 · logo, headings</div></div>
    <div><span style="font-weight:700;font-size:28px">내 IDE, 화면 너머로</span><div style="font-size:13px;color:${C.muted}">Pretendard · text, UI</div></div>
    <div><span style="font:400 24px 'JetBrains Mono'">✓ 66 passed</span><div style="font-size:13px;color:${C.muted}">JetBrains Mono · code</div></div></div>
</div>`
await render(logoSheet, 1920, 1080, P('previews/logo-sheet.png'))

const cap = (t) => `<div style="font-size:13px;color:#A9A3C4;margin-top:6px;text-align:center">${t}</div>`
const iconSet = `<div style="width:1920px;height:1080px;background:${C.night};color:${C.cream};font-family:Pretendard;position:relative;overflow:hidden">
  <div style="position:absolute;left:72px;top:56px;font:700 22px Galmuri11;color:${C.tail}">SCINCO · ICON SET</div>
  <div style="position:absolute;left:72px;top:92px;font-weight:700;font-size:40px">Even Hub · web · glasses <span style="font-weight:400;font-size:22px;color:${C.lilac}">every size drawn at whole pixels per sprite cell</span></div>
  <div style="position:absolute;left:72px;top:170px;font:700 15px 'JetBrains Mono';letter-spacing:.12em;color:${C.lilac}">EVEN HUB · GREYSCALE FOREGROUND + BACKGROUND (ACTUAL SIZE)</div>
  <div style="position:absolute;left:72px;top:204px;display:flex;gap:26px;align-items:flex-end">
    ${[256, 128, 64, 32].map((s) => `<div><img src="${href(`icon/evenhub-preview-${s}.png`)}" style="width:${s}px;border-radius:${s * 0.22}px;display:block">${cap(s)}</div>`).join('')}
    <div><img src="${href('icon/evenhub-fg-256.png')}" style="width:128px;display:block;background:repeating-conic-gradient(#555 0 25%,#777 0 50%) 0 0/16px 16px;border-radius:20px">${cap('fg layer')}</div>
    <div><img src="${href('icon/evenhub-bg-256.png')}" style="width:128px;display:block;border-radius:20px">${cap('bg layer')}</div></div>
  <div style="position:absolute;left:1180px;top:170px;font:700 15px 'JetBrains Mono';letter-spacing:.12em;color:${C.lilac}">WEB · PHONE (COLOUR)</div>
  <div style="position:absolute;left:1180px;top:204px;display:flex;gap:26px;align-items:flex-end">
    <div><img src="${href('web/icon-512.png')}" style="width:200px;border-radius:44px;display:block">${cap('icon-512 / 192')}</div>
    <div><img src="${href('web/apple-touch-icon.png')}" style="width:120px;border-radius:26px;display:block">${cap('apple-touch 180')}</div>
    <div><img src="${href('web/icon-maskable-512.png')}" style="width:120px;border-radius:60px;display:block">${cap('maskable')}</div>
    <div style="display:flex;flex-direction:column;align-items:center;gap:8px"><img src="${href('web/favicon-48.png')}" style="width:48px"><img src="${href('web/favicon-32.png')}" style="width:32px"><img src="${href('web/favicon-16.png')}" style="width:16px">${cap('favicons')}</div></div>
  <div style="position:absolute;left:1180px;top:470px;font:700 15px 'JetBrains Mono';letter-spacing:.12em;color:${C.lilac}">32 PX CUT · 8× ZOOM</div>
  <div style="position:absolute;left:1180px;top:504px;display:flex;gap:26px"><img src="${href('logo/scinco-mark-32.png')}" style="width:256px;image-rendering:pixelated;background:${C.mint};border-radius:16px">
    <img src="${href('icon/evenhub-preview-32.png')}" style="width:256px;image-rendering:pixelated;border-radius:16px"></div>
  <div style="position:absolute;left:72px;top:520px;font:700 15px 'JetBrains Mono';letter-spacing:.12em;color:${C.lilac}">GLASSES · G2 GREEN, ACTUAL SIZE 32–144</div>
  <div style="position:absolute;left:72px;top:554px;display:flex;gap:22px;align-items:flex-end;background:#000;padding:22px;border-radius:18px">
    ${[144, 128, 96, 64, 48, 32].map((s) => `<div><img src="${href(`glasses/scinco-glasses-${s}.png`)}" style="width:${s}px;display:block">${cap(s)}</div>`).join('')}
    <div><img src="${href('glasses/scinco-glasses-outline-96.png')}" style="width:96px;display:block">${cap('outline alt')}</div></div>
  <div style="position:absolute;left:72px;top:800px;display:flex;gap:26px">
    <img src="${href('glasses/screen-splash.png')}" style="width:500px;image-rendering:pixelated;border-radius:12px;border:1px solid #3E3A52">
    <img src="${href('glasses/screen-home.png')}" style="width:500px;image-rendering:pixelated;border-radius:12px;border:1px solid #3E3A52"></div>
</div>`
await render(iconSet, 1920, 1080, P('previews/icon-set.png'))
await browser.close()
console.log('kit built in', BRAND)
