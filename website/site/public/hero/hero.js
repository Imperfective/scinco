// The hero. A drawn person wears the glasses (art.js, on a canvas); the camera goes into a lens, by the button or by
// scrolling, and there the visitor drives the app's own screens (live.js): the agent at work, its question, the answer, the
// result. Someone who does nothing is shown the answer once and then asked to try. Loaded by site.js.
// With prefers-reduced-motion nothing moves by itself: the button switches between the two pictures.
// (The build adds ?v=<hash> to the addresses of the two modules.)
import * as art from '/hero/art.js'

const hero = document.querySelector('.hero')
const { ui, says } = hero.dataset
const { camera, figure, frames, glow, lensOf, paint, sprite, CITY, VIEW, FIGURE, LENS, LENS_AT, TILT } = art

const $ = (s) => hero.querySelector(s)
const still = matchMedia('(prefers-reduced-motion: reduce)').matches
const say = JSON.parse($('.say').textContent)
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
const ramp = (x, a, b) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t) }
const stage = $('.hero-stage'), canvas = $('.art'), out = $('.out'), into = hero.querySelector('.worn'), spot = $('.spot'), screen = $('.lens-live')
const tryOn = $('.try'), off = $('.off'), person = $('.figure'), portrait = $('.figure img')
const c = canvas.getContext('2d')
let now = 0 // the time of the picture being drawn
let k = 0 // the camera: 0 the character, 1 through their glasses

// ---- The stage: its size, and where the lens is at the start and at the end ----
let W = 0, H = 0, dpr = 1, quality = 1, home, end, city, view, haze, cell = 3
const layer = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) })
/** Nodes drawn once, for drawImage. */
function picture(w, h, nodes, scale, x = 0, y = 0) {
  const el = layer(w, h), g = el.getContext('2d', { willReadFrequently: true }) // drawn by the processor: the graphics card has enough new to it at the start
  g.setTransform(scale, 0, 0, scale, x, y)
  paint(g, nodes)
  return el
}
function layout() {
  const s = stage.getBoundingClientRect()
  if (!s.width || !s.height) return
  W = s.width
  H = s.height
  dpr = Math.max(0.75, Math.min(devicePixelRatio || 1, 2, Math.sqrt(4.4e6 / (W * H))) * quality)
  canvas.width = Math.round(W * dpr)
  canvas.height = Math.round(H * dpr)
  const p = portrait.getBoundingClientRect(), l = spot.getBoundingClientRect(), f = portrait.offsetWidth / FIGURE[2]
  home = { s: f, x: p.left - s.left - FIGURE[0] * f, y: p.top - s.top - FIGURE[1] * f } // the figure's origin and scale
  end = { s: l.width / 128, x: l.left - s.left + l.width / 2, y: l.top - s.top + l.height / 2 }
  const cs = Math.max(W / CITY[0], H / CITY[1]) // as the still picture: object-fit cover at 70% 100%
  city = picture(W * dpr, H * dpr, art.city(), cs * dpr, (W - CITY[0] * cs) * 0.7 * dpr, (H - CITY[1] * cs) * dpr)
  // What they see: as large as the lens plus room to look around; and out of focus, for the rest of the stage.
  const vs = Math.max(l.width * 1.1 / VIEW[0], l.height * 1.1 / VIEW[1])
  view = { s: vs, w: VIEW[0] * vs, h: VIEW[1] * vs, el: picture(VIEW[0] * vs * dpr, VIEW[1] * vs * dpr, art.view(), vs * dpr) }
  const hs = Math.max(W * 1.06 / VIEW[0], H * 1.06 / VIEW[1], vs)
  haze = { w: VIEW[0] * hs, h: VIEW[1] * hs, el: soften([...art.view(), ...glow(0)]) }
  cell = Math.max(3, Math.round(l.width / 240))
  loosen()
}
/** Out of focus, without filters (Safari has none on a canvas): drawn small, then spread and enlarged. */
function soften(nodes) {
  const a = picture(48, 36, nodes, 48 / VIEW[0]), b = layer(192, 144), g = b.getContext('2d')
  g.imageSmoothingQuality = 'high'
  for (const [x, y, part] of [[0, 0, 1], [4, 0, 0.5], [-4, 0, 0.33], [0, 4, 0.25], [0, -4, 0.2]]) {
    g.globalAlpha = part
    g.drawImage(a, x, y, 192, 144)
  }
  return b
}

