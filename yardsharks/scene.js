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
    // Firelight at the two tiki torches and small sunlit motes, behind the toy.
    for (const x of portrait ? [0.281, 0.671] : [0.27, 0.691]) {
      const y = h * (portrait ? 0.318 : 0.279)
      const size = (0.047 + 0.007 * Math.sin(t * 8 + x * 9)) * unit
      const glow = line.createRadialGradient(x * w, y, 0, x * w, y, size)
      glow.addColorStop(0, '#fffba2b8')
      glow.addColorStop(0.5, '#ff8c2255')
      glow.addColorStop(1, '#ff8c2200')
      oval(x * w, y, size, size, glow)
    }
    for (let i = 0; i < 21; i++) {
      const u = t * 0.82 + i * 11.6
      const a = Math.max(0, Math.sin(u * 1.12 + i))
      const x = w * ((i * 0.731) % 1) + Math.sin(i + u) * unit * 0.026,
        y = h * (0.395 + ((i * 0.385) % 0.32)) + Math.cos(u) * unit * 0.02
      oval(x, y, unit * 0.002, unit * 0.002, 'rgba(255,255,189,' + a * 0.77 + ')')
    }
  }
  function leaves(s) {
    const branch = find('branch')
    if (!branch.naturalWidth) return
    const b = Fishing.branch(view, s)
    const w = view.w * (b.left ? b.edge : 1 - b.edge),
      h = Math.min(w * 0.43, view.h * 0.286)
    shadow(s.x * view.w, s.y * view.h, w * 0.72, h * 0.7, 0.18)
    line.save()
    line.translate(b.left ? 0 : view.w, b.bottom * view.h)
    line.scale(b.left ? 1 : -1, 1)
    line.drawImage(branch, -w * 0.26, -h * 1.45, w * 1.26, h * 1.45)
    line.restore()
  }
  function shark(s) {
    const { x, y } = xy(s),
      w = s.width
    line.save()
    line.translate(x, y)
    line.scale(s.flip ? -1 : 1, 1)
    shadow(w * 0.015, -w * 0.045, w * 0.536, w * 0.055, 0.68)
    shadow(w * 0.07, -w * 0.042, w * 0.389, w * 0.025, 0.88)
    if (find('toy').naturalWidth) line.drawImage(find('toy'), -w * 0.5, -w * 0.4, w, w * 0.4)
    // Short blades of grass in front of the flat bottom plant the toy on the lawn.
    for (let i = 0; i < 41; i++) {
      const u = (i * 0.2367) % 1
      const bx = (u - 0.5) * 0.838 * w,
        by = -(0.042 + 0.013 * Math.sin(u * 9)) * w
      const height = (0.004 + 0.021 * ((4.9 * i) % 1)) * w
      line.fillStyle = ['#78a718', '#80bc12', '#588b16', '#9dce1a'][i % 4]
      line.beginPath()
      line.moveTo(bx, by)
      line.lineTo(bx + w * 0.004, by)
      line.quadraticCurveTo(bx + w * 0.006, by - height * 0.72, bx + w * 0.012 * Math.cos(i), by - height)
      line.fill()
    }
    line.restore()
  }
  function marker(pt, t, hit = false) {
    const { x, y } = xy(pt)
    const size = clamp(view.unit * 0.021, 9, 26)
    line.save()
    line.translate(x, y - size * (2.14 + Math.sin(t * 4) * 0.17))
    line.scale(size, size)
    line.beginPath()
    line.moveTo(-0.85, -0.63)
    line.lineTo(0.85, -0.63)
    line.lineTo(0, 0.43)
    line.closePath()
    line.strokeStyle = '#542406'
    line.lineWidth = 0.26
    line.lineJoin = 'round'
    line.stroke()
    line.fillStyle = hit ? '#a5ff61' : '#ffce1c'
    line.fill()
    line.fillStyle = '#fff5a9'
    line.fillRect(-0.69, -0.6, 1.38, 0.18)
    line.restore()
  }
  function guide(s, from, sharks, t) {
    const point = xy(s.end)
    const valid = Fishing.contact(view, sharks, from, s.end)
    const color = s.snag ? '#ff7654' : valid ? '#ffef4e' : '#fff9dd'
    const radius = clamp(view.unit * 0.022, 10, 26)
    for (let i = 0; i < 21; i++) {
      const q = (i + ((t * 2) % 1)) / 21
      const at = xy(Fishing.path(view, from, s.end, s.low, q))
      const r = Math.max(2, view.unit * 0.0047 * (1 - q * 0.48))
      oval(at.x, at.y, r + 1, r + 1, '#40210b9d')
      oval(at.x, at.y, r, r, color)
    }
    oval(point.x, point.y, radius, radius * 0.55, '#27370070')
    oval(point.x, point.y, radius, radius * 0.55, color, 2.6)
    oval(point.x, point.y, radius * 0.26, radius * 0.14, color)
    if (valid && !s.snag) {
      const seat = xy(valid.slot)
      oval(seat.x, seat.y, radius * 0.79, radius * 0.79, '#ffdb282d')
      oval(seat.x, seat.y, radius * 0.79, radius * 0.79, '#fff547', 2.7)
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
  function rodTip(s, t, pair) {
    const { w, h, portrait } = view
    const rodWidth = pair
      ? Math.min(w * 0.36, h * 0.58)
      : portrait
        ? Math.min(w * 0.65, h * 0.306)
        : clamp(h * 0.755, w * 0.41, w * 0.63)
    const end = {
      x: w * (pair ? 0.812 : portrait ? 0.61 : 0.582),
      y: h * (pair ? 0.718 : portrait ? 0.67 : 0.653),
    }
    let x = end.x,
      y = end.y
    // Sweep the tip to the side as the shark draws close to the player.
    if (s.hit && !pair) {
      const lift = clamp((s.pull - s.hit.t) / (1 - s.hit.t), 0, 1)
      x += w * (portrait ? 0.27 : 0.052) * lift
      y -= h * 0.068 * lift
    }
    if (!reduce) {
      y += Math.sin(t * 1.6) * view.unit * 0.004
      if (s.phase === 'aim') {
        x += view.unit * 0.033
        y -= view.unit * 0.038
      } else if (s.phase === 'flight') {
        y -= Math.sin((Math.PI * s.age) / s.duration) * view.h * 0.11
        x -= Math.sin((Math.PI * s.age) / s.duration) * view.w * 0.03
      } else if (s.phase === 'reel' && s.pulling) {
        y += Math.sin(s.age * 17) * view.unit * 0.012
      }
    }
    // Keep the hand end beyond the screen edge, and rotate about the grip.
    const bx = end.x + rodWidth * 0.963,
      by = end.y + rodWidth * (portrait ? 0.735 : 0.637)
    const angle = Math.atan2(by - y, bx - x) - Math.atan2(0.637, 0.963)
    const rw = Math.hypot(bx - x, by - y) / Math.hypot(0.963, 0.637)
    const rh = (rw * 2) / 3
    line.save()
    line.translate(x, y)
    line.rotate(angle)
    const rod = find('rod')
    if (rod.naturalWidth) line.drawImage(rod, -rw * 0.011, -rh * 0.017, rw, rh)
    line.beginPath()
    line.moveTo(0, 0)
    for (const [u, v] of [
      [0.052, 0.04],
      [0.089, 0.062],
      [0.131, 0.091],
      [0.202, 0.134],
      [0.332, 0.21],
      [0.603, 0.452],
    ]) {
      line.lineTo(rw * (u - 0.011), rh * (v - 0.017))
    }
    line.lineWidth = Math.max(1, rw * 0.002)
    line.strokeStyle = '#ffe798bf'
    line.stroke()
    line.restore()
    return { x, y }
  }

  function position(s, i, pair, sharks, t) {
    const from = Fishing.origin(view, i, pair)
    if (s.phase === 'flight')
      return Fishing.path(view, from, s.end, s.low, (s.age / s.duration) * (s.snag || 1))
    if (s.phase === 'reel' || s.phase === 'result') {
      if (s.snag && !s.pull) return Fishing.path(view, from, s.end, s.low, s.snag)
      const start = s.snag ? Fishing.path(view, from, s.end, s.low, s.snag) : s.end
      const pt = { x: mix(start.x, from.x, s.pull), y: mix(start.y, from.y, s.pull) }
      if (s.hit) {
        const q = (s.pull - s.hit.t) / (1 - s.hit.t)
        const toy = sharks[s.hit.index]
        const offset = (toy.x - toy.slots[s.hit.hole].x) * 1.29
        const halfWidth = (0.66 * toy.width) / view.w
        const finish = pair ? from.x : clamp(from.x, halfWidth - offset, 1 - halfWidth - offset)
        pt.x = mix(s.hit.slot.x, finish, q)
        pt.y = mix(s.hit.slot.y, from.y - (pair ? 0.075 : 0.103), q)
      }
      return pt
    }
    return { ...from, y: from.y + Math.sin(2 * t + i) * 0.003 }
  }
  function tackle(s, i, pair, sharks, t) {
    const { w, h, unit } = view
    const from = Fishing.origin(view, i, pair)
    const pos = xy(position(s, i, pair, sharks, t))
    const idle = ['ready', 'aim'].includes(s.phase)
    const size = clamp(unit * (pair ? 0.096 : 0.102), 34, h * 0.108) * (idle ? 1 : 0.39 + 0.38 * s.pull)
    if (s.hit) pos.y += size * 0.22
    const accent = pair && i === 1 ? '#27baff' : '#ff4219'
    if (idle) {
      const y = pos.y + size * 0.46
      shadow(pos.x, y, size * 0.63, size * 0.15, 0.53)
      oval(pos.x, y, size * 0.65, size * 0.18, '#fffcc6a8', 2)
      const pulse = (t * 0.68) % 1
      oval(
        pos.x,
        y,
        size * (0.68 + pulse * 0.42),
        size * (0.19 + 0.115 * pulse),
        'rgba(255,251,182,' + 0.75 * (1 - pulse) + ')',
        2,
      )
    }
    if (s.phase === 'aim') guide(s, from, sharks, t)
    const mirror = pair && i === 0
    line.save()
    if (mirror) {
      line.translate(w, 0)
      line.scale(-1, 1)
    }
    const tip = rodTip(s, t, pair)
    if (mirror) tip.x = w - tip.x
    line.restore()
    const tilt = (mirror ? -1 : 1) * (idle ? 0.29 : 0.04)
    const x = pos.x + Math.sin(tilt) * size * 0.46,
      y = pos.y - Math.cos(tilt) * size * 0.46
    line.beginPath()
    line.moveTo(tip.x, tip.y)
    line.quadraticCurveTo((x + tip.x) * 0.5, (y + tip.y) * 0.5 + h * (idle ? 0.054 : 0.008), x, y)
    line.lineWidth = Math.max(2.6, unit * 0.0045)
    line.strokeStyle = '#2916008f'
    line.stroke()
    line.lineWidth = Math.max(1.3, unit * 0.0022)
    line.strokeStyle = pair ? (i === 0 ? '#ffba73' : '#7affff') : '#fffddd'
    line.stroke()
    plug(pos.x, pos.y, size, tilt, accent)
  }
  function draw(m, rigs, clock) {
    const { w, h } = view
    const t = reduce ? 0 : clock,
      pair = m.mode === 'frenzy'
    const board =
      m.mode === 'structure' && rigs[0].phase === 'result' ? { ...m, spot: rigs[0].lastSpot } : m
    const sharks = Fishing.targets(view, board)
    line.clearRect(0, 0, w, h)
    lawn(t, pair || m.mode === 'around')
    if (m.mode === 'structure') leaves(sharks[0])
    for (const toy of sharks) {
      if (toy.landed) continue
      const i = rigs.findIndex((r) => r.hit?.index === toy.index)
      if (i === -1) {
        shark(toy)
        if (!pair && rigs[0].phase === 'ready') marker(toy.slots[1], t)
      } else {
        const s = rigs[i],
          p = position(s, i, pair, sharks, t),
          slot = toy.slots[s.hit.hole]
        const k = 1 + (pair ? 0.18 : 0.29) * s.pull
        shark({
          ...toy,
          x: p.x + (toy.x - slot.x) * k,
          y: p.y + (toy.y - slot.y) * k,
          width: toy.width * k,
        })
      }
    }
    rigs.forEach((s, i) => tackle(s, i, pair, sharks, t))
  }
  return { resize, draw }
}
