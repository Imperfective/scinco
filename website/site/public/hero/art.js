// The hero's drawings, as data: a tree of paths that paint() puts on a canvas and svg() writes as an SVG file. Everything
// here is drawn for Scinco in code (no photos, no traced pictures, no other assets). The glasses are our own drawing of thin
// metal frames with a screen in the lens; they are not a picture of the product.
//
// A node is a group {g: [nodes], x, y, r, s, o: [ox, oy], clip, a} or a path {d, f: fill, s: stroke, w: width, a: alpha}.
// A paint is a colour or a gradient: [x1, y1, x2, y2, stops…] (linear) or {c: [cx, cy, r], stops} (radial).
const P = (d, f, s, w, a) => ({ d, f, s, w, a })
const L = (d, s, w, a) => ({ d, s, w, a })
const G = (g, at = {}) => ({ g, ...at })
const n = (v) => Math.round(v * 100) / 100
const ellipse = (cx, cy, rx, ry = rx) => `M${n(cx - rx)} ${n(cy)}a${n(rx)} ${n(ry)} 0 1 0 ${n(2 * rx)} 0a${n(rx)} ${n(ry)} 0 1 0 ${n(-2 * rx)} 0z`
const box = (x, y, w, h, r = 0) => r
  ? `M${n(x + r)} ${n(y)}h${n(w - 2 * r)}a${r} ${r} 0 0 1 ${r} ${r}v${n(h - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${r}h${n(2 * r - w)}a${r} ${r} 0 0 1 ${-r} ${-r}v${n(2 * r - h)}a${r} ${r} 0 0 1 ${r} ${-r}z`
  : `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}z`

export const C = {
  ink: '#2B2540', night: '#1C1830', peach: '#FFB27E', cream: '#FFF0E0', tail: '#3EC5FF', deep: '#0870A8', blush: '#FF7FA8', mint: '#CFF3EC', lilac: '#A9A3C4', green: '#39FF5C',
  skin: '#FBD0AE', skinLow: '#EDA98A', skinDark: '#CE8378', hair: '#352C58', hairLow: '#262043', hairTop: '#6F5FA8',
}

// ---- The face, in the figure's own 1000 wide space ----
const HEAD = 46 // how far the head's drawing is moved down, onto the neck
export const FACE = 'M352 400C349 474 360 520 396 558C428 592 468 616 500 616C532 616 572 592 604 558C640 520 651 474 648 400C648 280 590 214 500 214C410 214 352 280 352 400Z'
const HAIR = 'M506 170C622 164 696 244 698 366C700 430 692 486 672 528C668 486 660 446 644 408C634 382 616 350 590 326C598 348 601 362 599 380C572 364 550 336 538 306C532 338 514 370 476 394C481 374 483 360 481 346C462 376 430 396 392 402C400 390 404 378 406 366C384 392 364 426 356 470C351 492 343 514 330 530C309 484 300 420 304 364C312 240 392 176 506 170Z'
const BACK = 'M500 172C642 166 714 258 717 380C719 452 728 512 716 566C709 600 692 626 664 642C670 626 671 612 667 596C652 636 622 660 584 668L416 668C378 660 348 636 333 596C329 612 330 626 336 642C308 626 291 600 284 566C272 512 281 452 283 380C286 258 358 166 500 172Z'
export const LENS = 'M-57 -42C-48 -52 -28 -54 0 -54C28 -54 50 -52 58 -42C67 -31 66 -8 61 13C54 41 32 54 2 54C-30 54 -55 42 -61 13C-66 -10 -66 -31 -57 -42Z'
export const LENS_AT = [80, 448] // from the middle of the face: the lens centres are 500 ± 80
const SCLERA = 'M-31 3C-27 -21 -12 -29 4 -29C20 -29 30 -16 32 0C28 17 14 25 0 25C-16 25 -27 17 -31 3Z'