/**
 * Screen readers, find in page and focus bring a control into view by scrolling, and here scrolling is the camera. So each
 * control's scroll margins reach to the window's edges as they are when the stage fills it: there is nothing to scroll then,
 * and from elsewhere on the page they lead to the whole stage. Measured again when something may have moved (loosen).
 */
function anchor() {
  loose = false
  const s = stage.getBoundingClientRect(), page = document.documentElement, edge = parseFloat(getComputedStyle(page).scrollPaddingTop) || 0
  const spots = [...(k ? into : out).querySelectorAll('a, button, [tabindex]')].map((el) => [el, el.getBoundingClientRect()])
  for (const [el, r] of spots) {
    if (!r.height) continue
    const y = r.top - s.top + top()
    el.style.scrollMarginTop = `${Math.round(y - edge)}px`
    el.style.scrollMarginBottom = `${Math.round(page.clientHeight - y - r.height)}px`
  }
}
const loosen = () => { loose = true; queue() }

// ---- The character's small movements ----
const pose = { ...art.REST, tilt: TILT }
const aim = { x: 0, y: 0 } // where the pointer is, seen from the face: -1 to 1
const peek = { x: 0, y: 0 } // the same for the view in the lens, slower
let pointer = -9999, wander = 0, blinkAt = 2200, petBlinkAt = 3100, hop = 0, keen = false, happy = false
function live(t, dt) {
  const calm = 1 - ramp(k, 0, 0.42) // from close by, the face looks straight into the camera
  if (t > wander && t - pointer > 2500) { // no pointer: mostly at the visitor, now and then elsewhere
    const away = Math.random() < 0.4
    aim.x = away ? Math.random() * 1.5 - 0.9 : 0
    aim.y = away ? Math.random() * 0.8 - 0.3 : 0
    wander = t + (away ? 1100 + Math.random() * 900 : 2400 + Math.random() * 2200)
  }
  const ease = (key, to, ms) => { pose[key] += (to - pose[key]) * (1 - Math.exp(-dt / ms)) }
  ease('lookX', aim.x * calm, 70)
  ease('lookY', aim.y * calm, 70)
  ease('turn', aim.x * 0.9 * calm, 260)
  ease('nod', aim.y * 0.8 * calm, 280)
  ease('smile', keen ? 1 : happy ? 0.8 : art.REST.smile, 160)
  ease('brow', keen ? 1 : 0, 150)
  pose.tilt = calm * (TILT + 1.1 * Math.sin(t / 2300) + pose.turn * 1.6)
  pose.breath = calm * (0.5 + 0.5 * Math.sin(t / 900))
  pose.sway = Math.sin(t / 1300) + 0.4 * Math.sin(t / 570) + pose.turn
  pose.steam = (t / 3600) % 1
  if (t > blinkAt + 190) blinkAt = t + (Math.random() < 0.2 ? 120 : 2400 + Math.random() * 3600)
  const b = clamp((t - blinkAt) / 190)
  pose.blink = k < 0.3 && b > 0 && b < 1 ? Math.sin(Math.PI * b) ** 0.6 : 0
  if (t > petBlinkAt + 160) petBlinkAt = t + 2000 + Math.random() * 3000
  pose.petBlink = t > petBlinkAt ? 1 : 0
  pose.pet = keen ? -14 * Math.abs(Math.sin(t / 150)) : 0
  const look = t - pointer < 4000 ? aim : { x: 0, y: 0 }
  peek.x += (look.x - peek.x) * (1 - Math.exp(-dt / 400))
  peek.y += (look.y - peek.y) * (1 - Math.exp(-dt / 400))
}
addEventListener('pointermove', (e) => {
  if (e.pointerType === 'touch' || still || !home) return
  const s = stage.getBoundingClientRect(), f = home.s, face = k < 0.5
  const x = e.clientX - s.left - (face ? home.x + 500 * f : W / 2), y = e.clientY - s.top - (face ? home.y + 494 * f : H / 2)
  const d = Math.hypot(x, y) || 1, r = 1 - Math.exp(-d / (f * 260))
  aim.x = x / d * r
  aim.y = y / d * r
  pointer = now
}, { passive: true })
for (const el of [tryOn, person]) {
  el.addEventListener('pointerenter', (e) => { keen = e.pointerType !== 'touch' })
  el.addEventListener('pointerleave', () => { keen = false })
}
tryOn.addEventListener('focus', () => { keen = tryOn.matches(':focus-visible') })
tryOn.addEventListener('blur', () => { keen = false })

