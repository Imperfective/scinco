// Orca Glass relay: a fixed origin for the glasses app (Even Hub apps may only reach origins listed
// in their app.json, and a free Cloudflare quick tunnel gets a new random URL whenever it restarts).
//
//   POST /register {id, url, secret, key}   a bridge says where it is now (its quick-tunnel URL).
//                                           The first registration of an id keeps sha256(secret);
//                                           later ones must bring the same secret.
//   ANY  /b/<id>/<path>                     forwarded to <url>/<path> of that bridge, streamed both
//                                           ways (SSE included). Adds x-orca-relay-client (the
//                                           phone's IP, for the bridge's lockouts) with the bridge's
//                                           relay key, so the bridge can trust it.
//   GET  /even/widget?code=&lang=           The Even app's Widget data request, and
//   POST /even/notify {receivedIds}         its notification request (one fixed address for all users;
//                                           docs/design/notifications.md). Who it is: the opaque header
//                                           X-EvenHub-Recipient-Id. The code names the PCs; each PC checks
//                                           its own part, and only PCs that accept are remembered for the
//                                           recipient. A poll is asked of those PCs live, each checks the
//                                           recipient again, and one notification goes back. A PC that is
//                                           off means "nothing new" (2xx: failures slow the polling down).
//   GET  /healthz                           {ok: true}
//   Rate limits per client IP: /register 20/min, /b/... 600/min (a phone long-polls and sends voice
//   in ~0.7 s chunks, well under that). 429 beyond.
//
// What it sees: TLS ends at Cloudflare, so while a request passes through, this Worker has the
// request path, headers (including the device's bearer token) and bodies (prompts, replies, voice
// clips) in memory. It writes none of it anywhere: no console.log, observability off in
// wrangler.toml, no analytics. What it stores (KV, per bridge): id, current tunnel URL,
// sha256(secret), the relay key, last registration time; and per phone with glasses notifications on:
// sha256(recipient id) -> the bridge ids, and when. No notification text, no code, no recipient id.
//
// Access hook (off by default: every bridge may use the relay). If ACCESS_CHECK_URL is set, the relay
// asks it once per ACCESS_TTL_S whether a bridge id may use the relay (HTTP 200 = yes) and answers
// 403 otherwise. Nothing user-facing depends on it.

const ID = /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/
const HOP = ['host', 'connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-authorization', 'te', 'trailer']
const json = (status, body, extra = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', ...extra } })

async function sha256(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** A bridge URL the relay may forward to: https, a host name (no IP literals, no localhost). */
export function allowedTarget(raw) {
  let u
  try {
    u = new URL(raw)
  } catch {
    return false
  }
  if (u.protocol !== 'https:' || u.username || u.password) return false
  const h = u.hostname
  if (!h.includes('.') || /^[\d.]+$/.test(h) || h.includes(':') || /(^|\.)localhost$/.test(h) || h.endsWith('.local') || h.endsWith('.internal')) return false
  return true
}

const accessCache = new Map()
/** True when the bridge may use the relay (always, unless ACCESS_CHECK_URL is set). */
export async function allowed(env, id) {
  if (!env.ACCESS_CHECK_URL) return true
  const hit = accessCache.get(id)
  if (hit && Date.now() - hit.at < Number(env.ACCESS_TTL_S || 3600) * 1000) return hit.ok
  let ok = false
  try {
    const r = await fetch(`${env.ACCESS_CHECK_URL}?bridge=${encodeURIComponent(id)}`, { headers: env.ACCESS_CHECK_KEY ? { authorization: `Bearer ${env.ACCESS_CHECK_KEY}` } : {} })
    ok = r.status === 200
  } catch {
    ok = env.ACCESS_FAIL_OPEN === '1'
  }
  accessCache.set(id, { ok, at: Date.now() })
  return ok
}

async function register(request, env) {
  let b
  try {
    b = await request.json()
  } catch {
    return json(400, { error: 'body must be JSON' })
  }
  const { id, url, secret, key } = b || {}
  if (typeof id !== 'string' || !ID.test(id)) return json(400, { error: 'bad id' })
  if (typeof secret !== 'string' || secret.length < 32 || typeof key !== 'string' || key.length < 24) return json(400, { error: 'bad secret' })
  if (typeof url !== 'string' || !allowedTarget(url)) return json(400, { error: 'url must be https://<host>' })
  const hash = await sha256(secret)
  const old = await env.BRIDGES.get(`b:${id}`, 'json')
  if (old && old.hash !== hash) return json(403, { error: 'this id belongs to another bridge' })
  const target = url.replace(/\/+$/, '')
  // KV writes are limited: rewrite only when something changed or once a week (keeps the 60-day TTL fresh).
  if (!old || old.url !== target || old.key !== key || Date.now() - old.at > 7 * 86400_000) {
    await env.BRIDGES.put(`b:${id}`, JSON.stringify({ url: target, hash, key, at: Date.now() }), { expirationTtl: 60 * 86400 })
  }
  return json(200, { ok: true })
}

async function forward(request, env, id, rest) {
  if (!ID.test(id)) return json(404, { error: 'unknown bridge' })
  const entry = await env.BRIDGES.get(`b:${id}`, 'json')
  if (!entry) return json(404, { error: 'unknown bridge (is orca-glass running on your PC?)' })
  if (!(await allowed(env, id))) return json(403, { error: 'the relay is not available for this PC', code: 'access' })
  const inUrl = new URL(request.url)
  const out = new URL(entry.url + rest + inUrl.search)
  const headers = new Headers()
  for (const [k, v] of request.headers) {
    const lk = k.toLowerCase()
    if (HOP.includes(lk) || lk.startsWith('cf-') || lk.startsWith('x-orca-relay') || lk === 'x-forwarded-for' || lk === 'x-real-ip') continue
    headers.set(k, v)
  }
  headers.set('x-orca-relay-key', entry.key)
  headers.set('x-orca-relay-client', request.headers.get('cf-connecting-ip') || '')
  let res
  try {
    res = await fetch(out.toString(), {
      method: request.method,
      headers,
      body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body,
      redirect: 'manual',
    })
  } catch {
    return json(502, { error: 'your PC did not answer (is orca-glass running?)' })
  }
  // Quick tunnel gone (cloudflared restarted and the bridge has not re-registered yet).
  if (res.status === 530 || res.status === 1033) return json(502, { error: 'your PC is reconnecting, try again in a minute' })
  const h = new Headers(res.headers)
  h.set('access-control-allow-origin', res.headers.get('access-control-allow-origin') || '*')
  h.set('cache-control', res.headers.get('cache-control') || 'no-store')
  return new Response(res.body, { status: res.status, headers: h })
}

// Rate limit per client IP (Workers rate-limiting bindings LIMIT_FORWARD / LIMIT_REGISTER in
// wrangler.toml; per minute). Without the bindings (local tests) a small per-isolate counter stands in.
const local = new Map()
let lastMode = ''
async function limited(env, binding, fallbackPerMin, key) {
  const rl = env[binding]
  let bindingSays = false
  if (rl && typeof rl.limit === 'function') {
    try {
      bindingSays = !(await rl.limit({ key })).success
      lastMode = 'binding'
    } catch (err) {
      lastMode = 'error:' + String(err && err.message || err).slice(0, 60)
    }
  } else lastMode = 'local'
  // Cloudflare's counter is approximate (per location, eventually consistent): the per-isolate
  // counter below backs it up, so a burst at one edge is cut off either way.
  if (bindingSays) return true
  const k = binding + ':' + key
  const now = Date.now()
  const e = local.get(k)
  if (!e || now - e.at > 60_000) {
    local.set(k, { at: now, n: 1 })
    if (local.size > 10_000) local.clear()
    return false
  }
  return ++e.n > fallbackPerMin
}
// ── Glasses notifications and the Widget ─────────────────────────────────────────────────────
const CODE = /^([a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4})\.[A-Za-z0-9_-]{43}$/
const RECIPIENT = /^[\x21-\x7e]{16,200}$/
const MAX_PCS = 8
const ASK_MS = 10_000 // the Even app gives up after 15 s
const DAY = 86400_000
const plain = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })

/** Asks one PC. {body} = its answer, {gone} = it does not know this phone, {} = off or too old. */
async function askPc(env, id, path, body, ip) {
  try {
    const entry = await env.BRIDGES.get(`b:${id}`, 'json')
    if (!entry || !(await allowed(env, id))) return {}
    const res = await fetch(entry.url + path, {
      method: 'POST',
      // The mark: only requests the relay makes itself carry it (forward() drops every x-orca-relay-*).
      headers: { 'content-type': 'application/json', 'x-orca-relay-key': entry.key, 'x-orca-relay-client': ip, 'x-orca-relay-notify': '1' },
      body: JSON.stringify(body),
      redirect: 'manual',
      signal: AbortSignal.timeout(Number(env.ASK_MS || ASK_MS)),
    })
    const j = await res.json()
    if (res.status === 200 && j && typeof j === 'object') return { body: j }
    return res.status === 403 && j?.code === 'unbound' ? { gone: true } : {}
  } catch {
    return {}
  }
}

/**
 * The recipient as one PC sees it. The raw id is all a poll needs, so a PC must never learn it: it
 * could read what the phone's other PCs have to say.
 */
const recipientFor = (id, recipient) => sha256(`${id}:${recipient}`)

const samePcs = (a, b) => a.length === b.length && a.every((x) => b.includes(x))
/** Remembers which PCs a recipient belongs to; KV writes are limited, so only on a change or weekly. */
async function remember(env, key, was, pcs) {
  if (!pcs.length) return was ? env.BRIDGES.delete(key) : undefined
  if (was && samePcs(was.pcs, pcs) && Date.now() - was.at < 7 * DAY) return
  await env.BRIDGES.put(key, JSON.stringify({ pcs, at: Date.now() }), { expirationTtl: 60 * 86400 })
}

const TEXT = {
  ko: {
    count: (c) => `확인 ${c.answer} · 작업 ${c.working} · 완료 ${c.done}`, off: 'PC가 꺼져 있어요', offMore: '켜지면 다시 보여 드려요', link: '폰에서 Scinco를 열어 주세요', linkMore: '이 위젯을 내 PC와 연결해요', idle: '지금은 조용해요', some: (n) => ` · PC ${n}대 꺼짐`,
    offLine: (n) => `PC ${n}대 꺼짐`, state: { answer: '확인', working: '작업', done: '완료' },
    more: (n, parts) => `외 ${n}건 (${parts.join(', ')})`, part: (s, n) => `${s} ${n}`,
    now: '방금', unit: { m: '분', h: '시간', d: '일' }, ago: ' 전',
    window: { session: (h) => (h ? `${h}시간` : '세션'), weekly: '주간', monthly: '월간', model: (m) => `${m} 주간` }, left: (w, n) => `${w} ${n}% 남음`,
  },
  en: {
    count: (c) => `Ask ${c.answer} · Busy ${c.working} · Done ${c.done}`, off: 'Your PC is off', offMore: 'Back when it is on again', link: 'Open Scinco on your phone', linkMore: 'to connect this widget to your PC', idle: 'All quiet', some: (n) => ` · ${n} PC off`,
    offLine: (n) => `${n} PC off`, state: { answer: 'ask', working: 'busy', done: 'done' },
    more: (n, parts) => `+${n} more (${parts.join(', ')})`, part: (s, n) => `${n} ${s}`,
    now: 'now', unit: { m: 'm', h: 'h', d: 'd' }, ago: ' ago',
    window: { session: (h) => (h ? `${h}h` : 'session'), weekly: 'week', monthly: 'month', model: (m) => `${m} week` }, left: (w, n) => `${w} ${n}% left`,
  },
}
const MARK = { answer: '●', working: '○', done: '■' }
/** One line of text, whitespace folded; NFC, so a cut never splits a Hangul syllable into its letters. */
const norm = (text) => String(text ?? '').normalize('NFC').replace(/\s+/g, ' ').trim()
const cols = (ch) => (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/.test(ch) ? 2 : 1)
/** Cut to a display width in columns (the layout of apps up to 1.0.1). */
function cut(text, width) {
  let w = 0
  let out = ''
  for (const ch of norm(text)) {
    w += cols(ch)
    if (w > width - 1) return out.trimEnd() + '…'
    out += ch
  }
  return out
}