function eye(side, p) {
  const x = p.lookX * 9 * side, y = p.lookY * 6 + 1
  const open = 1 - p.blink
  const lid = -29 + 50 * p.blink // the upper lid's height at the middle
  return G([
    G([
      P(SCLERA, '#FFF9F2'),
      P('M-34 -32H36V-14C14 -22 -14 -22 -34 -10Z', '#C9B3C9', 0, 0, 0.55),
      P(ellipse(x, y, 21.5, 22.5), { c: [x, y + 8, 24], stops: ['#D98A4E', '#A8572F', '#5B2D26', '#3A1D22'] }),
      P(ellipse(x, y + 9, 13, 10), '#F3B469', 0, 0, 0.5),
      P(ellipse(x, y, 10, 10.5), '#1B1020'),
      P(ellipse(x - 8 * side, y - 9, 6.4, 6.8), '#FFFFFF'),
      P(ellipse(x + 8 * side, y + 9, 3, 3), '#FFFFFF', 0, 0, 0.75),
      G([P(box(-9, -5, 11, 1.6, 0.8) + box(-9, -2, 8, 1.6, 0.8) + box(-9, 1, 10, 1.6, 0.8) + box(5, -5.5, 6, 2.4, 1) + box(5, -2, 6, 2.4, 1) + box(5, 1.5, 6, 2.4, 1), C.green)], { x: x + 1 * side, y: y - 1, sx: side, a: 0.9 }),
      p.blink > 0.02 ? P(`M-40 -40H42V${n(lid * 0.6)}C20 ${n(lid + 4)} -18 ${n(lid + 4)} -40 ${n(lid * 0.6 + 3)}Z`, C.skin) : null,
    ], { clip: SCLERA }),
    open > 0.12
      ? P(`M-35 6C-32 ${n(-24 * open + 6)} -13 ${n(-33 * open + 4)} 4 ${n(-33 * open + 4)}C20 ${n(-33 * open + 4)} 30 ${n(-22 * open + 4)} 39 ${n(-10 * open + 1)}C36 ${n(-9 * open + 2)} 34 ${n(-8 * open + 2)} 33 4C31 ${n(-8 * open)} 28 ${n(-13 * open)} 25 ${n(-17 * open + 1)}C20 ${n(-23 * open + 2)} 13 ${n(-27 * open + 2)} 3 ${n(-27 * open + 2)}C-13 ${n(-27 * open + 2)} -25 ${n(-17 * open + 2)} -35 6Z`, C.ink)
      : L('M-32 10C-18 20 18 20 33 8', C.ink, 6),
    open > 0.12 ? L('M-18 25C-8 29 10 28 20 21', '#A4605F', 2.2, 0.6) : null,
  ], { x: 500 + side * 76, y: 450, sx: side })
}

const mouth = (p) => {
  const s = p.smile
  return s > 0.55
    ? G([
      P(`M${n(470 - 4 * s)} 547C484 553 516 553 ${n(530 + 4 * s)} 547C${n(530)} ${n(560 + 12 * s)} 514 ${n(566 + 14 * s)} 500 ${n(566 + 14 * s)}C486 ${n(566 + 14 * s)} 470 ${n(560 + 12 * s)} ${n(470 - 4 * s)} 547Z`, '#7A2F45'),
      P(`M476 550C488 554 512 554 524 550L521 557C510 560 490 560 479 557Z`, '#FFF9F2'),
      L(`M${n(467 - 4 * s)} 544C484 552 516 552 ${n(533 + 4 * s)} 544`, '#8C4450', 4.2),
    ])
    : G([
      L(`M${n(474 - 8 * s)} ${n(553 - 5 * s)}C486 ${n(560 + 4 * s)} 512 ${n(561 + 4 * s)} ${n(527 + 8 * s)} ${n(551 - 6 * s)}`, '#8C4450', 4.6),
      L('M490 573C497 576 505 576 511 572', '#CE8378', 3, 0.7),
    ])
}

const SPRITE = [ // 신코, the kit's 16x16 sprite (brand/logo/scinco-mark.svg), cell for cell
  '........KKKKK...', '.......KPPPPPK..', '......KPPPPPPPK.', '.....KPPPPPPPPPK', '.....KPPWKPPWKPK', '..K..KPPKKPPKKPK', '.KTK.KPBPPPPPPBK', 'KTK..KPPPPKKPPPK',
  'KTK.KKKPPPPPPPK.', 'KTKKPPPPPPPPPK..', 'KTTPPPPPPPPPK...', '.KTPPPPPPPPPK...', '..KKCCCCCCCK....', '...KPPKKKPPK....', '....KPK.KPK.....', '.....K...K......',
]
export function sprite(blink = false) {
  const out = []
  for (const [c, f] of [['K', C.ink], ['P', C.peach], ['T', C.tail], ['B', C.blush], ['C', C.cream], ['W', '#FFFFFF']]) {
    let d = ''
    SPRITE.forEach((row, y) => [...row].forEach((v, x) => { if ((blink && y === 4 && (x === 8 || x === 9 || x === 12 || x === 13) ? 'P' : v) === c) d += box(x, y, 1.02, 1.02) }))
    if (d) out.push(P(d, f))
  }
  return out
}

/** The part of the figure's space that its picture shows, and how the head is held when nothing moves. */
export const FIGURE = [100, 110, 800, 1010]
export const TILT = -3
export const REST = { turn: 0, nod: 0, tilt: 0, lookX: 0, lookY: 0, blink: 0, smile: 0.4, breath: 0, sway: 0, steam: 0, pet: 0, petBlink: 0, brow: 0 }