// ---- One picture ----
const lensPath = new Path2D(LENS), bothLenses = new Path2D(LENS), glare = new Path2D('M-70 40L10 -60H34L-44 60H-70Z')
bothLenses.addPath(lensPath, new DOMMatrix([-1, 0, 0, 1, -2 * LENS_AT[0], 0]))
/** Draws in lens units around a point of the stage. */
function around(at, f) {
  c.save()
  c.translate(at.x, at.y)
  c.scale(at.s, at.s)
  f()
  c.restore()
}
function draw(k) {
  if (!home) return
  const lens = lensOf(pose)
  const from = { s: home.s, x: home.x + lens.x * home.s, y: home.y + lens.y * home.s }
  const at = camera(k, from, end), near = at.s / end.s
  c.setTransform(dpr, 0, 0, dpr, 0, 0)
  c.globalAlpha = 1
  if (k < 0.97) {
    // The city is far away: it grows much less than the face.
    const g = 1 + (at.s / from.s - 1) * 0.16
    c.drawImage(city, clamp(at.x - from.x * g, W - W * g, 0), clamp(at.y - from.y * g, H - H * g, 0), W * g, H * g)
    around(at, () => {
      c.translate(-lens.x, -lens.y)
      paint(c, figure(pose, { pulse: keen ? 1 : 0.5 + 0.5 * Math.sin(now / 700), cell: Math.max(2, Math.round(7.2 * home.s)) / home.s }))
    })
  }
  const opening = ramp(k, 0.46, 0.92) // the pupil opens until it is as wide as the lens
  const world = ramp(k, 0.66, 0.97) // and what is around the glasses turns into the walk, out of focus
  const drift = W > 900 ? 14 : 7
  if (world > 0) {
    const g = 1.15 - 0.15 * world, w = haze.w * g, h = haze.h * g
    c.globalAlpha = world
    c.drawImage(haze.el, clamp(at.x - w / 2 - peek.x * drift * 0.5, W - w, 0), clamp(at.y - h * 0.47 - peek.y * drift * 0.4, H - h, 0), w, h)
    c.fillStyle = 'rgba(13,10,28,.38)'
    c.fillRect(0, 0, W, H)
  }
  if (opening > 0) {
    around(at, () => {
      const r = 9 * 13 ** opening
      const hole = new Path2D()
      hole.arc(-4 * (1 - opening), 3 * (1 - opening), r, 0, 7)
      c.clip(world > 0.4 ? bothLenses : lensPath)
      c.save()
      if (opening < 1) c.clip(hole)
      c.globalAlpha = ramp(k, 0.46, 0.58)
      const z = near ** 0.55 / at.s // from further back the same view is smaller, but it always fills the lens
      c.scale(z, z)
      c.translate(-view.w / 2 - peek.x * drift, -view.h * 0.47 - peek.y * drift * 0.6)
      if (world > 0.4) { c.drawImage(view.el, -view.w * 1.02, 0, view.w, view.h) }
      c.drawImage(view.el, 0, 0, view.w, view.h)
      c.save()
      c.scale(view.s, view.s)
      paint(c, glow(still ? 0 : now / 1000))
      c.restore()
      friend()
      c.restore()
      c.globalAlpha = 1 - ramp(k, 0.78, 0.9)
      if (c.globalAlpha > 0) {
        for (const [color, w] of [['#1B1020', 0.16], ['#39FF5C', 0.03]]) { c.strokeStyle = color; c.lineWidth = r * w; c.stroke(hole) }
      }
      c.globalAlpha = 0.05 * world
      c.fillStyle = '#FFFFFF'
      c.fill(glare)
    })
    const rim = ramp(k, 0.6, 0.8)
    c.globalAlpha = rim
    if (rim > 0) around(at, () => paint(c, frames()))
  }
  // The app's screen comes up inside the lens and grows with it.
  const z = near ** 0.8
  screen.style.opacity = String(ramp(k, 0.74, 0.95))
  screen.style.transform = k > 0.999 ? '' : `translate(${at.x - end.x}px, ${at.y - end.y}px) scale(${z})`
  stage.style.setProperty('--k', String(Math.round(k * 1000) / 1000))
}
/** 신코 waits on the walk. It hops when the agent asks and when the work is done. Whole pixels, as the brand wants. */
const PET = [sprite(false), sprite(true)]
function friend() {
  const size = 16 * cell, busy = demo && (demo.phase === 'start' || demo.phase === 'work')
  const up = cell * (hop > now ? Math.round(Math.abs(Math.sin((hop - now) / 130)) * 5) : busy && Math.floor(now / 420) % 2 ? 1 : 0)
  c.save()
  c.translate(Math.round(view.w / 2 - end.s * (W > 900 ? 52 : 46)), Math.round(view.h * 0.47 + end.s * 30 - size - up))
  c.fillStyle = 'rgba(13,10,28,.45)'
  c.beginPath()
  c.ellipse(size / 2, size + up, size * 0.4, cell, 0, 0, 7)
  c.fill()
  c.scale(cell, cell)
  paint(c, PET[pose.petBlink])
  c.restore()
}

