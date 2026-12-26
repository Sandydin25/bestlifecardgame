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
      // Stagger the rows so the far and near catchers have distinct lines of approach.
      const shift = rand() > 0.5
      for (let i = 0; i < 4; i++) {
        const right = i % 2 === 1,
          back = i < 2
        const inward = back === shift
        const side = (inward ? 0.326 : 0.173) + (rand() - 0.5) * 0.032
        field.push({
          x: right ? 1 - side : side,
          distance: back ? 19 + rand() : 15 + rand(),
          flip: !right,
          owner: -1,
          landed: false,
        })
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
  function aim(v, from, start, pos, speed = 0) {
    const dx = pos.x - start.x,
      dy = pos.y - start.y
    const boost =
      clamp(speed / (v.h * 0.00155), 0, 1) * clamp(0.32 / Math.max(0.08, Math.abs(dy)) - 0.98, 0, 1.65)
    const reach = dy < 0 ? Math.min(1 + boost, (from.y - v.back) / -dy) : 1
    return { x: clamp(from.x + dx * reach, 0.026, 0.974), y: clamp(from.y + dy * reach, v.back, v.front) }
  }
  function path(v, from, end, low, t) {
    const height = Math.min(0.19, Math.max(0.055, (from.y - end.y) * 0.62)) * (low ? 0.24 : 1)
    return { x: mix(from.x, end.x, t), y: mix(from.y, end.y, t) - 4 * height * t * (1 - t) }
  }
  function branch(v, shark) {
    const left = shark.x < 0.5
    const bottom = shark.slots[1].y - 0.036
    return { left, bottom, edge: shark.slots[1].x + (left ? 0.124 : -0.124) }
  }
  function snag(v, m, from, end, low) {
    if (m.mode !== 'structure') return 0
    const b = branch(v, targets(v, m)[0])
    // Check the overhead portion of the flight as it approaches the tree.
    // Low sidearm releases travel below the branch.
    for (let i = 1; i < 60; i++) {
      const t = i / 60,
        pt = path(v, from, end, low, t)
      const under = b.left ? pt.x < b.edge : pt.x > b.edge
      if (under && pt.y < b.bottom && mix(from.y, end.y, t) - pt.y > 0.086) return t
    }
    return 0
  }
  // Walk the actual return segment from the landing spot back to the foul line.
  // The line, not the body of the toy, must pass into one of the three notches.
  function contact(v, sharks, from, end) {
    let nearest = null
    if (end.y >= from.y - 0.012) return null
    for (const shark of sharks) {
      if (shark.landed || shark.owner !== -1) continue
      for (const [hole, slot] of shark.slots.entries()) {
        if (end.y > slot.y - 0.003) continue
        const t = (slot.y - end.y) / (from.y - end.y)
        if (t < 0 || t > 1) continue
        const error = Math.abs(slot.x - mix(end.x, from.x, t)) * v.w
        const tolerance = Math.max(shark.width * 0.034, Math.min(10, v.w * 0.019))
        if (error > tolerance) continue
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
    path,
    branch,
    snag,
    contact,
    course,
  }
})()
if (typeof module !== 'undefined' && module.exports) module.exports = Fishing