/** The character. `pose` is REST or values around it; `part.glass` leaves room for what is seen in the lens. */
export function figure(pose, o = {}) {
  const p = { ...REST, ...pose }
  const at = (depth) => ({ x: n(p.turn * depth * 16), y: n(p.nod * depth * 11) }) // the head turns: nearer parts move more
  const line = o.line ? [C.ink, o.line] : []
  const breath = p.breath * 5
  const cell = o.cell ?? 7.4 // 신코's pixel; on the page a whole number of the screen's pixels
  const lens = (side, g) => G(g, { x: 500 + side * LENS_AT[0], y: LENS_AT[1], sx: side })

  const back = G([
    P(BACK, [300, 200, 300, 668, C.hairLow, 0.5, '#2A2650', 0.76, C.deep, 1, C.tail], ...line),
    P('M352 560C372 618 420 650 500 652C580 650 628 618 648 560V420H352Z', '#1D2A55', 0, 0, 0.8), // deep in the hair, around the neck
    L('M702 440C706 500 707 545 692 586M686 480C690 530 687 560 676 590M298 440C294 500 293 545 308 586M314 480C310 530 313 560 324 590', '#9BE3FF', 3, 0.35),
  ])

  const neck = G([
    P('M448 560L446 668C446 720 554 720 554 668L552 560Z', C.skin, ...line),
    P('M446 560H554V676C530 700 470 700 446 676Z', [0, 640, 0, 706, C.skinDark, 0.5, '#E09A82', 1, C.skinLow]),
  ])

  const body = G([
    // Hood behind the neck.
    P('M352 742C346 668 396 628 450 634L550 634C604 628 654 668 648 742Z', '#7DB4BC', ...line),
    P('M388 736C388 682 424 652 460 654L540 654C576 652 612 682 612 736Z', '#4E8390'),
    neck,
    // The jacket.
    P('M392 694C330 712 262 728 226 776C182 836 166 960 154 1120V1900H846V1120C834 960 818 836 774 776C738 728 670 712 608 694L500 900Z', [200, 720, 800, 1100, '#6B5CA8', 0.45, '#4F4388', 1, '#352C60'], ...line),
    P('M226 776C182 836 166 960 154 1120V1900H196V1120C204 980 214 880 262 800C284 764 330 736 392 706L392 694C330 712 262 728 226 776Z', '#9C8BE0', 0, 0, 0.5),
    P('M774 776C818 836 834 960 846 1120V1900H790V1120C786 980 776 880 744 812C728 776 700 742 664 722C712 732 750 744 774 776Z', C.peach, 0, 0, 0.28),
    L('M286 900C292 970 288 1040 284 1900M716 900C710 970 712 1040 716 1900', '#2A234E', 5, 0.7),
    // The hoodie.
    P('M398 706C384 800 372 950 366 1120V1900H634V1120C628 950 616 800 602 706C560 760 540 776 500 776C460 776 440 760 398 706Z', [380, 700, 620, 1120, '#D9F6F0', 0.5, '#A8DAD8', 1, '#79AEB8'], ...line),
    P('M398 706C384 800 372 950 366 1120V1900H420V1120C418 960 420 830 438 752C422 742 410 726 398 706Z', '#FFFFFF', 0, 0, 0.35),
    P('M602 706C616 800 628 950 634 1120V1900H590V1120C592 960 588 830 566 750C580 740 592 726 602 706Z', '#5C93A4', 0, 0, 0.4),
    P('M444 690L500 800L556 690Z', '#FFF0E0'), P('M449 676C468 722 486 744 500 754C514 744 532 722 551 676Z', C.skinLow),
    // The hood's rim around the neck.
    P('M398 712C392 676 410 650 444 644C436 690 462 738 500 764C538 738 564 690 556 644C590 650 608 676 602 712C590 762 548 796 500 806C452 796 410 762 398 712Z', [400, 650, 600, 800, '#E9FBF7', 0.6, '#BCE6E1', 1, '#8CC2C8'], ...line),
    L('M444 648C438 692 464 738 500 764C536 738 562 692 556 648', '#6BA3AE', 4, 0.8),
    // Drawstrings.
    L('M462 782C458 820 464 850 460 886', C.peach, 8), L('M538 782C544 822 536 846 541 874', C.peach, 8),
    P(box(454, 880, 12, 24, 5) + box(535, 868, 12, 24, 5), '#E58A58'),
    // The jacket's collar.
    P('M392 694C372 700 356 712 350 732C372 800 400 860 432 914C424 840 412 770 398 712ZM608 694C628 700 644 712 650 732C628 800 600 860 568 914C576 840 588 770 602 712Z', [350, 700, 650, 900, '#8676C8', 1, '#54488F'], ...line),
  ], { y: -breath })

  // A hand around a cup: both hands are busy, the glasses are not.
  const cup = G([
    G([0, 1].map((i) => {
      const k = (p.steam + i * 0.5) % 1
      const y = n(824 - 46 * k)
      return L(`M${622 + i * 34} ${y}c-11 -13 11 -24 0 -38s9 -22 2 -32`, [0, y, 0, y - 72, 'rgba(255,240,224,.5)', 0.5, 'rgba(255,240,224,.28)', 1, 'rgba(255,240,224,0)'], 9, n(Math.sin(Math.PI * k)))
    })),
    P('M852 1140C846 1010 812 932 742 906L676 918C660 960 668 1040 704 1110C740 1170 840 1200 852 1140Z', [680, 900, 840, 1120, '#7E6FC0', 1, '#43397A'], ...line),
    P('M670 912C690 900 730 898 750 910C762 930 758 958 744 972C716 984 684 978 666 962C658 944 660 924 670 912Z', '#A899EA', ...line),
    P('M592 846H692L680 994C678 1006 606 1006 604 994Z', [592, 0, 692, 0, '#FFF9F2', 0.55, '#F6DCC8', 1, '#CFA7A0'], ...line),
    P('M597 892H688L683 958H601Z', [592, 0, 692, 0, '#FFC79C', 0.55, C.peach, 1, '#D67F5C']),
    P(box(584, 832, 116, 18, 8), [584, 0, 700, 0, '#FFFFFF', 1, '#D9BCB8'], ...line),
    ...[0, 1, 2, 3].map((i) => P(`M${660 - (i === 1 ? 6 : i === 3 ? -6 : 0)} ${888 + i * 22}h30c16 0 16 23 0 23h-30c-15 0 -15 -23 0 -23z`, [0, 886 + i * 22, 0, 912 + i * 22, C.skin, 1, C.skinLow], ...line)),
    P('M676 886C700 884 716 900 716 930C716 958 704 972 686 976C700 950 696 912 676 886Z', C.skin),
  ], { y: -breath * 0.7 })

  const face = G([
    G([ // ears
      P('M352 428C330 416 318 436 324 462C329 486 344 502 358 494Z', C.skinLow, ...line), P('M648 428C670 416 682 436 676 462C671 486 656 502 642 494Z', C.skinLow, ...line),
    ], at(-0.35)),
    P(FACE, [400, 260, 620, 620, '#FFDDC0', 0.5, C.skin, 1, '#F2B795'], ...line),
    G([
      P('M648 360C650 480 636 540 590 580C566 602 530 618 500 618L668 640L680 360Z', C.skinLow, 0, 0, 0.55), // the shaded side
      G([P(HAIR, C.skinDark, 0, 0, 0.5)], { y: 18, x: 4 + p.turn * 10 }),
      P(ellipse(404 + p.turn * 7, 520, 32, 19) + ellipse(596 + p.turn * 7, 520, 32, 19), C.blush, 0, 0, 0.3),
    ], { clip: FACE }),
    G([
      G([
        L('M398 384C414 372 440 370 458 378', C.hairLow, 8.5), L('M602 384C586 372 560 370 542 378', C.hairLow, 8.5),
      ], { y: n(-p.brow * 8) }),
      eye(-1, p), eye(1, p), mouth(p),
    ], at(0.55)),
    G([L('M489 507C494 513 505 513 510 507', '#C97B6C', 4, 0.8), P(ellipse(501, 494, 4.5, 6), '#FFF3E4', 0, 0, 0.55)], at(0.95)),
  ])

  const glasses = G([
    G([ // temples, back to the ears
      L('M641 420C652 420 660 426 668 436M359 420C348 420 340 426 332 436', '#211C30', 10), L('M642 417C652 417 660 422 667 431M358 417C348 417 340 422 333 431', '#8F88AD', 2.4),
    ], at(0.1)),
    // The frames' shadow on the face.
    G([-1, 1].map((s) => lens(s, [L(LENS, C.skinDark, 8, 0.45)])), { x: 3, y: 8 }),
    ...[-1, 1].map((s) => lens(s, [
      P(LENS, [-60, -50, 50, 50, 'rgba(214,240,255,.34)', 0.45, 'rgba(160,220,235,.06)', 1, 'rgba(120,255,170,.12)']),
      G([
        P('M-70 30L-6 -60H18L-46 60H-70Z', '#FFFFFF', 0, 0, 0.16), P('M6 60L70 -38V-14L22 60Z', '#FFFFFF', 0, 0, 0.09),
      ], { clip: LENS }),
      o.glow === false ? null : P(LENS, { c: [s * 6, -30, 78], stops: ['rgba(57,255,92,.28)', 'rgba(57,255,92,.06)', 'rgba(57,255,92,0)'] }, 0, 0, n(0.55 + 0.45 * (o.pulse ?? 0))),
      L(LENS, '#1B1728', 7), L(LENS, '#56506E', 3.6), L('M-58 -34C-50 -50 -28 -53 0 -53C28 -53 48 -51 57 -40', '#CFCAE4', 1.6),
    ])),
    L('M484 428C490 418 510 418 516 428', '#1B1728', 7.5), L('M484 427C490 417 510 417 516 427', '#56506E', 4), L('M487 423C493 417 507 417 513 423', '#B9B3D2', 1.8),
    P(ellipse(483, 470, 4.5, 9) + ellipse(517, 470, 4.5, 9), '#E8DDE8', '#8F88AD', 1.2, 0.8),
    P(box(634, 408, 13, 18, 4) + box(353, 408, 13, 18, 4), '#2B2640', '#8F88AD', 1.4),
  ], at(0.7))

  const front = G([
    P(HAIR, [440, 180, 500, 540, '#51447F', 0.4, C.hair, 0.78, C.hairLow, 1, '#145A90'], ...line),
    P('M372 262C420 206 500 192 566 206C622 218 660 256 672 306C640 262 590 238 530 238C460 238 410 262 372 300C366 288 366 272 372 262Z', C.hairTop, 0, 0, 0.55),
    L('M538 306C540 270 556 236 590 212M481 346C486 300 500 256 534 222M406 366C416 316 442 266 486 232M644 408C648 350 634 300 606 262M330 500C322 440 326 370 348 318', C.hairLow, 4, 0.55),
    P('M672 528C692 486 700 430 698 366C696 300 672 248 632 214C662 262 676 320 676 380C676 430 676 480 672 528Z', C.peach, 0, 0, 0.4),
    P('M330 530C309 484 300 420 304 364C309 290 340 236 388 204C346 252 326 310 326 376C326 430 326 484 330 530Z', '#8FD8FF', 0, 0, 0.35),
    G([P('M478 182C470 156 486 138 516 136C500 146 496 162 506 180ZM502 180C504 160 522 150 544 154C530 160 524 170 528 184Z', '#51447F', ...line)], { r: p.sway * 9, o: [500, 184] }),
  ], at(0.35))

  return [
    G([G([back], at(-0.5))], { r: p.tilt, o: [500, 640], y: HEAD }),
    body,
    G([face, glasses, front], { r: p.tilt, o: [500, 640], y: HEAD - breath * 0.8 }),
    cup,
    G(sprite(p.petBlink > 0.5), { x: n(268 - 8 * cell), y: n(780 - 16 * cell - breath + p.pet), s: cell }),
  ]
}

