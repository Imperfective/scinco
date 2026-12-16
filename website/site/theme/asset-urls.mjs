// Cloudflare lets browsers keep fixed-name files for 4 hours, so new pages met old styles and scripts after a deploy.
// Every stylesheet, script and font is therefore requested as /name?v=<hash of the built file> (both sites), and so are
// the homepage's photos and the modules that its scripts load (/hero/, /live.js).
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** '/site.css' → '/site.css?v=1a2b3c4d5e', from the file's bytes in `dir`. */
export const versioned = (dir, path) => `${path}?v=${createHash('sha256').update(readFileSync(join(dir, path))).digest('hex').slice(0, 10)}`

// A quoted address from the root: a module a script loads, or a photo (/hero/).
const NAMED = /(["'`(])(\/(?:hero\/[\w.-]+\.(?:js|avif|webp)|live\.js))(\?[^"'`)]*)?/g

/** Writes the current hashes into a built script or stylesheet that names other files. */
export function stamp(dir, file) {
  const text = readFileSync(join(dir, file), 'utf8')
  writeFileSync(join(dir, file), text.replace(NAMED, (_, quote, path, query) => quote + versioned(dir, path) + (query ? '&' + query.slice(1) : '')))
}

/**
 * Throws when a built page or stylesheet asks for a stylesheet, script or font of this site without its current
 * hash. `hashed` matches paths whose file name already holds one (Astro's). Returns the number of references.
 */
export function checkAssetUrls(dir, hashed = /(?!)/) {
  const bad = []
  let count = 0
  for (const f of readdirSync(dir, { recursive: true }).map(String).filter((x) => /\.(html|css|js)$/.test(x))) {
    const text = readFileSync(join(dir, f), 'utf8')
    const refs = [
      ...(f.endsWith('.html') ? [...text.matchAll(/<(?:link|script|img)\b[^>]*?\s(?:href|src)\s*=\s*["']?([^"'\s>]+)/g)] : []),
      ...(f.endsWith('.html') ? [...text.matchAll(/\ssrcset="([^"]+)"/g)].flatMap((m) => m[1].split(',').map((s) => [, s.trim().split(/\s+/)[0]])) : []),
      ...(f.endsWith('.js') ? [] : [...text.matchAll(/url\(\s*["']?([^"')\s]+)/g), ...text.matchAll(/@import\s+["']([^"']+)/g)]),
    ].map((m) => m[1].replaceAll('&amp;', '&'))
    if (f.endsWith('.js')) for (const m of text.matchAll(NAMED)) refs.push(m[2] + (m[3] || '').replace(/&.*$/s, ''))
    for (const ref of refs) {
      if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(ref)) continue // another origin, data:
      const path = ref.replace(/[?#].*$/, '')
      if (!/\.(css|m?js|woff2?|ttf|otf)$/i.test(path) && !path.startsWith('/hero/')) continue
      count++
      if (hashed.test(path)) continue
      if (!path.startsWith('/') || !existsSync(join(dir, path)) || ref !== versioned(dir, path)) bad.push(`${f}: ${ref}`)
    }
  }
  if (bad.length) throw new Error(`stylesheets, scripts or fonts without their current ?v=<hash> (site/theme/asset-urls.mjs):\n  ${[...new Set(bad)].slice(0, 20).join('\n  ')}`)
  if (!count) throw new Error(`no stylesheet, script or font reference found in ${dir}`)
  return count
}
