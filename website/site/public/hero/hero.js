// The hero. A man wears the glasses (a photo made by AI, see site/photo/); the camera goes into a lens, by the button or by
// scrolling, and there the visitor drives the app's own screens (live.js): the agent at work, its question, the answer, the
// result. Someone who does nothing is shown the answer once and then asked to try. Loaded by site.js.
// Nothing of the man ever moves: only the camera does. With prefers-reduced-motion nothing moves by itself: the button
// switches between the two pictures. (The build adds ?v=<hash> to the addresses.)
import { camera, clamp, horizon, parts } from '/hero/camera.js'
import { CLOSE, FRAME, GLASSES, LENS, OTHER_LENS, TALL, VIEW, WIDE } from '/hero/photo.js'

const hero = document.querySelector('.hero')
const { ui, says } = hero.dataset

const $ = (s) => hero.querySelector(s)
const still = matchMedia('(prefers-reduced-motion: reduce)').matches
const say = JSON.parse($('.say').textContent)
const stage = $('.hero-stage'), canvas = $('.art'), out = $('.out'), into = hero.querySelector('.worn'), spot = $('.spot'), screen = $('.lens-live')
const tryOn = $('.try'), off = $('.off'), person = $('.figure'), portrait = $('.figure img'), pet = $('.pet')
const c = canvas.getContext('2d')
let now = 0 // the time of the picture being drawn
let k = 0 // the camera: 0 the man, 1 through his glasses

// ---- The pictures. The first view's own <img> is the photo; the others follow once it is there ----
const MORE = {
  avif: { close: '/hero/close.avif', glasses: '/hero/glasses.avif', frame: '/hero/frame.avif', view: '/hero/view.avif', haze: '/hero/haze.avif' },
  webp: { close: '/hero/close.webp', glasses: '/hero/glasses.webp', frame: '/hero/frame.webp', view: '/hero/view.webp', haze: '/hero/haze.webp' },
}
const pics = {} // name → what drawImage takes
const since = {} // name → when it arrived: a late picture comes up softly
async function fetchPictures() {
  await portrait.decode().catch(() => {})
  if (!portrait.naturalWidth) return
  pics.photo = portrait
  layout()
  const type = /\.avif/.test(portrait.currentSrc) ? 'avif' : 'webp'
  await Promise.all(Object.entries(MORE[type]).map(async ([name, src]) => {
    const img = Object.assign(new Image(), { src })
    await img.decode()
    pics[name] = globalThis.createImageBitmap ? await createImageBitmap(img).catch(() => img) : img
    since[name] = k > 0 && !still ? performance.now() : -1e4
    changed = true
    queue()
  })).catch(() => {}) // without them the camera still goes there
}