/** Where the glasses are for this pose: the middle of one lens, in the figure's units. */
export function lensOf(pose, side = 1) {
  const p = { ...REST, ...pose }
  const a = p.tilt * Math.PI / 180
  const x = side * LENS_AT[0] + p.turn * 0.7 * 16, y = LENS_AT[1] - 640 + p.nod * 0.7 * 11
  return { x: 500 + x * Math.cos(a) - y * Math.sin(a), y: 640 + HEAD - p.breath * 4 + x * Math.sin(a) + y * Math.cos(a) }
}
/** Only the glasses, seen from close by: the frame around the view at the end of the move. Origin: the middle of a lens. */
export const frames = () => [
  G([
    L('M-96 -20C-90 -30 -70 -30 -64 -20', '#14111F', 7.5), L('M-96 -21C-90 -31 -70 -31 -64 -21', '#56506E', 4), L('M-93 -25C-87 -32 -73 -32 -67 -25', '#CFCAE4', 1.4),
    P(ellipse(-63, 22, 4.5, 9) + ellipse(-97, 22, 4.5, 9), '#E8DDE8', '#8F88AD', 1.2, 0.7),
    L('M60 -28C76 -30 92 -26 130 -14', '#14111F', 12), L('M60 -31C76 -33 92 -29 130 -17', '#56506E', 4), P(box(57, -38, 10, 15, 3), '#2B2640', '#4B4562', 1.4),
    ...[0, 1].map((i) => G([L(LENS, '#14111F', 7.5), L(LENS, '#4B4562', 4), L('M-58 -34C-50 -50 -28 -53 0 -53C28 -53 48 -51 57 -40', '#CFCAE4', 1.2, 0.9), L('M-60 14C-52 40 -30 51 0 51C30 51 50 40 59 14', '#8F88AD', 0.8, 0.7)], { x: i * -2 * LENS_AT[0], sx: i ? -1 : 1 })),
  ]),
]

