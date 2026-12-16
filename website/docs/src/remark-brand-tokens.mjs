// Replaces brand tokens in Markdown text, inline code and code blocks, so the wake phrase, prices and URLs live
// only in the brand kit and site/theme/brand.json. Tokens: %NAME% %WAKE% (Korean on ko pages, English on en pages; %WAKE_KO% %WAKE_EN%
// force one) %TAGLINE% %SECURITY% %GITHUB% %INSTALL_URL% %INSTALL_PS1_URL% %SITE% %CONTACT%.
export function remarkBrandTokens(brand) {
  return (tree, file) => {
    const en = /[\\/]content[\\/]docs[\\/](en|ja|zh)[\\/]/.test(file.path || file.history?.[0] || '')
    const lang = en ? 'en' : 'ko'
    const map = {
      NAME: brand.name,
      WAKE: brand.wake[lang],
      WAKE_KO: brand.wake.ko,
      WAKE_EN: brand.wake.en,
      TAGLINE: brand.tagline[lang],
      // Not live yet → a visible placeholder, never a dead address.
      SECURITY: brand.security || (en ? 'the security address (coming soon)' : '보안 신고 메일(곧 공개)'),
      GITHUB: brand.urls.github || (en ? 'GitHub (coming soon)' : 'GitHub (곧 공개)'),
      INSTALL_URL: brand.urls.install || (en ? '<install URL: coming soon>' : '<설치 주소: 곧 공개>'),
      INSTALL_PS1_URL: brand.urls.installWindows,
      SITE: brand.urls.site,
      CONTACT: brand.contact || (en ? 'our contact address (coming soon)' : '문의 메일(곧 공개)'),
    }
    const sub = (s) => s.replace(/%([A-Z0-9_]+)%/g, (m, k) => (k in map ? map[k] : m))
    const walk = (node) => {
      if (typeof node.value === 'string' && (node.type === 'text' || node.type === 'inlineCode' || node.type === 'code')) node.value = sub(node.value)
      if (typeof node.url === 'string') node.url = sub(node.url)
      if (node.children) node.children.forEach(walk)
    }
    walk(tree)
  }
}
