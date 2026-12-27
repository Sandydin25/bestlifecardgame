;(() => {
  'use strict'
  const F = Fishing,
    $ = (id) => document.getElementById(id)
  const root = $('game'),
    play = $('play'),
    dialog = $('dialog'),
    scene = createScene(root)
  const button = (action, name, cls = 'secondary') =>
    '<button data-action="' + action + '" class="' + cls + '">' + name + '</button>'
  const touch = matchMedia('(pointer:coarse)').matches
  const key = 'bl-yard-sharks-v1'
  let saved = {}
  try {
    saved = JSON.parse(localStorage.getItem(key)) || {}
  } catch {}
  let sound = saved.sound !== false
  const best = saved.best && typeof saved.best === 'object' ? saved.best : {}
  function save() {
    try {
      localStorage.setItem(key, JSON.stringify({ sound, best }))
    } catch {}
  }
  // Short synthesized effects. The audio context is only opened from a gesture.
  let audio, noise
  function unlock() {
    if (!sound || !window.AudioContext) return
    if (!audio) {
      audio = new AudioContext()
      noise = audio.createBuffer(1, Math.ceil(audio.sampleRate * 0.55), audio.sampleRate)
      const samples = noise.getChannelData(0)
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1
    }
    if (audio.state === 'suspended') audio.resume().catch(() => {})
  }
  function effect(from, to, duration, gain, delay = 0, hiss = false) {
    if (!audio || !sound) return
    const t = audio.currentTime + delay
    const source = hiss ? audio.createBufferSource() : audio.createOscillator()
    const amp = audio.createGain()
    let freq = source.frequency
    if (hiss) {
      source.buffer = noise
      const filter = audio.createBiquadFilter()
      filter.type = 'bandpass'
      filter.Q.value = 0.68
      freq = filter.frequency
      source.connect(filter)
      filter.connect(amp)
    } else source.connect(amp)
    freq.setValueAtTime(from, t)
    freq.exponentialRampToValueAtTime(to, t + duration)
    amp.gain.setValueAtTime(0, t)
    amp.gain.linearRampToValueAtTime(gain, t + Math.min(0.024, duration * 0.2))
    amp.gain.exponentialRampToValueAtTime(0.0001, t + duration)
    amp.connect(audio.destination)
    source.start(t)
    source.stop(t + duration + 0.02)
  }
  function fx(event) {
    if (event === 'click') effect(720, 480, 0.09, 0.043)
    if (event === 'cast') {
      effect(250, 3100, 0.45, 0.21, 0, true)
      for (let i = 0; i < 8; i++) effect(900 + i * 100, 380, 0.033, 0.04, 0.12 + i * 0.044)
    }
    if (event === 'land') effect(680, 120, 0.19, 0.14, 0, true)
    if (event === 'tick') effect(1140, 370, 0.039, 0.035)
    if (event === 'hook') {
      effect(1120, 280, 0.062, 0.27, 0, true)
      effect(124, 71, 0.18, 0.18)
      effect(1420, 1250, 0.34, 0.054, 0.025)
    }
    if (event === 'grass') effect(2600, 600, 0.17, 0.086, 0, true)
    if (event === 'fence') {
      effect(185, 70, 0.17, 0.19)
      effect(1500, 86, 0.15, 0.24, 0, true)
    }
    if (event === 'win') {
      effect(460, 1550, 0.28, 0.08)
      effect(850, 1900, 0.36, 0.046, 0.11)
    }
    if (event === 'miss') effect(340, 84, 0.34, 0.084)
  }

  let m = F.match(),
    rigs = [],
    v,
    clock = 0,
    frame,
    previous = 0,
    screen = '',
    parent = '',
    draft
  const pair = () => m.mode === 'frenzy'
  const active = (i) => (pair() ? i : m.turn)
  const recordKey = () => 'flick2-' + (m.mode === 'yard' ? 'yard-' + m.distance : m.mode)
  function rig(low = false) {
    return {
      phase: 'ready',
      age: 0,
      pointer: null,
      low,
      pull: 0,
      speed: 0,
      haul: 0,
      wound: 0,
      crank: 0,
      tension: 0,
      seatAge: 0,
      tilt: 0,
      spin: 0,
      charge: 0,
      bearing: 0,
      held: false,
      pulling: false,
      hit: null,
      snag: 0,
      end: null,
      notice: '',
      key: false,
    }
  }
  function restart(next) {
    m = next
    rigs = pair() ? [rig(), rig()] : [rig()]
    root.dataset.game = m.mode
    $('low').hidden = m.mode !== 'structure'
    $('split').hidden = !pair()
    $('prompt').hidden = pair()
    $('mode').textContent = F.modes[m.mode].name
    refresh()
  }
  function phase(r, name) {
    r.phase = name
    r.age = 0
    r.pulling = false
    refresh()
  }
  function label(r, i) {
    const name = pair() ? 'P' + (i + 1) + ' · ' : ''
    const button = pair() && !i ? 'F' : 'Space'
    if (r.phase === 'ready')
      return [
        name + (r.stopped ? 'Keep <em>moving!</em>' : 'Flick to <em>cast!</em>'),
        r.stopped
          ? 'Release during the flick'
          : pair()
            ? touch
              ? 'Start on your side'
              : i
                ? 'Arrows + Space'
                : 'A/D + F'
            : r.low
              ? 'Flick low past the head'
              : 'Aim just beyond a slot',
      ]
    if (r.phase === 'aim')
      return [
        name + (r.key ? (r.charging ? 'Release to cast' : 'Hold ' + button) : 'Flick & <em>release!</em>'),
        r.key ? 'Release at the right power' : r.low ? 'Low sidearm cast' : 'Speed controls distance',
      ]
    if (r.phase === 'flight') return [name + 'Casting…', '']
    if (r.phase === 'result')
      return [name + (r.hit ? 'Landed!' : r.snag ? 'Snagged!' : 'Missed!'), r.notice]
    if (r.hit)
      return [
        name + (r.keyboard ? 'Reel it in!' : 'Pull <em>down!</em>'),
        r.keyboard
          ? 'Hold ' + button + ' to haul'
          : pair()
            ? 'Repeat to land it'
            : 'Keep pulling to land it',
      ]
    if (r.snag || r.end.out)
      return [
        name + (r.snag ? 'Snagged!' : 'Hit the fence!'),
        r.snag ? (r.low ? 'Try a shorter cast' : 'Use a low sidearm cast') : 'Try a shorter flick',
      ]
    if (r.passed) return [name + 'Missed!', r.notice]
    return [
      name + (r.pulling ? 'Reeling…' : 'Hold to <em>reel!</em>'),
      r.pulling
        ? 'Ease it into a slot'
        : pair()
          ? 'Hold your side'
          : r.keyboard
            ? 'Hold ' + button
            : touch
              ? 'Press and hold the lawn'
              : 'Hold the mouse or Space',
    ]
  }
  function refresh() {
    const displayTurn = rigs[0].phase === 'result' ? rigs[0].lastPlayer : m.turn
    const score = m.scores[displayTurn],
      fight = pair(),
      around = m.mode === 'around'
    const info = fight
      ? [
          'P1 caught',
          m.scores[0].catches,
          'Left',
          m.field.filter((f) => !f.landed).length,
          'P2 caught',
          m.scores[1].catches,
        ]
      : [
          'Casts',
          around ? score.casts + '/10' : score.casts,
          around ? 'Caught' : 'Distance',
          around ? score.catches : F.feet(m) + ' ft',
          m.mode === 'structure' ? 'Spot' : 'Best',
          m.mode === 'structure' ? m.spot + 1 + '/3' : (best[recordKey()] ?? '–'),
        ]
    ;['label0', 'casts', 'label1', 'measure', 'label2', 'record'].forEach(
      (id, i) => ($(id).textContent = info[i]),
    )
    $('turn').hidden = m.players === 1 || fight
    $('turn').textContent = 'Player ' + (displayTurn + 1)
    $('sound').setAttribute('aria-pressed', String(sound))
    $('sound').title = sound ? 'Mute sound' : 'Enable sound'
    $('low').setAttribute('aria-pressed', String(rigs[0].low))
    $('low').textContent = rigs[0].low ? 'Sidearm on' : 'Sidearm'
    $('cue').hidden = fight || rigs[0].phase !== 'ready'
    root.dataset.phase = rigs[0].phase
    root.dataset.haul = String(!fight && rigs[0].phase === 'reel' && Boolean(rigs[0].hit))
    if (root.dataset.haul === 'true') updateHaul(rigs[0])
    root.dataset.second = fight ? rigs[1].phase : ''
    let speech = ''
    rigs.forEach((r, i) => {
      const [head, hint] = label(r, i)
      if (fight) $('p' + (i + 1)).innerHTML = head + '<small>' + hint + '</small>'
      else {
        $('instruction').innerHTML = head
        $('hint').textContent = hint
      }
      speech += head.replace(/<[^>]+>/g, '') + '. ' + hint + '. '
    })
    $('status').textContent = speech
  }
  function updateHaul(r) {
    if (pair()) return
    const left = Math.ceil(F.feet(m) * (1 - r.haul))
    $('haulLine').style.transform = 'scaleX(' + r.haul + ')'
    if (left !== r.feetLeft || $('label1').textContent !== 'To go') {
      r.feetLeft = left
      $('label1').textContent = 'To go'
      $('measure').textContent = left + ' ft'
    }
  }
  function target(i, end, key = false) {
    const r = rigs[i]
    r.end = end
    r.snag = F.snag(v, m, F.origin(v, i, pair()), end, r.low)
    r.key = key
    if (r.phase !== 'aim') phase(r, 'aim')
  }
  function cast(i) {
    const r = rigs[i]
    r.duration = (0.42 + (0.82 - r.end.y) * 0.88) * (r.snag || 1) * (r.low ? 0.76 : 1)
    m.scores[active(i)].casts++
    r.pointer = null
    r.keyboard = r.key
    r.key = r.charging = false
    fx('cast')
    phase(r, 'flight')
  }
  function finish(i) {
    const r = rigs[i],
      p = active(i),
      hit = !!r.hit
    if (hit && pair()) m.field[r.hit.index].landed = true
    r.pointer = null
    r.lastPlayer = p
    r.lastSpot = m.spot
    r.outcome = F.scoreCast(m, p, hit)
    if (hit) r.notice = r.outcome === 'next' ? 'On to spot ' + (m.spot + 1) : 'Reeled all the way in'
    if (hit) fx('win')
    else fx('miss')
    if (m.over && !pair()) {
      const top = F.result(m, F.winners(m)[0]),
        k = recordKey()
      if (best[k] == null || (F.isLow(m.mode) ? top < best[k] : top > best[k])) {
        best[k] = top
        save()
      }
    }
    phase(r, 'result')
  }
  function pulling(r, value) {
    if (r.phase !== 'reel' || r.pulling === value) return
    r.pulling = value
    refresh()
  }
  function winding(r, amount) {
    // A stroke feeds the reel. The spring between the rod and toy takes up the load.
    r.wound = Math.min(1, r.wound + amount)
  }
  function clickReel(r, distance) {
    const before = r.crank
    r.crank += distance
    if (Math.floor(10 * before) !== Math.floor(10 * r.crank)) {
      fx('tick')
      if (r.hit && Math.floor(4 * before) !== Math.floor(4 * r.crank)) fx('grass')
    }
  }
  function haul(r, i, dt) {
    r.seatAge += dt
    if (r.held && r.seatAge > 0.22) winding(r, dt * 0.57)
    const gap = r.wound - r.haul
    const speed = r.seatAge < 0.16 ? 0 : Math.min(gap * 10, 0.87 + 0.095 * Math.sin(34 * r.haul))
    r.speed += (speed - r.speed) * (1 - Math.exp(-dt * 13))
    const drag = Math.min(gap, r.speed * dt)
    r.time += dt
    const first = Math.floor(42 * r.haul)
    r.haul += drag
    for (let j = first; j < Math.floor(42 * r.haul); j++) r.blades[j] = r.time
    updateHaul(r)
    r.tension += (Math.min(1, gap * 11 + r.speed * 0.3) - r.tension) * (1 - Math.exp(-dt * 18))
    // Fins catch briefly on turf, then the toy rocks back to level.
    const torque = r.tension * Math.sin(r.haul * 32) * 0.047 - r.tension * 0.06
    r.spin += ((torque - r.tilt) * 150 - r.spin * 12) * dt
    r.tilt += r.spin * dt
    clickReel(r, drag * 3.8)
    if (r.wound === 1 && r.haul > 0.996) {
      r.haul = 1
      r.tension = r.speed = 0
      finish(i)
    }
  }
  function missHint(sharks, end, from) {
    const nearest = sharks
      .filter((s) => !s.landed)
      .sort((a, b) => F.distance(v, a.slots[1], end) - F.distance(v, b.slots[1], end))[0]
    if (!nearest) return 'Try another shark'
    const slot = nearest.slots[1]
    if ((slot.y - end.y) * v.h < F.clearance(v, nearest) * 0.55) return 'Flick a little farther'
    const x = F.mix(from.x, end.x, (from.y - slot.y) / (from.y - end.y))
    if (Math.abs(x - slot.x) * v.w < nearest.width * 0.08) return 'Just between slots'
    return x < slot.x ? 'Aim farther right' : 'Aim farther left'
  }
  function retrieve(r, i, dt) {
    const from = F.origin(v, i, pair())
    const sharks = F.targets(v, m)
    const fast = r.passed || r.snag || r.end.out
    const desired = fast ? 1.55 : r.pulling ? 0.51 : 0
    r.speed += (desired - r.speed) * (1 - Math.exp(-dt * (desired ? 11 : 24)))
    r.tension = Math.min(1, r.speed * 2)
    const before = r.pull
    r.pull = Math.min(1, r.pull + dt * r.speed)
    clickReel(r, (r.pull - before) * 2.1)
    if (!fast && r.pull > before) {
      const hit = F.contact(v, sharks, from, r.end)
      if (hit && hit.t >= before && hit.t <= r.pull) {
        r.hit = hit
        r.lane = i
        r.blades = []
        r.time = 0
        r.pull = hit.t
        r.spin = -0.98
        r.speed = 0
        if (pair()) m.field[hit.index].owner = i
        fx('hook')
        if (touch && navigator.vibrate) navigator.vibrate(23)
        refresh()
        return
      }
      const y = F.mix(r.end.y, from.y, r.pull)
      if (
        r.pull > 0.045 &&
        sharks.every((s) => s.owner !== -1 || s.landed || s.slots.every((slot) => y > slot.y + 0.012))
      ) {
        r.passed = true
        r.notice = missHint(sharks, r.end, from)
        refresh()
      }
    }
    if (r.pull >= 1) finish(i)
  }
  function step(r, i, dt) {
    r.age += dt
    if (r.stopped && r.age > 1.6) {
      r.stopped = false
      refresh()
    }
    if (r.phase === 'aim' && r.charging) {
      // Power sweeps back down after the high point. Direction is independent of charge.
      r.charge = 1 - Math.abs(1 - ((r.chargeTime += dt * 1.05) % 2))
      keyAim(i)
    } else if (r.phase === 'flight' && r.age >= r.duration) {
      phase(r, 'reel')
      r.notice = r.snag
        ? r.low
          ? 'Try a shorter cast'
          : 'Use a low sidearm cast'
        : r.end.out
          ? 'Try a shorter flick'
          : ''
      fx(r.end.out ? 'fence' : 'land')
      if (r.pointer !== null || r.held) pulling(r, true)
    } else if (r.phase === 'reel') {
      if (r.hit) haul(r, i, dt)
      else retrieve(r, i, dt)
    } else if (r.phase === 'result' && r.age > (r.hit ? 1.1 : 0.65)) {
      if (r.outcome === 'over') return open('end')
      if (r.outcome === 'pass') return open('pass')
      rigs[i] = rig(r.low)
      refresh()
    }
  }
  function loop(now) {
    if (dialog.open) return
    const dt = previous ? Math.min(0.075, (now - previous) / 1000) : 0
    previous = now
    clock += dt
    for (let i = 0; i < rigs.length; i++) {
      if (!m.over || rigs[i].outcome === 'over') step(rigs[i], i, dt)
      if (dialog.open) return
    }
    scene.draw(m, rigs, clock)
    frame = requestAnimationFrame(loop)
  }
  function run() {
    previous = 0
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(loop)
  }
  function stopInput() {
    for (const [i, r] of rigs.entries()) {
      if (r.phase === 'aim') rigs[i] = rig(r.low)
      else {
        r.held = false
        r.pointer = null
        r.pulling = false
      }
    }
    refresh()
  }
  function size() {
    v = F.layout(root.clientWidth, root.clientHeight)
    scene.resize(v)
    stopInput()
    scene.draw(m, rigs, clock)
  }
  function point(e) {
    const box = play.getBoundingClientRect()
    return { x: (e.clientX - box.left) / v.w, y: (e.clientY - box.top) / v.h, t: e.timeStamp }
  }
  function move(i, pos) {
    const r = rigs[i]
    if (r.phase === 'reel' || r.phase === 'flight') {
      if (r.hit && r.previousPoint) {
        // Lifting the rod for the next stroke never pays line back out.
        const delta = pos.y - r.previousPoint.y
        if (delta > 0) winding(r, delta * (pair() ? 2.18 : 1.86))
      }
      r.previousPoint = pos
      return
    }
    const trace = r.trace
    if (F.distance(v, r.start, pos) < 7 && r.phase === 'ready') return
    trace.push(pos)
    while (trace.length > 2 && pos.t - trace[1].t >= 85) trace.shift()
    const anchor = trace[0]
    const recent = trace[trace.length - 2]
    // Exclude the pause before the swing and account for stopping before release.
    const ms = Math.max(18, pos.t - anchor.t)
    const pace = F.distance(v, anchor, pos) / ms
    const speed = pos.t - recent.t > 115 && F.distance(v, recent, pos) < 2 ? 0 : pace
    target(i, F.aim(v, F.origin(v, i, pair()), r.start, pos, speed))
  }
  play.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || dialog.open || m.over) return
    unlock()
    const start = point(e),
      i = pair() && start.x >= 0.5 ? 1 : 0,
      r = rigs[i]
    if (r.pointer !== null || r.phase === 'result') return
    play.focus({ preventScroll: true })
    play.setPointerCapture(e.pointerId)
    r.pointer = e.pointerId
    if (r.phase === 'reel' || r.phase === 'flight') {
      r.previousPoint = start
      r.keyboard = false
      pulling(r, true)
      refresh()
      return
    }
    r.start = start
    r.trace = [start]
    if (r.key) {
      r.key = r.charging = false
      phase(r, 'ready')
    }
  })
  const findPointer = (e) => rigs.findIndex((r) => r.pointer === e.pointerId)
  play.addEventListener('pointermove', (e) => {
    const i = findPointer(e)
    if (i < 0 || m.over) return
    const events = e.getCoalescedEvents?.()
    if (events?.length) {
      for (const sample of events) move(i, point(sample))
    } else move(i, point(e))
  })
  play.addEventListener('pointerup', (e) => {
    const i = findPointer(e)
    if (i < 0 || m.over) return
    const r = rigs[i],
      end = point(e)
    r.pointer = null
    if (r.phase === 'reel' || r.phase === 'flight') {
      move(i, end)
      pulling(r, false)
      return
    }
    if (F.distance(v, r.start, end) < Math.max(13, 0.036 * v.unit) || r.start.y - end.y < 0.022) {
      rigs[i] = rig(r.low)
      refresh()
      return
    }
    move(i, end)
    if (F.distance(v, F.origin(v, i, pair()), r.end) < 2) {
      rigs[i] = { ...rig(r.low), stopped: true }
      refresh()
      return
    }
    cast(i)
  })
  for (const type of ['pointercancel', 'lostpointercapture'])
    play.addEventListener(type, (e) => {
      const i = findPointer(e)
      if (i < 0) return
      const r = rigs[i]
      r.pointer = null
      if (r.phase === 'aim') {
        rigs[i] = rig(r.low)
        refresh()
      }
      pulling(r, false)
    })
  play.addEventListener('contextmenu', (e) => e.preventDefault())
  function low() {
    const r = rigs[0]
    if (m.mode !== 'structure' || !['ready', 'aim'].includes(r.phase)) return
    r.low = !r.low
    if (r.phase === 'aim') target(0, r.end, r.key)
    refresh()
    fx('click')
    play.focus({ preventScroll: true })
  }
  $('low').onclick = low
  const directions = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowDown: [0, 1],
    ArrowUp: [0, -1],
    KeyA: [-1, 0],
    KeyD: [1, 0],
    KeyS: [0, 1],
    KeyW: [0, -1],
  }
  function keyAim(i) {
    const r = rigs[i],
      from = F.origin(v, i, pair())
    target(i, F.aimPower(v, from, r.bearing, r.charging ? r.charge : 0.56), true)
  }
  document.addEventListener('keydown', (e) => {
    if (dialog.open || m.over || e.ctrlKey || e.metaKey || e.altKey) return
    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (!e.repeat) open('pause')
      return
    }
    if (e.code === 'KeyL') {
      if (!e.repeat) low()
      return
    }
    const dir = directions[e.code],
      fire = ['Space', 'Enter', 'KeyF'].includes(e.code)
    if ((!dir && !fire) || (fire && e.target.closest('button,a'))) return
    const i = pair() && !e.code.startsWith('Key') ? 1 : 0,
      r = rigs[i]
    if (r.pointer !== null) return
    e.preventDefault()
    unlock()
    if (fire && e.repeat) return
    play.focus({ preventScroll: true })
    if (['flight', 'reel'].includes(r.phase)) {
      if (fire) {
        r.held = r.keyboard = true
        pulling(r, true)
        refresh()
      }
      return
    }
    if (!['aim', 'ready'].includes(r.phase)) return
    if (dir) {
      r.bearing = F.clamp(r.bearing + (dir[0] || -dir[1]) * (e.shiftKey ? 0.1 : 0.9), -79, 79)
    } else {
      r.charging = true
      r.charge = r.chargeTime = 0
    }
    keyAim(i)
    if (fire) refresh()
  })
  document.addEventListener('keyup', (e) => {
    if (!['Space', 'KeyF', 'Enter'].includes(e.code)) return
    const i = pair() && e.code !== 'KeyF' ? 1 : 0
    const r = rigs[i]
    if (r.charging && r.phase === 'aim' && !dialog.open && !m.over) {
      cast(i)
      return
    }
    if (r.held) {
      r.held = false
      pulling(r, false)
    }
  })
  function scores() {
    return (
      '<div class="scores">' +
      m.scores
        .map(
          (s, i) =>
            '<div>' +
            (m.players === 1 ? 'Your score' : 'Player ' + (i + 1)) +
            '<small>' +
            (F.isLow(m.mode) ? s.catches + ' caught' : s.casts + ' casts') +
            '</small><strong>' +
            F.result(m, i) +
            ' ' +
            (F.isLow(m.mode) ? (s.casts === 1 ? 'cast' : 'casts') : 'caught') +
            '</strong></div>',
        )
        .join('') +
      '</div>'
    )
  }
  function choose(label, prop, values, value, unit = '') {
    return (
      '<div class="label">' +
      label +
      '</div><div class="choices">' +
      values
        .map(
          (n) =>
            '<button class="choice" data-' +
            prop +
            '="' +
            n +
            '" aria-pressed="' +
            (n === value) +
            '">' +
            n +
            unit +
            '</button>',
        )
        .join('') +
      '</div>'
    )
  }
  function content() {
    const current = F.modes[m.mode],
      sw = touch ? 'Flick' : 'Drag quickly'
    let title = '',
      body = '',
      kicker = current.name
    switch (screen) {
      case 'pause':
        kicker = 'Yard Sharks'
        title = 'Paused'
        body =
          '<img class="badge" src="' +
          $('logo').src +
          '" alt="">' +
          button('resume', 'Resume', 'primary') +
          '<div class="pair">' +
          button('help', 'How to play') +
          button('games', 'Games') +
          '</div>' +
          button('restart', 'Restart game', 'quiet') +
          '<a class="site" href="https://bestlifecards.com/" target="_blank" rel="noopener">Best Life Cards ↗</a>'
        break
      case 'games':
        title = 'Choose a game'
        kicker = 'Yard Sharks'
        body =
          Object.entries(F.modes)
            .map(
              ([id, item], i) =>
                '<button class="option" data-mode="' +
                id +
                '" aria-pressed="' +
                (m.mode === id) +
                '"><i>' +
                (i + 1) +
                '</i><span><strong>' +
                item.name +
                '</strong><small>' +
                item.desc +
                '</small></span></button>',
            )
            .join('') + button('back', parent === 'end' ? 'Results' : 'Go back', 'quiet')
        break
      case 'setup': {
        const duel = draft.mode === 'frenzy'
        title = F.modes[draft.mode].name
        kicker = 'Yard Sharks'
        body =
          '<p>' +
          F.modes[draft.mode].rule +
          '</p>' +
          (duel
            ? '<p>' +
              (touch
                ? 'Flick on your side, hold to reel, then pull down to haul. Both players can cast together.'
                : 'Player 1 uses A/D and F. Player 2 uses the arrows and Space. Hold to charge, release to cast, then hold again to reel. You can also play on a touchscreen.') +
              '</p>'
            : choose('Players on this device', 'players', [1, 2, 3, 4], draft.players)) +
          (draft.mode === 'yard'
            ? choose('Casting distance', 'distance', [15, 18, 20, 25], draft.distance, ' ft')
            : '') +
          (!m.over && m.scores.some((s) => s.casts)
            ? '<p class="keys">Starting a new game ends the current one.</p>'
            : '') +
          button('start', 'Start game', 'primary') +
          button('games', 'All games', 'quiet')
        break
      }
      case 'help':
        title = 'How to play'
        body =
          '<p>' +
          current.rule +
          '</p><ol class="steps">' +
          '<li><b>Cast past the head</b>' +
          sw +
          ' up from the lure. Line up with one of the three slots and release while moving. Go past the head but stop short of the fence.' +
          (m.mode === 'structure' ? ' Turn on Sidearm for a low cast.' : '') +
          '</li>' +
          '<li><b>Hold to reel</b>Once the lure lands, hold ' +
          (pair() ? 'your side of ' : '') +
          'the lawn to ease the lure back. When it wedges in a slot, drag down in long strokes until the shark reaches you.</li>' +
          '<li><b>' +
          (F.isLow(m.mode) ? 'Fewest casts wins' : 'Most catches wins') +
          '</b>' +
          (pair()
            ? 'Both players start a flick on their own side. Cast again as soon as your lure returns.'
            : m.mode === 'around'
              ? 'Take turns after each cast, ten casts per person.'
              : 'Each throw counts as one point, including misses. Finish your turn, then pass the device.') +
          '</li></ol>' +
          (!touch
            ? '<p class="keys">' +
              (pair()
                ? 'Player 1 uses A/D and F. Player 2 uses arrows and Space. Hold to charge, release to cast, then hold again to reel.'
                : 'Aim with ← and →. Add Shift for fine aim. Hold Space to charge, release to cast, then hold again to reel.' +
                  (m.mode === 'structure' ? ' Press L for sidearm.' : '')) +
              '</p>'
            : '') +
          button('back', 'Got it', 'primary')
        break
      case 'restart':
        title = 'Restart?'
        body =
          '<p>This resets everyone’s casts and catches for this game.</p>' +
          button('again', 'Restart', 'primary') +
          button('back', 'Go back', 'quiet')
        break
      case 'pass':
        title = 'Player ' + (m.turn + 1)
        body =
          '<p>Pass the device to Player ' +
          (m.turn + 1) +
          '.</p>' +
          scores() +
          button('continue', 'Ready to cast', 'primary')
        break
      case 'end': {
        const win = F.winners(m)
        title =
          m.players === 1
            ? m.mode === 'yard'
              ? 'Caught it!'
              : m.mode === 'structure'
                ? 'Course complete'
                : 'Ten casts complete'
            : win.length > 1
              ? 'It’s a tie!'
              : 'Player ' + (win[0] + 1) + ' wins!'
        body =
          '<img class="trophy" src="' +
          $('lastStat').querySelector('img').src +
          '" alt="">' +
          scores() +
          (pair() || m.players > 1
            ? ''
            : '<p>Personal best · ' +
              best[recordKey()] +
              ' ' +
              (F.isLow(m.mode) ? (best[recordKey()] === 1 ? 'cast' : 'casts') : 'caught') +
              '</p>') +
          button('again', 'Play again', 'primary') +
          button('games', 'Change game')
        break
      }
    }
    const close = ['pass', 'end'].includes(screen)
      ? ''
      : '<button aria-label="Close" data-action="back" class="close">×</button>'
    return (
      close +
      '<div class="kicker">' +
      kicker +
      '</div><h2 class="display" id="title">' +
      title +
      '</h2>' +
      body
    )
  }
  function open(next, from = '') {
    if (!dialog.open) {
      stopInput()
      cancelAnimationFrame(frame)
    }
    parent = from
    screen = next
    dialog.dataset.screen = next
    $('panel').innerHTML = content()
    if (!dialog.open) dialog.showModal()
    dialog.scrollTop = 0
    dialog.querySelector('.primary,.option')?.focus({ preventScroll: true })
  }
  function resume() {
    dialog.close()
    screen = parent = ''
    play.focus({ preventScroll: true })
    run()
  }
  function back() {
    if (screen === 'pass' || screen === 'end') return
    if (screen === 'setup') open('games', parent)
    else if (parent) open(parent)
    else resume()
  }
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault()
    back()
  })
  dialog.addEventListener('click', (e) => {
    const el = e.target.closest('button')
    if (!el) {
      const rect = dialog.getBoundingClientRect()
      if (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      )
        back()
      return
    }
    unlock()
    fx('click')
    const data = el.dataset
    if (data.mode) {
      draft = { mode: data.mode, players: data.mode === 'frenzy' ? 2 : m.players, distance: m.distance }
      open('setup', parent)
      return
    }
    for (const prop of ['players', 'distance'])
      if (data[prop]) {
        draft[prop] = Number(data[prop])
        for (const other of el.parentElement.children)
          other.setAttribute('aria-pressed', String(other === el))
        return
      }
    switch (data.action) {
      case 'back':
        back()
        break
      case 'resume':
        resume()
        break
      case 'start':
        restart(F.match(draft.mode, draft.players, draft.distance))
        resume()
        break
      case 'again':
        restart(F.match(m.mode, m.players, m.distance))
        resume()
        break
      case 'continue':
        rigs = [rig()]
        refresh()
        resume()
        break
      case 'games':
        open('games', screen === 'setup' ? parent : screen)
        break
      default:
        open(data.action, screen)
    }
  })
  for (const id of ['help', 'games', 'pause'])
    $(id).onclick = () => {
      unlock()
      fx('click')
      open(id)
    }
  $('sound').onclick = () => {
    sound = !sound
    unlock()
    fx('click')
    save()
    refresh()
    play.focus({ preventScroll: true })
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && !dialog.open && m.scores.some((s) => s.casts) && !m.over) open('pause')
  })
  window.addEventListener('blur', stopInput)
  restart(m)
  size()
  run()
  new ResizeObserver(size).observe(root)
})()