/**
 * The camera: from the whole character (k = 0) to the lens filling its place (k = 1). `home` and `end` are where the lens is
 * and how large ({x, y, s}); the size grows by the same factor at every step, so the move is even.
 */
export function camera(k, home, end) {
  const s = home.s * (end.s / home.s) ** k
  const w = (s - home.s) / (end.s - home.s || 1) // sideways in step with the size: the lens travels on a straight line
  const m = 0.5 * w + 0.5 * k * k * (3 - 2 * k)
  return { s, x: home.x + (end.x - home.x) * m, y: home.y + (end.y - home.y) * m }
}

// ---- The scenery: a river walk at dusk. CITY is behind the character, VIEW is what they see. ----
const rng = (seed) => () => (seed = (seed * 48271) % 2147483647) / 2147483647
export const CITY = [1600, 1000]
export const VIEW = [1600, 1200]
const sky = (w, h, to, ...stops) => P(box(0, 0, w, h), [0, 0, 0, to, ...stops])
function stars(rand, w, h, count, clear = () => false) {
  let small = '', large = ''
  for (let i = 0; i < count; i++) {
    const x = rand() * w, y = rand() ** 1.5 * h, d = ellipse(x, y, i % 6 ? 1.2 : 2.1)
    if (clear(x, y)) continue
    if (i % 6) small += d
    else large += d
  }
  return [P(small, C.cream, 0, 0, 0.45), P(large, C.cream, 0, 0, 0.8)]
}
/** A row of buildings standing on y: [their outline, their lit windows]. */
function skyline(rand, w, y, low, high, wide, lit) {
  let d = '', warm = '', cool = ''
  for (let x = -20; x < w;) {
    const bw = wide * (0.6 + rand() * 0.9), bh = low + rand() ** 1.6 * (high - low), top = y - bh, roof = rand()
    d += box(x, top, bw + 1, bh)
    if (roof > 0.72) d += box(x + bw * 0.2, top - 14, bw * 0.45, 14)
    else if (roof > 0.55) d += box(x + bw * 0.46, top - 34, 4, 34)
    if (lit) for (let r = 0; r * 19 < bh - 26; r++) for (let c = 0; c * 15 < bw - 18; c++) if (rand() < lit) { const q = box(x + 8 + c * 15, top + 12 + r * 19, 6.5, 8.5); if (rand() < 0.86) warm += q; else cool += q }
    x += bw + (rand() > 0.8 ? 10 : 0)
  }
  return { d, warm, cool }
}
const cloud = (x, y, w) => box(x, y, w, 13, 6.5) + box(x + w * 0.22, y - 11, w * 0.5, 13, 6.5) + box(x + w * 0.4, y + 11, w * 0.42, 9, 4.5)
function ripples(rand, w, y, h, count, mid, spread) {
  let d = ''
  for (let i = 0; i < count; i++) {
    const k = rand(), yy = y + 6 + k * h, l = 14 + (40 + 70 * k) * rand(), xx = mid + (rand() - 0.5) * spread * (0.5 + k)
    d += box(xx - l / 2, yy, l, 2 + 2.6 * k, 1)
  }
  return d
}