// ---- The camera follows the scroll position; the button scrolls there at once and lets the camera take its time ----
const IN = 0.5 // of the way: the camera has arrived, and stays for the rest
const top = () => parseFloat(getComputedStyle(stage).top) || 0
const way = () => Math.max(1, hero.offsetHeight - stage.offsetHeight)
const progress = () => clamp((top() - hero.getBoundingClientRect().top) / way())
let wants = false // with reduced motion: which of the two pictures
let goal = 0, tween = null, moving = false, settle = 0, touching = false
const goalNow = () => (still ? Number(wants) : clamp(progress() / IN))
function go(inside, ms = 2100) {
  if (still) wants = inside
  else {
    tween = { from: k, to: Number(inside), at: 0, ms: ms * Math.max(0.35, Math.abs(Number(inside) - k)) }
    window.scrollTo({ top: scrollY + hero.getBoundingClientRect().top - top() + (inside ? IN + 0.12 : 0) * way(), behavior: 'instant' })
    goal = goalNow()
  }
  queue()
}
function scrolled() {
  if (still || !home) return
  const g = goalNow(), forward = g >= goal
  if (tween && Math.abs(g - tween.to) > 0.02) tween = null
  goal = g
  clearTimeout(settle)
  // Nobody stops half way into an eye: go on to where they were heading.
  if (g > 0.01 && g < 0.99) settle = setTimeout(() => { if (!touching) go(forward ? g > 0.12 : g > 0.88, 1500) }, 220)
  queue()
}
addEventListener('scroll', scrolled, { passive: true })
addEventListener('touchstart', () => { touching = true }, { passive: true })
for (const e of ['touchend', 'touchcancel']) addEventListener(e, () => { touching = false; if (goal > 0.01 && goal < 0.99) scrolled() }, { passive: true })

