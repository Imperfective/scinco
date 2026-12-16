// Loads the brand for both sites: the brand kit (brand/tokens.json, see brand/BRAND.md) plus site/theme/brand.json.
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

export function loadBrand() {
  const site = JSON.parse(readFileSync(resolve(here, 'brand.json'), 'utf8'))
  // Preview builds point the cross-links at the *.pages.dev addresses (website/deploy-pages.sh).
  if (process.env.SCINCO_SITE_URL) site.urls.site = process.env.SCINCO_SITE_URL.replace(/\/$/, '')
  if (process.env.SCINCO_DOCS_URL) site.urls.docs = process.env.SCINCO_DOCS_URL.replace(/\/$/, '')
  site.noindex = process.env.SCINCO_NOINDEX === '1'
  const kitDir = resolve(here, site.kit)
  const t = JSON.parse(readFileSync(resolve(kitDir, 'tokens.json'), 'utf8'))
  const kit = (p) => resolve(kitDir, p)
  return {
    ...site,
    kitDir,
    kit,
    tokens: t,
    name: t.name,
    nameKo: t.nameKo,
    wake: t.wakePhrase,
    tagline: t.tagline,
    // Files the sites serve, by public path → kit file.
    files: {
      '/logo.svg': kit(t.asset.lockup),
      '/logo-on-dark.svg': kit(t.asset.lockupOnDark),
      '/mark.svg': kit(t.asset.mark),
      '/favicon.svg': kit(t.asset.favicon),
      '/favicon-32.png': kit(t.asset.favicon32),
      '/favicon-16.png': kit('web/favicon-16.png'),
      '/apple-touch-icon.png': kit(t.asset.appleTouch),
      '/icon-192.png': kit(t.asset.icon192),
      '/icon-512.png': kit(t.asset.icon512),
      '/icon-maskable-512.png': kit(t.asset.maskable512),
      '/og-image.png': kit(t.asset.ogImage),
    },
  }
}
