// Serves the built plugin (plugin/dist) from the bridge's own origin, so the sideload URL, the
// app.json network whitelist entry and the API share one origin (no CORS, one Caddy site).
// The plugin bundle holds no secrets, so static files need no token.

import { readFile, stat } from 'node:fs/promises'
import { extname, join, normalize, sep } from 'node:path'
import type { ServerResponse } from 'node:http'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

/** Returns true when it answered the request from `root`. */
export async function serveStatic(root: string, pathname: string, res: ServerResponse, download = false): Promise<boolean> {
  const rel = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '')
  const file = join(root, rel === '' ? 'index.html' : rel)
  if (file !== root && !file.startsWith(root.endsWith(sep) ? root : root + sep)) return false
  const info = await stat(file).catch(() => null)
  if (!info?.isFile()) return false
  const ext = extname(file)
  if (download) {
    // One-off file handoff (/dl/<unguessable dir>/<file>): never cached, saved as a file.
    res.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-disposition': `attachment; filename="${file.split(sep).pop()!.replace(/"/g, '')}"`,
      'cache-control': 'no-store',
      'content-length': info.size,
    })
    res.end(await readFile(file))
    return true
  }
  res.writeHead(200, {
    'content-type': TYPES[ext] ?? 'application/octet-stream',
    // Hashed assets are immutable; index.html must always be revalidated to pick up new builds.
    'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
  })
  res.end(await readFile(file))
  return true
}