const even = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (2 - 2 * t) ** 3 / 2)
function move(dt) {
  const was = k
  if (still) k = Number(wants)
  else if (tween) {
    tween.at += dt
    const t = clamp(tween.at / tween.ms)
    k = tween.from + (tween.to - tween.from) * even(t)
    if (t === 1) tween = null
  } else {
    k += (goal - k) * (1 - Math.exp(-dt / 90))
    if (Math.abs(goal - k) < 0.0008) k = goal
  }
  moving = k !== was || !!tween
  if (moving) loose = true
  const inside = k > 0.55, arrived = k > 0.9
  if (hero.classList.contains('inside') !== inside) {
    hero.classList.toggle('inside', inside)
    out.inert = inside
    into.inert = !inside
  }
  if (hero.classList.contains('arrived') !== arrived) {
    hero.classList.toggle('arrived', arrived)
    if (arrived) enter()
    else leave()
  }
}

// ---- The app in the lens ----
let api = null, demo = null
let mode = 'wait' // wait: nobody has pressed anything | show: the demonstration | hand: the visitor drives
let outcome = 'ok', shown = false, explored = false, phase = '', script = [], takeFocus = false, leaving = false
let picture0 = '', told = '', read = ''
const liveSvg = $('[data-live]'), tip = $('.tip'), said = $('.said'), ctl = $('.ctl'), payoff = $('.payoff')
const keys = Object.fromEntries([...hero.querySelectorAll('[data-g]')].map((b) => [b.dataset.g, b]))
import(`/live.js?ui=${ui}`).then((m) => {
  api = m
  demo = new m.Demo(says)
  if (hero.classList.contains('arrived')) enter()
  sections()
  render()
}).catch(() => {}) // without it the first screen stays

function enter() {
  if (demo && (demo.phase === 'done' || mode !== 'hand')) restart(still)
  render()
  if (takeFocus) screen.focus({ preventScroll: true })
  takeFocus = false
}
function leave() {
  script = []
  if (mode === 'show') mode = 'wait'
}
/** From the beginning, or from the open question. */
function restart(atQuestion = false) {
  if (atQuestion) demo.again()
  else demo.restart()
  phase = ''
  outcome = 'ok'
  explored = false
  script = []
}
const PAUSE = 6500 // how long the question waits before the demonstration
const PLAN = {
  ask: [[900, () => press('down')], [2100, () => press('tap')]],
  done: [[3600, () => { mode = 'wait'; shown = true; restart(true) }]],
}
function line() {
  const way = demo.hint()
  if (outcome !== 'ok') return say[outcome]
  if (mode === 'show' && demo.phase === 'ask') return say.show
  if (way) return say.toAsk.replace('{g}', say.keys[way])
  if (shown && mode === 'wait' && demo.phase === 'ask') return say.turn
  return say[demo.phase]
}
function render() {
  if (!demo) return
  const body = api.draw(demo.page())
  if (body !== picture0) liveSvg.innerHTML = picture0 = body
  const text = line()
  if (text !== told) tip.textContent = told = text
  const guide = demo.phase === 'ask' && mode !== 'show' ? demo.hint() ?? 'tap' : null
  for (const g in keys) keys[g].classList.toggle('hint', g === guide)
  const pay = demo.phase === 'done' && mode === 'hand' && !explored && (still || demo.at > 1100)
  if (pay !== payoff.hidden) return
  payoff.hidden = !pay
  ctl.hidden = pay
  hero.classList.toggle('paid', pay)
  loosen()
  if (!pay) return
  const [before, after] = demo.diff
  $('.pay-lead').textContent = say.changed.replace('{a}', demo.answer)
  $('.diff del').textContent = before
  $('.diff ins').textContent = after
  said.replaceChildren([...payoff.querySelectorAll('.pay-title, .pay-lead')].map((e) => e.textContent + '\n').join(''), $('.diff code').cloneNode(true))
  happy = true
}
function press(g) {
  keys[g].classList.add('press')
  setTimeout(() => keys[g].classList.remove('press'), 180)
  const was = demo.phase
  outcome = demo.gesture(g)
  if (outcome === 'exit' && leaving) { // the app asks once, so does this
    leaving = false
    outcome = 'ok'
    return takeOff()
  }
  leaving = outcome === 'exit'
  if (still && was === 'ask' && demo.phase === 'work') { // no arriving text: the answer, then the result
    demo.tick(3000)
    setTimeout(() => { demo.tick(3000); render(); tell() }, 2200)
  }
  render()
}
/** The visitor presses: from now on the screen is theirs. */
function drive(g) {
  if (!demo) return
  mode = 'hand'
  script = []
  screen.classList.add('mine')
  press(g)
  tell()
}
/** The screen's text for screen readers, once the visitor drives. */
function tell() {
  if (mode !== 'hand' || !payoff.hidden) return
  const text = [told, demo.page().mirror].filter(Boolean).join('\n')
  if (text !== read) said.textContent = read = text
}
/** Time passes in the app. */
function play(ms) {
  const was = demo.phase
  demo.tick(ms)
  const next = was !== demo.phase
  if (next) {
    outcome = 'ok'
    hop = now + 1100
  }
  if (mode === 'wait' && demo.phase === 'ask' && !shown && demo.at > PAUSE) mode = 'show'
  if (mode === 'show') {
    if (phase !== demo.phase) {
      phase = demo.phase
      script = (PLAN[phase] ?? []).map(([at, act]) => [at + demo.at, act])
    }
    while (script.length && demo.at >= script[0][0]) script.shift()[1]()
  }
  render()
  if (next) tell()
}
function takeOff() {
  const back = into.contains(document.activeElement)
  go(false, 1700)
  if (back) setTimeout(() => tryOn.focus({ preventScroll: true }), still ? 60 : 1300)
}