// ── Measured lines (apps after 1.0.1) ─────────────────────────────────────────────────────────
// The Widget's text is the glasses font (docs/build/widgets: size 20, 28 px per line, wraps at the
// container width, clipped at its bottom). The relay wraps every line itself, measured in pixels, so
// the glasses never wrap on their own and every cut is ours: on a character, with "…" at the end.
// Advance widths (px) of ASCII 32..126 in the firmware font (@evenrealities/pretext 0.1.4; "`" has
// no glyph there and counts as 10). Everything else counts at least as wide as it is: Hangul 18,
// other glyphs 20, astral (emoji) 24. Kerning only narrows text, by 1 px at most it widens it; the
// 16 px kept free on each line cover that (plugin/test checks every line against pretext).
// A space counts as 8 px (pretext: 5): the glasses do not draw spaces as pretext measures them (1.0.3's
// times, right-aligned with spaces, did not line up), so no line may need them to be narrow.
const ASCII_PX = [8, 4, 6, 15, 13, 14, 16, 4, 7, 7, 8, 10, 5, 10, 5, 8, 12, 8, 12, 12, 13, 12, 12, 13, 12, 12, 4, 5, 10, 10, 10, 12, 17, 14, 12, 12, 12, 11, 11, 12, 12, 6, 9, 12, 10, 16, 12, 12, 12, 12, 12, 12, 12, 12, 14, 16, 14, 14, 13, 7, 8, 7, 10, 9, 10, 12, 11, 11, 11, 11, 10, 11, 11, 4, 7, 10, 4, 16, 11, 11, 11, 11, 8, 11, 8, 12, 12, 16, 12, 12, 10, 9, 4, 9, 16]
const SOME_PX = { 0xb7: 5, 0x2026: 10 }
const HANGUL = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7a3]/
function glyphPx(ch) {
  const c = ch.codePointAt(0)
  if (c >= 32 && c <= 126) return ASCII_PX[c - 32]
  if (c in SOME_PX) return SOME_PX[c]
  return HANGUL.test(ch) ? 18 : c > 0xffff ? 24 : 20
}
export const textPx = (s) => { let w = 0; for (const ch of s) w += glyphPx(ch); return w }
const FREE_PX = 16
const box = (width, lines) => ({ width, lines })
/**
 * The containers the relay fills, per app version (28 px per line). WIDGET_LAYOUT is
 * plugin/public/widget/layout.json (apps after 1.0.3): the board in three columns, each its own
 * container: the marks, the names (and in the expanded view the latest words under them), the times.
 * A container's text starts at its left edge, so every name and every time starts at the same x
 * whatever width the glasses give a space or a glyph. LAYOUT_103 and LAYOUT_102 are the layouts of
 * apps 1.0.3 and 1.0.2: the board in one container, the time after the name (" · 12분").
 */
const EXPANDED_103 = { head: box(528, 1), item1: box(528, 3), item2: box(528, 3), item3: box(528, 2) }
export const LAYOUT_102 = { columns: false, card: { head: box(320, 2), top: box(320, 7) }, expanded: EXPANDED_103 }
export const LAYOUT_103 = { columns: false, card: { head: box(320, 1), top: box(320, 8) }, expanded: EXPANDED_103 }
export const WIDGET_LAYOUT = {
  columns: true,
  card: { head: box(320, 1), cmark: box(28, 8), top: box(190, 8), ctime: box(100, 8) },
  expanded: { head: box(528, 1), emark: box(28, 8), item1: box(398, 3), item2: box(398, 3), item3: box(398, 2), etime: box(100, 8) },
}
/** A mark column holds one glyph per line (20 px): nothing to wrap, 8 px to spare. */
export const MARK_PX = 20
/** The board's containers in a view: its list of names (one flow), and the columns of marks and times. */
const BOARD = { card: { list: ['top'], mark: 'cmark', time: 'ctime' }, expanded: { list: ['item1', 'item2', 'item3'], mark: 'emark', time: 'etime' } }
const linesOf = (layout, view) => BOARD[view].list.reduce((n, k) => n + layout[view][k].lines, 0)

