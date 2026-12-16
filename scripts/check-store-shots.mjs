#!/usr/bin/env node
// The Even Hub store pictures must be the simulator's own captures: PNG, 576x288, RGBA, green UI, transparent
// background (Even Hub rejected black ones). No dependencies. Exits 1 and names every file that is not.
// usage: scripts/check-store-shots.mjs [folder with ko/ and en/, default website/store/screenshots]
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'

const dir = process.argv[2] ?? join(import.meta.dirname, '../website/store/screenshots')
const NAMES = ['01-chat.png', '02-choice.png', '03-sessions.png', '04-bots.png', '05-speak.png', '06-pcs.png']
const [W, H] = [576, 288]

function check(file) {
  const b = readFileSync(file)
  if (b.toString('latin1', 0, 8) !== '\x89PNG\r\n\x1a\n') throw new Error('not a PNG')
  const size = `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`
  if (size !== `${W}x${H}`) throw new Error(`${size}, must be ${W}x${H}`)
  if (b[24] !== 8 || b[25] !== 6) throw new Error('no alpha channel: must be 8-bit RGBA')
  if (b[28] !== 0) throw new Error('interlaced: not a simulator capture')
  const idat = []
  for (let at = 8; at < b.length; at += 12 + b.readUInt32BE(at)) {
    if (b.toString('latin1', at + 4, at + 8) === 'IDAT') idat.push(b.subarray(at + 8, at + 8 + b.readUInt32BE(at)))
  }
  const data = inflateSync(Buffer.concat(idat))
  const row = W * 4
  const px = Buffer.alloc(row * H)
  for (let y = 0; y < H; y++) {
    const filter = data[y * (row + 1)]
    for (let x = 0; x < row; x++) {
      const i = y * row + x
      const left = x >= 4 ? px[i - 4] : 0
      const up = y ? px[i - row] : 0
      const corner = x >= 4 && y ? px[i - row - 4] : 0
      const p = left + up - corner
      const [pl, pu, pc] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)]
      const paeth = pl <= pu && pl <= pc ? left : pu <= pc ? up : corner
      px[i] = data[y * (row + 1) + 1 + x] + [0, left, up, (left + up) >> 1, paeth][filter]
    }
  }
  let clear = 0
  let notGreen = 0
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] === 0) clear++
    else if (px[i + 1] === 0 || px[i] >= px[i + 1] || px[i + 2] >= px[i + 1]) notGreen++
  }
  const share = clear / (W * H)
  for (const [x, y] of [[0, 0], [W - 1, 0], [0, H - 1], [W - 1, H - 1]]) {
    if (px[(y * W + x) * 4 + 3] !== 0) throw new Error(`background is not transparent (corner ${x},${y})`)
  }
  if (share < 0.6) throw new Error(`only ${Math.round(share * 100)}% is transparent: the background is not`)
  if (share > 0.995) throw new Error('empty picture')
  if (notGreen) throw new Error(`${notGreen} visible pixels are not green`)
  return `${size} RGBA, ${(share * 100).toFixed(1)}% alpha 0, all visible pixels green`
}

let bad = 0
for (const lang of ['ko', 'en']) {
  const extra = existsSync(join(dir, lang)) ? readdirSync(join(dir, lang)).filter((f) => !NAMES.includes(f)) : []
  for (const name of [...NAMES, ...extra]) {
    try {
      if (extra.includes(name)) throw new Error('unexpected file')
      console.log(`ok    ${lang}/${name}: ${check(join(dir, lang, name))}`)
    } catch (err) {
      bad++
      console.error(`FAIL  ${lang}/${name}: ${err.message}`)
    }
  }
}
process.exit(bad ? 1 : 0)
