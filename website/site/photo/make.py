#!/usr/bin/env python3
"""Makes every picture of the hero from the originals in this folder (photo.json says which, and where each one lies).

  python -m pip install pillow opencv-python-headless numpy     then     python site/photo/make.py [--check <folder>]

person        the photo. All positions in photo.json, and in what this writes, are pixels of this picture.
details       enlarged parts of it, made again with more detail. Each is laid exactly onto the photo (optical flow) and keeps
              the photo's own colours: only the fine detail comes from it. The last ones lie on top.
close         the part of the result that the camera passes on its way, larger than the first view's pictures.
glasses       the same glasses alone on green: "both" gives the outlines of the lenses, "one" the frame around the view.
view          what can be seen through the glasses.
wide, tall    the first view's two croppings. Above the photo its sky goes on ("skyAbove"); "tall" ends in the page's colour.

Writes public/hero/*.avif and *.webp (the wide one also as .jpg) and public/hero/photo.js: where each picture and each lens is.
To use another person: replace the files, set the positions, run this, look at the page. "details" may be empty.
"""
import io, json, sys
from pathlib import Path
import cv2
import numpy as np
from PIL import Image

here = Path(__file__).resolve().parent
out = here.parent / 'public' / 'hero'
check = Path(sys.argv[sys.argv.index('--check') + 1]) if '--check' in sys.argv else None
cfg = json.loads((here / 'photo.json').read_text('utf8'))
DOUBLE = 2  # the photo is put together at twice its size


def load(name):
    return np.asarray(Image.open(here / name).convert('RGB')).astype(np.float32)


def size(a, w, h):
    return cv2.resize(a, (int(round(w)), int(round(h))), interpolation=cv2.INTER_AREA if w < a.shape[1] else cv2.INTER_LANCZOS4)


def cut(a, x, y, w, h, tw, th):
    """The part x, y, w, h of a picture, at tw x th; the edges may lie between pixels."""
    sx, sy = tw / w, th / h
    if sx < 1:  # smaller: average first
        a = cv2.GaussianBlur(a, (0, 0), 0.45 / sx)
    m = np.float32([[sx, 0, -x * sx + sx / 2 - 0.5], [0, sy, -y * sy + sy / 2 - 0.5]])
    return cv2.warpAffine(a, m, (int(round(tw)), int(round(th))), flags=cv2.INTER_LANCZOS4 if sx > 1 else cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)


def blur(a, s):
    return cv2.GaussianBlur(a, (0, 0), s, borderType=cv2.BORDER_REPLICATE)


def grey(a):
    return cv2.cvtColor(np.clip(a, 0, 255).astype(np.uint8), cv2.COLOR_RGB2GRAY)


def move(a, flow):
    h, w = flow.shape[:2]
    gx, gy = np.meshgrid(np.arange(w, dtype=np.float32), np.arange(h, dtype=np.float32))
    return cv2.remap(a, gx + flow[..., 0], gy + flow[..., 1], cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)


def flow_to(a, ref, soft, steps=3):
    """How far each point of `ref` lies from the same point in `a`. `soft`: ref is the softer picture, by this much."""
    dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
    g, flow = grey(ref), np.zeros((*ref.shape[:2], 2), np.float32)
    f = blur(g.astype(np.float32), 2)
    edge = np.hypot(cv2.Sobel(f, cv2.CV_32F, 1, 0), cv2.Sobel(f, cv2.CV_32F, 0, 1))
    sure = blur(np.clip(edge / 12, 0, 1) ** 2, 3)[..., None] + 0.002  # only contours know; plain areas (sky, blur) stay
    for _ in range(steps):
        d = dis.calc(g, grey(blur(move(a, flow), soft)), None)
        d = np.where(np.hypot(*np.moveaxis(d, 2, 0))[..., None] < 5 * soft, d, 0)
        flow = flow + blur(d * sure, 14) / (blur(sure[..., 0], 14) + 0.01)[..., None]
    return flow


def feather(h, w, m):
    x = np.clip(np.minimum(np.arange(w), np.arange(w)[::-1]) / m, 0, 1)
    y = np.clip(np.minimum(np.arange(h), np.arange(h)[::-1]) / m, 0, 1)
    f = np.minimum(x[None], y[:, None]).astype(np.float32)
    return (f * f * (3 - 2 * f))[..., None]


def save(a, name, quality, kinds=('avif', 'webp')):
    im = a if isinstance(a, Image.Image) else Image.fromarray(np.clip(a + 0.5, 0, 255).astype(np.uint8))
    for kind in kinds:
        f = out / f'{name}.{kind}'
        opt = {'avif': dict(quality=quality[0], speed=2, subsampling='4:2:0'), 'webp': dict(quality=quality[1], method=6), 'jpg': dict(quality=quality[-1], progressive=True, optimize=True)}[kind]
        im.save(f, **opt)
        print(f'  {f.name:22} {im.width}x{im.height}  {f.stat().st_size / 1024:.0f} KB')


