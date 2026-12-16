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
  ko: { count: (c) => `확인 ${c.answer} · 작업 ${c.working} · 완료 ${c.done}`, off: 'PC가 꺼져 있어요', offMore: '켜지면 다시 보여 드려요', link: '폰에서 Scinco를 열어 주세요', linkMore: '이 위젯을 내 PC와 연결해요', idle: '지금은 조용해요', some: (n) => ` · PC ${n}대 꺼짐` },
  en: { count: (c) => `Ask ${c.answer} · Busy ${c.working} · Done ${c.done}`, off: 'Your PC is off', offMore: 'Back when it is on again', link: 'Open Scinco on your phone', linkMore: 'to connect this widget to your PC', idle: 'All quiet', some: (n) => ` · ${n} PC off` },
}
const MARK = { answer: '●', working: '○', done: '■' }
const cols = (ch) => (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/.test(ch) ? 2 : 1)
/** Cut to a display width, and always under the Widget's 512 bytes per container. */
function cut(text, width) {
  let w = 0
  let out = ''
  for (const ch of String(text ?? '').replace(/\s+/g, ' ').trim()) {
    w += cols(ch)
    if (w > width - 1) return out.trimEnd() + '…'
    out += ch
  }
  return out
}

/** The Widget's fields (plugin/public/widget/manifest.json): always every field, "" when empty. */
export function widgetFields(views, off, lang) {
  const t = TEXT[lang === 'ko' ? 'ko' : 'en']
  if (!views.length) {
    const [head, top] = off ? [t.off, t.offMore] : [t.link, t.linkMore]
    return { head, top, item1: top, item2: '', item3: '' }
  }
  const counts = { answer: 0, working: 0, done: 0 }
  const rank = { answer: 0, working: 1, done: 2 }
  const rows = []
  for (const v of views) {
    for (const k of Object.keys(counts)) counts[k] += Number(v.counts?.[k]) || 0
    for (const r of Array.isArray(v.rows) ? v.rows : []) if (r && r.state in rank) rows.push({ ...r, pc: views.length > 1 ? v.pc : '' })
  }
  rows.sort((a, b) => rank[a.state] - rank[b.state] || (b.at || 0) - (a.at || 0))
  const row = (r, title, line) => (r ? `${MARK[r.state]} ${cut(r.title + (r.pc ? ` · ${r.pc}` : ''), title)}\n${cut(r.line, line)}` : '')
  return {
    head: t.count(counts) + (off ? t.some(off) : ''),
    top: rows.length ? row(rows[0], 28, 96) : t.idle,
    item1: rows.length ? row(rows[0], 46, 46) : t.idle,
    item2: row(rows[1], 46, 46),
    item3: row(rows[2], 46, 46),
  }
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
  return plain(200, widgetFields(got.flatMap((g) => (g.body ? [g.body] : [])), got.filter((g) => !g.body && !g.gone).length, url.searchParams.get('lang')))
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
