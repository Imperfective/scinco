// scinco.dev: the glasses demo, the copy buttons, the language menu and the scroll reveals. No dependencies (~4 KB).
// Without this script the page shows the static demo frame and every section; with prefers-reduced-motion the demo
// shows each script's final frame and nothing animates.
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

  // The install command for each system: the page has them one below the other; here they become tabs, starting with the visitor's own. A choice counts for the whole page.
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
  addEventListener('click', (e) => { if (!lang.contains(e.target)) lang.open = false })
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && lang.open) { lang.open = false; lang.querySelector('summary').focus() } })

  // The glasses demo.
  const screen = document.querySelector('[data-demo]')
  const data = document.getElementById('demo-data')
  const tabBar = document.querySelector('.tabs')
  if (!screen || !data || !tabBar) return
  const scripts = JSON.parse(data.textContent)
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n }
  let timer = 0, typing = 0, current = Object.keys(JSON.parse(data.textContent))[0], step = 0, pinned = false, visible = true

  function render(f, animate) {
    const head = el('div', 'g2-head'); head.append(el('span', 'g2-h', f.head), el('span', 'g2-r', f.right || ''))
    const main = el('div', 'g2-main' + (f.list ? ' full' : ''))
    const body = el('div', 'g2-body')
    if (f.level && animate) { const lv = el('div', 'g2-level'); for (let i = 0; i < 12; i++) lv.append(el('i')); body.append(lv) }
    const lines = (f.body || []).map((t) => body.appendChild(el('p', '', t)))
    if (f.bar != null) { const bar = el('div', 'g2-bar'); const fill = el('i'); bar.append(fill); body.append(bar)
      if (animate) requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.width = f.bar * 100 + '%' })); else fill.style.width = f.bar * 100 + '%' }
    main.append(body)
    const items = f.list || f.buttons || []
    const ul = el('ul', f.list ? 'g2-list' : 'g2-btns')
    items.forEach((t, i) => ul.append(el('li', i === f.focus ? 'on' : '', t)))
    if (f.list) body.append(ul); else main.append(ul)
    const hint = el('div', 'g2-hint', f.hint || '')
    screen.replaceChildren(head, main, hint)
    if (animate) screen.classList.remove('g2-fade'), void screen.offsetWidth, screen.classList.add('g2-fade')
    // Type the last body line (or all lines for the voice frame).
    clearInterval(typing)
    if (animate && f.type && lines.length) {
      const targets = f.level ? lines : [lines[lines.length - 1]]
      const texts = targets.map((p) => p.textContent)
      targets.forEach((p) => { p.textContent = '' })
      let li = 0, ci = 0
      targets[0].classList.add('caret-g2')
      typing = setInterval(() => {
        if (li >= targets.length) return clearInterval(typing)
        targets[li].textContent = texts[li].slice(0, ++ci)
        if (ci >= texts[li].length) { targets[li].classList.remove('caret-g2'); li++; ci = 0; if (targets[li]) targets[li].classList.add('caret-g2') }
      }, 45)
    }
  }

  function play() {
    clearTimeout(timer)
    const s = scripts[current]
    if (still) return render(s[s.length - 1], false)
    if (!visible || document.hidden) return
    render(s[step], true)
    timer = setTimeout(() => {
      step++
      if (step >= s.length) {
        step = 0
        if (!pinned) { // move on to the next scenario, like a carousel
          const i = tabsApi.tabs.findIndex((t) => t.dataset.tab === current)
          const next = tabsApi.tabs[(i + 1) % tabsApi.tabs.length]
          return tabsApi.select(next, false)
        }
      }
      play()
    }, s[step].ms)
  }

  const tabsApi = tablist(tabBar, (tab, user) => {
    current = tab.dataset.tab; step = 0
    if (user) pinned = true
    play()
  })
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([e]) => { const was = visible; visible = e.isIntersecting; if (visible && !was) play(); if (!visible) clearTimeout(timer) })
      .observe(screen)
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) play(); else clearTimeout(timer) })
  play()
})()