# ---- The photo, at twice its size, with the details ----
person = load(cfg['person'])
H, W = person.shape[:2]
up = cfg['skyAbove']
big = size(person, W * DOUBLE, H * DOUBLE)
layers = []
for d in cfg['details']:
    tile = load(d['file'])
    th, tw = tile.shape[:2]
    w, h = d['w'], d['w'] * th / tw
    zoom = tw / w
    ref = cut(person, d['x'], d['y'], w, h, tw, th)
    flow = flow_to(tile, ref, zoom * 0.55)
    tile = move(tile, flow)
    print(f"{d['file']}: moved by up to {np.abs(flow).max() / zoom:.2f} px of the photo, on average {np.abs(flow).mean() / zoom:.2f}")
    tile += blur(ref - tile, zoom * 3.2)  # the photo's own colours and light
    under = cut(big, d['x'] * DOUBLE, d['y'] * DOUBLE, w * DOUBLE, h * DOUBLE, tw, th)
    tile = under + (tile - under) * feather(th, tw, 110)
    layers.append((d['x'], d['y'], w, h, tile))
    x0, y0 = int(round(d['x'] * DOUBLE)), int(round(d['y'] * DOUBLE))
    bw, bh = int(round(w * DOUBLE)), int(round(h * DOUBLE))
    small = cut(tile, 0, 0, tw, th, bw, bh)
    part = big[y0:y0 + bh, x0:x0 + bw]
    part += ((small[:part.shape[0], :part.shape[1]] - part) * feather(bh, bw, 12)[:part.shape[0], :part.shape[1]])

