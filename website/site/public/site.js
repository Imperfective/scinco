// scinco.dev: the install tabs, the copy buttons, the language menu and the scroll reveals; then loads hero/hero.js (the
// character and the glasses screens). No dependencies (~4 KB). Without this script the page shows still pictures, all
// three install commands and every section.
(() => {
  const root = document.documentElement
  root.classList.replace('no-js', 'js')
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches

  // Scroll reveals.
  const reveals = document.querySelectorAll('.reveal')
  if (still || !('IntersectionObserver' in window)) reveals.forEach((el) => el.classList.add('in'))
  else {
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target) }
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 })
    reveals.forEach((el) => io.observe(el))
  }

  // The character and the glasses screens in motion. Without it the pictures stay.
  const hero = document.querySelector('.hero')
  if (hero) import('/hero/hero.js').catch(() => root.classList.replace('js', 'no-js'))

  // Tabs with arrow keys (role=tablist).
  function tablist(list, onSelect) {
    const tabs = [...list.querySelectorAll('[role=tab]')]
    const select = (tab, user) => {
      tabs.forEach((t) => { t.setAttribute('aria-selected', String(t === tab)); t.tabIndex = t === tab ? 0 : -1 })
      onSelect(tab, user)
    }
    tabs.forEach((t, i) => {
      t.tabIndex = i === 0 ? 0 : -1
      t.addEventListener('click', () => select(t, true))
      t.addEventListener('keydown', (e) => {
        const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
        if (!d) return
        e.preventDefault()
        const n = tabs[(i + d + tabs.length) % tabs.length]
        n.focus(); select(n, true)
      })
    })
    return { tabs, select }
  }

  // The install command for each system: the page has them one below the other; here they become tabs, starting with the
  // visitor's own. A choice counts for the whole page.
  const boxes = [...document.querySelectorAll('[data-os-box]')]
  const osTabs = boxes.map((box) => tablist(box.querySelector('[role=tablist]'), (tab, user) => {
    if (user) pickOs(tab.dataset.os)
  }))
  function pickOs(os) {
    document.querySelectorAll('[data-os]:not([role=tab])').forEach((el) => { el.hidden = el.dataset.os !== os })
    for (const { tabs } of osTabs) tabs.forEach((t) => { t.setAttribute('aria-selected', String(t.dataset.os === os)); t.tabIndex = t.dataset.os === os ? 0 : -1 })
  }
  boxes.forEach((box) => { box.classList.add('os-on'); box.querySelector('[role=tablist]').hidden = false })
  if (boxes.length) pickOs(/^win/i.test(navigator.userAgentData?.platform || navigator.platform || '') ? 'powershell' : 'posix')

  // Copy the install command.
  document.querySelectorAll('[data-copy]').forEach((btn) => {
    const label = btn.textContent
    btn.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(btn.dataset.copy) } catch { return }
      btn.textContent = btn.dataset.done
      setTimeout(() => { btn.textContent = label }, 1800)
    })
  })

  // The language menu closes on Escape and on a click elsewhere.
  const lang = document.querySelector('details.lang')
  if (lang) addEventListener('click', (e) => { if (!lang.contains(e.target)) lang.open = false })
  if (lang) addEventListener('keydown', (e) => { if (e.key === 'Escape' && lang.open) { lang.open = false; lang.querySelector('summary').focus() } })
})()