/** `s` cut on a character so that it and "…" fit `max` px. */
function ellipsize(s, max) {
  const chars = [...s]
  while (chars.length && textPx(chars.join('').trimEnd() + '…') > max) chars.pop()
  return chars.join('').trimEnd() + '…'
}
/** `s` as it is when it fits `max` px, else cut with "…". */
const fit = (s, max) => (textPx(s) <= max ? s : ellipsize(s, max))
/** Word-wraps one line to `max` px; a word wider than a line is broken between characters. */
function wrap(text, max) {
  const lines = []
  let line = ''
  for (let word of norm(text).split(' ')) {
    if (!word) continue
    const both = line ? `${line} ${word}` : word
    if (textPx(both) <= max) { line = both; continue }
    if (line) lines.push(line)
    while (textPx(word) > max) {
      const chars = [...word]
      let n = 0
      for (let w = 0; n < chars.length && (w += glyphPx(chars[n])) <= max; n++);
      lines.push(chars.slice(0, n).join(''))
      word = chars.slice(n).join('')
    }
    line = word
  }
  if (line) lines.push(line)
  return lines
}
/** `s` cut with "…" to fit `max` px, between words when that keeps most of the line. */
function ellipsizeWords(s, max) {
  const kept = ellipsize(s, max).slice(0, -1)
  const space = kept.lastIndexOf(' ')
  return s[kept.length] === ' ' || space < kept.length * 0.6 ? kept + '…' : kept.slice(0, space).trimEnd() + '…'
}
/** At most `n` of the wrapped lines; the last one ends in "…" when text was left out. */
function clamp(lines, n, max) {
  if (lines.length <= n) return lines
  const out = lines.slice(0, n)
  if (n) out[n - 1] = ellipsizeWords(`${out[n - 1]} ${lines[n]}`, max)
  return out
}
const block = (text, max, n) => clamp(wrap(text, max), n, max)