n = cfg['close']
z = n['width'] / n['w']
a = cut(big, n['x'] * DOUBLE, n['y'] * DOUBLE, n['w'] * DOUBLE, n['h'] * DOUBLE, n['width'], n['h'] * z)
for x, y, w, h, tile in layers:
    if tile.shape[1] / w > DOUBLE:  # sharper than the photo at twice its size
        gx, gy = np.meshgrid(np.arange(a.shape[1]), np.arange(a.shape[0]))
        to = tile.shape[1] / w
        mx, my = ((gx + 0.5) / z + n['x'] - x) * to - 0.5, ((gy + 0.5) / z + n['y'] - y) * to - 0.5
        part = cv2.remap(tile, mx.astype(np.float32), my.astype(np.float32), cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
        edge = np.minimum(np.minimum(mx, tile.shape[1] - 1 - mx), np.minimum(my, tile.shape[0] - 1 - my))
        edge = np.clip((edge - 4) / 24, 0, 1)[..., None]
        a = a + (part - a) * (edge * edge * (3 - 2 * edge)).astype(np.float32)
close = (n['x'], n['y'], n['w'], n['h'], a)


# ---- More sky above: the photo's own gradient goes on, with its own grain ----
def sky_above(big, rows):
    h, w = 260 * DOUBLE, big.shape[1]
    top = big[:h]
    lum = top.mean(2)
    ys, xs = np.mgrid[0:h:6, 0:w:6]
    blue = top[..., 2] - top[..., 0]
    ok = (blue[::6, ::6] > 25) & (lum[::6, ::6] > 70)  # sky, not hair
    ok &= cv2.erode(ok.astype(np.uint8), np.ones((9, 9))) > 0
    def terms(x, y):
        x, y = x / w - 0.5, y / h
        return np.stack([np.ones_like(x), x, x * x, y, x * y, y * y * 0.5], -1)
    A = terms(xs[ok], ys[ok])
    fit = [np.linalg.lstsq(A, top[::6, ::6, c][ok], rcond=None)[0] for c in range(3)]
    yy, xx = np.mgrid[-rows:h, 0:w].astype(np.float32)
    slow = np.maximum(yy, -rows) * np.where(yy < 0, 0.75, 1)  # the change gets slower upwards
    model = np.stack([terms(xx, slow) @ f for f in fit], -1).astype(np.float32)
    # Meet the photo exactly at its first row, and let the difference fade upwards.
    edge = blur(top[:16], 10)[0] - model[rows]
    clear = (top[:24].min((0, 2)) > 60).astype(np.float32)  # columns where the first rows are sky
    ew = cv2.GaussianBlur(clear[None], (0, 0), 40)[0] + 1e-3
    edge = cv2.GaussianBlur((edge * clear[:, None])[None], (0, 0), 40)[0] / ew[:, None]
    new = model[:rows] + edge[None] * np.exp(-np.arange(rows, 0, -1) / (220 * DOUBLE))[:, None, None]
    patch = big[4:124, 8:700] - blur(big[4:124, 8:700], 6)
    grain = np.tile(np.concatenate([np.concatenate([patch, patch[:, ::-1]], 1), np.concatenate([patch[::-1], patch[::-1, ::-1]], 1)], 0), (rows // 240 + 1, w // 1384 + 1, 1))[-rows:, :w]
    return np.concatenate([new + grain, big], 0)


big = sky_above(big, up * DOUBLE)
out.mkdir(exist_ok=True)
data = {}


def crop(name, quality):
    c = cfg[name]
    for w in c['widths']:
        a = cut(big, c['x'] * DOUBLE, (c['y'] + up) * DOUBLE, c['w'] * DOUBLE, c['h'] * DOUBLE, w, round(w * c['h'] / c['w']))
        if 'fadeTo' in c:
            at = (np.arange(a.shape[0]) / a.shape[0] * c['h'] + c['y'] - c['fadeFrom']) / (H - c['fadeFrom'])
            t = np.clip(at, 0, 1) ** 1.2
            t = (t * t * (3 - 2 * t))[:, None, None]
            a = a + (np.float32([int(c['fadeTo'][i:i + 2], 16) for i in (1, 3, 5)]) - a) * t
        save(a, f'{name}-{w}', quality, ('avif', 'webp', 'jpg') if name == 'wide' and w == 1280 else ('avif', 'webp'))
    data[name] = {k: c[k] for k in 'xywh'}


crop('wide', (74, 88, 82))
crop('tall', (74, 87))
save(close[4], 'close', (50, 72))
data['close'] = {k: n[k] for k in 'xywh'}


# ---- The glasses ----
def keyed(name):
    """A picture on green: its colours without the green, and how much of each pixel it covers."""
    a = load(name)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    alpha = 1 - np.clip((g - np.maximum(r, b) - 8) / 200, 0, 1)
    alpha = np.clip((alpha - 0.04) / 0.92, 0, 1)
    rgb = np.clip((a - np.float32([0, 255, 0]) * (1 - alpha[..., None])) / np.maximum(alpha[..., None], 0.05), 0, 255)
    rgb[..., 1] = np.minimum(rgb[..., 1], np.maximum(rgb[..., 0], rgb[..., 2]))
    # Under the edge the metal's colour goes on, so that no edge is darker or lighter than the metal.
    solid = (alpha > 0.9).astype(np.float32)[..., None]
    for s in (1.5, 3, 6):
        near = blur(rgb * solid, s) / np.maximum(blur(solid[..., 0], s)[..., None], 1e-4)
        rgb = np.where((solid > 0) | (blur(solid[..., 0], s)[..., None] < 1e-3), rgb, near)
    rgb[blur(solid[..., 0], 12) < 1e-3] = rgb[solid[..., 0] > 0].mean(0)  # nothing to see there: one colour, few bytes
    return rgb, alpha


def onto_photo(g):
    """The cut-out glasses, laid exactly onto the ones in the photo."""
    rgb, alpha = keyed(g['file'])
    th, tw = alpha.shape
    zoom = tw / g['w']
    ref = cut(big, g['x'] * DOUBLE, (g['y'] + up) * DOUBLE, g['w'] * DOUBLE, g['w'] * th / tw * DOUBLE, tw, th)
    if zoom > close[4].shape[1] / close[2] * 0.9:
        cx, cy, cw, ch, c = close
        z = c.shape[1] / cw
        ref = cut(c, (g['x'] - cx) * z, (g['y'] - cy) * z, g['w'] * z, g['w'] * th / tw * z, tw, th)
    dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
    flow = np.zeros((th, tw, 2), np.float32)
    for _ in range(6):
        a, c = move(alpha, flow)[..., None], move(rgb, flow)
        d = dis.calc(grey(ref), grey(ref + (c - ref) * a), None)
        d = np.where(np.hypot(*np.moveaxis(d, 2, 0))[..., None] < 3 * zoom, d, 0)
        near = blur(a[..., 0], zoom * 0.8)[..., None]  # only the rims know how far it is; everything else follows them
        near = np.clip(near * 4, 0, 1) ** 2 + 1e-4
        flow = flow + blur(d * near, zoom * 5) / blur(near[..., 0], zoom * 5)[..., None]
    print(f"{g['file']}: moved by up to {np.abs(flow).max() / zoom:.2f} px of the photo")
    return np.clip(move(rgb, flow), 0, 255), np.clip(move(alpha, flow), 0, 1), zoom, np.clip(ref, 0, 255)


def lenses(alpha, g, zoom):
    """The outlines of the lenses (holes in the frame), up to the middle of the rim, as smooth closed curves."""
    wall = (alpha > 0.5).astype(np.uint8)
    n, label, stats, mid = cv2.connectedComponentsWithStats(1 - wall, connectivity=4)
    found = []
    for i in range(1, n):
        x, y, w, h, area = stats[i]
        if x > 0 and y > 0 and x + w < wall.shape[1] and y + h < wall.shape[0] and w > 25 * zoom:
            hole = (label == i).astype(np.uint8)
            r = int(round(zoom * 0.8))
            hole = cv2.dilate(hole, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1)))
            line = max(cv2.findContours(hole, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)[0], key=len)[:, 0].astype(np.float32)
            k = np.exp(-0.5 * (np.arange(-60, 61) / (zoom * 1.2)) ** 2); k /= k.sum()
            line = np.stack([np.convolve(np.concatenate([line[-60:, c], line[:, c], line[:60, c]]), k, 'valid') for c in (0, 1)], 1)
            pts = line[np.linspace(0, len(line), 48, endpoint=False).astype(int)] / zoom + 0.5 / zoom + [g['x'], g['y']]
            halves = (pts + np.roll(pts, -1, 0)) / 2
            num = lambda p: f'{p[0]:.1f} {p[1]:.1f}'
            path = 'M' + num(halves[-1]) + ''.join(f'Q{num(p)} {num(q)}' for p, q in zip(pts, halves)) + 'Z'
            lo, hi = line.min(0) / zoom + [g['x'], g['y']], line.max(0) / zoom + [g['x'], g['y']]
            found.append(dict(x=round(float(lo[0] + hi[0]) / 2, 1), y=round(float(lo[1] + hi[1]) / 2, 1), w=round(float(hi[0] - lo[0]), 1), h=round(float(hi[1] - lo[1]), 1), path=path))
    return sorted(found, key=lambda l: l['x'])


g = cfg['glasses']
rgb, alpha, zoom, _ = onto_photo(g['both'])


def save_glasses(name, rgb, alpha, g, quality, start, stop):
    """Counted away from the other lens, the picture comes up over `start` and goes over `stop` (parts of its width)."""
    th, tw = alpha.shape
    x = np.arange(tw) / tw
    x = x if cfg['glasses']['enter'] == 'right' else 1 - x
    f = np.clip(np.minimum((x - start[0]) / (start[1] - start[0]), (stop[1] - x) / (stop[1] - stop[0])), 0, 1)
    save(Image.fromarray(np.dstack([rgb, alpha * (f * f * (3 - 2 * f))[None] * 255]).round().astype(np.uint8), 'RGBA'), name, quality)
    data[name] = dict(x=g['x'], y=g['y'], w=g['w'], h=round(g['w'] * th / tw, 2))


save_glasses('glasses', rgb, alpha, g['both'], (55, 80), (-1, 0), (0.82, 0.85))  # the temple beside the entered lens is the larger picture's
pair = lenses(alpha, g['both'], zoom)
assert len(pair) == 2, f'{len(pair)} lenses found'
rgb, alpha, zoom, ref = onto_photo(g['one'])
mine = max(lenses(alpha, g['one'], zoom), key=lambda l: l['w'])
other = min(pair, key=lambda l: l['x'] if g['enter'] == 'right' else -l['x'])
if check:
    check.mkdir(exist_ok=True)
    Image.fromarray(np.clip(ref + (rgb - ref) * alpha[..., None], 0, 255).astype(np.uint8)).save(check / 'frame-on-photo.png')
    Image.fromarray(ref.astype(np.uint8)).save(check / 'frame-photo.png')
    Image.fromarray(np.clip(big, 0, 255).astype(np.uint8)).save(check / 'photo.png')
    Image.fromarray(np.clip(close[4], 0, 255).astype(np.uint8)).save(check / 'close.png')
# Towards the other lens it gives way to the smaller picture of both; the temple runs out of the picture and fades.
save_glasses('frame', rgb, alpha, g['one'], (60, 82), (0, 0.12), (0.86, 0.95))

# ---- The view through the glasses; and the same out of focus, for what is beside them ----
v = cfg['view']
a = load(v['file'])[v['y']:v['y'] + v['h'], v['x']:v['x'] + v['w']]
save(a, 'view', (64, 84))
soft = size(a, 480, 480 * v['h'] / v['w'])
save(blur(soft, 9), 'haze', (60, 80))
data['view'] = dict(w=v['w'], h=v['h'], horizon=round((v['horizon'] - v['y']) / v['h'], 3))

text = '// Written by site/photo/make.py: where the pictures and the lenses are, in pixels of the original photo.\n'
text += ''.join(f'export const {k.upper()} = {json.dumps(d)}\n' for k, d in data.items())
text += f"export const LENS = {json.dumps(mine)}\nexport const OTHER_LENS = {json.dumps(other)}\n"
(out / 'photo.js').write_text(text, 'utf8', newline='\n')
print(text[:900])
