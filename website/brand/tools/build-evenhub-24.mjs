// Even Hub store icon: 24x24, 1-bit. Rules (hub.evenrealities.com/docs/build/design-guidelines, "The store icon"):
// every pixel fully on or off, every lit pixel part of a 2x2 lit block (strokes >= 2 px), fill the canvas edge to
// edge. Drawn on a 12x12 grid and doubled, so the 2x2 rule holds by construction; the face is cut out (unlit).
// Writes true 1-bit greyscale PNGs (lit = white) plus an inverted copy and a 10x preview. usage: node brand/tools/build-evenhub-24.mjs
import { writeFileSync } from 'node:fs'
import { deflateSync, crc32 } from 'node:zlib'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../icon')
// '#' lit. Big round head (eyes cut out; a 2 px mouth read as a hole, so none), chubby body, two legs, tail curling up on the left.
const GRID = [
  '......####..',
  '.....######.',
  '....########',
  '.#..##.##.##',
  '#...########',
  '#...########',
  '#....######.',
  '##.#######..',
  '.#########..',
  '..#######...',
  '..##...##...',
  '..##...##...',
]
const S = 24, px = Array.from({ length: S }, (_, y) => Array.from({ length: S }, (_, x) => GRID[y >> 1][x >> 1] === '#'))

// validate the store rules
const lit = (x, y) => px[y]?.[x] === true
for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (lit(x, y)) {
  const ok = [[0, 0], [-1, 0], [0, -1], [-1, -1]].some(([dx, dy]) => lit(x + dx, y + dy) && lit(x + dx + 1, y + dy) && lit(x + dx, y + dy + 1) && lit(x + dx + 1, y + dy + 1))
  if (!ok) throw new Error(`pixel ${x},${y} is not part of a 2x2 block`)
}
const edges = [px[0].some(Boolean), px[S - 1].some(Boolean), px.some((r) => r[0]), px.some((r) => r[S - 1])]
if (!edges.every(Boolean)) throw new Error('icon does not reach every edge')

// minimal PNG encoder: greyscale, bit depth 1 or 8
function png(w, h, depth, rows, type = 0) {
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const b = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(b)); return Buffer.concat([l, b, c]) }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = depth; ihdr[9] = type
  const raw = Buffer.concat(rows.map((r) => Buffer.concat([Buffer.from([0]), r])))
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
const bits = (on) => px.map((r) => { const b = Buffer.alloc(S / 8); r.forEach((v, x) => { if (v === on) b[x >> 3] |= 0x80 >> (x & 7) }); return b })
writeFileSync(join(OUT, 'evenhub-store-24.png'), png(S, S, 1, bits(true)))           // lit = white on black
writeFileSync(join(OUT, 'evenhub-store-24-inverted.png'), png(S, S, 1, bits(false)))  // lit = black on white
const Z = 10, big = Array.from({ length: S * Z }, (_, y) => Buffer.from(Array.from({ length: S * Z }, (_, x) => (px[Math.floor(y / Z)][Math.floor(x / Z)] ? 255 : 0))))
writeFileSync(join(OUT, 'evenhub-store-24-preview-10x.png'), png(S * Z, S * Z, 8, big))
// upload variants for the portal ("24 x 24 px monochrome PNG"): white mascot, only IHDR/IDAT/IEND chunks
const scaled = (k) => Array.from({ length: S * k }, (_, y) => Array.from({ length: S * k }, (_, x) => px[Math.floor(y / k)][Math.floor(x / k)]))
const g8 = (k) => scaled(k).map((r) => Buffer.from(r.map((v) => (v ? 255 : 0))))
const rgba = (k) => scaled(k).map((r) => Buffer.concat(r.map((v) => Buffer.from(v ? [255, 255, 255, 255] : [0, 0, 0, 0]))))
writeFileSync(join(OUT, 'evenhub-store-24-1bit.png'), png(S, S, 1, bits(true)))
writeFileSync(join(OUT, 'evenhub-store-24-gray8.png'), png(S, S, 8, g8(1)))
writeFileSync(join(OUT, 'evenhub-store-24-rgba.png'), png(S, S, 8, rgba(1), 6))
writeFileSync(join(OUT, 'evenhub-store-24-1bit-preview-96.png'), png(96, 96, 8, g8(4)))
writeFileSync(join(OUT, 'evenhub-store-24-gray8-preview-96.png'), png(96, 96, 8, g8(4)))
writeFileSync(join(OUT, 'evenhub-store-24-rgba-preview-96.png'), png(96, 96, 8, rgba(4), 6))
console.log(GRID.map((r) => r.replace(/#/g, '██').replace(/\./g, '  ')).join('\n'))
console.log('ok: 24x24 1-bit, every lit pixel in a 2x2 block, reaches all four edges')
