import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'

// GLASS_EDITION=public builds the public app (../public/edition.json: name, relay origin); the
// default is the owner's private app (app.json).
const publicEdition = process.env.GLASS_EDITION !== 'private'
const app = JSON.parse(readFileSync(new URL('./app.json', import.meta.url), 'utf8'))
const edition = publicEdition ? JSON.parse(readFileSync(new URL('../edition.json', import.meta.url), 'utf8')) : null

// Relative base: the packed .ehpk is served from the app's own origin, not "/".
export default defineConfig({
  base: './',
  build: { target: 'es2022' },
  // Shown on the phone page and the glasses at start, and sent to the bridge (x-glass-client).
  define: {
    __APP_VERSION__: JSON.stringify(app.version),
    __EDITION__: JSON.stringify(publicEdition ? 'public' : 'private'),
    __APP_NAME__: JSON.stringify(edition?.appName ?? app.name),
    __DEFAULT_BRIDGE__: JSON.stringify(publicEdition ? '' : (app.permissions.find((p: { name: string }) => p.name === 'network')?.whitelist?.[0] ?? '')),
    __RELAY__: JSON.stringify(edition?.relayOrigin ?? ''),
    __CLI__: JSON.stringify(edition?.cli ?? 'scinco'),
    __DEFAULT_BOT__: JSON.stringify(edition?.defaultBotName ?? 'Glass'),
    __REPO__: JSON.stringify(edition?.repo ?? ''),
    __WAKE__: JSON.stringify(edition?.wakePhrase ?? null),
  },
})
