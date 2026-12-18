// The Scinco icons (scripts/evenhub-icon.mjs) must pass the store's icon rules, the strictest the Even docs give:
// 24x24, every pixel transparent or opaque #F4F4F4, lit pixels in 2x2 blocks (same checks as evenhub-cli 0.3.1).
// - images/evenhub/scinco-icon-24.png: the store listing icon, or the Even app keeps the placeholder (four squares).
// - plugin/public/widget/icon.png: the Widget's status icon ("icon" in widget/manifest.json, docs/build/widgets).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateSync } from 'node:zlib'
// @ts-ignore: plain .mjs script
import { GRID, WIDGET_ICON, checkIcon, iconPng } from '../../scripts/evenhub-icon.mjs'

const plugin = fileURLToPath(new URL('..', import.meta.url))

function decode(buf: Buffer) {
  assert.deepEqual([...buf.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], 'PNG')
  assert.equal(buf.toString('ascii', 12, 16), 'IHDR')
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20)
  assert.deepEqual([buf[24], buf[25]], [8, 6], 'RGBA 8-bit')
  const idat: Buffer[] = []
  for (let o = 8; o < buf.length;) {
    const len = buf.readUInt32BE(o), type = buf.toString('ascii', o + 4, o + 8)
    if (type === 'IDAT') idat.push(buf.subarray(o + 8, o + 8 + len))
    o += 12 + len
  }
  const raw = inflateSync(Buffer.concat(idat))
  return { w, h, px: (x: number, y: number) => { assert.equal(raw[y * (w * 4 + 1)], 0); const i = y * (w * 4 + 1) + 1 + x * 4; return [...raw.subarray(i, i + 4)] } }
}

// The icon rules; returns the lit pixels.
function rules(buf: Buffer, name: string) {
  assert.ok(buf.length <= 1024 * 1024, name)
  const { w, h, px } = decode(buf)
  assert.deepEqual([w, h], [24, 24], name)
  const lit: boolean[][] = []
  for (let y = 0; y < 24; y++) {
    lit.push([])
    for (let x = 0; x < 24; x++) {
      const [r, g, b, a] = px(x, y)
      if (a === 0) { lit[y].push(false); continue }
      assert.deepEqual([r, g, b, a], [0xf4, 0xf4, 0xf4, 0xff], `${name} pixel (${x}, ${y})`)
      lit[y].push(true)
    }
  }
  checkIcon(lit)
  return lit
}
const drawn = (lit: boolean[][], grid: string[]) => lit.every((r, y) => r.every((v, x) => v === (grid[y >> 1][x >> 1] === '#')))

test('Even Hub icon: 24x24, opaque #F4F4F4 or transparent, 2x2 blocks, the mascot grid', () => {
  const lit = rules(readFileSync(new URL('../../images/evenhub/scinco-icon-24.png', import.meta.url)), 'listing icon')
  assert.ok(drawn(lit, GRID))
  assert.throws(() => checkIcon(lit.map((r, y) => r.map((v, x) => v || (x === 0 && y === 0)))), /2x2 block/)
})

test('Widget icon: what the generator writes, the mascot', () => {
  assert.equal(WIDGET_ICON, 'public/widget/icon.png')
  const buf = readFileSync(join(plugin, WIDGET_ICON))
  assert.ok(buf.equals(iconPng(GRID)), `${WIDGET_ICON}: run node scripts/evenhub-icon.mjs`)
  assert.ok(drawn(rules(buf, WIDGET_ICON), GRID))
  // Only the Widget icon: the root icon.png of 1.0.5 is gone (nothing reads it).
  assert.ok(!existsSync(join(plugin, 'public/icon.png')))
})

test('Widget status icon: declared in the manifest, and in the build next to it', async () => {
  const m = JSON.parse(readFileSync(join(plugin, 'public/widget/manifest.json'), 'utf8'))
  // docs/build/widgets: a filename in widget/, no path separators or "..", distinct from the other Widget files.
  assert.equal(m.icon, 'icon.png')
  assert.doesNotMatch(m.icon, /[\\/]|\.\./)
  assert.ok(![m.layout, 'manifest.json', 'fixture.json'].includes(m.icon))
  const out = mkdtempSync(join(tmpdir(), 'scinco-icon-build-'))
  try {
    process.env.GLASS_EDITION = 'public'
    const { build } = await import('vite')
    await build({ root: plugin, configFile: join(plugin, 'vite.config.ts'), logLevel: 'silent', build: { outDir: out, emptyOutDir: true } })
    const built = JSON.parse(readFileSync(join(out, 'widget/manifest.json'), 'utf8'))
    assert.equal(built.icon, m.icon)
    assert.ok(drawn(rules(readFileSync(join(out, 'widget', built.icon)), 'build widget/' + built.icon), GRID))
    assert.ok(!existsSync(join(out, 'icon.png')))
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
})