export function city() {
  const rand = rng(77), [w, h] = CITY, y = 742
  const far = skyline(rand, w, y, 60, 190, 70, 0), near = skyline(rand, w, y + 6, 30, 170, 92, 0.2)
  let posts = ''
  for (let x = 20; x < w; x += 92) posts += box(x, 852, 7, 148, 3)
  return [
    sky(w, h, y, '#17132B', 0.3, '#241C49', 0.56, '#463579', 0.78, '#8E5690', 0.92, '#E58F86', 1, '#FFC491'),
    ...stars(rand, w, 380, 90),
    P(box(0, 0, w, h), { c: [1090, y, 560], stops: ['rgba(255,196,145,.6)', 0.35, 'rgba(255,150,130,.26)', 1, 'rgba(255,127,168,0)'] }),
    P(cloud(90, 560, 250) + cloud(560, 486, 200) + cloud(1300, 520, 260), '#FFB7A0', 0, 0, 0.22), P(cloud(330, 622, 210) + cloud(1180, 600, 190), '#FFD9B8', 0, 0, 0.3),
    P(far.d, [0, 540, 0, y, '#6A4C92', 1, '#A5658F']),
    P(near.d, [0, 560, 0, y, '#33285E', 1, '#4B3873']), P(near.warm, '#FFC98F', 0, 0, 0.75), P(near.cool, '#8FD8FF', 0, 0, 0.6),
    P(box(0, y + 4, w, h - y), [0, y, 0, h, '#8A5688', 0.25, '#4A3773', 1, '#221B41']),
    P(ripples(rand, w, y, 210, 70, 1090, 620), '#FFC491', 0, 0, 0.42), P(ripples(rand, w, y, 220, 46, 500, 1300), '#BFA6E6', 0, 0, 0.16),
    P(posts + box(0, 846, w, 11, 4) + box(0, 900, w, 6, 3), '#1B1632'), P(box(0, 846, w, 2.5), '#F2A58A', 0, 0, 0.45),
  ]
}

