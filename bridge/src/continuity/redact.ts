// What never goes into the memory repo, and the check that runs before every push.
//
// redact(): rewrites secrets in text that is meant to be saved (conversations, summaries, memory).
// scan():   finds anything that still looks like a secret; the writer refuses to commit such a file
//           (fail closed: the file waits in quarantine and the glasses say why).
// The patterns grew from a real hand export (2026-12-16): tokens pasted in chat, pairing URLs,
// bearer headers and long hex values were all there.

export interface Finding { rule: string; at: number; sample: string }

interface Rule { id: string; re: RegExp; repl: string }

const RULES: Rule[] = [
  { id: 'pem', re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, repl: '[REDACTED_PRIVATE_KEY]' },
  { id: 'age-secret', re: /AGE-SECRET-KEY-1[0-9A-Z]{50,}/g, repl: '[REDACTED_AGE_KEY]' },
  { id: 'github', re: /\b(?:gh[opsur]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/g, repl: '[REDACTED_GH_TOKEN]' },
  { id: 'cloudflare', re: /\bcfut_[A-Za-z0-9]{20,}/g, repl: '[REDACTED_CF_TOKEN]' },
  { id: 'anthropic', re: /\bsk-an[t]-[A-Za-z0-9_-]{20,}/g, repl: '[REDACTED_KEY]' },
  { id: 'openai', re: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}/g, repl: '[REDACTED_KEY]' },
  { id: 'aws', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, repl: '[REDACTED_AWS_KEY]' },
  { id: 'slack', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, repl: '[REDACTED_SLACK_TOKEN]' },
  { id: 'google', re: /\bAIza[0-9A-Za-z_-]{35}\b/g, repl: '[REDACTED_GOOGLE_KEY]' },
  { id: 'stripe', re: /\b[rs]k_(?:live|test)_[A-Za-z0-9]{16,}/g, repl: '[REDACTED_KEY]' },
  { id: 'jwt', re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, repl: '[REDACTED_JWT]' },
  { id: 'scinco-device', re: /\b(?:g2d|scd)_[A-Za-z0-9_-]{20,}/g, repl: '[REDACTED_DEVICE_TOKEN]' },
  { id: 'pair-url', re: /\b(?:orca|scinco):\/\/pair\?[^\s"'<>)]+/g, repl: '[REDACTED_PAIR_URL]' },
  { id: 'bearer', re: /\b(Bearer|token)\s+([A-Za-z0-9._~+/-]{16,}=*)/gi, repl: '$1 [REDACTED]' },
  { id: 'url-secret', re: /([?&](?:token|t|key|api_key|apikey|access_token|secret|sig|signature|password)=)[^\s&"'<>]{8,}/gi, repl: '$1[REDACTED]' },
  { id: 'url-userinfo', re: /\b(https?:\/\/)[^\s/:@"']+:[^\s/@"']{6,}@/g, repl: '$1[REDACTED]@' },
  {
    id: 'assignment',
    re: /\b([A-Za-z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|ACCESS_?KEY|CLIENT_SECRET)[A-Za-z0-9_]*)(["']?\s*[:=]\s*["']?)([^\s"']{12,})/gi,
    repl: '$1$2[REDACTED]',
  },
  { id: 'long-hex', re: /\b[A-Fa-f0-9]{48,}\b/g, repl: '[REDACTED_HEX]' },
  // Pairing codes are short-lived but still not for a repo: "코드 123456", "code: 123-456".
  { id: 'pair-code', re: /((?:연결\s*코드|페어링\s*코드|pairing code|pair code)\D{0,12})\d{3}[- ]?\d{3}\b/gi, repl: '$1[REDACTED_CODE]' },
]

/** Extra patterns from the user's settings (`continuity.json` → `redact`), plain regex sources. */
export function compileExtra(sources: string[] = []): Rule[] {
  return sources.map((s, i) => ({ id: `user-${i + 1}`, re: new RegExp(s, 'g'), repl: '[REDACTED]' }))
}

export function redact(text: string, extra: Rule[] = []): string {
  let out = text
  for (const r of [...RULES, ...extra]) out = out.replace(r.re, r.repl)
  return out
}

/** Already-redacted markers are fine; anything else a rule matches is a finding. */
export function scan(text: string, extra: Rule[] = []): Finding[] {
  const found: Finding[] = []
  for (const r of [...RULES, ...extra]) {
    for (const m of text.matchAll(new RegExp(r.re.source, r.re.flags.includes('g') ? r.re.flags : r.re.flags + 'g'))) {
      if (/\[REDACTED[A-Z_]*\]/.test(m[0])) continue
      found.push({ rule: r.id, at: m.index ?? 0, sample: m[0].slice(0, 6) + '…' })
    }
  }
  // High-entropy runs that no rule names (random API keys): 32+ chars of mixed classes.
  for (const m of text.matchAll(/[A-Za-z0-9+/_-]{32,}={0,2}/g)) {
    const s = m[0]
    if (/\[REDACTED/.test(s) || !looksRandom(s)) continue
    found.push({ rule: 'entropy', at: m.index ?? 0, sample: s.slice(0, 6) + '…' })
  }
  return found
}

function looksRandom(s: string): boolean {
  if (/^[a-z_-]+$/i.test(s) && !/\d/.test(s)) return false // long identifiers, words
  if (/^[0-9a-f]{32,47}$/i.test(s)) return false // git SHAs, md5/sha1 style ids (sha256+ is long-hex above)
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(s)) return false // UUIDs
  if (/^[A-Za-z0-9]+(?:[-_/][A-Za-z0-9]+){3,}$/.test(s) && !/[A-Z].*\d|\d.*[A-Z]/.test(s)) return false // paths, slugs
  const counts = new Map<string, number>()
  for (const c of s) counts.set(c, (counts.get(c) ?? 0) + 1)
  let h = 0
  for (const n of counts.values()) h -= (n / s.length) * Math.log2(n / s.length)
  const classes = [/[a-z]/, /[A-Z]/, /\d/].filter((re) => re.test(s)).length
  return h > 4.2 && classes === 3
}

/** Files that never leave the PC, whatever their content. */
const DENY = [
  /(^|\/)\.env(\..*)?$/, /\.pem$/, /\.key$/, /\.p12$/, /\.pfx$/, /(^|\/)id_(rsa|ed25519|ecdsa|dsa)(\.pub)?$/,
  /(^|\/)bridge\.env(\.bak)?$/, /(^|\/)github\.json$/, /(^|\/)devices\.json$/, /(^|\/)tunnel\.json$/, /(^|\/)\.git(\/|$)/,
  /(^|\/)(credentials|secrets?)(\.[a-z]+)?$/i, /(^|\/)\.netrc$/, /(^|\/)\.npmrc$/, /(^|\/)node_modules\//,
]
export const deniedPath = (rel: string) => DENY.some((re) => re.test(rel))

/** Bot home files that are synced (everything else in the home stays local). */
const HOME_ALLOW = [/^(SOUL|MEMORY|NOTES|AGENTS|CLAUDE|HANDOVER|README)\.md$/i, /^bot\.json$/, /^memory\/.+\.(md|txt|json|ya?ml)$/i]
export const homeFileAllowed = (rel: string) => HOME_ALLOW.some((re) => re.test(rel)) && !deniedPath(rel)
