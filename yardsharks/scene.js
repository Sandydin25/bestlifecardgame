function createScene(root) {
  const find = (id) => root.querySelector('#' + id),
    line = find('field').getContext('2d')
  const { clamp, mix } = Fishing
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
  const TAU = Math.PI * 2
  let view
  function resize(v) {
    view = v
    const scale = Math.min(devicePixelRatio || 1, 2, 2560 / v.w)
    line.canvas.width = Math.round(v.w * scale)
    line.canvas.height = Math.round(v.h * scale)
    line.setTransform(scale, 0, 0, scale, 0, 0)
  }
  const xy = (point) => ({ x: point.x * view.w, y: point.y * view.h })
  function oval(x, y, rx, ry, color, stroke = 0) {
    line.beginPath()
    line.ellipse(x, y, rx, ry, 0, 0, TAU)
    if (stroke) {
      line.strokeStyle = color
      line.lineWidth = stroke
      line.stroke()
    } else {
      line.fillStyle = color
      line.fill()
    }
  }
  function shadow(x, y, w, h, alpha) {
    line.save()
    line.translate(x, y)
    line.scale(w, h)
    const g = line.createRadialGradient(0, 0, 0, 0, 0, 1)
    g.addColorStop(0, 'rgba(2,29,7,' + alpha + ')')
    g.addColorStop(0.67, 'rgba(10,47,0,' + alpha * 0.69 + ')')
    g.addColorStop(1, '#16340000')
    oval(0, 0, 1, 1, g)
    line.restore()
  }
  function lawn(t, around) {
    const { w, h, unit, portrait } = view
    if (around) {
      line.save()
      line.lineWidth = unit * 0.006
      line.strokeStyle = '#fffad6bd'
      line.beginPath()
      line.moveTo(0, h * 0.835)
      line.lineTo(w, h * 0.835)
      line.stroke()
      line.restore()
    }
    function glow(x, y, radius, alpha) {
      const g = line.createRadialGradient(x, y, 0, x, y, radius)
      g.addColorStop(0, 'rgba(255,250,170,' + alpha + ')')
      g.addColorStop(0.38, 'rgba(255,155,32,' + alpha * 0.6 + ')')
      g.addColorStop(1, '#ff893500')
      oval(x, y, radius, radius, g)
    }
    line.save()
    line.globalCompositeOperation = 'lighter'
    const torchX = portrait ? 0.168 : 0.127,
      torchY = portrait ? 0.352 : 0.26
    for (let i = 0; i < 9; i++) {
      const u = (t * (0.8 + (i % 3) * 0.15) + i * 0.37) % 1
      const x = w * torchX + unit * (0.013 * Math.sin(i * 3 + 3 * u) + u * 0.019)
      const y = h * torchY - unit * (0.004 + 0.085 * u)
      glow(x, y, unit * 0.005, 0.7 * (1 - u))
    }
    glow(w * torchX, h * torchY, unit * (0.058 + 0.006 * Math.sin(t * 13)), 0.29 + 0.06 * Math.sin(t * 9))
    for (let i = 0; i < 34; i++) {
      const u = t * 0.64 + i * 1.37
      const alpha = Math.max(0, Math.sin(u * 1.71 + i)) ** 3
      if (alpha < 0.015) continue
      const x = w * ((i * 0.3981) % 1) + Math.sin(u * 0.77) * unit * 0.03
      const y = h * (0.3 + ((i * 0.273) % 0.47)) + Math.cos(u) * unit * 0.051
      const r = unit * (0.0015 + 0.001 * Math.sin(i * 2))
      glow(x, y, r * 7, alpha * 0.45)
      oval(x, y, r, r, 'rgba(255,240,119,' + alpha + ')')
    }
    line.restore()
  }
  function leaves(s) {
    const branch = find('branch')
    if (!branch.naturalWidth) return
    const b = Fishing.branch(view, s)
    const w = view.w * b.width,
      h = view.h * b.height
    shadow(s.x * view.w, s.y * view.h, w * 0.72, h * 0.7, 0.18)
    line.save()
    line.translate(b.left ? 0 : view.w, b.bottom * view.h)
    line.scale(b.left ? 1 : -1, 1)
    line.drawImage(branch, (b.left ? b.edge : 1 - b.edge) * view.w - w, -h, w, h)
    line.restore()
  }
  // With the plug seated, the catcher is the pivot, including on mirrored toys.
  // Perspective increases with distance from the fence and each tug tips the nose.
  function pose(toy, rig, pair) {
    const base = xy(toy)
    let width = toy.width,
      angle = 0
    if (!rig) return { ...base, width, angle }
    const u = rig.haul
    const facing = toy.flip ? -1 : 1
    const k = (1 + u * (pair ? 0.235 : view.portrait ? 0.29 : 0.4)) / (1 - u * 0.088)
    width *= k
    angle = reduce ? 0 : facing * rig.tilt
    const cx = pair ? (rig.lane ? 0.75 : 0.25) : 0.475
    const x = mix(base.x, view.w * cx, u) + facing * width * (0.057 * Math.sin(Math.PI * u))
    const y = mix(base.y, view.h * (pair ? 0.866 : 0.838), u) - width * Math.abs(angle) * 0.14
    const slot = xy(toy.slots[rig.hit.hole])
    const dx = (slot.x - base.x) * k,
      dy = (slot.y - base.y) * k
    const eye = {
      x: x + dx * Math.cos(angle) - dy * Math.sin(angle),
      y: y + dx * Math.sin(angle) + dy * Math.cos(angle),
    }
    return { x, y, width, angle, eye }
  }
  function grass(x, y, w, motion) {
    line.save()
    line.translate(x, y)
    for (let i = 0; i < 53; i++) {
      const u = (i * 0.35463) % 1,
        bx = (u - 0.5) * w * 0.89
      const by = w * (-0.033 - 0.013 * Math.sin(u * 12) + 0.009 * Math.cos(i * 2))
      const h = w * (0.008 + 0.022 * ((i * 0.919) % 1)) * (1 + motion * 0.74)
      const hue = ['#426416', '#5f8e28', '#7e9d23', '#6d941a', '#a9b92b', '#377025'][i % 6]
      for (let j = -1; j <= 1; j++) {
        const lean = h * (0.5 * j + 0.37 * Math.cos(i))
        const tip = by - h * (0.62 + 0.37 * Math.sin(i + j))
        line.beginPath()
        line.moveTo(bx - 0.002 * w, by)
        line.lineTo(bx + 0.002 * w, by)
        line.quadraticCurveTo(bx + 0.002 * w, tip + h * 0.28, bx + lean, tip)
        line.quadraticCurveTo(bx - 0.002 * w, tip + h * 0.28, bx - 0.002 * w, by)
        line.fillStyle = hue
        line.fill()
      }
    }
    line.restore()
  }
  function skid(toy, rig, p) {
    const start = xy(toy)
    if (!rig.haul || reduce) return
    // Compressed grass under the belly. Highlights along the two fin tracks.
    for (let j = 0; j < 18; j++) {
      const u = j / 18
      const wd = mix(toy.width, p.width, u)
      const x = mix(start.x, p.x, u),
        y = mix(start.y, p.y, u) - wd * 0.039
      shadow(x, y, wd * 0.364, wd * 0.046, 0.055)
      for (const dir of [-1, 1]) {
        const cx = x + dir * wd * 0.212 + Math.sin(j * 1.55) * wd * 0.012
        oval(cx, y, wd * 0.041, wd * 0.011, '#e6e26021')
      }
    }
  }
  function clippings(rig, p) {
    if (reduce || !rig.haul) return
    // Each tufty clump is thrown once as a fin passes it, then falls back.
    const count = 42
    for (let j = 0; j < count; j++) {
      const dt = rig.time - (rig.blades?.[j] ?? -10)
      if (dt > 0.39 || dt < 0) continue
      const dir = j % 2 ? 1 : -1,
        u = dt / 0.39
      const arc = u * (1 - u) * 4 * (0.05 + 0.056 * ((j * 0.573) % 1))
      const x = p.x + p.width * dir * (0.2 + 0.21 * ((j * 0.423) % 1) + u * 0.124)
      const y = p.y - p.width * (0.043 + arc + u * 0.044)
      line.save()
      line.globalAlpha = 1 - u * u
      line.translate(x, y)
      line.rotate(dir * 6 * u + j)
      line.beginPath()
      line.moveTo(0, 0)
      line.lineTo(0.011 * p.width, 0)
      line.quadraticCurveTo(0, -0.022 * p.width, 0.012 * p.width, -0.032 * p.width)
      line.fillStyle = ['#e8e77b', '#699314', '#acd332'][j % 3]
      line.fill()
      line.restore()
    }
  }
  function shark(toy, rig, p) {
    const { x, y, width: w, angle } = p
    shadow(x + w * 0.055, y - w * 0.03, w * 0.57, w * 0.084, 0.54)
    shadow(x, y - w * 0.036, w * 0.49, w * 0.048, 0.92)
    line.save()
    line.translate(x, y)
    line.rotate(angle)
    line.scale(toy.flip ? -1 : 1, 1)
    const art = find('toy')
    if (art.naturalWidth) line.drawImage(art, -0.5 * w, -0.4 * w, w, 0.4 * w)
    line.restore()
    grass(x, y, w, rig ? rig.tension * 0.43 : 0)
    if (rig) clippings(rig, p)
  }
  function marker(pt, t) {
    const { x, y } = xy(pt)
    const size = clamp(view.unit * 0.022, 10, 27)
    line.save()
    line.translate(x, y - size * (2.47 + 0.18 * Math.sin(4 * t)))
    line.scale(size, size)
    line.lineJoin = 'round'
    line.beginPath()
    line.moveTo(-0.83, -0.29)
    line.lineTo(0.83, -0.29)
    line.lineTo(0, 0.56)
    line.closePath()
    line.lineWidth = 0.28
    line.strokeStyle = '#66270c'
    line.stroke()
    line.fillStyle = '#ffc226'
    line.fill()
    line.fillStyle = '#fff7a7'
    line.fillRect(-0.72, -0.29, 1.44, 0.15)
    line.restore()
  }
  // Just a short bearing indicator. No projected landing dot or hit prediction.
  function guide(s, from, pair) {
    const a = xy(from),
      end = xy(s.end)
    const dx = end.x - a.x,
      dy = end.y - a.y
    const dist = Math.hypot(dx, dy)
    if (dist < 1) return
    const length = Math.min(dist * 0.57, view.unit * (pair ? 0.102 : 0.116))
    line.save()
    line.translate(a.x, a.y)
    line.rotate(Math.atan2(dy, dx))
    line.lineCap = 'round'
    line.setLineDash([1, Math.max(7, view.unit * 0.016)])
    line.beginPath()
    line.moveTo(0, 0)
    line.lineTo(length, 0)
    line.strokeStyle = '#4e2516'
    line.lineWidth = 7
    line.stroke()
    line.strokeStyle = '#fff7b3'
    line.lineWidth = 4
    line.stroke()
    line.restore()
    if (s.key) {
      const w = Math.min(view.unit * 0.234, view.w * 0.28)
      const y = a.y + view.h * 0.071
      line.fillStyle = '#3b1414'
      line.beginPath()
      line.roundRect(a.x - w * 0.5 - 3, y - 3, w + 6, 14, 8)
      line.fill()
      line.fillStyle = '#ffca28'
      line.beginPath()
      line.roundRect(a.x - w * 0.5, y, w * s.charge, 8, 6)
      line.fill()
    }
  }
  // Conical, hookless casting weight with a narrow neck and an eye for the line.
  function plug(x, y, size, tilt, accent) {
    line.save()
    line.translate(x, y)
    line.rotate(tilt)
    line.scale(size / 100, size / 100)
    const shade = line.createLinearGradient(-27, 0, 26, 0)
    for (const [i, c] of [
      [0, '#e56f0c'],
      [0.28, '#ffe55c'],
      [0.43, '#fff1a1'],
      [0.64, '#ffbf21'],
      [1, '#e56813'],
    ])
      shade.addColorStop(i, c)
    line.lineJoin = 'round'
    line.lineWidth = 3.8
    line.strokeStyle = '#411e10'
    oval(0, -46, 7, 8, '#462112', 5)
    oval(0, -46, 7, 8, '#ffe572', 2.4)
    line.beginPath()
    line.moveTo(-7, -21)
    line.lineTo(-26, 35)
    line.bezierCurveTo(-31, 50, 31, 50, 26, 35)
    line.lineTo(7, -21)
    line.closePath()
    line.fillStyle = shade
    line.fill()
    line.stroke()
    line.beginPath()
    line.moveTo(-22, 29)
    line.quadraticCurveTo(0, 36, 22, 29)
    line.lineTo(19, 18)
    line.quadraticCurveTo(0, 23, -19, 18)
    line.closePath()
    line.fillStyle = accent
    line.fill()
    oval(0, -29, 14.5, 14.5, accent)
    oval(0, -29, 14.5, 14.5, '#411e10', 3.8)
    oval(-4, -33, 5, 3, '#fffad8')
    line.restore()
  }
  function cord(start, end, bow, color) {
    line.beginPath()
    line.moveTo(start.x, start.y)
    line.quadraticCurveTo((start.x + end.x) * 0.5, (start.y + end.y) * 0.5 + bow, end.x, end.y)
    line.strokeStyle = '#2111209a'
    line.lineWidth = Math.max(2.65, view.unit * 0.0047)
    line.stroke()
    line.strokeStyle = color
    line.lineWidth = Math.max(1.42, view.unit * 0.00245)
    line.stroke()
  }
  function sparks(point, u, count, radius) {
    if (u >= 1 || reduce) return
    line.save()
    line.lineCap = 'round'
    line.globalAlpha = 1 - u * u
    line.translate(point.x, point.y)
    for (let i = 0; i < count; i++) {
      const a = i * 2.4
      const r = radius * (0.42 + 0.58 * ((i * 0.931) % 1))
      const start = r * (0.18 + 0.82 * u),
        end = start + (1 - u) * 0.21 * r
      line.strokeStyle = i % 3 === 0 ? '#fff' : i % 3 === 1 ? '#ffe592' : '#ffc335'
      line.lineWidth = Math.max(1.6, radius * 0.041)
      line.beginPath()
      line.moveTo(Math.cos(a) * start, Math.sin(a) * start + u * u * 0.2 * r)
      line.lineTo(Math.cos(a) * end, Math.sin(a) * end + u * u * 0.2 * r)
      line.stroke()
    }
    line.restore()
  }
  function tackle(s, i, pair, poses, t, detail = false) {
    const { w, h, unit, portrait } = view
    const from = Fishing.origin(view, i, pair)
    const base = xy(from)
    const flight = s.phase === 'flight'
    const idle = s.phase === 'aim' || s.phase === 'ready'
    const mirror = pair && i === 0
    const color = pair ? (i === 1 ? '#76f8ff' : '#ffd390') : '#fff6d8'
    const accent = pair && i === 1 ? '#109bff' : '#f74315'
    const size = clamp(unit * (pair ? 0.083 : portrait ? 0.121 : 0.108), 29, h * 0.12)
    let angle = 0,
      scale = 1,
      bow = 0
    let eye
    if (idle) {
      if (s.phase === 'aim') guide(s, from, pair)
      const y = base.y + size * 0.47
      shadow(base.x, y, size * 0.6, size * 0.19, 0.57)
      const pulse = (t * 0.81) % 1
      oval(base.x, y, size * 0.58, size * 0.154, '#fffabcb5', 2)
      oval(
        base.x,
        y,
        size * (0.62 + 0.33 * pulse),
        size * (0.17 + 0.1 * pulse),
        'rgba(255,238,153,' + 0.86 * (1 - pulse) + ')',
        1.9,
      )
      angle = (mirror ? -1 : 1) * (0.22 + Math.sin(t * 2.94 + i) * 0.085)
      eye = {
        x: base.x + Math.sin(angle) * size * 0.46,
        y: base.y - Math.cos(angle) * size * 0.46 + Math.sin(t * 2.3) * unit * 0.004,
      }
      bow = unit * 0.05
    } else if (flight) {
      const progress = clamp(s.age / s.duration, 0, 1) * (s.snag || 1)
      eye = xy(Fishing.path(view, from, s.end, s.low, progress))
      const shadowPos = xy({ x: mix(from.x, s.end.x, progress), y: mix(from.y, s.end.y, progress) })
      scale = 1 - progress * 0.62
      shadow(shadowPos.x, shadowPos.y, size * scale * 0.47, size * scale * 0.12, 0.5)
      angle = mirror ? -1.14 : 1.14
      angle *= Math.sin(Math.PI * progress)
      bow = h * 0.075 * Math.sin(Math.PI * progress)
      for (let j = 1; j <= 7; j++) {
        const p = xy(Fishing.path(view, from, s.end, s.low, Math.max(0, progress - j * 0.018)))
        const r = size * scale * 0.08 * (1 - j / 9)
        oval(p.x, p.y, r, r, 'rgba(255,247,172,' + (1 - j / 8) + ')')
      }
    } else if (s.hit) {
      const p = poses[s.hit.index]
      eye = p.eye
      const bounce = reduce ? 0 : Math.sin(s.seatAge * 20) * Math.exp(-s.seatAge * 6)
      const turn = reduce ? 1 : clamp(s.seatAge / 0.24, 0, 1)
      const approach = Math.atan2(base.x - eye.x, eye.y - base.y)
      const down = (mirror ? -1 : 1) * (0.34 + bounce * 0.4 + s.tension * 0.12)
      angle = mix(approach, down, turn * turn * (3 - 2 * turn))
      scale = clamp((0.115 * p.width) / size, 0.31, pair ? 0.63 : 0.94)
      bow = unit * (1 - s.tension) * 0.008
    } else {
      const end = s.snag ? Fishing.path(view, from, s.end, s.low, s.snag) : s.end
      const p = xy({ x: mix(end.x, from.x, s.pull), y: mix(end.y, from.y, s.pull) })
      eye = p
      scale = 0.37 + 0.34 * s.pull
      // Keep the line tied to the moving nose. The plug trails across the turf.
      angle = Math.atan2(base.x - eye.x, eye.y - base.y)
      if (s.pull === 1) angle = 0
      bow = (1 - s.tension) * unit * 0.021
      if (s.phase === 'reel') {
        shadow(p.x, p.y + size * scale * 0.1, size * scale * 0.4, size * scale * 0.14, 0.57)
        if (s.age < 0.37) sparks(xy(end), s.age / 0.37, 10, unit * 0.057)
      }
    }
    const tip = detail ? base : drawRod(line, view, s, base, mirror, pair, t, reduce)
    if (!idle && s.hit && s.phase === 'result' && s.age > 0.12) {
      // The line releases, leaving the toy on the near side of the foul line.
      const q = clamp((s.age - 0.12) / 0.66, 0, 1)
      eye = { x: mix(eye.x, tip.x, q), y: mix(eye.y, tip.y, q) - Math.sin(q * Math.PI) * unit * 0.094 }
      angle *= 1 - q
      scale *= 1 - q * 0.67
    }
    const length = scale * size
    const seated = s.hit && s.phase === 'reel'
    const lock = seated ? clamp(s.seatAge / 0.16, 0, 1) : 0
    const offset = length * (0.46 - 0.17 * lock)
    const loop = {
      x: eye.x + Math.sin(angle) * length * 0.17 * lock,
      y: eye.y - Math.cos(angle) * length * 0.17 * lock,
    }
    cord(tip, loop, bow, color)
    if (s.hit && s.phase === 'reel') {
      const pulse = clamp(s.seatAge / 0.52, 0, 1)
      sparks(eye, pulse, 20, unit * 0.132)
      if (pulse < 1)
        oval(
          eye.x,
          eye.y,
          unit * (0.013 + 0.049 * pulse),
          unit * (0.013 + 0.049 * pulse),
          'rgba(255,239,142,' + (1 - pulse) + ')',
          2,
        )
    }
    plug(eye.x - Math.sin(angle) * offset, eye.y + Math.cos(angle) * offset, length, angle, accent)
  }
  // A real magnification of the rail and line, only during the approach and seat.
  // Re-render the exact rig and the original high-res toy inside the lens.
  // A lateral offset keeps the incoming weight visible on the lawn.
  function closeup(toy, r, p) {
    if (r.phase !== 'reel' || r.snag || r.end.out || r.haul > 0.12 || r.seatAge > 1.38) return
    const { w, h, unit, portrait } = view
    const pt = p.eye || xy(toy.slots[1])
    const center = xy(toy.slots[1])
    const x0 = p.eye ? pt.x + (center.x - xy(toy.slots[r.hit.hole]).x) : pt.x
    const y0 = pt.y
    const srcRadius = Math.max(15, p.width * 0.133)
    const radius = Math.min(unit * (portrait ? 0.131 : 0.1), 0.159 * w)
    if (srcRadius >= radius * 0.86 || (r.passed && r.pull > 0.6)) return
    const side = x0 > w / 2 ? -1 : 1
    const centerX = clamp(x0 + side * 1.77 * radius, radius + 11, w - radius - 11)
    const centerY = y0 - srcRadius - radius - 14
    if (centerY < radius + 12) return
    const yard = find('yard')
    line.save()
    const alpha = reduce ? 1 : Math.min(1, r.age * 8, (1.38 - r.seatAge) * 4, (0.12 - r.haul) * 16)
    line.globalAlpha = alpha
    shadow(centerX, centerY + radius * 0.12, radius * 1.27, radius * 1.27, 0.67)
    const rim = line.createLinearGradient(0, centerY - radius, 0, centerY + radius)
    rim.addColorStop(0, '#fffbb7')
    rim.addColorStop(0.3, '#ffae36')
    rim.addColorStop(0.6, '#9e4224')
    rim.addColorStop(1, '#ffdf6e')
    oval(centerX, centerY, radius + 6, radius + 6, '#321424')
    oval(centerX, centerY, radius + 4, radius + 4, rim)
    oval(centerX, centerY, radius + 1, radius + 1, '#2c1816')
    line.beginPath()
    line.arc(centerX, centerY, radius - 2, 0, TAU)
    line.clip()
    const dx = centerX - radius,
      dy = centerY - radius,
      d = 2 * radius
    const sx = x0 - srcRadius,
      sy = y0 - srcRadius,
      sw = 2 * srcRadius
    if (yard.naturalWidth)
      line.drawImage(
        yard,
        (sx / w) * yard.naturalWidth,
        (sy / h) * yard.naturalHeight,
        (sw / w) * yard.naturalWidth,
        (sw / h) * yard.naturalHeight,
        dx,
        dy,
        d,
        d,
      )
    line.save()
    line.translate(centerX, centerY)
    line.scale(radius / srcRadius, radius / srcRadius)
    line.translate(-x0, -y0)
    shark(toy, r, p)
    tackle(r, 0, false, [p], 0, true)
    line.restore()
    line.beginPath()
    line.arc(centerX, centerY, radius * 0.89, 3.6, 4.31)
    line.strokeStyle = '#fffdd791'
    line.lineCap = 'round'
    line.lineWidth = radius * 0.045
    line.stroke()
    line.restore()
  }
  function draw(m, rigs, clock) {
    const { w, h } = view
    const t = reduce ? 0 : clock
    const pair = m.mode === 'frenzy'
    const board =
      m.mode === 'structure' && rigs[0].phase === 'result' ? { ...m, spot: rigs[0].lastSpot } : m
    const sharks = Fishing.targets(view, board)
    line.clearRect(0, 0, w, h)
    lawn(t, pair || m.mode === 'around')
    if (m.mode === 'structure') leaves(sharks[0])
    const poses = sharks.map((toy) => {
      const r = rigs.find((s) => s.hit?.index === toy.index)
      const p = pose(toy, r, pair)
      if (r) skid(toy, r, p)
      return p
    })
    for (const toy of sharks.slice().sort((a, b) => poses[a.index].y - poses[b.index].y)) {
      const rig = rigs.find((s) => s.hit?.index === toy.index)
      if (toy.landed && !rig) continue
      shark(toy, rig, poses[toy.index])
      if (!pair && rigs[0].phase === 'ready') marker(toy.slots[1], t)
    }
    rigs.forEach((s, i) => tackle(s, i, pair, poses, t))
    if (!pair) closeup(sharks[0], rigs[0], poses[0])
  }
  return { resize, draw }
}
