// @ts-check
// docs.scinco.dev: Astro Starlight, Korean at / and English at /en/.
// The brand (name, taglines, wake phrase, colours, fonts, logos, icons, glasses screens) comes from the brand kit
// (../brand, see brand/BRAND.md) through ../site/theme/load-brand.mjs, the same as the homepage.
import { defineConfig } from 'astro/config'
import starlight from '@astrojs/starlight'
import { unified } from '@astrojs/markdown-remark'
import { writeFileSync, copyFileSync, cpSync, mkdirSync } from 'node:fs'
import { brandCss } from '../site/theme/brand-css.mjs'
import { loadBrand } from '../site/theme/load-brand.mjs'
import { remarkBrandTokens } from './src/remark-brand-tokens.mjs'

const brand = loadBrand()
const here = (p) => new URL(p, import.meta.url)
mkdirSync(here('./src/styles/'), { recursive: true })
mkdirSync(here('./src/assets/'), { recursive: true })
mkdirSync(here('./public/screens/'), { recursive: true })
writeFileSync(here('./src/styles/brand.css'), brandCss(brand))
copyFileSync(brand.files['/logo.svg'], here('./src/assets/logo.svg'))
copyFileSync(brand.files['/logo-on-dark.svg'], here('./src/assets/logo-on-dark.svg'))
for (const f of ['/favicon.svg', '/favicon-32.png', '/apple-touch-icon.png', '/og-image.png', '/mark.svg']) copyFileSync(brand.files[f], here('./public' + f))
for (const [key, file] of Object.entries(brand.screens)) copyFileSync(file, here(`./public/screens/${key}.png`))
// Subset fonts made by site/tools/subset-fonts.sh (shared with the homepage).
cpSync(here('../site/public/fonts/'), here('./public/fonts/'), { recursive: true })
const tokens = { name: brand.name, wake: brand.wake, tagline: brand.tagline, urls: brand.urls, contact: brand.contact, security: brand.security }

const t = (ko, en) => ({ label: ko, translations: { en } })
const INTEGRATIONS = ['orca', 'vscode', 'claude-code', 'codex', 'cursor', 'antigravity', 'windsurf', 'opencode', 'jetbrains', 'zed', 'gemini-cli', 'neovim']

export default defineConfig({
  site: brand.urls.docs,
  markdown: { processor: unified({ remarkPlugins: [[remarkBrandTokens, tokens]] }) },
  integrations: [
    starlight({
      title: { ko: `${brand.name} 문서`, en: `${brand.name} Docs` },
      // The lockup (ink wordmark on light, cream on dark) replaces the title text.
      logo: { light: './src/assets/logo.svg', dark: './src/assets/logo-on-dark.svg', alt: brand.name, replacesTitle: true },
      favicon: '/favicon.svg',
      defaultLocale: 'root',
      locales: {
        root: { label: '한국어', lang: 'ko' },
        en: { label: 'English', lang: 'en' },
      },
      customCss: ['./src/styles/brand.css', './src/styles/starlight.css'],
      head: [
        { tag: 'link', attrs: { rel: 'icon', href: '/favicon-32.png', sizes: '32x32', type: 'image/png' } },
        { tag: 'link', attrs: { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' } },
        { tag: 'meta', attrs: { property: 'og:image', content: brand.urls.docs + '/og-image.png' } },
        { tag: 'meta', attrs: { name: 'twitter:card', content: 'summary_large_image' } },
        // Preview deploys (*.pages.dev) stay out of search engines.
        ...(brand.noindex ? [{ tag: 'meta', attrs: { name: 'robots', content: 'noindex' } }] : []),
        { tag: 'link', attrs: { rel: 'preload', href: '/fonts/Pretendard-Regular.woff2', as: 'font', type: 'font/woff2', crossorigin: '' } },
      ],
      lastUpdated: false,
      pagination: true,
      sidebar: [
        {
          ...t('시작하기', 'Getting started'),
          items: ['start/requirements', 'start/install', 'start/pairing', 'start/first-conversation'],
        },
        { ...t('안경에서 쓰기', 'Using Scinco on the glasses'), items: ['glasses/gestures', 'glasses/screens'] },
        { slug: 'bots-sessions' },
        { slug: 'voice' },
        { slug: 'security' },
        { ...t('연동', 'Integrations'), items: ['integrations', ...INTEGRATIONS.map((s) => `integrations/${s}`)] },
        { slug: 'troubleshooting' },
        { slug: 'privacy' },
        { slug: 'contributing' },
        { slug: 'changelog' },
      ],
    }),
  ],
})
