// The Scinco icons: 신코, the Scinco dot mascot, as 24x24 PNGs, #F4F4F4 on transparent.
// - images/evenhub/scinco-icon-24.png: the store listing icon (the app's icon in Even Hub). It is set in the
//   listing, not in the .ehpk: `evenhub update --icon` or the portal (Edit listing).
// - plugin/public/widget/icon.png: the Widget's status icon, named by "icon" in widget/manifest.json
//   (hub.evenrealities.com/docs/build/widgets: "For a status icon, add "icon": "icon.png" to the manifest and
//   bundle the file under widget/. Design it at 24 × 24 px.").
// - plugin/public/icon.png: the package-root app icon of the quickstart's project layout
//   (docs/get-started/quickstart/first-app: "public/icon.png ← greyscale app icon (24×24)").
//   Mirrored (the tail on the right) on purpose, so the glasses tell which of the two files a place shows.
// The two package icons are a test of where the glasses menu takes Scinco's icon from; no field in app.json
// names an icon. All three follow the store icon rules, the strictest the docs give (evenhub-cli 0.3.1 README
// "Icon rules", docs/build/design-guidelines "The store icon"):
//   PNG <= 1 MB, exactly 24x24, every pixel fully transparent or opaque #F4F4F4, lit pixels in
//   raster-aligned 2x2 blocks. A white (#FFFFFF) or black-background PNG is refused.
// Widget images are shown in 16 greys with transparency unlit (docs/build/widgets), so the same file fits there.
// Drawn on a 12x12 grid and doubled, so the 2x2 rule holds by construction; the eyes are cut out.
//   node scripts/evenhub-icon.mjs [outDir]   (listing icon and preview into outDir, default images/evenhub)
import { mkdirSync, writeFileSync } from 'node:fs'
import { deflateSync, crc32 } from 'node:zlib'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const out = resolve(process.argv[2] ?? join(root, 'images/evenhub'))

// '#' lit: big round head (eyes cut out), chubby body, two legs, the tail curling up on the left.
export const GRID = [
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
// The same mascot facing the other way: the tail curls up on the right.
export const MIRRORED = GRID.map((r) => [...r].reverse().join(''))
// Where each icon goes in the plugin project (Vite copies public/ into the build as is).
export const PACKAGE_ICONS = [
  { file: 'public/widget/icon.png', grid: GRID },
  { file: 'public/icon.png', grid: MIRRORED },
]
const S = 24
const LIT = [0xf4, 0xf4, 0xf4, 0xff]
const litOf = (grid) => Array.from({ length: S }, (_, y) => Array.from({ length: S }, (_, x) => grid[y >> 1][x >> 1] === '#'))

// The same checks as evenhub-cli's, in its order: colour first, then 2x2 blocks consumed in raster order.
export function checkIcon(px) {
  if (px.length !== S || px.some((r) => r.length !== S)) throw new Error('icon must be 24x24')
  const used = px.map((r) => r.map(() => false))
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    if (!px[y][x] || used[y][x]) continue
    if (x === S - 1 || y === S - 1 || !px[y][x + 1] || !px[y + 1][x] || !px[y + 1][x + 1]) throw new Error(`icon pixel (${x}, ${y}) must start a complete 2x2 block`)
    used[y][x] = used[y][x + 1] = used[y + 1][x] = used[y + 1][x + 1] = true
  }
}

function png(w, h, rows) { // RGBA 8-bit, filter 0, only IHDR/IDAT/IEND
  const chunk = (t, d) => {
    const l = Buffer.alloc(4); l.writeUInt32BE(d.length)
    const b = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(b))
    return Buffer.concat([l, b, c])
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6
  const raw = Buffer.concat(rows.map((r) => Buffer.concat([Buffer.from([0]), r])))
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
const rgba = (lit, k, bg) => Array.from({ length: S * k }, (_, y) => Buffer.concat(Array.from({ length: S * k }, (_, x) =>
  Buffer.from(lit[Math.floor(y / k)][Math.floor(x / k)] ? LIT : bg))))

// The 24x24 icon of a grid: #F4F4F4 on transparent. Throws if it breaks the 2x2 rule.
export function iconPng(grid) {
  const lit = litOf(grid)
  checkIcon(lit)
  return png(S, S, rgba(lit, 1, [0, 0, 0, 0]))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  mkdirSync(out, { recursive: true })
  // The listing upload file.
  writeFileSync(join(out, 'scinco-icon-24.png'), iconPng(GRID))
  // A 10x preview on the Even app's dark tile, for eyes only (not for upload).
  writeFileSync(join(out, 'scinco-icon-preview-240.png'), png(S * 10, S * 10, rgba(litOf(GRID), 10, [0x1c, 0x18, 0x30, 0xff])))
  // The icons inside the package.
  for (const { file, grid } of PACKAGE_ICONS) {
    const p = join(root, 'plugin', file)
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, iconPng(grid))
    console.log(`ok: ${p}`)
  }
  console.log(GRID.map((r) => r.replace(/#/g, '██').replace(/\./g, '  ')).join('\n'))
  console.log(`ok: ${join(out, 'scinco-icon-24.png')} (24x24, #F4F4F4 on transparent, 2x2 blocks)`)
}
