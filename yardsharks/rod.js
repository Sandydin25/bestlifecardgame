// Red spincast rod. All distances in the local drawing are in reel radii.
// The blank bends under tension. Guides follow the bend and feed the line
// into the nose of the closed-face spool.
function drawRod(c, view, s, from, mirrored, pair, t, reduce) {
  const { w, h, unit, portrait } = view
  const { mix } = Fishing
  const TAU = Math.PI * 2
  const fromX = mirrored ? w - from.x : from.x
  const flight = s.phase === 'flight'
  const idle = s.phase === 'ready' || s.phase === 'aim'
  const lift = flight ? Math.sin((Math.PI * s.age) / s.duration) : 0
  const follow = idle ? 0 : flight ? Math.min(1, (s.age / s.duration) * 1.4) : 1
  const breath = Math.sin(t * 1.65) * 0.004 * unit
  const jerk = s.hit && !reduce ? Math.sin(20 * s.seatAge) * Math.exp(-5 * s.seatAge) : 0
  const retract = s.phase === 'result' ? Math.min(1, s.age * 2.5) : 0
  const back = idle && s.phase === 'aim' ? Math.min(1, s.age * 6) : 0
  const drag = s.hit ? s.tension : 0
  const pull = s.hit ? s.haul : 0
  const radius = pair
    ? Math.min(0.043 * w, 0.065 * h)
    : portrait
      ? Math.min(0.079 * w, 0.048 * h)
      : Math.min(0.079 * h, 0.056 * w)
  const rx = pair ? 0.94 * w : portrait ? 0.879 * w : 0.858 * w
  const ry = pair ? 0.774 * h : portrait ? 0.794 * h : 0.884 * h
  const x = rx + radius * (0.14 * back + drag * 0.15 + 2.96 * pull + 0.92 * retract)
  const y = ry + breath - radius * (0.42 * back + 0.31 * drag + 0.19 * jerk + lift * 0.55 - 1.5 * pull)
  const tipX =
    mix(fromX + (pair ? 0.04 : portrait ? 0.1 : 0.075) * w, fromX, follow) +
    radius * (back * (s.low ? 1.6 : 0.35) + 0.94 * drag + 2.46 * pull + 0.45 * jerk + 1.4 * retract)
  const tipY =
    mix((pair ? 0.688 : portrait ? 0.665 : 0.646) * h, from.y, follow) +
    breath -
    radius *
      (0.56 * back * (s.low ? -1 : 1) +
        drag * 0.74 +
        jerk * 0.48 +
        lift * (s.low ? 0.9 : 2.4) -
        pull * 1.86) -
    retract * h * 0.019
  const tip = { x: mirrored ? w - tipX : tipX, y: tipY }
  const dx = x - tipX,
    dy = y - tipY
  const angle = Math.atan2(dy, dx)
  const length = Math.hypot(dx, dy) / radius
  const bend = (0.11 + 0.27 * drag + 0.31 * lift + 0.05 * jerk) * Math.min(length / 4, 1)
  c.save()
  if (mirrored) {
    c.translate(w, 0)
    c.scale(-1, 1)
  }
  c.translate(x, y)
  c.rotate(angle)
  c.scale(radius, radius)
  c.lineCap = 'round'
  c.lineJoin = 'round'
  const edge = '#200f20'
  const brass = ['#7b2308', '#ffb929', '#fffadc', '#ffd459', '#b25206', '#552000', '#d48238']
  const red = ['#590713', '#f43111', '#ffad58', '#f14211', '#ac0f18', '#570920', '#ff6734']
  const black = ['#111226', '#55547b', '#8284a0', '#33344f', '#111223', '#0c0916', '#4a526a']
  const steel = ['#261537', '#ffeac4', '#fff', '#75859c', '#282442', '#152333', '#8196bc']
  function metal(palette, x0, y0, x1, y1) {
    const grad = c.createLinearGradient(x0, y0, x1, y1)
    palette.forEach((color, i) => grad.addColorStop([0, 0.14, 0.23, 0.32, 0.62, 0.91, 1][i], color))
    return grad
  }
  function shape(color, stroke = edge, weight = 0.037) {
    c.fillStyle = color
    c.fill()
    if (stroke) {
      c.strokeStyle = stroke
      c.lineWidth = weight
      c.stroke()
    }
  }
  function ellipse(x, y, rx, ry, color, stroke = edge, weight) {
    c.beginPath()
    c.ellipse(x, y, rx, ry, 0, 0, TAU)
    shape(color, stroke, weight)
  }
  function bar(x0, y0, x1, y1, wd, color) {
    c.beginPath()
    c.moveTo(x0, y0)
    c.lineTo(x1, y1)
    c.strokeStyle = color
    c.lineWidth = wd
    c.stroke()
  }
  function band(x, y, ww, hh, palette) {
    c.beginPath()
    c.roundRect(x, y - hh / 2, ww, hh, Math.min(0.07, ww / 3))
    shape(metal(palette, 0, y - hh / 2, 0, y + hh / 2), edge, 0.019)
  }
  // The local y coordinate is the deflection of a tapered blank.
  const base = 0.67
  function shaft(f) {
    return { x: (f - 1) * length, y: base * f - 4 * bend * f * (1 - f) }
  }
  function span(a, b, r0, r1, colors) {
    const p = shaft(a),
      q = shaft(b),
      mid = shaft((a + b) * 0.5)
    c.beginPath()
    c.moveTo(p.x, p.y - r0)
    c.quadraticCurveTo(mid.x, 2 * mid.y - 0.5 * (p.y + q.y) - 0.5 * (r0 + r1), q.x, q.y - r1)
    c.lineTo(q.x, q.y + r1)
    c.quadraticCurveTo(mid.x, 2 * mid.y - 0.5 * (p.y + q.y) + 0.5 * (r0 + r1), p.x, p.y + r0)
    c.closePath()
    shape(
      metal(
        colors,
        mid.x,
        mid.y - (r0 + r1) * 0.5,
        mid.x - ((q.y - p.y) * (r0 + r1)) / (q.x - p.x),
        mid.y + (r0 + r1) * 0.5,
      ),
      edge,
      0.021,
    )
  }
  const rad = (f) => 0.026 + 0.19 * Math.pow(f, 1.35)
  const stops = [0, 0.126, 0.294, 0.529, 0.8, 1]
  let prev = { x: 0, y: 0 }
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i],
      b = stops[i + 1]
    span(a, b, rad(a), rad(b), i === 3 ? black : red)
    const pos = shaft(a),
      r = rad(a)
    const ring = 0.048 + 0.125 * a
    const next = { x: pos.x, y: i === 0 ? 0 : pos.y - r - ring * 1.55 }
    if (i < 4) {
      if (i) {
        band(pos.x - r * 0.88, pos.y, r * 1.8, r * 2.27, brass)
        band(pos.x - r * 0.53, pos.y, r * 1.08, r * 2.32, black)
        bar(pos.x - r * 0.56, pos.y, next.x, next.y, 0.038, edge)
        bar(pos.x + r * 0.56, pos.y, next.x, next.y, 0.024, '#ffd3a0')
      }
      ellipse(next.x, next.y, ring * 0.82, ring, '#2c1e3040', edge, 0.041)
      ellipse(next.x, next.y, ring * 0.82, ring, 'transparent', '#fff3c6', 0.014)
      if (i) bar(prev.x, prev.y, next.x, next.y, Math.max(0.015, 0.86 / radius), '#fff7b5')
      prev = next
    }
  }
  bar(prev.x, prev.y, -1.27, -0.02, Math.max(0.016, 0.95 / radius), '#fff6c1')
  // Grip and threaded reel seat.
  band(-1.5, base, 6, 0.62, black)
  band(-1.52, base, 0.18, 0.66, brass)
  band(-1.34, base, 0.29, 0.69, red)
  band(0.68, base, 0.36, 0.705, red)
  band(1, base, 0.14, 0.75, brass)
  for (let j = 0; j < 12; j++) band(1.14 + j * 0.24, base, 0.242, 0.8, black)
  // Spincast bell and thumb button.
  ellipse(0.81, 0.07, 0.44, 0.5, metal(red, 0.43, 0, 1.24, 0.13))
  ellipse(0.44, 0.06, 0.59, 0.935, metal(black, 0, -0.82, 0.65, 0.83))
  ellipse(0.455, 0.03, 0.47, 0.914, metal(brass, 0, -0.98, 0, 0.89))
  ellipse(0.455, 0.03, 0.402, 0.825, metal(black, 0.83, -0.42, 0, 0.77))
  c.beginPath()
  c.moveTo(-1.29, -0.108)
  c.bezierCurveTo(-1.14, -0.64, -0.72, -0.949, -0.07, -0.943)
  c.quadraticCurveTo(0.55, -0.04, -0.07, 0.879)
  c.bezierCurveTo(-0.81, 0.864, -1.21, 0.36, -1.29, 0.08)
  c.closePath()
  shape(metal(red, -0.79, -0.823, -0.93, 0.74))
  ellipse(-1.236, -0.02, 0.092, 0.215, metal(brass, 0, -0.24, 0, 0.19))
  ellipse(-1.28, -0.02, 0.043, 0.09, edge, null)
  ellipse(-0.033, -0.031, 0.325, 0.935, metal(brass, 0, -0.96, 0, 0.91))
  ellipse(0.051, -0.031, 0.285, 0.897, metal(black, 0, -0.94, 0, 0.88))
  ellipse(0.157, -0.031, 0.221, 0.875, metal(brass, 0, -0.91, 0, 0.86))
  ellipse(0.228, -0.031, 0.194, 0.785, metal(black, 0, -0.81, 0, 0.79))
  // Inlaid highlights.
  c.beginPath()
  c.moveTo(-1, -0.38)
  c.quadraticCurveTo(-0.76, -0.76, -0.42, -0.751)
  c.quadraticCurveTo(-0.689, -0.65, -1, -0.38)
  shape('#ffecaa', null)
  ellipse(-0.625, -0.55, 0.082, 0.049, '#fffbe2', null)
  // The crank turns once per revolution paid out by the reel model.
  c.translate(0.12, 0.241)
  ellipse(0, 0, 0.55, 0.61, metal(black, -0.54, -0.55, 0.58, 0.43))
  ellipse(0, 0, 0.453, 0.51, metal(brass, -0.27, -0.5, 0.29, 0.48))
  ellipse(0, 0, 0.386, 0.45, metal(red, -0.26, -0.41, -0.06, 0.44))
  for (let j = 0; j < 6; j++)
    ellipse(
      0.315 * Math.cos((j * TAU) / 6),
      0.356 * Math.sin((j * TAU) / 6),
      0.037,
      0.045,
      '#ffe084',
      edge,
      0.013,
    )
  const crank = 1.89 + s.crank * TAU
  const kx = 0.98 * Math.cos(crank),
    ky = 0.84 * Math.sin(crank)
  bar(0, 0, kx, ky, 0.225, edge)
  bar(0, 0, kx, ky, 0.157, metal(brass, -0.27, -0.23, kx + 0.1, ky + 0.15))
  bar(0, 0, kx, ky, 0.045, '#653014')
  ellipse(0, 0, 0.22, 0.22, metal(brass, 0, -0.21, 0, 0.2))
  ellipse(0, 0, 0.133, 0.133, metal(steel, 0, -0.151, 0, 0.146))
  c.translate(kx, ky)
  c.rotate(-0.46)
  band(-0.47, 0, 0.52, 0.23, brass)
  band(-0.743, 0, 0.57, 0.355, black)
  ellipse(-0.693, 0, 0.072, 0.18, metal(brass, 0, -0.18, 0, 0.19))
  ellipse(-0.717, 0, 0.048, 0.134, metal(black, 0, -0.18, 0, 0.19))
  c.restore()
  return tip
}