/** Lamps along the walk: near to far, [x, foot y, height]. The lights are drawn live (glow()). */
export const LAMPS = [[306, 1130, 440], [474, 990, 253], [570, 914, 152], [628, 872, 96], [668, 846, 61]]
const TREES = [[60, 1010, 146], [236, 930, 100], [368, 880, 70], [460, 850, 48]]
export function view() {
  const rand = rng(2024), [w, h] = VIEW, y = 800
  const far = skyline(rand, w, y, 40, 130, 58, 0), near = skyline(rand, w, y + 4, 20, 96, 74, 0.2)
  let rail = '', trees = '', trunks = ''
  for (let i = 0; i < 15; i++) { const k = 0.9 ** i; rail += box(800 + 640 * k, y + 14 + 130 * k, 11 * k, 250 * k) } // posts run to the vanishing point
  for (const [x, f, r] of TREES) trunks += box(x - r * 0.05, f - r, r * 0.1, r)
  for (const [x, f, r] of TREES) trees += ellipse(x, f - r * 1.35, r * 0.62, r * 0.7) + ellipse(x - r * 0.42, f - r, r * 0.44, r * 0.46) + ellipse(x + r * 0.42, f - r * 1.02, r * 0.42, r * 0.44)
  const lamp = ([x, f, t]) => box(x - t * 0.008, f - t, t * 0.016, t) + box(x - t * 0.02, f - t * 0.1, t * 0.04, t * 0.1) + box(x - t * 0.01, f - t, t * 0.12, t * 0.014)
  return [
    sky(w, h, y, '#0D0A1C', 0.5, '#1B1538', 0.72, '#3B2C68', 0.86, '#86508B', 0.95, '#E58F86', 1, '#FFC491'),
    ...stars(rand, w, 620, 130, (x, y) => x > 270 && x < 1330 && y > 190), // none behind the screen's words
    P(box(0, 0, w, h), { c: [860, y, 620], stops: ['rgba(255,196,145,.55)', 0.35, 'rgba(255,150,130,.2)', 1, 'rgba(255,127,168,0)'] }),
    P(cloud(1180, 686, 260) + cloud(180, 676, 220), '#FFB7A0', 0, 0, 0.18), P(cloud(700, 724, 200) + cloud(1400, 736, 180), '#FFD9B8', 0, 0, 0.26),
    P(far.d + box(1042, y - 148, 7, 148) + box(1033, y - 116, 25, 16, 7), [0, 600, 0, y, '#5E4487', 1, '#A5658F']),
    P(near.d, [0, 690, 0, y, '#2E2456', 1, '#4B3873']), P(near.warm, '#FFC98F', 0, 0, 0.8), P(near.cool, '#8FD8FF', 0, 0, 0.6),
    // River on the right, the walk and the grass on the left.
    P(box(0, y + 2, w, h - y), [0, y, 0, h, '#8A5688', 0.2, '#4A3773', 1, '#1B1636']),
    P(ripples(rand, w, y, 340, 80, 1140, 640), '#FFC491', 0, 0, 0.4), P(ripples(rand, w, y, 360, 40, 1300, 700), '#BFA6E6', 0, 0, 0.18),
    P(`M0 ${y + 20}L792 ${y}L812 ${y}L1560 ${h}H0Z`, [0, y, 0, h, '#3A2C5E', 1, '#15112A']),
    P(`M806 ${y}L1390 ${h}H190Z`, [0, y, 0, h, '#8D6A97', 0.25, '#5B4880', 1, '#2C2350']),
    P(`M806 ${y}L1390 ${h}H1340L804 ${y}Z`, '#B58AA6', 0, 0, 0.4),
    P(`M806 ${y}L850 ${h}H760Z`, '#FFD9B8', 0, 0, 0.1),
    P(trunks, '#1A1533'), P(trees, '#1A1533'),
    P(LAMPS.map(lamp).join(''), '#120F24'),
    P(rail + `M804 ${y + 8}L1600 ${y + 170}V${y + 184}L804 ${y + 11}ZM804 ${y + 16}L1600 ${y + 262}V${y + 271}L804 ${y + 18}Z`, '#120F24'), L(`M804 ${y + 8}L1600 ${y + 170}`, '#F2A58A', 2, 0.5),
  ]
}
/** The lamps' light, breathing a little; `at` in seconds. */
export const glow = (at) => LAMPS.map(([x, f, t], i) => {
  const cx = x + t * 0.1, cy = f - t * 0.975, a = 0.86 + 0.08 * Math.sin(at * 2.1 + i * 1.9)
  return G([P(ellipse(cx, cy, t * 0.34), { c: [cx, cy, t * 0.34], stops: ['rgba(255,214,160,.6)', 0.2, 'rgba(255,178,126,.2)', 1, 'rgba(255,178,126,0)'] }), P(box(cx - t * 0.032, cy - t * 0.012, t * 0.064, t * 0.03, t * 0.012), '#FFF3DC')], { a })
})

