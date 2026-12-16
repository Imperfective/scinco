// The Even Hub icon (images/evenhub/scinco-icon-24.png) must pass the server's icon rules, or the
// Even app keeps showing the placeholder (four squares). Same checks as evenhub-cli 0.3.1.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
// @ts-ignore: plain .mjs script
import { GRID, checkIcon } from '../../scripts/evenhub-icon.mjs'

function decode(buf: Buffer) {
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

test('Even Hub icon: 24x24, opaque #F4F4F4 or transparent, 2x2 blocks, the mascot grid', () => {
  const buf = readFileSync(new URL('../../images/evenhub/scinco-icon-24.png', import.meta.url))
  assert.ok(buf.length <= 1024 * 1024)
  const { w, h, px } = decode(buf)
  assert.deepEqual([w, h], [24, 24])
  const lit: boolean[][] = []
  for (let y = 0; y < 24; y++) {
    lit.push([])
    for (let x = 0; x < 24; x++) {
      const [r, g, b, a] = px(x, y)
      if (a === 0) { lit[y].push(false); continue }
      assert.deepEqual([r, g, b, a], [0xf4, 0xf4, 0xf4, 0xff], `pixel (${x}, ${y})`)
      lit[y].push(true)
      assert.equal(GRID[y >> 1][x >> 1], '#')
    }
  }
  checkIcon(lit)
  assert.throws(() => checkIcon(lit.map((r, y) => r.map((v, x) => v || (x === 0 && y === 0)))), /2x2 block/)
})