// Where a text may end without "…": after a sentence (".", "?", "!", "…", also before a closing quote or
// bracket), and where a clause ends (",", ";", ":"), which keeps its "…" since the sentence goes on.
const SENTENCE = /[.?!…]["'”’)\]]*(?= |$)/g
const CLAUSE = /[,;:](?= )/g
const ends = (t, re) => [...t.matchAll(re)].map((m) => m.index + m[0].length)

/**
 * At most `n` lines of `text`, `max` px wide. When it does not fit, the cut falls at the end of a
 * sentence when that keeps at least a third of what fits, else at the end of a clause (with "…") when
 * that keeps half; only then in the middle of a sentence, with "…".
 */
function excerpt(text, max, n) {
  const t = norm(text)
  const all = wrap(t, max)
  if (all.length <= n || n < 1) return all.slice(0, n)
  const plain = clamp(all, n, max)
  const room = [...plain.join(' ')].length
  for (const [re, tail, part] of [[SENTENCE, '', 1 / 3], [CLAUSE, '…', 1 / 2]]) {
    for (const at of ends(t, re).reverse()) {
      const s = tail ? t.slice(0, at - 1).trimEnd() + tail : t.slice(0, at)
      if ([...s].length < room * part) break
      const lines = wrap(s, max)
      if (lines.length <= n) return lines
    }
  }
  return plain
}

/**
 * What a question row shows in `n` lines: all of it when it fits; else its question (up to the last
 * sentence that asks) with as many of the sentences before it as fit, so the question comes first.
 */
const asks = (t) => ends(t, SENTENCE).filter((at) => /\?["'”’)\]]*$/.test(t.slice(0, at)))
/** The last sentence of `text` that asks (ends in "?"), or "" when none does. */
function question(text) {
  const t = norm(text)
  const last = asks(t).at(-1)
  return last ? t.slice([0, ...ends(t, SENTENCE)].filter((s) => s < last).at(-1), last).trim() : ''
}
function asking(text, max, n) {
  const t = norm(text)
  const all = wrap(t, max)
  if (all.length <= n) return all
  const last = asks(t).at(-1)
  if (!last) return excerpt(t, max, n)
  const starts = [0, ...ends(t, SENTENCE)].filter((s) => s < last)
  for (const from of starts) {
    const lines = wrap(t.slice(from, last), max)
    if (lines.length <= n) return lines
  }
  return excerpt(t.slice(starts.at(-1), last), max, n)
}

/** Under the Widget's 512 bytes per refreshed container, cut on a character. */
const enc = new TextEncoder()
const byteLength = (s) => enc.encode(s).length
function bytes(s, max = 512) {
  if (byteLength(s) <= max) return s
  const chars = [...s]
  while (chars.length && byteLength(chars.join('') + '…') > max) chars.pop()
  return chars.join('').trimEnd() + '…'
}

/** "12분", "3분 전", "now": how long a row has been in its state. Empty when it is not known. */
function age(ms, t, ago) {
  // A PC clock a little ahead of the relay's (a bridge before `now`) reads as "just now".
  if (!Number.isFinite(ms) || ms < -5 * 60_000) return ''
  const m = Math.floor(Math.max(0, ms) / 60_000)
  if (m < 1) return t.now
  const [n, u] = m < 60 ? [m, 'm'] : m < 1440 ? [Math.floor(m / 60), 'h'] : [Math.min(99, Math.floor(m / 1440)), 'd']
  return `${n}${t.unit[u]}${ago ? t.ago : ''}`
}

// ── The board (apps after 1.0.1) ──────────────────────────────────────────────────────────────
// One line per work: its mark, its name (cut with "…" only when the name itself is too long) and how
// long it has been at it (working: since it started, when the PC knows; asking and finished: since then).
// Questions first, then working, then finished. When more works exist than lines, the last line says how
// many and of which kind. The expanded view has the same board with the works' latest words under the
// first of them. Nothing is lined up with spaces: in WIDGET_LAYOUT the marks and the times are columns of
// their own; in the older layouts the time follows the name (" · 12분") and the words under a name are
// indented by two spaces, which reads the same whether the glasses draw them narrower or wider.
// A board line: `title` (mark, name, time), `words` (latest words of the title above), `note` (no mark).
const INDENT = '  '

/** How the lines of one view are measured: the room of a name (given its time), of words, of a note, of a time. */
function styleOf(layout, view) {
  const v = layout[view]
  const list = v[BOARD[view].list[0]].width - FREE_PX
  if (layout.columns) return { columns: true, title: () => list, words: list, note: list, time: v[BOARD[view].time].width - FREE_PX }
  return { columns: false, title: (when) => list - textPx('● ') - (when ? textPx(` · ${when}`) : 0), words: list - textPx(INDENT), note: list, time: list / 2 }
}

/** The time of a row as it fits the style: "3분 전", or "3분" when the column is too narrow for it; in a column "-" when not known. */
function timeOf(r, st, t) {
  for (const s of [age(r.ago, t, r.state !== 'working'), age(r.ago, t, false)]) if (s && textPx(s) <= st.time) return s
  return st.columns ? '-' : ''
}

/**
 * A row's title line: its name and, in the expanded view, where it runs and whose it is (PC, bot) after
 * it when they fit without cutting the name short; the name cut with "…" only when it is too long.
 */
function titleOf(r, st, t, where) {
  const time = timeOf(r, st, t)
  const room = st.title(time)
  const parts = where ? [[r.pc, r.bot], [r.pc]].map((p) => p.filter(Boolean).join(' · ')).filter(Boolean) : []
  const min = Math.min(textPx(r.title), 160)
  for (const p of parts) if (room - textPx(` · ${p}`) >= min) return { kind: 'title', mark: MARK[r.state], text: `${fit(r.title, room - textPx(` · ${p}`))} · ${p}`, time }
  return { kind: 'title', mark: MARK[r.state], text: fit(r.title, room), time }
}
const note = (text) => ({ kind: 'note', text })
/** One board line as text in a layout without columns. */
const inline = (l) => (l.kind === 'title' ? `${l.mark} ${l.text}${l.time ? ` · ${l.time}` : ''}` : l.kind === 'words' ? INDENT + l.text : l.text)

/** Rows that are not shown, as one line: how many, and of which kind. */
function moreLine(left, t, max) {
  const n = left.answer + left.working + left.done
  const parts = ['answer', 'working', 'done'].filter((s) => left[s]).map((s) => t.part(t.state[s], left[s]))
  return fit(t.more(n, parts), max)
}

/** What is left over when `shown` rows are on the board and `counts` were counted. */
function leftOver(rows, shown, counts) {
  const left = { answer: 0, working: 0, done: 0 }
  for (const s of Object.keys(left)) {
    const all = Math.max(counts[s], rows.filter((r) => r.state === s).length)
    left[s] = all - shown.filter((r) => r.state === s).length
  }
  return left
}
const anyLeft = (left) => left.answer + left.working + left.done > 0

/** The card: one line per work, as many as `n` lines and 512 bytes hold. */
function cardBoard(rows, counts, n, st, t) {
  for (let k = Math.min(rows.length, n); k >= 0; k--) {
    const shown = rows.slice(0, k)
    const left = leftOver(rows, shown, counts)
    if (anyLeft(left) && k + 1 > n) continue
    const lines = [...shown.map((r) => titleOf(r, st, t, false)), ...(anyLeft(left) ? [note(moreLine(left, t, st.note))] : [])]
    if (byteLength(lines.map(st.columns ? (l) => l.text : inline).join('\n')) <= 512) return lines
  }
  return []
}

/**
 * The expanded view: `n` lines. Every plan from "all rows, one line each" down to "the first row only"
 * is laid out, and the best one taken: the most questions shown whole (their question sentence, at
 * least), then every work on the board when they all fit, else words under the first two works; then the
 * most works, then the most of the questions' words, then the most words.
 */
function expandedBoard(rows, counts, n, st, t) {
  const wide = st.words
  const cache = new Map()
  const words = (r, i, k) => {
    const key = `${i}:${k}`
    if (!cache.has(key)) cache.set(key, r.state === 'answer' ? asking(r.line, wide, k) : excerpt(r.line, wide, k))
    return cache.get(key)
  }
  const whole = (r, i) => words(r, i, 99).length
  // A question counts as shown when all of its text is, or at least its last question sentence.
  const told = (r, i, k) => {
    const q = question(r.line)
    const got = words(r, i, k)
    return got.length === whole(r, i) || (!!q && got.join(' ').includes(q))
  }
  const firstTwo = rows.map((r, i) => i).filter((i) => rows[i].state !== 'answer').slice(0, 2)
  let best
  for (let k = Math.min(rows.length, n); k >= 1; k--) {
    const shown = rows.slice(0, k)
    const left = leftOver(rows, shown, counts)
    let free = n - k - (anyLeft(left) ? 1 : 0)
    if (free < 0) continue
    const give = shown.map(() => 0)
    const more = (i, upTo) => {
      const want = Math.min(upTo, give[i] + free)
      const got = words(shown[i], i, want).length
      if (got > give[i]) (free -= got - give[i]), (give[i] = got)
    }
    // Questions: all of the text when all of it fits; else as much as makes the question whole, then a line
    // under the first two works, then what leads up to the questions.
    const least = (r, i) => { for (let m = 1; m < whole(r, i); m++) if (told(r, i, m)) return m; return whole(r, i) }
    shown.forEach((r, i) => r.state === 'answer' && more(i, whole(r, i) <= free ? whole(r, i) : least(r, i)))
    for (const i of firstTwo) if (i < k) more(i, 1)
    shown.forEach((r, i) => r.state === 'answer' && more(i, whole(r, i)))
    shown.forEach((r, i) => more(i, 1))
    shown.forEach((r, i) => r.state !== 'answer' && more(i, 2))
    shown.forEach((r, i) => more(i, whole(r, i))) // room to spare: the whole text, first rows first
    const asking = shown.map((r, i) => i).filter((i) => shown[i].state === 'answer')
    const score = [
      asking.filter((i) => give[i] && told(shown[i], i, give[i])).length, anyLeft(left) ? 0 : 1, firstTwo.filter((i) => give[i]).length, k,
      asking.reduce((s, i) => s + give[i], 0), give.reduce((a, b) => a + b, 0),
    ]
    const j = best ? score.findIndex((x, i) => x !== best.score[i]) : -1
    if (!best || (j >= 0 && score[j] > best.score[j])) best = { score, shown, give, left }
  }
  if (!best) return [note(moreLine(leftOver(rows, [], counts), t, st.note))]
  const lines = best.shown.flatMap((r, i) => [titleOf(r, st, t, true), ...words(r, i, best.give[i]).map((text) => ({ kind: 'words', text }))])
  return anyLeft(best.left) ? [...lines, note(moreLine(best.left, t, st.note))] : lines
}

// ── What is left of the AI account (1.0.6) ───────────────────────────────────────────────────
// The glasses' bot screen shows the tightest limit on its header ("주간 38% 남음", plugin screens.ts
// windowText); the Widget shows the same words on the board's last line, in every layout with measured
// lines (no new container: apps from 1.0.2 get it). A view carries `limit` from a bridge that knows it
// (bridge usage.ts tightest); an older bridge sends none and the Widget shows none. A reading older than
// 30 minutes, or a window reset since, is no number to show.
/** At or below this percent: "! " in front (plugin screens.ts USAGE_LOW). */
export const LIMIT_LOW = 25
const LIMIT_OLD_MS = 30 * 60_000
const KINDS = ['session', 'weekly', 'monthly', 'model']
/** The view's limit when it is well formed and still trusted at the PC's `now`; else undefined. */
function limitOf(v) {
  const l = v?.limit
  if (!l || typeof l !== 'object' || !KINDS.includes(l.kind) || typeof l.left !== 'number' || typeof l.at !== 'number') return undefined
  const [left, at, minutes, now] = [Number(l.left), Number(l.at), Number(l.minutes) || 0, Number(v.now) || Date.now()]
  if (!Number.isInteger(left) || left < 0 || left > 100 || !(at > 0) || now - at > LIMIT_OLD_MS) return undefined
  if (Number(l.resetsAt) > 0 && Number(l.resetsAt) <= now) return undefined
  const model = l.kind === 'model' ? norm(l.model) : ''
  if (l.kind === 'model' && !/^[A-Za-z][A-Za-z0-9 .-]{0,19}$/.test(model)) return undefined
  return { kind: l.kind, model, minutes, left, pc: norm(v.pc) }
}
/**
 * "주간 38% 남음", "5시간 12% 남음", "! 주간 6% 남음" (the glasses' words); in `max` px a model's own limit
 * drops "주간" ("! Fable 0% 남음": the card's names column is 174 px).
 */
function limitText(l, t, max = Infinity) {
  const w = l.kind === 'session' ? t.window.session(l.minutes >= 60 ? Math.round(l.minutes / 60) : 0) : l.kind === 'model' ? t.window.model(l.model) : t.window[l.kind]
  const say = (name) => (l.left <= LIMIT_LOW ? '! ' : '') + t.left(name, l.left)
  const full = say(w)
  return textPx(full) <= max || l.kind !== 'model' ? fit(full, max) : fit(say(l.model), max)
}
/**
 * 1.0.7: a hub also tells the limits of the PCs it reaches (`limits`: [{pc, kind, ...}], bridge pcs.ts
 * widgetLimits), each checked like its own. Only apps after 1.0.6 get them: what an older app is answered stays
 * what it was, and a view's `limit` is only ever the PC's own (an older relay names it after the view's PC).
 */
const LAST_WITHOUT_PCS = 1_000_006
const MAX_LIMITS = 8
const limitsOf = (v) => (Array.isArray(v?.limits) ? v.limits.slice(0, MAX_LIMITS) : [])
  .map((l) => (l && typeof l === 'object' && norm(l.pc) ? limitOf({ limit: l, now: v.now, pc: l.pc }) : undefined))
/**
 * One line for the board: the lowest of the PCs' limits (the one closest to running out); in the expanded
 * view the PC it is on, when several PCs tell different ones. Null when no PC tells one. `others`: also the
 * PCs a hub reaches (apps after 1.0.6).
 */
function limitLines(views, t, layout, others = false) {
  const all = (others ? views.flatMap((v) => [limitOf(v), ...limitsOf(v)]) : views.map(limitOf)).filter(Boolean)
  if (!all.length) return null
  const low = all.sort((a, b) => a.left - b.left || b.minutes - a.minutes)[0]
  const [cw, ew] = [styleOf(layout, 'card').note, styleOf(layout, 'expanded').note]
  const text = limitText(low, t, ew)
  const differ = new Set(all.map((l) => limitText(l, t))).size > 1
  const where = differ && low.pc ? `${text} · ${low.pc}` : text
  return { card: limitText(low, t, cw), expanded: textPx(where) <= ew ? where : text }
}
/** `lines` with the limit as the view's last line (`n` lines in all), empty lines between. */
const withLimit = (lines, n, text) => (text ? [...lines, ...Array(Math.max(0, n - 1 - lines.length)).fill(note('')), note(text)] : lines)

/** Apps after 1.0.1 have a measured layout; the Even app names the version in a header. */
const versionOf = (version) => {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(version ?? '').trim())
  return m ? Number(m[1]) * 1e6 + Number(m[2]) * 1e3 + Number(m[3]) : 0
}
export const measuredLayout = (version) => versionOf(version) > 1_000_001
/** The layout of the app that asks: up to 1.0.1 none (cut in columns of characters), 1.0.2, 1.0.3, later WIDGET_LAYOUT. */
export const layoutFor = (version) => {
  const v = versionOf(version)
  return v <= 1_000_001 ? null : v === 1_000_002 ? LAYOUT_102 : v === 1_000_003 ? LAYOUT_103 : WIDGET_LAYOUT
}

/** The head on one line of the card when it fits; else the counts alone, and the rest on a line of the board. */
function headAnd(counts, off, t, max, line) {
  const head = t.count(counts)
  const full = head + (off ? t.some(off) : '')
  return textPx(full) <= max ? { head: full, foot: [] } : { head: fit(head, max), foot: off ? [fit(t.offLine(off), line)] : [] }
}

/**
 * The fields of a layout from the head and the board lines of both views. The names (and words, notes)
 * flow over the view's list containers; with columns, the marks and the times go to theirs, line for
 * line, empty where a line has none. Every field stays under 512 bytes.
 */
function fields(layout, head, card, ex) {
  const f = {}
  for (const [view, lines] of [['card', card], ['expanded', ex]]) {
    const b = BOARD[view]
    const text = lines.map(layout.columns ? (l) => l.text : inline)
    let i = 0
    for (const k of Object.keys(layout[view])) {
      if (k === 'head') f.head = head
      else if (k === b.mark) f[k] = lines.map((l) => (l.kind === 'title' ? l.mark : '')).join('\n').replace(/\n+$/, '')
      else if (k === b.time) f[k] = lines.map((l) => (l.kind === 'title' ? l.time : '')).join('\n').replace(/\n+$/, '')
      else (f[k] = text.slice(i, i + layout[view][k].lines).join('\n')), (i += layout[view][k].lines)
    }
  }
  for (const k of Object.keys(f)) f[k] = bytes(f[k])
  return f
}

/**
 * A head and texts, each from a new line (no rows: not linked, PC off, all quiet), in the measured layout;
 * `limit` ({card, expanded}) on the last line.
 */
function measuredText(layout, head, texts, limit) {
  const list = (view) => {
    const [st, n] = [styleOf(layout, view), linesOf(layout, view)]
    const last = limit ? fit(limit[view], st.note) : ''
    return withLimit(clamp(texts.flatMap((x) => wrap(x, st.note)), n - (last ? 1 : 0), st.note).map(note), n, last)
  }
  return fields(layout, fit(head, layout.card.head.width - FREE_PX), list('card'), list('expanded'))
}

/**
 * The Widget's fields (plugin/public/widget/manifest.json): always every field, "" when empty.
 * `version` is the app's (X-EvenHub-Plugin-Version): up to 1.0.1 the fields keep the old cut in
 * columns, one row per expanded item; after it, the board in measured lines, with the fields of the
 * app's layout (layoutFor).
 * A view may carry `now` (the PC's clock, for the times) and per row `since` (when a work started),
 * `bot` and `pc` (another PC's row); a bridge from before the board sends none of them and at most 4
 * rows: its working rows show no time, and the counts still name every work (the "more" line).
 */
export function widgetFields(views, off, lang, version) {
  const t = TEXT[lang === 'ko' ? 'ko' : 'en']
  const layout = layoutFor(version)
  if (!views.length) {
    const [head, top] = off ? [t.off, t.offMore] : [t.link, t.linkMore]
    if (layout) return measuredText(layout, head, [top])
    return { head, top, item1: top, item2: '', item3: '' }
  }
  const counts = { answer: 0, working: 0, done: 0 }
  const rank = { answer: 0, working: 1, done: 2 }
  const rows = []
  for (const v of views) {
    for (const k of Object.keys(counts)) counts[k] += Math.max(0, Number(v.counts?.[k]) || 0)
    const now = Number(v.now) || Date.now()
    for (const r of Array.isArray(v.rows) ? v.rows : []) {
      if (!r || !(r.state in rank)) continue
      const from = r.state === 'working' ? Number(r.since) : Number(r.at)
      rows.push({ ...r, pc: norm(r.pc) || (views.length > 1 ? norm(v.pc) : ''), title: norm(r.title), bot: norm(r.bot) === norm(r.title) ? '' : norm(r.bot), line: r.line, sort: Number(r.at) || 0, ago: from > 0 ? now - from : NaN })
    }
  }
  rows.sort((a, b) => rank[a.state] - rank[b.state] || b.sort - a.sort)
  if (!layout) {
    const row = (r, title, line) => (r ? `${MARK[r.state]} ${cut(r.title + (r.pc ? ` · ${r.pc}` : ''), title)}\n${cut(r.line, line)}` : '')
    return {
      head: t.count(counts) + (off ? t.some(off) : ''),
      top: rows.length ? row(rows[0], 28, 96) : t.idle,
      item1: rows.length ? row(rows[0], 46, 46) : t.idle,
      item2: row(rows[1], 46, 46),
      item3: row(rows[2], 46, 46),
    }
  }
  const [cs, es] = [styleOf(layout, 'card'), styleOf(layout, 'expanded')]
  const { head, foot } = headAnd(counts, off, t, layout.card.head.width - FREE_PX, cs.note)
  const limit = limitLines(views, t, layout, versionOf(version) > LAST_WITHOUT_PCS)
  if (!rows.length) return measuredText(layout, head, [t.idle, ...foot], limit)
  // Only one bot: its name on every row says nothing.
  if (new Set(rows.map((r) => r.bot || r.title)).size < 2) for (const r of rows) r.bot = ''
  // The limit takes the last line: the boards get one line less, and their "more" line counts what that leaves out.
  const [cn, en] = [linesOf(layout, 'card'), linesOf(layout, 'expanded')]
  const [cl, el] = limit ? [fit(limit.card, cs.note), fit(limit.expanded, es.note)] : ['', '']
  const card = withLimit([...cardBoard(rows, counts, cn - foot.length - (cl ? 1 : 0), cs, t), ...foot.map(note)], cn, cl)
  const ex = withLimit([...expandedBoard(rows, counts, en - foot.length - (el ? 1 : 0), es, t), ...foot.map(note)], en, el)
  return fields(layout, head, card, ex)
}

async function evenWidget(request, env, url, ip) {
  const codes = new Map()
  for (const c of (url.searchParams.get('code') || '').slice(0, 2000).split(',')) {
    const m = CODE.exec(c.trim())
    if (m && codes.size < MAX_PCS) codes.set(m[1], c.trim())
  }
  const raw = request.headers.get('x-evenhub-recipient-id') || ''
  const recipient = RECIPIENT.test(raw) ? raw : undefined
  const ids = [...codes.keys()]
  const got = await Promise.all(ids.map(async (id) => askPc(env, id, '/notify/widget', { code: codes.get(id), ...(recipient ? { recipient: await recipientFor(id, recipient) } : {}) }, ip)))
  if (recipient && got.some((g) => g.body)) {
    // A PC that is off cannot confirm its code now: it stays only if it was confirmed before.
    const key = `n:${await sha256(recipient)}`
    const was = await env.BRIDGES.get(key, 'json')
    await remember(env, key, was, ids.filter((id, i) => got[i].body || (!got[i].gone && was?.pcs.includes(id))))
  }
  return plain(200, widgetFields(got.flatMap((g) => (g.body ? [g.body] : [])), got.filter((g) => !g.body && !g.gone).length, url.searchParams.get('lang'), request.headers.get('x-evenhub-plugin-version')))
}

async function evenNotify(request, env, ip) {
  const none = () => plain(200, { notification: { available: false } })
  const recipient = request.headers.get('x-evenhub-recipient-id') || ''
  if (!RECIPIENT.test(recipient)) return none()
  let receivedIds = []
  try {
    const text = await request.text()
    if (text.length > 64 * 1024) return plain(413, { error: 'body too large' })
    const b = JSON.parse(text)
    if (Array.isArray(b?.receivedIds)) receivedIds = b.receivedIds.filter((x) => typeof x === 'string' && x.length <= 256).slice(0, 64)
  } catch {
    return plain(400, { error: 'body must be JSON' })
  }
  const hash = await sha256(recipient)
  // The Even app asks at most once a minute; a little room for restarts and several tries.
  if (await limited(env, 'LIMIT_REGISTER', 20, `n:${hash}`)) return tooMany()
  const key = `n:${hash}`
  const was = await env.BRIDGES.get(key, 'json')
  if (!Array.isArray(was?.pcs)) return none()
  const got = await Promise.all(was.pcs.map(async (id) => askPc(env, id, '/notify/poll', { recipient: await recipientFor(id, recipient), receivedIds }, ip)))
  // Unpaired on that PC: forget it here too. A PC that is off stays.
  await remember(env, key, was, got.some((g) => g.body || g.gone) ? was.pcs.filter((_, i) => !got[i].gone) : was.pcs)
  const rank = { answer: 0, failed: 1, report: 2, done: 3 }
  const offers = got.map((g) => g.body?.offer).filter((o) => o && typeof o.id === 'string' && o.id.trim() && o.id.length <= 256 && typeof o.description === 'string' && o.description.trim())
  offers.sort((a, b) => (a.tier || 0) - (b.tier || 0) || (rank[a.kind] ?? 9) - (rank[b.kind] ?? 9) || (a.at || 0) - (b.at || 0))
  const o = offers[0]
  if (!o) return none()
  return plain(200, { notification: { available: true, id: o.id, title: String(o.title ?? '').slice(0, 100), description: o.description.slice(0, 1000) } })
}

const tooMany = () => json(429, { error: 'too many requests, try again in a minute' }, { 'retry-after': '60' })

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const ip = request.headers.get('cf-connecting-ip') || 'unknown'
    if (url.pathname === '/healthz') return json(200, { ok: true })
    if (url.pathname === '/register' && request.method === 'POST') {
      if (await limited(env, 'LIMIT_REGISTER', 20, ip)) return tooMany()
      const r = await register(request, env)
      if (env.RL_DEBUG === '1') r.headers.set('x-relay-rl', lastMode)
      return r
    }
    if (url.pathname === '/even/widget' || url.pathname === '/even/notify') {
      const widget = url.pathname === '/even/widget'
      if (request.method !== (widget ? 'GET' : 'POST')) return plain(405, { error: 'method not allowed' })
      // Counted apart from the forwarding: many phones can share one address (mobile networks).
      if (await limited(env, 'LIMIT_FORWARD', 600, `e:${ip}`)) return tooMany()
      return widget ? evenWidget(request, env, url, ip) : evenNotify(request, env, ip)
    }
    const m = /^\/b\/([^/]+)(\/.*)?$/.exec(url.pathname)
    if (m) {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-headers': 'authorization, content-type, last-event-id, x-glass-client',
          'access-control-allow-methods': 'GET, POST, OPTIONS',
          'access-control-max-age': '600',
        } })
      }
      if (await limited(env, 'LIMIT_FORWARD', 600, ip)) return tooMany()
      return forward(request, env, m[1], m[2] || '/')
    }
    return json(404, { error: 'not found' })
  },
}