tryOn.addEventListener('click', (e) => { e.preventDefault(); keen = false; takeFocus = true; go(true) })
person.addEventListener('click', () => { keen = false; takeFocus = true; go(true) })
off.addEventListener('click', takeOff)
$('.another').addEventListener('click', () => { restart(true); render(); tell(); screen.focus({ preventScroll: true }) })
$('.more-app').addEventListener('click', () => { explored = true; render(); tell(); screen.focus({ preventScroll: true }) })
for (const g in keys) keys[g].addEventListener('click', () => drive(g))
const KEY = { ArrowUp: 'up', ArrowDown: 'down', Enter: 'tap', ' ': 'tap', Escape: 'double' }
into.addEventListener('keydown', (e) => {
  const g = KEY[e.key]
  if (!g || e.ctrlKey || e.metaKey || e.altKey) return
  if (g === 'tap' && e.target.closest('button, a')) return // the button itself
  if (g !== 'double' && e.target.closest('[role=tablist]')) return // the install tabs have arrow keys of their own
  e.preventDefault()
  drive(g)
})
// On the screen: press a numbered button to choose it; elsewhere a tap is the app's tap and a double tap goes back; after
// the first tap also swipes (until then a swipe scrolls the page).
let down = null, waiting = 0, walking = false
screen.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY } })
screen.addEventListener('pointercancel', () => { down = null })
screen.addEventListener('pointerup', (e) => {
  if (!down || !demo || walking) return
  const dy = e.clientY - down.y, dx = e.clientX - down.x
  down = null
  if (Math.abs(dy) > 24 && Math.abs(dy) > Math.abs(dx)) return drive(dy < 0 ? 'up' : 'down')
  if (Math.abs(dx) > 24) return
  if (waiting) { clearTimeout(waiting); waiting = 0; return drive('double') }
  const steps = stepsTo(e.clientX, e.clientY)
  if (steps != null) return walk(steps)
  waiting = setTimeout(() => { waiting = 0; drive('tap') }, 260)
})
/** How many moves from the app's cursor (▶) to the button at this point of the screen; null if there is none. */
function stepsTo(x, y) {
  const r = liveSvg.getBoundingClientRect(), px = (x - r.left) / r.width * 576, py = (y - r.top) / r.height * 288
  const list = demo.page().boxes.filter((b) => /^(key|opt|btn)\d+$/.test(b.name))
  const hit = list.findIndex((b) => px >= b.x && px <= b.x + b.w && py >= b.y - 3 && py <= b.y + b.h + 3)
  const cursor = list.findIndex((b) => b.text.includes('▶'))
  return hit < 0 || cursor < 0 ? null : hit - cursor
}
function walk(steps) {
  walking = steps !== 0
  if (!steps) return drive('tap')
  drive(steps > 0 ? 'down' : 'up')
  setTimeout(walk, 170, steps - Math.sign(steps))
}