// ---- Painting ----
const paths = new Map()
const path = (d) => { // one Path2D per different path; moving parts make new ones, so the store is emptied now and then
  let p = paths.get(d)
  if (!p) { if (paths.size > 900) paths.clear(); paths.set(d, p = new Path2D(d)) }
  return p
}
const stopsOf = (list) => { // colour, offset, colour, offset, colour: the first is at 0; a list without offsets is even
  const out = []
  if (list.some((v) => typeof v === 'number')) for (let i = 0; i < list.length; i += 2) out.push([i ? list[i - 1] : 0, list[i]])
  else list.forEach((c, i) => out.push([i / (list.length - 1), c]))
  return out
}
function ink(c, f) {
  if (typeof f === 'string') return f
  const g = Array.isArray(f) ? c.createLinearGradient(f[0], f[1], f[2], f[3]) : c.createRadialGradient(f.c[0], f.c[1], 0, f.c[0], f.c[1], f.c[2])
  for (const [o, v] of stopsOf(Array.isArray(f) ? f.slice(4) : f.stops)) g.addColorStop(o, v)
  return g
}
export function paint(c, nodes) {
  for (const q of nodes) {
    if (!q) continue
    const a = c.globalAlpha
    if (q.a != null) c.globalAlpha = a * q.a
    if (q.g) {
      c.save()
      const [ox, oy] = q.o ?? [0, 0]
      c.translate((q.x ?? 0) + ox, (q.y ?? 0) + oy)
      if (q.r) c.rotate(q.r * Math.PI / 180)
      if (q.s || q.sx) c.scale((q.s ?? 1) * (q.sx ?? 1), q.s ?? 1)
      c.translate(-ox, -oy)
      if (q.clip) c.clip(path(q.clip))
      paint(c, q.g)
      c.restore()
    } else {
      const p = path(q.d)
      if (q.f) { c.fillStyle = ink(c, q.f); c.fill(p, 'nonzero') }
      if (q.s && q.w) { c.strokeStyle = ink(c, q.s); c.lineWidth = q.w; c.lineCap = c.lineJoin = 'round'; c.stroke(p) }
    }
    c.globalAlpha = a
  }
}

let id = 0 // names stay different when a page holds several
/** The same tree as SVG. */
export function svg(nodes, viewBox, attrs = '') {
  const defs = []
  const color = (f) => {
    if (typeof f === 'string') return f
    const name = 'p' + id++
    const stops = stopsOf(Array.isArray(f) ? f.slice(4) : f.stops).map(([o, v]) => {
      const m = /^rgba\((.*),([\d.]+)\)$/.exec(v)
      return `<stop offset="${o}" stop-color="${m ? `rgb(${m[1]})` : v}"${m ? ` stop-opacity="${m[2]}"` : ''}/>`
    }).join('')
    defs.push(Array.isArray(f)
      ? `<linearGradient id="${name}" gradientUnits="userSpaceOnUse" x1="${f[0]}" y1="${f[1]}" x2="${f[2]}" y2="${f[3]}">${stops}</linearGradient>`
      : `<radialGradient id="${name}" gradientUnits="userSpaceOnUse" cx="${f.c[0]}" cy="${f.c[1]}" r="${f.c[2]}">${stops}</radialGradient>`)
    return `url(#${name})`
  }
  const draw = (list) => list.map((q) => {
    if (!q) return ''
    const a = q.a != null && q.a !== 1 ? ` opacity="${q.a}"` : ''
    if (q.g) {
      const [ox, oy] = q.o ?? [0, 0]
      const t = [(q.x || q.y || ox || oy) && `translate(${n((q.x ?? 0) + ox)} ${n((q.y ?? 0) + oy)})`, q.r && `rotate(${n(q.r)})`, (q.s || (q.sx && q.sx !== 1)) && `scale(${(q.s ?? 1) * (q.sx ?? 1)} ${q.s ?? 1})`, (ox || oy) && `translate(${-ox} ${-oy})`].filter(Boolean).join('')
      let clip = ''
      if (q.clip) { const name = 'c' + id++; defs.push(`<clipPath id="${name}"><path d="${q.clip}"/></clipPath>`); clip = ` clip-path="url(#${name})"` }
      const inner = draw(q.g)
      return inner && `<g${t ? ` transform="${t}"` : ''}${clip}${a}>${inner}</g>`
    }
    return `<path d="${q.d}" fill="${q.f ? color(q.f) : 'none'}"${q.s && q.w ? ` stroke="${color(q.s)}" stroke-width="${q.w}" stroke-linecap="round" stroke-linejoin="round"` : ''}${a}/>`
  }).join('')
  const body = draw(nodes)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}"${attrs ? ' ' + attrs : ''}><defs>${defs.join('')}</defs>${body}</svg>`
}
