// Which bridge to talk to. A packed .ehpk runs from the Even app's own local origin (e.g.
// http://127.0.0.1:25955), which is never a bridge, so only an explicit `?bridge=` (development)
// may point at a loopback or private address.

declare const __DEFAULT_BRIDGE__: string
/** Private edition: the owner's bridge (app.json's network whitelist, set at build). Public: none. */
export const DEFAULT_BRIDGE = typeof __DEFAULT_BRIDGE__ === 'string' ? __DEFAULT_BRIDGE__ : 'https://bridge.example.com'

/** Loopback, private-network, `.local` or non-http(s) addresses. */
export function isLocal(url: string): boolean {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return true
  }
  if (!/^https?:$/.test(u.protocol)) return true
  const h = u.hostname.replace(/^\[|\]$/g, '')
  return (
    h === 'localhost' || h === '::1' || h === '0.0.0.0' || h.endsWith('.local') ||
    /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
    /^169\.254\./.test(h) || /^f[cd]/i.test(h)
  )
}

/** `?bridge=` > a saved non-local URL > this page's origin if it is the bridge > DEFAULT_BRIDGE. */
export function pickBridgeUrl(o: { param?: string | null; saved?: string | null; origin?: string }): string {
  if (o.param) return o.param.replace(/\/+$/, '')
  if (o.saved && !isLocal(o.saved)) return o.saved.replace(/\/+$/, '')
  if (o.origin === DEFAULT_BRIDGE) return o.origin
  return DEFAULT_BRIDGE
}

// ── Public edition ──────────────────────────────────────────────────────────────────────────
// The phone types the "PC address" the PC prints (`scinco pair`):
//  - a bridge id "abcd-efgh-jkmn" → through the relay: <relay>/b/<id> (fixed origin, the relay
//    follows the PC's tunnel when its URL changes);
//  - quick-tunnel words "seasonal-deck-org-unless" (or the whole trycloudflare URL) → that tunnel;
//  - any other https URL (the user's own named tunnel) as it is.

export const BRIDGE_ID = /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/

export function resolveAddress(input: string, relay: string): { url: string; id?: string } | null {
  const s = input.trim().toLowerCase().replace(/\s+/g, '').replace(/\/+$/, '')
  if (!s) return null
  if (BRIDGE_ID.test(s)) return relay ? { url: `${relay.replace(/\/+$/, '')}/b/${s}`, id: s } : null
  if (/^https?:\/\//.test(s)) {
    try {
      const u = new URL(s)
      return u.protocol === 'https:' || isLocal(s) ? { url: `${u.origin}${u.pathname.replace(/\/+$/, '')}` } : null
    } catch {
      return null
    }
  }
  if (/^[a-z0-9]+(-[a-z0-9]+){1,7}$/.test(s)) return { url: `https://${s}.trycloudflare.com` }
  if (/^[a-z0-9-]+\.trycloudflare\.com$/.test(s)) return { url: `https://${s}` }
  return null
}
