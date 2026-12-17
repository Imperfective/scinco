// @ts-check
// docs.scinco.dev: Astro Starlight, Korean at /, English at /en/, Japanese at /ja/ and Simplified Chinese
// at /zh/. Pages not translated into Japanese or Chinese are filled in with the English text at build time.
// The brand (name, taglines, wake phrase, colours, fonts, logos, icons, glasses screens) comes from the brand kit
// (../brand, see brand/BRAND.md) through ../site/theme/load-brand.mjs, the same as the homepage.
import { defineConfig } from 'astro/config'
import starlight from '@astrojs/starlight'
import { unified } from '@astrojs/markdown-remark'
import { writeFileSync, copyFileSync, cpSync, mkdirSync, readFileSync, readdirSync, existsSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkAssetUrls, versioned } from '../site/theme/asset-urls.mjs'
import { brandCss } from '../site/theme/brand-css.mjs'
import { loadBrand } from '../site/theme/load-brand.mjs'
import { remarkBrandTokens } from './src/remark-brand-tokens.mjs'

const brand = loadBrand()
const here = (p) => new URL(p, import.meta.url)
mkdirSync(here('./src/styles/'), { recursive: true })
mkdirSync(here('./src/assets/'), { recursive: true })
copyFileSync(brand.files['/logo.svg'], here('./src/assets/logo.svg'))
copyFileSync(brand.files['/logo-on-dark.svg'], here('./src/assets/logo-on-dark.svg'))
for (const f of ['/favicon.svg', '/favicon-32.png', '/apple-touch-icon.png', '/og-image.png', '/mark.svg']) copyFileSync(brand.files[f], here('./public' + f))
rmSync(here('./public/screens/'), { recursive: true, force: true })
cpSync(here('../screens/'), here('./public/screens/'), { recursive: true })
// Subset fonts made by site/tools/subset-fonts.sh (shared with the homepage).
rmSync(here('./public/fonts/'), { recursive: true, force: true })
cpSync(here('../site/public/fonts/'), here('./public/fonts/'), { recursive: true })
const font = (path) => versioned(fileURLToPath(here('./public/')), path)
writeFileSync(here('./src/styles/brand.css'), brandCss(brand, font))
// Starlight falls back to the default language (Korean), so Japanese and Chinese get the English page instead.
// The copies start with the marker below, are refreshed on every build and are git-ignored.
const MARK = '# generated from en/'
const root = here('./src/content/docs/')
const NOTE = { ja: 'このページはまだ翻訳されていないため、英語で表示しています。', zh: '本页尚未翻译，以英文显示。' }
for (const lang of ['ja', 'zh']) {
  for (const f of readdirSync(new URL('en/', root), { recursive: true }).map(String).filter((x) => /\.mdx?$/.test(x))) {
    const to = new URL(`${lang}/${f}`, root)
    if (existsSync(to) && !readFileSync(to, 'utf8').includes(MARK)) continue
    mkdirSync(dirname(fileURLToPath(to)), { recursive: true })
    const [, head, body] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(readFileSync(new URL(`en/${f}`, root), 'utf8').replaceAll('\r\n', '\n'))
    writeFileSync(to, `---\n${MARK}\n${head}\n---\n\n:::note\n${NOTE[lang]}\n:::\n${body}`)
  }
}
const tokens = { name: brand.name, wake: brand.wake, tagline: brand.tagline, urls: brand.urls, contact: brand.contact, security: brand.security }

const t = (ko, en, ja, zh) => ({ label: ko, translations: { en, ja, 'zh-CN': zh } })
const INTEGRATIONS = ['orca', 'claude-code', 'codex', 'opencode', 'gemini-cli', 'vscode', 'cursor', 'windsurf', 'antigravity', 'jetbrains', 'zed', 'neovim']

export default defineConfig({
  site: brand.urls.docs,
  markdown: { processor: unified({ remarkPlugins: [[remarkBrandTokens, tokens]] }) },
  integrations: [
    // Astro's own files have a hash in their name; the fonts get theirs as ?v=.
    { name: 'check-asset-urls', hooks: { 'astro:build:done': ({ dir }) => void checkAssetUrls(fileURLToPath(dir), /^\/_astro\//) } },
    starlight({
      title: { ko: `${brand.name} 문서`, en: `${brand.name} Docs`, ja: `${brand.name} Docs`, 'zh-CN': `${brand.name} Docs` },
      // The lockup (ink wordmark on light, cream on dark) replaces the title text.
      logo: { light: './src/assets/logo.svg', dark: './src/assets/logo-on-dark.svg', alt: brand.name, replacesTitle: true },
      favicon: '/favicon.svg',
      defaultLocale: 'root',
      locales: {
        root: { label: '한국어', lang: 'ko' },
        en: { label: 'English', lang: 'en' },
        ja: { label: '日本語', lang: 'ja' },
        zh: { label: '简体中文', lang: 'zh-CN' },
      },
      customCss: ['./src/styles/brand.css', './src/styles/starlight.css'],
      head: [
        { tag: 'link', attrs: { rel: 'icon', href: '/favicon-32.png', sizes: '32x32', type: 'image/png' } },
        { tag: 'link', attrs: { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' } },
        { tag: 'meta', attrs: { property: 'og:image', content: brand.urls.docs + '/og-image.png' } },
        { tag: 'meta', attrs: { name: 'twitter:card', content: 'summary_large_image' } },
        // Preview deploys (*.pages.dev) stay out of search engines.
        ...(brand.noindex ? [{ tag: 'meta', attrs: { name: 'robots', content: 'noindex' } }] : []),
        { tag: 'link', attrs: { rel: 'preload', href: font('/fonts/Pretendard-Regular.woff2'), as: 'font', type: 'font/woff2', crossorigin: '' } },
      ],
      lastUpdated: false,
      pagination: true,
      sidebar: [
        {
          ...t('시작하기', 'Getting started', 'はじめる', '开始使用'),
          items: ['start/requirements', 'start/install', 'start/pairing', 'start/first-conversation'],
        },
        { ...t('안경에서 쓰기', 'On the glasses', 'メガネで使う', '在眼镜上使用'), items: ['glasses/gestures', 'glasses/screens'] },
        { slug: 'notifications' },
        { slug: 'multi-pc' },
        { slug: 'bots-sessions' },
        { slug: 'voice' },
        { slug: 'security' },
        { ...t('연동', 'Integrations', '対応ツール', '支持的工具'), items: ['integrations', ...INTEGRATIONS.map((s) => `integrations/${s}`)] },
        { slug: 'troubleshooting' },
        { slug: 'privacy' },
        { slug: 'contributing' },
        { slug: 'changelog' },
      ],
    }),
  ],
})
