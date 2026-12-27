/* Yard Sharks rules and field geometry. All ground positions are fractions
   of the current view. Screen distances are measured in CSS pixels. */
const Fishing = (() => {
  const modes = {
    yard: {
      name: 'Yard Fishing',
      desc: 'Catch one shark in the fewest casts.',
      rule: 'Each player casts from the same spot until they land the shark. Each cast counts as one point. Lowest score wins.',
    },
    around: {
      name: 'Fish Around',
      desc: 'Take ten casts each. Most catches wins.',
      rule: 'Stay behind the foul line and take turns casting at the same shark. Each player gets ten casts. The player with the most catches wins.',
    },
    frenzy: {
      name: 'Fishing Frenzy',
      desc: 'Race a friend for four sharks at once.',
      rule: 'Two players cast at the same time from behind the foul line. Keep casting until all four sharks are reeled in. Most catches wins.',
    },
    structure: {
      name: 'Structure Fishing',
      desc: 'Cast under branches. Fewest casts wins.',
      rule: 'Catch the shark at each of three spots. Use a low sidearm cast to clear the overhanging branches. Count every cast across the course. Lowest total wins.',
    },
  }
  const clamp = (v, min, max) => Math.max(min, Math.min(v, max))
  const mix = (a, b, p) => a + (b - a) * p
  const course = [
    { distance: 15, x: 0.265 },
    { distance: 18, x: 0.735 },
    { distance: 20, x: 0.32 },
  ]
  const isLow = (mode) => mode === 'yard' || mode === 'structure'
  function match(mode = 'yard', players = 1, distance = 18, rand = Math.random) {
    if (mode === 'frenzy') players = 2
    const field = []
    if (mode === 'frenzy') {
      // Randomize the two rows, then mirror each pair. Both rods get the
      // same angles and room to land beyond the outermost catcher.
      const shift = rand() > 0.5
      for (const back of [true, false]) {
        const side = (back === shift ? 0.323 : 0.225) + (rand() - 0.5) * 0.024
        const distance = (back ? 19 : 15) + rand()
        for (const flip of [true, false])
          field.push({ x: flip ? side : 1 - side, distance, flip, owner: -1, landed: false })
      }
    }
    return {
      mode,
      players,
      distance,
      field,
      turn: 0,
      spot: 0,
      scores: Array.from({ length: players }, () => ({ casts: 0, catches: 0 })),
      over: false,
    }
  }
  function feet(m) {
    return m.mode === 'structure' ? course[m.spot].distance : m.mode === 'yard' ? m.distance : 18
  }
  function result(m, p) {
    return isLow(m.mode) ? m.scores[p].casts : m.scores[p].catches
  }
  function winners(m) {
    const values = m.scores.map((_, p) => result(m, p))
    const top = isLow(m.mode) ? Math.min(...values) : Math.max(...values)
    return values.flatMap((v, i) => (v === top ? [i] : []))
  }
  function scoreCast(m, player, landed) {
    if (m.over) return 'over'
    if (landed) m.scores[player].catches++
    if (m.mode === 'frenzy') {
      m.over = m.field.every((f) => f.landed)
      return m.over ? 'over' : 'again'
    }
    if (m.mode === 'around') {
      m.over = m.scores.every((s) => s.casts === 10)
      if (!m.over) m.turn = (m.turn + 1) % m.players
    } else {
      if (!landed) return 'again'
      if (m.mode === 'structure' && m.spot < course.length - 1) {
        m.spot++
        return 'next'
      }
      m.over = m.turn === m.players - 1
      if (!m.over) {
        m.turn++
        m.spot = 0
      }
    }
    return m.over ? 'over' : m.players > 1 ? 'pass' : 'again'
  }
  function layout(w, h) {
    const portrait = w / h <= 0.8 || (w <= 620 && w < h)
    return { w, h, portrait, unit: Math.min(w * 1.24, h), back: portrait ? 0.403 : 0.428, front: 0.816 }
  }
  function origin(v, index = 0, pair = false) {
    return { x: pair ? (index ? 0.75 : 0.25) : 0.5, y: pair ? 0.807 : 0.781 }
  }
  // Slot centers are measured on the upper rail of the broadside toy.
  const holes = [
    [0.771, 0.13],
    [0.83, 0.138],
    [0.882, 0.151],
  ]
  function targets(v, m) {
    const { w, h, portrait } = v
    const group = m.mode === 'frenzy',
      obstacles = m.mode === 'structure'
    const d = feet(m)
    const list = group
      ? m.field
      : [
          {
            x: obstacles ? course[m.spot].x : portrait ? 0.48 : 0.465,
            flip: obstacles && m.spot !== 1,
            distance: d,
          },
        ]
    return list.map((f, index) => {
      const k = group ? (f.distance - 15) / 5 : (f.distance - 15) / 10
      let width, base
      if (group) {
        width = Math.min(w * (0.31 - 0.067 * k), h * (0.258 - 0.052 * k))
        base = 0.737 - 0.164 * k
      } else {
        width = Math.min(w * (portrait ? 0.64 : 0.32), h * (portrait ? 0.4 : 0.493)) * (1.09 - k * 0.315)
        if (obstacles) width = Math.min(width, w * (portrait ? 0.45 : 0.267), h * 0.385)
        base = (portrait ? 0.642 : 0.649) - 0.074 * k
      }
      const cx = clamp(f.x, (width * 0.54) / w, 1 - (width * 0.54) / w)
      const slots = holes.map(([x, y]) => ({
        x: cx + ((x - 0.5) * (f.flip ? -1 : 1) * width) / w,
        y: base - ((0.4 - y) * width) / h,
      }))
      return {
        index,
        x: cx,
        y: base,
        width,
        flip: !!f.flip,
        slots,
        owner: f.owner ?? -1,
        landed: !!f.landed,
      }
    })
  }
  function distance(v, a, b) {
    return Math.hypot((b.x - a.x) * v.w, (b.y - a.y) * v.h)
  }
  // The lawn is foreshortened. Measure the stroke in yard coordinates so
  // a diagonal cast has the same power on tall phones and wide monitors.
  const yardWidth = 0.36
  const range = (dx, dy) => Math.hypot(dx * yardWidth, dy)
  function landing(v, from, dx, dy) {
    // Stop at the first boundary on the actual ray. Hitting a fence
    // spoils the cast even if the line happens to cross a catcher.
    if (dy >= 0) return { ...from, out: false }
    const side = dx < 0 ? (0.02 - from.x) / dx : dx > 0 ? (0.98 - from.x) / dx : Infinity
    const limit = Math.min(side, (v.back - from.y) / dy)
    const fraction = Math.min(1, limit)
    return { x: from.x + dx * fraction, y: from.y + dy * fraction, out: limit <= 1 }
  }
  function aim(v, from, start, pos, speed = 0) {
    const dx = pos.x - start.x,
      dy = pos.y - start.y
    if (dy >= 0) return { ...from, out: false }
    const stroke = range(dx, dy)
    const pace = clamp(speed / (0.0021 * clamp(v.h, 480, 1000)), 0, 1)
    // Diminishing returns at high speed keep release timing controllable.
    // Stopping before release leaves no momentum, even after a long drag.
    const travel = Math.sqrt(0.394 * stroke) * pace ** 0.36
    return landing(v, from, (dx * travel) / stroke, (dy * travel) / stroke)
  }
  function aimPower(v, from, bearing, charge) {
    const angle = (bearing * Math.PI) / 180
    const travel = 0.12 + 0.36 * clamp(charge, 0, 1)
    return landing(v, from, (travel * Math.sin(angle)) / yardWidth, -travel * Math.cos(angle))
  }
  function path(v, from, end, low, t) {
    const height = Math.min(0.21, range(end.x - from.x, end.y - from.y) * 0.62) * (low ? 0.31 : 1)
    return { x: mix(from.x, end.x, t), y: mix(from.y, end.y, t) - 4 * height * t * (1 - t) }
  }
  function branch(v, shark) {
    const left = shark.x < 0.5
    const bottom = shark.slots[1].y - 0.029
    const edge = shark.slots[1].x + (left ? 0.124 : -0.124)
    // Same crop as leaves() in scene.js, in view fractions.
    const span = left ? edge : 1 - edge
    const height = Math.min((span * v.w * 0.43) / v.h, 0.286) * 1.45
    return { left, bottom, edge, width: span * 1.26, height }
  }
  function snag(v, m, from, end, low) {
    if (m.mode !== 'structure') return 0
    const shark = targets(v, m)[0]
    const b = branch(v, shark)
    // Check the height above the lawn as well as the painted silhouette.
    // A low lure can pass under the bough even if it overlaps the leaves
    // in the projected view. A long, hard sidearm throw can still clip it.
    for (let i = 1; i < 96; i++) {
      const t = i / 96
      const ground = mix(from.y, end.y, t)
      if (ground < shark.slots[1].y - 0.055) break
      const pt = path(v, from, end, low, t)
      if (ground - pt.y < 0.041) continue
      const u = 1 + ((b.left ? 1 : -1) * (pt.x - b.edge)) / b.width
      const y = 1 + (pt.y - b.bottom) / b.height
      // Approximate the taper out to the drooping tip in branch.webp.
      if (u >= 0 && u <= 0.99 && y >= Math.max(0, 1.4 * u - 0.65) && y <= (u < 0.4 ? 0.6 : 0.9)) return t
    }
    return 0
  }
  // CSS pixels. Even on the smallest toys the mouths stay narrower than
  // half the spacing between slots, leaving solid plastic between them.
  const aperture = (shark) => Math.min(shark.width * 0.02, Math.max(2.25, shark.width * 0.014))
  const clearance = (v, shark) => Math.min(v.h * 0.018, shark.width * 0.042)
  const railSlope = (holes[2][1] - holes[0][1]) / (holes[2][0] - holes[0][0])
  // Intersect the returning line with the sloped rail through each slot.
  // This keeps shallow cross-yard casts playable from either rod.
  function contact(v, sharks, from, end) {
    let nearest = null
    if (end.out || end.y >= from.y) return null
    const length = distance(v, from, end)
    for (const shark of sharks) {
      if (shark.landed || shark.owner !== -1) continue
      const slope = (shark.flip ? -1 : 1) * railSlope
      const across = (from.y - end.y) * v.h - (from.x - end.x) * v.w * slope
      if (across <= 0) continue
      for (const [hole, slot] of shark.slots.entries()) {
        if (end.y >= slot.y) continue
        const t = ((slot.y - end.y) * v.h - (slot.x - end.x) * v.w * slope) / across
        if (t * length < clearance(v, shark) || t > 1) continue
        const error = Math.abs(slot.x - mix(end.x, from.x, t)) * v.w
        if (error > aperture(shark)) continue
        if (!nearest || (nearest.index === shark.index ? error < nearest.error : t < nearest.t)) {
          nearest = { index: shark.index, hole, slot, t, error }
        }
      }
    }
    return nearest
  }
  return {
    modes,
    clamp,
    mix,
    isLow,
    match,
    feet,
    result,
    winners,
    scoreCast,
    layout,
    origin,
    targets,
    distance,
    aim,
    aimPower,
    path,
    branch,
    snag,
    aperture,
    clearance,
    contact,
    course,
  }
})()
if (typeof module !== 'undefined' && module.exports) module.exports = Fishing