// ---- The stage: its size, and where the lens is at the start and at the end ----
let W = 0, H = 0, dpr = 1, quality = 1, home, end, world, changed = true
function layout() {
  const s = stage.getBoundingClientRect()
  if (!s.width || !s.height) return
  W = s.width
  H = s.height
  dpr = Math.max(0.75, Math.min(devicePixelRatio || 1, 2, Math.sqrt(4.4e6 / (W * H))) * quality)
  canvas.width = Math.round(W * dpr)
  canvas.height = Math.round(H * dpr)
  const p = portrait.getBoundingClientRect(), l = spot.getBoundingClientRect()
  const crop = /\/tall-/.test(portrait.currentSrc) ? TALL : WIDE, f = p.width / crop.w
  home = { s: f, x: p.left - s.left + (LENS.x - crop.x) * f, y: p.top - s.top + (LENS.y - crop.y) * f, crop }
  end = { s: l.width / (LENS.w * 1.05), x: l.left - s.left + l.width / 2, y: l.top - s.top + l.height / 2 }
  world = horizon(W, H, { y: end.y, h: LENS.h * end.s }, VIEW)
  changed = true
  loosen()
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

// ---- The camera's small movements: a little with the pointer, and nearer when the button is about to be pressed ----
const aim = { x: 0, y: 0 } // where the pointer is on the stage: -1 to 1
const peek = { x: 0, y: 0 } // the same, later and softer
let lean = 0, keen = false
function sway(dt) {
  const soft = 1 - Math.exp(-dt / 420)
  for (const i of ['x', 'y']) peek[i] = Math.abs(aim[i] - peek[i]) < 0.002 ? aim[i] : peek[i] + (aim[i] - peek[i]) * soft
  const to = k ? 0 : keen ? 0.03 : 0
  lean = Math.abs(to - lean) < 0.0002 ? to : lean + (to - lean) * (1 - Math.exp(-dt / 380))
}
addEventListener('pointermove', (e) => {
  if (e.pointerType === 'touch' || still || !home) return
  const s = stage.getBoundingClientRect()
  aim.x = clamp((e.clientX - s.left) / W * 2 - 1, -1, 1)
  aim.y = clamp((e.clientY - s.top) / H * 2 - 1, -1, 1)
}, { passive: true })
tryOn.addEventListener('pointerenter', (e) => { keen = e.pointerType !== 'touch' })
tryOn.addEventListener('pointerleave', () => { keen = false })
tryOn.addEventListener('focus', () => { keen = tryOn.matches(':focus-visible') })
tryOn.addEventListener('blur', () => { keen = false })

// ---- One picture ----
const lensPath = new Path2D(LENS.path), otherPath = new Path2D(OTHER_LENS.path)
/** Puts a picture where it lies in the photo, when the photo's lens is at `at`. */
function place(name, at, box, alpha = 1) {
  if (!pics[name] || alpha <= 0) return
  c.globalAlpha = alpha * (name in since ? clamp((now - since[name]) / 300) : 1)
  c.drawImage(pics[name], at.x + (box.x - LENS.x) * at.s, at.y + (box.y - LENS.y) * at.s, box.w * at.s, box.h * at.s)
}
let last = ''
function draw(k) {
  if (!home || !pics.photo) return
  const at = camera(k, home, end), show = parts(k), near = at.s / end.s
  // With the pointer the whole photo shifts by a few pixels (it is a little larger then, so its edges stay out of sight).
  const loosely = still ? 0 : 1 - clamp(k * 3), big = 1 + 0.012 * loosely * Math.min(1, Math.hypot(peek.x, peek.y) * 2)
  at.s *= big
  at.x = W / 2 + (at.x - W / 2) * big - peek.x * 0.004 * W * loosely
  at.y = H / 2 + (at.y - H / 2) * big - peek.y * 0.004 * H * loosely
  const sign = [at.s, at.x, at.y, k, peek.x * (k > 0.2), peek.y * (k > 0.2)].map((v) => v.toFixed(3)).join()
  const late = Object.values(since).some((t) => now - t < 400)
  if (sign === last && !changed && !late) return
  last = sign
  changed = false
  c.setTransform(dpr, 0, 0, dpr, 0, 0)
  c.imageSmoothingQuality = 'high'
  c.globalAlpha = 1
  if (show.haze < 1) {
    if (home.crop === TALL) { c.fillStyle = '#15112A'; c.fillRect(0, 0, W, H) } // what is below the tall photo
    place('photo', at, home.crop)
    if (at.s * dpr > 1) place('close', at, CLOSE, clamp((at.s * dpr - 1) / 0.6))
  }
  const drift = W > 900 ? 14 : 7, dx = -peek.x * drift, dy = -peek.y * drift * 0.6
  const scene = (z, s, x) => { // the view, its horizon at the same height whatever its size
    const w = VIEW.w * s * z, h = VIEW.h * s * z
    return [x - w * 0.5 + dx * z, at.y + (world.y - end.y) * z - h * VIEW.horizon + dy * z, w, h]
  }
  if (show.haze > 0 && pics.haze) {
    c.globalAlpha = show.haze
    const [x, y, w, h] = scene(1.12 - 0.12 * show.haze, world.haze, at.x)
    c.drawImage(pics.haze, clamp(x, W - w, 0), clamp(y, H - h, 0), w, h) // it fills the stage wherever the lens is
    c.fillStyle = 'rgba(9,7,22,.34)'
    c.fillRect(0, 0, W, H)
  }
  if (show.view > 0 && pics.view) {
    for (const [path, x] of [[otherPath, at.x - Math.min(W * 0.5, LENS.w * 1.5 * at.s) * Math.sign(LENS.x - OTHER_LENS.x)], [lensPath, at.x]]) {
      c.save()
      c.translate(at.x, at.y)
      c.scale(at.s, at.s)
      c.translate(-LENS.x, -LENS.y)
      c.clip(path)
      c.setTransform(dpr, 0, 0, dpr, 0, 0)
      c.globalAlpha = show.view
      c.drawImage(pics.view, ...scene(near ** 0.5, world.s, x)) // from further back the same view is smaller, but it always fills the lens
      c.fillStyle = 'rgba(9,7,22,.3)'
      c.fillRect(0, 0, W, H)
      c.restore()
    }
  }
  place('glasses', at, GLASSES, show.frame)
  place('frame', at, FRAME, show.frame)
  // The app's screen comes up inside the lens and grows with it.
  screen.style.opacity = String(show.screen)
  screen.style.transform = k > 0.999 ? '' : `translate(${at.x - end.x}px, ${at.y - end.y}px) scale(${near})`
  stage.style.setProperty('--k', String(Math.round(k * 1000) / 1000))
  hero.classList.add('drawn') // now the canvas has the photo, and the <img> under it can go
}
/** 신코 stands on the guide below the lens. It hops when the agent asks and when the work is done. */
function hop() {
  pet.classList.remove('hop')
  void pet.offsetWidth
  pet.classList.add('hop')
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
    hop()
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
// The photo lies under the copy, so a click on it arrives at what is above: anywhere on it that is nothing else.
out.addEventListener('click', (e) => { if (e.target === out || e.target === person || e.target === portrait) { takeFocus = true; go(true) } })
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
let seen = true, loose = true, before = 0, queued = false, slow = 16, beat = performance.now()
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
  sway(dt)
  draw(Math.max(k, lean))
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
portrait.addEventListener('load', () => { if (pics.photo) layout() }) // the other cropping, in a window that was turned
fetchPictures()
for (const e of ['click', 'animationend']) hero.addEventListener(e, loosen)
document.fonts?.ready.then(loosen)
stage.addEventListener('scroll', () => { stage.scrollTop = stage.scrollLeft = 0 }) // browsers without overflow: clip
k = goal = goalNow() // a page that was reloaded further down
if (location.hash === '#glasses') go(true)
queue()