// ---- The other sections' screens ----
let scenes = []
function sections() {
  if (still) return
  scenes = [...document.querySelectorAll('[data-scene]')].map((el) => ({ el, at: null, shown: el.innerHTML, scene: api.sceneOf(el.dataset.scene, says), seen: false }))
  const watch = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const s = scenes.find((s) => s.el === e.target)
      s.seen = e.isIntersecting
      if (s.seen) s.at ??= s.scene.still // it goes on from the picture that is there
    }
  }, { threshold: 0.15 })
  for (const s of scenes) watch.observe(s.el)
}

// ---- Time ----
let seen = true, loose = true, before = 0, queued = false, slow = 16, beat = performance.now(), idle = 0
function queue() {
  if (queued) return
  queued = true
  requestAnimationFrame(frame)
}
const REST_MS = matchMedia('(pointer: coarse)').matches ? 30 : 14 // between pictures while the camera rests
function frame(t) {
  queued = false
  if (!seen) return
  if (!still) queue()
  const gap = t - before
  if (!still && !moving && !tween && k === goal && gap < REST_MS) return
  // A phone that cannot keep up gets fewer pixels, not fewer pictures.
  slow = moving ? slow * 0.92 + Math.min(gap, 50) * 0.08 : 16
  if (slow > 27 && quality > 0.6) { quality -= 0.15; slow = 16; layout() }
  before = now = t
  const dt = Math.min(64, gap)
  move(Math.min(250, gap))
  if (still) {
    draw(k)
    if (loose) anchor()
    return
  }
  live(t, dt)
  // Waiting at the start: now and then the camera leans a little towards the glasses.
  idle = k === 0 && !tween ? idle + dt : 0
  draw(idle > 4500 ? 0.045 * Math.sin(Math.PI * clamp(((idle - 4500) % 9000) / 2600)) ** 2 : k)
  if (loose && (k === 0 || k === 1)) anchor()
}
new IntersectionObserver((entries) => { seen = entries.at(-1).isIntersecting; if (seen) queue() }).observe(stage)
setInterval(() => {
  const t = performance.now(), ms = Math.min(250, t - beat)
  beat = t
  if (document.hidden) return
  for (const s of scenes) {
    if (!s.seen) continue
    s.at = (s.at + ms) % s.scene.ms
    const body = api.draw(api.pageOf(s.scene.ui(s.at)))
    if (body !== s.shown) s.el.innerHTML = s.shown = body
  }
  if (demo && seen && !still && k > 0.9) play(ms)
}, 70)

into.inert = true
hero.classList.add('ready')
layout()
new ResizeObserver(layout).observe(stage)
for (const e of ['click', 'animationend']) hero.addEventListener(e, loosen)
document.fonts?.ready.then(loosen)
stage.addEventListener('scroll', () => { stage.scrollTop = stage.scrollLeft = 0 }) // browsers without overflow: clip
k = goal = goalNow() // a page that was reloaded further down
if (location.hash === '#glasses') go(true)
queue()
