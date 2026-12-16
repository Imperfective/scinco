// The camera of the hero, as plain numbers (tools/hero.test.mjs checks them without a browser).
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
export const ramp = (x, a, b) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t) }

/**
 * From the whole photo (k = 0) to the lens filling its place (k = 1). `home` and `end` are where the lens is and how large
 * ({x, y, s}); the size grows by the same factor at every step, so the move is even.
 */
export function camera(k, home, end) {
  const s = home.s * (end.s / home.s) ** k
  const w = (s - home.s) / (end.s - home.s || 1) // sideways in step with the size: the lens travels on a straight line
  const m = 0.5 * w + 0.5 * k * k * (3 - 2 * k)
  return { s, x: home.x + (end.x - home.x) * m, y: home.y + (end.y - home.y) * m }
}

/**
 * How much of each picture is there on the way: the view comes up in the lenses like a reflection; then what is around the
 * glasses turns into the same view out of focus, while the frame stays where it is; then the app's screen.
 */
export const parts = (k) => ({ view: ramp(k, 0.2, 0.56), frame: ramp(k, 0.3, 0.5), haze: ramp(k, 0.56, 0.82), screen: ramp(k, 0.78, 0.96) })

/** Where the view is drawn: its horizon lies low in the lens, and it is wide enough for the stage. `lens` in the stage's pixels. */
export function horizon(W, H, lens, view) {
  const y = lens.y + lens.h * 0.36, up = view.horizon * view.h, down = view.h - up
  const s = Math.max(W * 1.06 / view.w, (y - lens.y + lens.h * 0.6) / up, lens.h * 0.22 / down)
  return { y, s, haze: Math.max(s, (y + 20) / up, (H - y + 20) / down, W * 1.06 / view.w) }
}
