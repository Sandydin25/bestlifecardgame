/* Master Maze — engine.js
   Pure, DOM-free rules + physics for the 1972 tilt maze. Loads in the page (window.MMEngine)
   and in Node (require). Everything geometric is built from LAYOUT below, which is the measured
   board (measured from a rectified top-down photo of the real toy): the renderer reads the same object, so there is one copy.

   Units: the board interior is 1000 x 1000 units, origin top-left, y down. The real board is
   about 160 mm across, so 1 unit = 0.16 mm and g = 9810 mm/s^2 = 61,312.5 units/s^2.
   A solid sphere rolling without slipping on a plane tilted by t accelerates at (5/7) g sin t. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MMEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ------------------------------------------------------------------ layout (measured) */
  var LAYOUT = {
    board: { w: 1000, h: 1000 },
    marble: { r: 46, count: 5 },
    cup: { r: 45 },
    cups: [
      { n: 1, x: 485, y: 245 }, { n: 2, x: 300, y: 372 }, { n: 3, x: 168, y: 192 },
      { n: 4, x: 72, y: 465 }, { n: 5, x: 153, y: 715 }, { n: 6, x: 65, y: 925 },
      { n: 7, x: 293, y: 915 }, { n: 8, x: 410, y: 597 }, { n: 9, x: 725, y: 228 },
      { n: 10, x: 930, y: 75 }, { n: 11, x: 925, y: 428 }, { n: 12, x: 668, y: 438 },
      { n: 13, x: 858, y: 698 }, { n: 14, x: 940, y: 925 }, { n: 17, x: 707, y: 913 },
      { n: 20, x: 620, y: 712 }, { n: 25, x: 500, y: 925 }
    ],
    finish: { n: 25, ring_r: 56 },
    start: { x: 496, y: 45 },
    rails: [
      { id: 'chuteL', a: [440, 0], b: [440, 95], r: 5 },
      { id: 'chuteR', a: [552, 0], b: [552, 200], r: 5 },
      { id: '3-2', a: [205, 235], b: [265, 320], r: 5 },
      { id: '2-1 bar', a: [358, 345], b: [438, 290], r: 11 },
      { id: '2-down', a: [272, 448], b: [195, 650], r: 5 },
      { id: '8-down', a: [385, 668], b: [322, 850], r: 5 },
      { id: '9-12', a: [712, 285], b: [690, 385], r: 5 },
      { id: '12-left', a: [610, 487], b: [472, 570], r: 5 },
      { id: '12-13', a: [706, 505], b: [806, 640], r: 7 },
      { id: '20-17', a: [652, 780], b: [688, 855], r: 5 }
    ],
    path: [
      [500, 60], [488, 128], [455, 155], [400, 163], [350, 152], [290, 115], [220, 80], [150, 62],
      [90, 72], [48, 110], [40, 165], [65, 232], [118, 300], [168, 360], [195, 425], [192, 492],
      [158, 560], [102, 622], [62, 692], [60, 770], [95, 832], [152, 852], [212, 832], [252, 772],
      [272, 690], [292, 605], [322, 532], [372, 483], [452, 458], [530, 442], [580, 402], [600, 332],
      [603, 252], [612, 172], [642, 120], [700, 96], [762, 102], [815, 142], [840, 212], [836, 300],
      [812, 382], [808, 446], [838, 524], [898, 600], [948, 680], [960, 760], [930, 822], [870, 846],
      [800, 832], [752, 782], [720, 722], [690, 660], [640, 602], [580, 582], [530, 596], [500, 640],
      [490, 720], [489, 800], [492, 870], [500, 925]
    ],
    awards: [
      { min: 15, max: 24, name: 'Fingers of Iron' },
      { min: 25, max: 40, name: 'Momentary Slump' },
      { min: 41, max: 52, name: 'Feather Finger' },
      { min: 53, max: 85, name: 'Master of the Maze' },
      { min: 86, max: 89, name: 'Cheaters', note: "To the inventor's knowledge it's IMPOSSIBLE!" }
    ]
  };

  /* ------------------------------------------------------------------ awards */
  /* The box gives five awards from 15 up. Below 15 can only happen here (an off-path marble
     scores 0), so that bracket is ours. `key` is the analytics suffix, `tier` drives the flair. */
  var AWARDS = [
    { tier: 0, key: 'Under', min: 0, max: 14, name: 'All Thumbs', label: '“All Thumbs” Award', quip: 'The Mazarbles send their regards.' },
    { tier: 1, key: 'Iron', min: 15, max: 24, name: 'Fingers of Iron', label: '“Fingers of Iron” Award', quip: 'Strong. Unyielding. Not ideal.' },
    { tier: 2, key: 'Slump', min: 25, max: 40, name: 'Momentary Slump', label: '“Momentary Slump” Award', quip: 'It happens to the best of us.' },
    { tier: 3, key: 'Feather', min: 41, max: 52, name: 'Feather Finger', label: '“Feather Finger” Award', quip: 'A light and steady touch.' },
    { tier: 4, key: 'Master', min: 53, max: 85, name: 'Master of the Maze', label: '“Master of the Maze” Award', quip: 'Split-second reactions. Nerves of steel.' },
    { tier: 5, key: 'Cheat', min: 86, max: 89, name: 'Cheaters', label: '“Cheaters” Award', quip: "To the inventor's knowledge it's IMPOSSIBLE!" }
  ];
  function awardFor(total) {
    var t = Math.max(0, Math.round(total || 0));
    for (var i = AWARDS.length - 1; i >= 0; i--) if (t >= AWARDS[i].min) return AWARDS[i];
    return AWARDS[0];
  }
  var BEST_POSSIBLE = (function () {
    var v = LAYOUT.cups.map(function (c) { return c.n; }).sort(function (a, b) { return b - a; });
    var s = 0; for (var i = 0; i < LAYOUT.marble.count; i++) s += v[i]; return s;
  })();

  /* ------------------------------------------------------------------ physics constants */
  var UNIT_MM = 0.16;
  var G = 9810 / UNIT_MM;                 // 61,312.5 units/s^2
  var ROLL = 5 / 7;                       // solid sphere, rolling without slipping
  var PHYS = {
    unitMM: UNIT_MM, g: G, roll: ROLL,
    hz: 240, dt: 1 / 240,
    maxStepMove: 6,                       // units a marble may travel per substep (CCD-lite)
    maxTiltDeg: 4.3,                      // full stick = 4.3 degrees of tray tilt (was 5: a touch too fast from a press)
    trayOmega: 38,                        // tray on its centre spring: critically damped follow, rad/s
    crr: 0.0012,                          // rolling resistance, polished marble on smooth acrylic: it glides, and you
                                          // have to tilt back the other way to stop it (was 0.0036: stopped too soon)
    staticMul: 1.25,                      // a touch more to get it moving than to keep it moving
    drag: 0.03,                           // very light velocity damping, 1/s (was 0.1)
    eWall: 0.38, eRail: 0.42, eMarble: 0.52,
    tangentKeep: 0.965,                   // grip lost along the surface on a real bounce
    vRest: 34,                            // approach speed below which a contact does not bounce
    vMax: 5000,
    contactMu: 0.05,                      // rubbing along a wall or rail: friction as a share of the normal load
    cupDepth: 7.5,                        // dimple depth H, units (1.2 mm)
    cupDamp: 5.5,                         // energy lost rattling in a dimple (rim and far-wall knocks), 1/s
    settleDamp: 9.5,
    captureDist: 0.60,                    // caught once it has stayed this deep in (fraction of cup radius) ...
    captureEnergy: 0.52,                  // ... with too little energy left to climb back above 48% of the depth ...
    dwellSpeed: 320,                      // (speed gate, used only if captureEnergy is 0)
    dwellTime: 0.07,                      // ... for this long, s. Until then the tilt still acts: it can be saved.
    cupDampSlow: 3, lipRef: 1000,         // a marble that creeps over the lip drops in and knocks about more than one that
                                          // skims: extra damping, fading to nothing by lipRef units/s at the lip
    spawnFromY: -66, spawnSpeed: 300, spawnExitSpeed: 100, spawnEase: 70,
    corridor: 95, maxAdvance: 160, gateRadius: 155, gateSlack: 40, cupReach: 35
  };
  var R = LAYOUT.marble.r, RC = LAYOUT.cup.r, W = LAYOUT.board.w, HH = LAYOUT.board.h;
  var A_TILT = ROLL * G;                                  // times sin(tilt)
  var A_RR = ROLL * G * PHYS.crr;                         // rolling-resistance deceleration
  var MAX_TILT = PHYS.maxTiltDeg * Math.PI / 180;
  var BUMP = Math.sqrt(4 * R * R - PHYS.cupDepth * PHYS.cupDepth); // centre distance to a marble sunk in a cup
  var SPAWN_Y = R + 2;

  /* ------------------------------------------------------------------ the path */
  /* The printed line is a smooth hand-drawn curve through the measured points: a centripetal
     Catmull-Rom spline, sampled every ~3 units with running arc length s. */
  var PATH = (function () {
    var P = LAYOUT.path, n = P.length, out = [];
    function get(i) { return P[i < 0 ? 0 : i >= n ? n - 1 : i]; }
    function tj(ti, a, b) { var dx = b[0] - a[0], dy = b[1] - a[1]; return ti + Math.pow(dx * dx + dy * dy, 0.25) + 1e-6; }
    function cr(p0, p1, p2, p3, u) {
      var t0 = 0, t1 = tj(t0, p0, p1), t2 = tj(t1, p1, p2), t3 = tj(t2, p2, p3), t = t1 + (t2 - t1) * u, r = [0, 0];
      for (var k = 0; k < 2; k++) {
        var a1 = (t1 - t) / (t1 - t0) * p0[k] + (t - t0) / (t1 - t0) * p1[k];
        var a2 = (t2 - t) / (t2 - t1) * p1[k] + (t - t1) / (t2 - t1) * p2[k];
        var a3 = (t3 - t) / (t3 - t2) * p2[k] + (t - t2) / (t3 - t2) * p3[k];
        var b1 = (t2 - t) / (t2 - t0) * a1 + (t - t0) / (t2 - t0) * a2;
        var b2 = (t3 - t) / (t3 - t1) * a2 + (t - t1) / (t3 - t1) * a3;
        r[k] = (t2 - t) / (t2 - t1) * b1 + (t - t1) / (t2 - t1) * b2;
      }
      return r;
    }
    var fine = [];
    for (var i = 0; i < n - 1; i++) {
      var p0 = get(i - 1), p1 = get(i), p2 = get(i + 1), p3 = get(i + 2);
      if (i === 0) p0 = [2 * p1[0] - p2[0], 2 * p1[1] - p2[1]];
      if (i === n - 2) p3 = [2 * p2[0] - p1[0], 2 * p2[1] - p1[1]];
      for (var k = 0; k < 24; k++) fine.push(cr(p0, p1, p2, p3, k / 24));
    }
    fine.push(P[n - 1].slice());
    // resample at an even ~3 unit spacing
    var acc = [0];
    for (i = 1; i < fine.length; i++) acc.push(acc[i - 1] + Math.hypot(fine[i][0] - fine[i - 1][0], fine[i][1] - fine[i - 1][1]));
    var total = acc[acc.length - 1], m = Math.round(total / 3), step = total / m, j = 0;
    for (i = 0; i <= m; i++) {
      var s = i * step;
      while (j < fine.length - 2 && acc[j + 1] < s) j++;
      var f = (s - acc[j]) / Math.max(1e-9, acc[j + 1] - acc[j]);
      out.push({ x: fine[j][0] + (fine[j + 1][0] - fine[j][0]) * f, y: fine[j][1] + (fine[j + 1][1] - fine[j][1]) * f, s: s });
    }
    out[m].x = P[n - 1][0]; out[m].y = P[n - 1][1]; out[m].s = total;
    return { pts: out, length: total, step: step };
  })();
  function pathAt(s) {
    var q = Math.max(0, Math.min(PATH.length, s)) / PATH.step, i = Math.min(PATH.pts.length - 2, Math.floor(q)), f = q - i;
    var a = PATH.pts[i], b = PATH.pts[i + 1];
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, dx: (b.x - a.x) / PATH.step, dy: (b.y - a.y) / PATH.step };
  }
  /* Each cup's gate: the first place along the path that passes within gateRadius of it. */
  var GATES = (function () {
    var g = {}, r2 = PHYS.gateRadius * PHYS.gateRadius;
    LAYOUT.cups.forEach(function (c) {
      g[c.n] = Infinity;
      for (var i = 0; i < PATH.pts.length; i++) {
        var p = PATH.pts[i], dx = p.x - c.x, dy = p.y - c.y;
        if (dx * dx + dy * dy <= r2) { g[c.n] = p.s; break; }
      }
    });
    return g;
  })();
  var CUP_BY_N = {};
  LAYOUT.cups.forEach(function (c) { CUP_BY_N[c.n] = c; });

  /* ------------------------------------------------------------------ geometry helpers */
  function closestOnSeg(px, py, a, b, out) {
    var ax = a[0], ay = a[1], bx = b[0] - ax, by = b[1] - ay, l2 = bx * bx + by * by;
    var t = l2 > 0 ? ((px - ax) * bx + (py - ay) * by) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    out.x = ax + bx * t; out.y = ay + by * t; out.t = t;
    return out;
  }
  /* depth of the dimple under a marble centre d units from the cup centre (negative = down) */
  function cupZ(d) { if (d >= RC) return 0; var u = d / RC, q = 1 - u * u; return -PHYS.cupDepth * q * q; }
  /* inward radial slope magnitude dz/dd */
  function cupSlope(d) { if (d >= RC) return 0; var u = d / RC; return 4 * PHYS.cupDepth * u * (1 - u * u) / RC; }

  /* ------------------------------------------------------------------ one game of five marbles */
  function createGame() {
    var tmp = { x: 0, y: 0, t: 0 };
    var g = {
      marbleIndex: -1,                 // 0..4 = the marble in play (or last played); -1 before the first
      results: [],                     // { cup, points, onPath }
      total: 0,
      occupied: {},                    // cup number -> true
      progress: 0,                     // furthest arc length lit along the path for the current marble
      onPath: true,                    // is the current marble inside the path corridor right now
      done: false,
      time: 0,
      tilt: { x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0 },   // normalised: 1 = maxTiltDeg
      marble: { state: 'none', x: LAYOUT.start.x, y: PHYS.spawnFromY, vx: 0, vy: 0, z: 0, cup: 0, contact: 0, slide: 0, age: 0, dwell: 0, over: 0, lipCup: 0, lipSpeed: 0 },
      events: []
    };
    var acc = 0, mb = g.marble, tl = g.tilt, bumps = [];

    function emit(e) { g.events.push(e); }

    g.setTilt = function (x, y, snap) {
      x = +x; y = +y;
      if (!isFinite(x)) x = 0;
      if (!isFinite(y)) y = 0;
      var m = Math.hypot(x, y); if (m > 1) { x /= m; y /= m; }
      tl.tx = x; tl.ty = y;
      if (snap) { tl.x = x; tl.y = y; tl.vx = tl.vy = 0; }
    };

    g.canLaunch = function () { return !g.done && (mb.state === 'none' || mb.state === 'captured') && g.results.length < LAYOUT.marble.count; };

    /* Roll the next marble in from the top lip, between the chute rails. */
    g.launch = function () {
      if (!g.canLaunch()) return false;
      g.marbleIndex = g.results.length;
      mb.state = 'spawning'; mb.x = LAYOUT.start.x; mb.y = PHYS.spawnFromY; mb.vx = 0; mb.vy = PHYS.spawnSpeed;
      mb.z = 0; mb.cup = 0; mb.contact = 0; mb.slide = 0; mb.age = 0; mb.dwell = 0; mb.over = 0; mb.lipCup = 0; pn = 0;
      g.progress = 0; g.onPath = true;
      emit({ type: 'spawn', index: g.marbleIndex });
      return true;
    };

    /* test hook: put the live marble somewhere with a velocity */
    g.place = function (x, y, vx, vy) {
      if (!isFinite(+x) || !isFinite(+y)) return false;
      if (mb.state === 'settling') finishSettle();
      if (mb.state === 'none' || mb.state === 'captured') { if (!g.launch()) return false; }
      mb.state = 'rolling'; mb.cup = 0; mb.z = 0; mb.dwell = 0; mb.over = 0; mb.lipCup = 0; pn = 0;
      mb.x = Math.max(R, Math.min(W - R, +x)); mb.y = Math.max(R, Math.min(HH - R, +y));
      mb.vx = isFinite(+vx) ? +vx : 0; mb.vy = isFinite(+vy) ? +vy : 0; clampSpeed();
      collide();
      return true;
    };

    /* test hook: force the live marble into cup n (on the path unless offPath) */
    g.dropInto = function (n, offPath) {
      var c = CUP_BY_N[n];
      if (!c || g.occupied[n] || g.done) return false;
      if (mb.state === 'settling') finishSettle();
      if (g.done || g.results.length >= LAYOUT.marble.count) return false;
      if (mb.state === 'none' || mb.state === 'captured') { if (!g.launch()) return false; }
      mb.state = 'rolling'; mb.x = c.x; mb.y = c.y; mb.vx = mb.vy = 0;
      if (!offPath) g.progress = Math.max(g.progress, Math.min(PATH.length, GATES[n]));
      capture(c, !!offPath);
      return true;
    };

    function clampSpeed() {
      var sp = Math.hypot(mb.vx, mb.vy);
      if (sp > PHYS.vMax) { mb.vx *= PHYS.vMax / sp; mb.vy *= PHYS.vMax / sp; }
    }

    function capture(c, forceOff) {
      var onPath = !forceOff && g.progress >= GATES[c.n] - PHYS.gateSlack;
      var points = onPath ? c.n : 0;
      if (onPath && c.n === LAYOUT.finish.n) g.progress = PATH.length;   // the whole line lights into the ring
      g.onPath = onPath;                                               // the verdict stands through the drop
      mb.state = 'settling'; mb.cup = c.n;
      g.occupied[c.n] = true;
      g.results.push({ cup: c.n, points: points, onPath: onPath });
      g.total += points;
      emit({ type: 'capture', cup: c.n, points: points, onPath: onPath, index: g.marbleIndex, speed: Math.hypot(mb.vx, mb.vy) });
    }

    /* the caught marble comes to rest in its cup; the fifth one ends the game */
    function finishSettle() {
      var c = CUP_BY_N[mb.cup];
      mb.x = c.x; mb.y = c.y; mb.vx = mb.vy = 0; mb.z = -PHYS.cupDepth; mb.state = 'captured';
      rebuildBumps();
      emit({ type: 'settled', cup: c.n, index: g.marbleIndex });
      if (g.results.length >= LAYOUT.marble.count && !g.done) { g.done = true; emit({ type: 'gameover', total: g.total }); }
    }

    /* Two separate questions each step:
       1. the frontier (scoring): how far along the line has the light been carried? It only moves
          forward, contiguously, while the marble is inside the corridor around the next stretch;
       2. the lamp (g.onPath): is the marble somewhere legitimate right now, i.e. near any stretch
          that is already lit (or about to be), or heading into a cup whose rim is lit? */
    function updateProgress() {
      var P = PATH.pts, c2 = PHYS.corridor * PHYS.corridor, i, dx, dy;
      var iNow = Math.floor(g.progress / PATH.step);
      var i1 = Math.min(P.length - 1, Math.floor((g.progress + PHYS.maxAdvance) / PATH.step));
      var near = false;
      for (i = i1; i >= 0; i--) {
        dx = P[i].x - mb.x; dy = P[i].y - mb.y;
        if (dx * dx + dy * dy <= c2) {
          near = true;
          if (i > iNow) g.progress = Math.max(g.progress, P[i].s);
          break;
        }
      }
      if (!near) {
        var reach = RC + PHYS.cupReach; reach *= reach;
        for (i = 0; i < LAYOUT.cups.length; i++) {
          var c = LAYOUT.cups[i];
          if (g.occupied[c.n] || g.progress < GATES[c.n] - PHYS.gateSlack) continue;
          dx = c.x - mb.x; dy = c.y - mb.y;
          if (dx * dx + dy * dy <= reach) { near = true; break; }
        }
      }
      g.onPath = near;
    }

    function contactResponse(nx, ny, e, kind) {
      var vn = mb.vx * nx + mb.vy * ny;
      mb.contact = 1;
      if (cnN < 4) { cnx[cnN] = nx; cny[cnN] = ny; cnN++; }
      if (vn >= 0) return;
      var bounce = -vn > PHYS.vRest;
      var k = bounce ? 1 + e : 1;
      mb.vx -= k * vn * nx; mb.vy -= k * vn * ny;
      if (bounce) {
        // keep the normal part, shave a little off the tangential part
        var vn2 = mb.vx * nx + mb.vy * ny, tx = mb.vx - vn2 * nx, ty = mb.vy - vn2 * ny;
        mb.vx = vn2 * nx + tx * PHYS.tangentKeep; mb.vy = vn2 * ny + ty * PHYS.tangentKeep;
        emit({ type: 'hit', kind: kind, strength: Math.min(1, -vn / 1600), x: mb.x - nx * R, y: mb.y - ny * R });
      }
    }

    /* contact normals found by the last collide() pass, and those standing from the previous substep */
    var cnx = [0, 0, 0, 0], cny = [0, 0, 0, 0], cnN = 0, pnx = [0, 0, 0, 0], pny = [0, 0, 0, 0], pn = 0, pvx = 0, pvy = 0;
    function collide() {
      var i, n, d, nx, ny, rr;
      pvx = mb.vx; pvy = mb.vy;                              // the velocity it arrives with
      for (var it = 0; it < 24; it++) {
        var moved = false, x0 = mb.x, y0 = mb.y, keepN = cnN;
        cnN = 0;
        // tray walls (the top wall is open while a marble rolls in)
        if (mb.x < R) { mb.x = R; contactResponse(1, 0, PHYS.eWall, 'wall'); moved = true; }
        else if (mb.x > W - R) { mb.x = W - R; contactResponse(-1, 0, PHYS.eWall, 'wall'); moved = true; }
        if (mb.y > HH - R) { mb.y = HH - R; contactResponse(0, -1, PHYS.eWall, 'wall'); moved = true; }
        else if (mb.y < R && mb.state !== 'spawning') { mb.y = R; contactResponse(0, 1, PHYS.eWall, 'wall'); moved = true; }
        // acrylic rails: capsules
        for (i = 0; i < LAYOUT.rails.length; i++) {
          var rl = LAYOUT.rails[i];
          closestOnSeg(mb.x, mb.y, rl.a, rl.b, tmp);
          nx = mb.x - tmp.x; ny = mb.y - tmp.y; d = Math.hypot(nx, ny); rr = R + rl.r;
          if (d < rr) {
            if (d > 1e-7) { nx /= d; ny /= d; }
            else { // dead centre on the rail's axis: leave sideways, against the way it came
              nx = -(rl.b[1] - rl.a[1]); ny = rl.b[0] - rl.a[0]; n = Math.hypot(nx, ny) || 1; nx /= n; ny /= n;
              if (mb.vx * nx + mb.vy * ny > 0) { nx = -nx; ny = -ny; }
            }
            mb.x = tmp.x + nx * rr; mb.y = tmp.y + ny * rr;
            contactResponse(nx, ny, PHYS.eRail, 'rail'); moved = true;
          }
        }
        // marbles already resting in cups: solid round bumps
        for (i = 0; i < bumps.length; i++) {
          var b = bumps[i];
          nx = mb.x - b.x; ny = mb.y - b.y; d = Math.hypot(nx, ny);
          if (d < BUMP) {
            if (d > 1e-7) { nx /= d; ny /= d; } else { nx = 0; ny = -1; }
            mb.x = b.x + nx * BUMP; mb.y = b.y + ny * BUMP;
            contactResponse(nx, ny, PHYS.eMarble, 'marble'); moved = true;
            b.hit = g.time;
          }
        }
        if (!moved) { cnN = it > 0 ? keepN : 0; break; }   // the last pass that touched something has the contacts
        if (it > 0 && Math.abs(mb.x - x0) + Math.abs(mb.y - y0) < 1e-7) break;
      }
      // wedged between two surfaces (a V of rails, a rail and a marble): resolve the pair exactly
      if (cnN > 1) wedge();
      // whatever happens, the marble stays on the board
      if (mb.x < R) mb.x = R; else if (mb.x > W - R) mb.x = W - R;
      if (mb.y > HH - R) mb.y = HH - R; else if (mb.y < R && mb.state !== 'spawning') mb.y = R;
    }

    /* When two surfaces pinch the marble (two rails, a rail and a resting marble, either of those
       and a wall, or a corner), the alternating push-out above converges only geometrically. Find
       the exact point touching both and take out any velocity pointing into either, so it sits
       still rather than creeps. Round obstacles are clearance circles; walls are lines. */
    var K = [{ t: 0, x: 0, y: 0, r: 0 }, { t: 0, x: 0, y: 0, r: 0 }], cone = { x: 0, y: 0 };
    /* What is left of a push (vx,vy) when two surfaces with outward normals n1, n2 both resist:
       the push itself if it points away from both, its slide along one if the other allows it,
       otherwise nothing (it points into the pinch). */
    function intoCone(vx, vy, n1x, n1y, n2x, n2y) {
      var a = vx * n1x + vy * n1y, b = vx * n2x + vy * n2y, e = 1e-9, px, py;
      if (a >= -e && b >= -e) { cone.x = vx; cone.y = vy; return; }
      if (a < 0) { px = vx - a * n1x; py = vy - a * n1y; if (px * n2x + py * n2y >= -e) { cone.x = px; cone.y = py; return; } }
      if (b < 0) { px = vx - b * n2x; py = vy - b * n2y; if (px * n1x + py * n1y >= -e) { cone.x = px; cone.y = py; return; } }
      cone.x = 0; cone.y = 0;
    }
    function wedge() {
      var found = 0, i, d, rl, b, k, eps = 0.15;
      function line(nx, ny) { if (found < 2) { k = K[found++]; k.t = 1; k.x = nx; k.y = ny; } }
      if (mb.x < R + eps) line(1, 0); else if (mb.x > W - R - eps) line(-1, 0);
      if (mb.y > HH - R - eps) line(0, -1); else if (mb.y < R + eps && mb.state !== 'spawning') line(0, 1);
      for (i = 0; i < LAYOUT.rails.length && found < 2; i++) {
        rl = LAYOUT.rails[i]; closestOnSeg(mb.x, mb.y, rl.a, rl.b, tmp);
        d = Math.hypot(mb.x - tmp.x, mb.y - tmp.y);
        if (d < R + rl.r + eps) { k = K[found++]; k.t = 0; k.x = tmp.x; k.y = tmp.y; k.r = R + rl.r; }
      }
      for (i = 0; i < bumps.length && found < 2; i++) {
        b = bumps[i]; d = Math.hypot(mb.x - b.x, mb.y - b.y);
        if (d < BUMP + eps) { k = K[found++]; k.t = 0; k.x = b.x; k.y = b.y; k.r = BUMP; }
      }
      if (found < 2) return;
      var A = K[0], B = K[1], px, py, n1x, n1y, n2x, n2y;
      if (A.t === 1 && B.t === 1) {                           // a corner of the tray
        px = A.x > 0 ? R : A.x < 0 ? W - R : (B.x > 0 ? R : W - R);
        py = A.y > 0 ? R : A.y < 0 ? HH - R : (B.y > 0 ? R : HH - R);
        n1x = A.x; n1y = A.y; n2x = B.x; n2y = B.y;
      } else if (A.t === 1 || B.t === 1) {                    // a wall and a round obstacle
        var Ln = A.t === 1 ? A : B, C = A.t === 1 ? B : A, off, q;
        if (Ln.x !== 0) { px = Ln.x > 0 ? R : W - R; off = px - C.x; q = C.r * C.r - off * off; if (q <= 0) return; q = Math.sqrt(q); py = Math.abs(C.y + q - mb.y) < Math.abs(C.y - q - mb.y) ? C.y + q : C.y - q; }
        else { py = Ln.y > 0 ? R : HH - R; off = py - C.y; q = C.r * C.r - off * off; if (q <= 0) return; q = Math.sqrt(q); px = Math.abs(C.x + q - mb.x) < Math.abs(C.x - q - mb.x) ? C.x + q : C.x - q; }
        n1x = Ln.x; n1y = Ln.y; n2x = (px - C.x) / C.r; n2y = (py - C.y) / C.r;
      } else {                                                // two round obstacles
        var dx = B.x - A.x, dy = B.y - A.y, D = Math.hypot(dx, dy);
        if (D < 1e-6 || D >= A.r + B.r) return;
        var a = (D * D + A.r * A.r - B.r * B.r) / (2 * D), h2 = A.r * A.r - a * a;
        if (h2 <= 0) return;
        var hh = Math.sqrt(h2), mx = A.x + dx / D * a, my = A.y + dy / D * a;
        var p1x = mx - dy / D * hh, p1y = my + dx / D * hh, p2x = mx + dy / D * hh, p2y = my - dx / D * hh;
        var d1 = (p1x - mb.x) * (p1x - mb.x) + (p1y - mb.y) * (p1y - mb.y), d2 = (p2x - mb.x) * (p2x - mb.x) + (p2y - mb.y) * (p2y - mb.y);
        px = d1 < d2 ? p1x : p2x; py = d1 < d2 ? p1y : p2y;
        n1x = (px - A.x) / A.r; n1y = (py - A.y) / A.r; n2x = (px - B.x) / B.r; n2y = (py - B.y) / B.r;
      }
      if ((px - mb.x) * (px - mb.x) + (py - mb.y) * (py - mb.y) > 1) return;   // not actually in the pinch
      if (px < R - 1e-9 || px > W - R + 1e-9 || py < R - 1e-9 || py > HH - R + 1e-9) return;
      mb.x = px; mb.y = py;
      cnx[0] = n1x; cny[0] = n1y; cnx[1] = n2x; cny[1] = n2y; cnN = 2;
      // at pinch speeds (no real bounce) solve both surfaces together from the velocity it came in with
      if (pvx * pvx + pvy * pvy < 4 * PHYS.vRest * PHYS.vRest) { intoCone(pvx, pvy, n1x, n1y, n2x, n2y); mb.vx = cone.x; mb.vy = cone.y; }
      else { intoCone(mb.vx, mb.vy, n1x, n1y, n2x, n2y); mb.vx = cone.x; mb.vy = cone.y; }
    }

    function rebuildBumps() {
      bumps.length = 0;
      for (var i = 0; i < LAYOUT.cups.length; i++) {
        var c = LAYOUT.cups[i];
        if (g.occupied[c.n] && !(mb.cup === c.n && mb.state !== 'captured')) bumps.push({ x: c.x, y: c.y, n: c.n, hit: -9 });
      }
    }
    g.bumps = bumps;

    function sub(h) {
      var i, c, dx, dy, d, sp, k;
      mb.age += h;
      if (mb.state === 'spawning') {
        // scripted roll-in under the top lip, straight down the middle of the chute
        // It eases from the push that sent it in down to its free rolling speed: no jump at the lip.
        k = (mb.y - (SPAWN_Y - PHYS.spawnEase)) / PHYS.spawnEase; k = k < 0 ? 0 : k > 1 ? 1 : k; k = k * k * (3 - 2 * k);
        mb.vx = 0; mb.vy = PHYS.spawnSpeed + (PHYS.spawnExitSpeed - PHYS.spawnSpeed) * k;
        mb.y += mb.vy * h;
        if (mb.y >= SPAWN_Y) { mb.y = SPAWN_Y; mb.vy = PHYS.spawnExitSpeed; mb.state = 'rolling'; pn = 0; emit({ type: 'live', index: g.marbleIndex }); }
        return;
      }
      if (mb.state === 'settling') {
        // caught: the tilt can no longer reach it. It rattles down into the dimple and stops.
        c = CUP_BY_N[mb.cup]; dx = c.x - mb.x; dy = c.y - mb.y; d = Math.hypot(dx, dy);
        if (d > 1e-6) { k = A_TILT * cupSlope(Math.min(d, RC * 0.999)) / d; mb.vx += dx * k * h; mb.vy += dy * k * h; }
        k = Math.exp(-PHYS.settleDamp * h); mb.vx *= k; mb.vy *= k;
        mb.x += mb.vx * h; mb.y += mb.vy * h;
        collide();                                           // the tray walls and rails are still solid
        mb.z = cupZ(Math.hypot(c.x - mb.x, c.y - mb.y));
        if (d < 1.2 && Math.hypot(mb.vx, mb.vy) < 14) finishSettle();
        return;
      }
      if (mb.state !== 'rolling') return;

      // --- what pushes the marble: the tilt of the tray, and the slope of any dimple it is over
      var ax = A_TILT * Math.sin(tl.x * MAX_TILT), ay = A_TILT * Math.sin(tl.y * MAX_TILT);
      var inCup = null, cupD = 0;
      for (i = 0; i < LAYOUT.cups.length; i++) {
        c = LAYOUT.cups[i];
        if (g.occupied[c.n]) continue;
        dx = c.x - mb.x; dy = c.y - mb.y;
        if (dx > RC || dx < -RC || dy > RC || dy < -RC) continue;
        d = Math.hypot(dx, dy);
        if (d < RC) {
          inCup = c; cupD = d;
          if (mb.lipCup !== c.n) { mb.lipCup = c.n; mb.lipSpeed = Math.hypot(mb.vx, mb.vy); }   // how fast it came over the lip
          if (d > 1e-6) { k = A_TILT * cupSlope(d) / d; ax += dx * k; ay += dy * k; }
          break;
        }
      }
      // --- rolling resistance and rest. Where the marble leans on a wall, a rail or another
      //     marble, only the part of the push that runs ALONG that surface can move it, and the
      //     rub adds a little friction in proportion to how hard it is pressed in.
      var tax = ax, tay = ay, load = 0, an, j;
      if (pn === 2) { intoCone(ax, ay, pnx[0], pny[0], pnx[1], pny[1]); tax = cone.x; tay = cone.y; load = Math.hypot(ax - tax, ay - tay); }
      else for (j = 0; j < pn; j++) { an = tax * pnx[j] + tay * pny[j]; if (an < 0) { tax -= an * pnx[j]; tay -= an * pny[j]; load -= an; } }
      sp = Math.hypot(mb.vx, mb.vy);
      if (sp < 1.5 && Math.hypot(tax, tay) <= A_RR * PHYS.staticMul + PHYS.contactMu * load) {
        mb.vx = mb.vy = 0;                                   // at rest, and the push along the surface is too gentle to start it
        mb.contact = pn > 0 ? 1 : 0; mb.slide = 0;
      } else {
        mb.vx += ax * h; mb.vy += ay * h;
        clampSpeed();
        mb.x += mb.vx * h; mb.y += mb.vy * h;
        mb.contact = 0; pvx = mb.vx; pvy = mb.vy;
        collide();                                           // strips whatever points into a surface
        load = 0; pn = cnN;
        for (j = 0; j < cnN; j++) { pnx[j] = cnx[j]; pny[j] = cny[j]; an = ax * cnx[j] + ay * cny[j]; if (an < 0) load -= an; }
        sp = Math.hypot(mb.vx, mb.vy);
        var dec = (A_RR + PHYS.contactMu * load) * h;        // constant, against the motion that is left
        if (sp <= dec) { mb.vx = mb.vy = 0; }
        else {
          k = (sp - dec) / sp;
          k *= Math.exp(-(PHYS.drag + (inCup ? (PHYS.cupDamp + PHYS.cupDampSlow * Math.max(0, 1 - mb.lipSpeed / PHYS.lipRef)) * (1 - (cupD / RC) * (cupD / RC)) : 0)) * h);
          mb.vx *= k; mb.vy *= k;
        }
        mb.slide = mb.contact ? Math.hypot(mb.vx, mb.vy) : 0;
      }

      // --- dimple: height for the renderer, and the capture test. The tilt keeps acting on a
      //     marble that is swirling in a cup; it is only caught once it has sat low and slow
      //     for a moment. Until then a quick hand can still save it.
      if (inCup) {
        d = Math.hypot(inCup.x - mb.x, inCup.y - mb.y);
        mb.z = cupZ(d);
        if (d < RC * PHYS.captureDist) {
          if (mb.over !== inCup.n) { mb.over = inCup.n; emit({ type: 'dip', cup: inCup.n, speed: Math.hypot(mb.vx, mb.vy) }); }
          // gate: slow enough (dwellSpeed), or, when captureEnergy > 0, too little energy left to climb back out
          if (PHYS.captureEnergy > 0 ? 0.5 * (mb.vx * mb.vx + mb.vy * mb.vy) + A_TILT * mb.z < -PHYS.captureEnergy * A_TILT * PHYS.cupDepth : mb.vx * mb.vx + mb.vy * mb.vy < PHYS.dwellSpeed * PHYS.dwellSpeed) {
            mb.dwell += h;
            if (mb.dwell >= PHYS.dwellTime) capture(inCup);
          } else mb.dwell = 0;
        } else mb.dwell = 0;
      } else { mb.z = 0; mb.dwell = 0; mb.over = 0; mb.lipCup = 0; }
    }

    function fixedStep() {
      var h = PHYS.dt;
      g.time += h;
      // the tray follows the fingers through its centre spring (critically damped)
      var w = PHYS.trayOmega;
      tl.vx += (w * w * (tl.tx - tl.x) - 2 * w * tl.vx) * h; tl.x += tl.vx * h;
      tl.vy += (w * w * (tl.ty - tl.y) - 2 * w * tl.vy) * h; tl.y += tl.vy * h;
      if (mb.state === 'none' || mb.state === 'captured') return;
      var sp = Math.hypot(mb.vx, mb.vy) + A_TILT * h;
      var n = Math.max(1, Math.ceil(sp * h / PHYS.maxStepMove)), hs = h / n;
      for (var i = 0; i < n; i++) sub(hs);
      if (mb.state === 'rolling') updateProgress();
    }

    /* Advance by real time. Returns the events since the last hand-over (array is reused). */
    /* Events queue up in g.events (launch, dropInto and the steps all add to it) and are handed
       over, once, by the next step / stepN / takeEvents call. */
    var handed = [];
    function hand() { handed.length = 0; for (var i = 0; i < g.events.length; i++) handed.push(g.events[i]); g.events.length = 0; return handed; }
    g.takeEvents = hand;
    g.step = function (dt) {
      if (!(dt > 0)) return hand();
      acc += Math.min(dt, 0.1);
      var guard = 0;
      while (acc >= PHYS.dt - 1e-12 && guard++ < 40) { fixedStep(); acc -= PHYS.dt; }
      if (guard >= 40) acc = 0;
      return hand();
    };
    /* Exactly n fixed steps (tests). Events accumulate into the returned array. */
    g.stepN = function (n) {
      for (var i = 0; i < n; i++) fixedStep();
      return hand();
    };

    return g;
  }

  /* ------------------------------------------------------------------ autopilot */
  /* A modest path follower: used by the title-screen demo and by tests. Give it a target cup
     number and it follows the black line until that cup's gate is lit, then eases the marble in.
     Returns the normalised tilt to apply this frame. */
  function autopilot(game, target, opts) {
    var o = opts || {}, mb = game.marble, out = { x: 0, y: 0 };
    if (mb.state !== 'rolling') return out;
    var cup = CUP_BY_N[target], gate = cup ? GATES[target] : Infinity;
    var speed = o.speed || 300, look = o.look || 78, kp = o.kp || 6.5;
    // where on the lit stretch is the marble?
    var P = PATH.pts, i0 = Math.max(0, Math.floor((game.progress - 260) / PATH.step)), i1 = Math.min(P.length - 1, Math.ceil((game.progress + 30) / PATH.step));
    var bi = i0, bd = Infinity;
    for (var i = i0; i <= i1; i++) { var dx = P[i].x - mb.x, dy = P[i].y - mb.y, dd = dx * dx + dy * dy; if (dd < bd) { bd = dd; bi = i; } }
    var sNow = P[bi].s, tx, ty, vdes = speed;
    var toCup = cup ? Math.hypot(cup.x - mb.x, cup.y - mb.y) : Infinity;
    var lit = cup && game.progress >= gate - PHYS.gateSlack + 6;
    var commit = lit && (sNow >= Math.min(PATH.length - 4, gate + (o.past == null ? 60 : o.past)) || toCup < 120) && toCup < (o.reach || 215);
    if (commit) { tx = cup.x; ty = cup.y; vdes = Math.min(speed, 90 + toCup * 1.5); }
    else {
      var q = pathAt(Math.min(PATH.length, sNow + look)); tx = q.x; ty = q.y;
      // slow for bends: compare headings a little further on
      var q2 = pathAt(Math.min(PATH.length, sNow + look + 90)), q0 = pathAt(sNow);
      var turn = 1 - (q0.dx * q2.dx + q0.dy * q2.dy);
      vdes = speed * (1 - 0.5 * Math.min(1, turn));
    }
    var ddx = tx - mb.x, ddy = ty - mb.y, dl = Math.hypot(ddx, ddy) || 1;
    var wx = ddx / dl * vdes, wy = ddy / dl * vdes;
    var axw = (wx - mb.vx) * kp, ayw = (wy - mb.vy) * kp;       // wanted acceleration
    var amax = A_TILT * Math.sin(MAX_TILT);
    out.x = axw / amax; out.y = ayw / amax;
    var m = Math.hypot(out.x, out.y), cap = o.maxTilt || 0.85; if (m > cap) { out.x *= cap / m; out.y *= cap / m; }
    return out;
  }

  return {
    LAYOUT: LAYOUT, PHYS: PHYS, PATH: PATH, GATES: GATES, AWARDS: AWARDS,
    BEST_POSSIBLE: BEST_POSSIBLE, BUMP_DIST: BUMP, A_TILT: A_TILT, A_RR: A_RR, MAX_TILT: MAX_TILT, SPAWN_Y: SPAWN_Y,
    awardFor: awardFor, pathAt: pathAt, cupZ: cupZ, cupSlope: cupSlope, closestOnSeg: closestOnSeg,
    cupByN: function (n) { return CUP_BY_N[n]; },
    createGame: createGame, autopilot: autopilot
  };
});
