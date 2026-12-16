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
//   GET  /healthz                           {ok: true}
//   Rate limits per client IP: /register 20/min, /b/... 600/min (a phone long-polls and sends voice
//   in ~0.7 s chunks, well under that). 429 beyond.
//
// What it sees: TLS ends at Cloudflare, so while a request passes through, this Worker has the
// request path, headers (including the device's bearer token) and bodies (prompts, replies, voice
// clips) in memory. It writes none of it anywhere: no console.log, observability off in
// wrangler.toml, no analytics. What it stores (KV, per bridge): id, current tunnel URL,
// sha256(secret), the relay key, last registration time.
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
