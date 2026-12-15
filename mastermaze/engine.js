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
      { n: 1, x: 485, y: 245 }, { n: 2, x: 300, y: 372, topEntryY: 212 }, { n: 3, x: 168, y: 192 },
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
      // Keep a full marble width plus steering room above cup 2, including the rounded tips.
      { id: '3-2', a: [205, 235], b: [242, 288], r: 5 },
      { id: '2-1 bar', a: [365, 340], b: [438, 290], r: 11 },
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
  var DAILY_AWARDS = [
    { tier: 0, key: 'Under', min: 0, max: 20, name: 'All Thumbs', label: '“All Thumbs” Award', quip: 'The Mazarbles send their regards.' },
    { tier: 1, key: 'Iron', min: 21, max: 34, name: 'Fingers of Iron', label: '“Fingers of Iron” Award', quip: 'Strong. Unyielding. Not ideal.' },
    { tier: 2, key: 'Slump', min: 35, max: 56, name: 'Momentary Slump', label: '“Momentary Slump” Award', quip: 'It happens to the best of us.' },
    { tier: 3, key: 'Feather', min: 57, max: 74, name: 'Feather Finger', label: '“Feather Finger” Award', quip: 'A light and steady touch.' },
    { tier: 4, key: 'Master', min: 75, max: 120, name: 'Master of the Maze', label: '“Master of the Maze” Award', quip: 'Split-second reactions. Nerves of steel.' },
    { tier: 5, key: 'Cheat', min: 121, max: 125, name: 'Cheaters', label: '“Cheaters” Award', quip: "To the inventor's knowledge it's IMPOSSIBLE!" }
  ];
  function awardForList(list, total) {
    var t = Math.max(0, Math.round(total || 0));
    for (var i = list.length - 1; i >= 0; i--) if (t >= list[i].min) return list[i];
    return list[0];
  }
  function awardFor(total) { return awardForList(AWARDS, total); }
  function bestPossibleFor(layout) {
    var v = layout.cups.map(function (c) { return c.n; }).sort(function (a, b) { return b - a; });
    var s = 0; for (var i = 0; i < layout.marble.count; i++) s += v[i]; return s;
  }
  var BEST_POSSIBLE = bestPossibleFor(LAYOUT);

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

  /* ------------------------------------------------------------------ path + board compiler */
  /* A smooth hand-drawn curve through waypoints: centripetal Catmull-Rom spline,
     sampled every ~3 units with running arc length s. */
  function buildPath(P) {
    var n = P.length, out = [];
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
    var total = acc[acc.length - 1], m = Math.max(1, Math.round(total / 3)), step = total / m, j = 0;
    for (i = 0; i <= m; i++) {
      var s = i * step;
      while (j < fine.length - 2 && acc[j + 1] < s) j++;
      var f = (s - acc[j]) / Math.max(1e-9, acc[j + 1] - acc[j]);
      out.push({ x: fine[j][0] + (fine[j + 1][0] - fine[j][0]) * f, y: fine[j][1] + (fine[j + 1][1] - fine[j][1]) * f, s: s });
    }
    out[m].x = P[n - 1][0]; out[m].y = P[n - 1][1]; out[m].s = total;
    return { pts: out, length: total, step: step };
  }
  function pathAtFrom(path, s) {
    var q = Math.max(0, Math.min(path.length, s)) / path.step, i = Math.min(path.pts.length - 2, Math.floor(q)), f = q - i;
    var a = path.pts[i], b = path.pts[i + 1];
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, dx: (b.x - a.x) / path.step, dy: (b.y - a.y) / path.step };
  }
  /* Each cup's gate: the first place along the path that passes within gateRadius of it. */
  function buildGates(layout, path) {
    var g = {}, r2 = PHYS.gateRadius * PHYS.gateRadius;
    layout.cups.forEach(function (c) {
      g[c.n] = Infinity;
      for (var i = 0; i < path.pts.length; i++) {
        var p = path.pts[i], dx = p.x - c.x, dy = p.y - c.y;
        // The upper stretch passes over the entrance to 2, beyond the normal cup radius.
        var atTop = c.topEntryY != null && p.y <= c.topEntryY && Math.abs(dx) <= path.step;
        if (atTop || dx * dx + dy * dy <= r2) { g[c.n] = p.s; break; }
      }
    });
    return g;
  }
  /* Pick visually well-spaced cup milestones along a daily path (always ending with finish) */
  function spacedMilestones(layout, path, gates) {
    var fin = layout.finish.n, finG = gates[fin];
    if (!isFinite(finG) || !path.length) return DAILY_PARAMS.milestones.slice();
    var finPct = Math.max(0, finG - PHYS.gateSlack) / path.length;
    var cands = [];
    for (var i = 0; i < layout.cups.length; i++) {
      var n = layout.cups[i].n;
      if (n === fin) continue;
      var g = gates[n];
      if (!isFinite(g)) continue;
      cands.push({ n: n, p: Math.max(0, g - PHYS.gateSlack) / path.length });
    }
    var targets = [0.18, 0.38, 0.58, 0.78], chosen = [];
    for (var t = 0; t < targets.length; t++) {
      var tgt = targets[t], best = null, bestErr = Infinity;
      for (var j = 0; j < cands.length; j++) {
        var c = cands[j];
        if (c.p < 0.08 || finPct - c.p < 0.13) continue;
        var clash = false;
        for (var k = 0; k < chosen.length; k++) {
          if (Math.abs(chosen[k].p - c.p) < 0.14) { clash = true; break; }
        }
        if (clash) continue;
        var err = Math.abs(c.p - tgt);
        if (err < bestErr) { bestErr = err; best = c; }
      }
      if (best) chosen.push(best);
    }
    chosen.sort(function (a, b) { return a.p - b.p; });
    var out = chosen.map(function (c) { return c.n; });
    out.push(fin);
    return out;
  }
  function buildBoard(layout, meta) {
    var m = meta || {};
    var path = buildPath(layout.path);
    var gates = buildGates(layout, path);
    var cupByN = {};
    layout.cups.forEach(function (c) { cupByN[c.n] = c; });
    var awards = m.awards || AWARDS;
    var bestPossible = bestPossibleFor(layout);
    var milestones = m.milestones || (m.kind === 'daily' ? spacedMilestones(layout, path, gates) : [5, 10, 13, 20, layout.finish.n]);
    return {
      id: m.id || 'classic',
      kind: m.kind || 'classic',
      dateKey: m.dateKey || null,
      label: m.label || 'Classic',
      archetype: m.archetype || null,
      layout: layout,
      path: path,
      gates: gates,
      cupByN: cupByN,
      awards: awards,
      bestPossible: bestPossible,
      milestones: milestones,
      pathAt: function (s) { return pathAtFrom(path, s); },
      awardFor: function (total) { return awardForList(awards, total); },
      cupByNum: function (n) { return cupByN[n]; }
    };
  }
  var CLASSIC_BOARD = buildBoard(LAYOUT, {
    id: 'classic', kind: 'classic', label: 'Classic', awards: AWARDS, milestones: [5, 10, 13, 20, 25]
  });
  var PATH = CLASSIC_BOARD.path;
  var GATES = CLASSIC_BOARD.gates;
  var CUP_BY_N = CLASSIC_BOARD.cupByN;
  function pathAt(s) { return CLASSIC_BOARD.pathAt(s); }

  /* ------------------------------------------------------------------ geometry helpers */
  function closestOnSeg(px, py, a, b, out) {
    var ax = a[0], ay = a[1], bx = b[0] - ax, by = b[1] - ay, l2 = bx * bx + by * by;
    var t = l2 > 0 ? ((px - ax) * bx + (py - ay) * by) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    out.x = ax + bx * t; out.y = ay + by * t; out.t = t;
    return out;
  }
  function segSegDist(a1, b1, a2, b2) {
    function orient(p, q, r) { return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]); }
    function onSeg(p, q, r) {
      return Math.min(p[0], r[0]) - 1e-6 <= q[0] && q[0] <= Math.max(p[0], r[0]) + 1e-6 &&
             Math.min(p[1], r[1]) - 1e-6 <= q[1] && q[1] <= Math.max(p[1], r[1]) + 1e-6;
    }
    var o1 = orient(a1, b1, a2), o2 = orient(a1, b1, b2), o3 = orient(a2, b2, a1), o4 = orient(a2, b2, b1);
    if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return 0;
    if (Math.abs(o1) < 1e-6 && onSeg(a1, a2, b1)) return 0;
    if (Math.abs(o2) < 1e-6 && onSeg(a1, b2, b1)) return 0;
    if (Math.abs(o3) < 1e-6 && onSeg(a2, a1, b2)) return 0;
    if (Math.abs(o4) < 1e-6 && onSeg(a2, b1, b2)) return 0;
    var tmp = { x: 0, y: 0, t: 0 }, best = Infinity, d;
    closestOnSeg(a1[0], a1[1], a2, b2, tmp); d = Math.hypot(a1[0] - tmp.x, a1[1] - tmp.y); if (d < best) best = d;
    closestOnSeg(b1[0], b1[1], a2, b2, tmp); d = Math.hypot(b1[0] - tmp.x, b1[1] - tmp.y); if (d < best) best = d;
    closestOnSeg(a2[0], a2[1], a1, b1, tmp); d = Math.hypot(a2[0] - tmp.x, a2[1] - tmp.y); if (d < best) best = d;
    closestOnSeg(b2[0], b2[1], a1, b1, tmp); d = Math.hypot(b2[0] - tmp.x, b2[1] - tmp.y); if (d < best) best = d;
    return best;
  }
  /* depth of the dimple under a marble centre d units from the cup centre (negative = down) */
  function cupZ(d) { if (d >= RC) return 0; var u = d / RC, q = 1 - u * u; return -PHYS.cupDepth * q * q; }
  /* inward radial slope magnitude dz/dd */
  function cupSlope(d) { if (d >= RC) return 0; var u = d / RC; return 4 * PHYS.cupDepth * u * (1 - u * u) / RC; }

  /* ------------------------------------------------------------------ deterministic Daily Maze (larger, 1320 x 1320) */
  var DAILY_PARAMS = {
    version: 2,
    board: { w: 1320, h: 1320 },
    grid: { cols: 6, rows: 6, margin: 110, step: 220 },
    cupValues: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 25, 28, 30],
    finishN: 30,
    milestones: [5, 11, 16, 22, 30],
    minPathCells: 29,
    maxPathCells: 32,
    minCupPathDist: 95,
    maxCupPathDist: 134,
    minCupCupDist: 198,
    minFinishEarlyDist: 185,
    minRailPathClear: 24,
    minRailWallClear: 36,
    minRailOtherCupClear: 22,
    minRailRailClear: 34,
    targetInteriorRails: 13
  };
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var ARCHETYPES = ['spiral', 'horizontal', 'vertical', 'butterfly', 'labyrinth'];

  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function todayKey(d) {
    var dt = d instanceof Date ? d : new Date();
    return dt.getFullYear() + '-' + pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate());
  }
  function parseDateKey(s) {
    if (typeof s !== 'string') return null;
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
    if (!m) return null;
    var y = +m[1], mo = +m[2], dy = +m[3];
    if (mo < 1 || mo > 12 || dy < 1 || dy > 31) return null;
    var dt = new Date(y, mo - 1, dy);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== dy) return null;
    return m[1] + '-' + m[2] + '-' + m[3];
  }
  function formatDateKey(key) {
    var k = parseDateKey(key) || todayKey();
    var parts = k.split('-');
    return MONTHS[parseInt(parts[1], 10) - 1] + ' ' + parseInt(parts[2], 10);
  }
  function hashStr(str) {
    var h = 2166136261 >>> 0;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b) >>> 0;
    h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35) >>> 0;
    return (h ^ (h >>> 16)) >>> 0;
  }
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function generateDailyCandidate(rng, archetypeIdx, relaxed) {
    var DP = DAILY_PARAMS;
    var Wd = DP.board.w, Hd = DP.board.h;
    var COLS = DP.grid.cols, ROWS = DP.grid.rows, MARGIN = DP.grid.margin, STEP = DP.grid.step;
    var DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    var startCol = 1 + Math.floor(rng() * 4);
    var startX = MARGIN + startCol * STEP;
    var arche = ARCHETYPES[archetypeIdx % ARCHETYPES.length];
    var minCells = relaxed ? 27 : (arche === 'labyrinth' ? 28 : DP.minPathCells);
    var targetLen = minCells + Math.floor(rng() * (DP.maxPathCells - minCells + 1));
    var spinDir = rng() < 0.5 ? 1 : -1;
    var firstSide = startCol < 3 ? -1 : 1;

    function cellCenter(c, r) { return [MARGIN + c * STEP, MARGIN + r * STEP]; }
    function inGrid(c, r) { return c >= 0 && c < COLS && r >= 0 && r < ROWS; }

    /* 1. Seeded self-avoiding path on 6x6 grid starting straight down from top chute */
    var i, vis = new Uint8Array(COLS * ROWS);
    var bfsSeen = new Uint8Array(COLS * ROWS);
    var bfsQ = new Int8Array(COLS * ROWS);
    var bfsStamp = 0;
    var cells = [[startCol, 0], [startCol, 1]];
    vis[startCol] = 1; vis[COLS + startCol] = 1;
    var budget = 2400, bestCells = null;

    function freeDeg(c, r) {
      var d = 0;
      for (var k = 0; k < 4; k++) {
        var nc = c + DIRS[k][0], nr = r + DIRS[k][1];
        if (inGrid(nc, nr) && !vis[nr * COLS + nc]) d++;
      }
      return d;
    }
    /* Fast zero-allocation BFS counting reachable unvisited cells from (sc, sr) */
    function countReachable(sc, sr) {
      bfsStamp++;
      if (bfsStamp >= 250) { bfsSeen.fill(0); bfsStamp = 1; }
      var st = bfsStamp, head = 0, tail = 0, sIdx = sr * COLS + sc;
      bfsSeen[sIdx] = st;
      bfsQ[tail++] = sIdx;
      while (head < tail) {
        var cur = bfsQ[head++], cc = cur % COLS, cr = (cur - cc) / COLS;
        for (var k = 0; k < 4; k++) {
          var nc = cc + DIRS[k][0], nr = cr + DIRS[k][1];
          if (nc < 0 || nc >= COLS || nr < 0 || nr >= ROWS) continue;
          var ni = nr * COLS + nc;
          if (vis[ni] || bfsSeen[ni] === st) continue;
          bfsSeen[ni] = st;
          bfsQ[tail++] = ni;
        }
      }
      return tail;
    }
    function scoreMove(c, r, pc, pr, nc, nr, stepIdx) {
      var sc = rng() * 1.6;
      var deg = freeDeg(nc, nr);
      // Warnsdorff bias prevents isolating pockets early
      sc += deg === 0 ? (stepIdx >= targetLen - 2 ? 3.2 : -10) : (4 - deg) * 1.35;
      var sameDir = (nc - c === c - pc) && (nr - r === r - pr);
      var edgeDist = Math.min(nc, COLS - 1 - nc, nr, ROWS - 1 - nr);
      if (arche === 'spiral') {
        var wantEdge = stepIdx < 16 ? 0 : stepIdx < 24 ? 1 : 2;
        sc -= Math.abs(edgeDist - wantEdge) * 0.72;
        var ang = Math.atan2(nr - 2.5, nc - 2.5) - Math.atan2(r - 2.5, c - 2.5);
        while (ang > Math.PI) ang -= Math.PI * 2;
        while (ang < -Math.PI) ang += Math.PI * 2;
        sc += (ang * spinDir > 0 ? 0.95 : -0.35);
      } else if (arche === 'horizontal') {
        sc += (nr === r ? 0.95 : -0.15) + (sameDir ? 0.2 : 0);
      } else if (arche === 'vertical') {
        sc += (nc === c ? 0.95 : -0.15) + (sameDir ? 0.2 : 0);
      } else if (arche === 'butterfly') {
        var wantLeft = (stepIdx < targetLen * 0.46) ? (firstSide < 0) : (firstSide > 0);
        var isLeft = nc < 3;
        sc += (wantLeft === isLeft ? 1.45 : -0.6);
        if (stepIdx > targetLen - 5 && nr >= 4) sc += 1.2;
      } else {
        // labyrinth: playful bends with strong Warnsdorff guidance (gentle enough to keep corridors wide)
        sc += sameDir ? -0.35 : 0.72;
      }
      if (stepIdx >= targetLen - 3) {
        if (nr >= 3) sc += 1.4;
        if (nr === 0) sc -= 5;
      }
      return sc;
    }

    function dfs() {
      if (budget-- <= 0) return false;
      var len = cells.length;
      var cur = cells[len - 1], prev = cells[len - 2];
      if (len >= targetLen) {
        if (cur[1] >= 2) {
          var q = 0;
          for (var qi = 0; qi < len; qi++) {
            q |= (cells[qi][0] < 3 ? 1 : 2) * (cells[qi][1] < 3 ? 1 : 4);
          }
          if (q === (1 | 2 | 4 | 8)) { bestCells = cells.slice(); return true; }
        }
        if (len >= DP.maxPathCells) return false;
      }
      var cands = [];
      for (var k = 0; k < 4; k++) {
        var nc = cur[0] + DIRS[k][0], nr = cur[1] + DIRS[k][1];
        if (!inGrid(nc, nr) || vis[nr * COLS + nc]) continue;
        cands.push({ c: nc, r: nr, s: scoreMove(cur[0], cur[1], prev[0], prev[1], nc, nr, len) });
      }
      cands.sort(function (a, b) { return b.s - a.s; });
      for (var i = 0; i < cands.length; i++) {
        var nx = cands[i], nIdx = nx.r * COLS + nx.c;
        // Connectivity pruning: skip branches that can't reach targetLen cells
        if (len + countReachable(nx.c, nx.r) < targetLen) continue;
        vis[nIdx] = 1;
        cells.push([nx.c, nx.r]);
        if (dfs()) return true;
        cells.pop();
        vis[nIdx] = 0;
        if (budget <= 0) return false;
      }
      return false;
    }
    if (!dfs() || !bestCells) return null;

    /* 2. Convert grid snake into organic rounded Master-Maze spline waypoints */
    var cellIdx = {};
    for (i = 0; i < bestCells.length; i++) cellIdx[bestCells[i][0] + ',' + bestCells[i][1]] = i;

    var centers = bestCells.map(function (cell, idx) {
      var pt = cellCenter(cell[0], cell[1]);
      // Keep chute entry cells and finish cell clean; add graceful organic wave to interior cells
      if (idx >= 2 && idx < bestCells.length - 1) {
        pt[0] += (rng() - 0.5) * 30;
        pt[1] += (rng() - 0.5) * 30;
      }
      return pt;
    });

    var ctrl = [
      [startX, 58],
      [startX, 150]
    ];
    for (i = 1; i < centers.length - 1; i++) {
      var pPrev = centers[i - 1], pCur = centers[i], pNext = centers[i + 1];
      var d1x = bestCells[i][0] - bestCells[i - 1][0], d1y = bestCells[i][1] - bestCells[i - 1][1];
      var d2x = bestCells[i + 1][0] - bestCells[i][0], d2y = bestCells[i + 1][1] - bestCells[i][1];
      var isTurn = (d1x !== d2x || d1y !== d2y);
      if (isTurn) {
        // Wide mid-edge anchors let Catmull-Rom sweep gracefully like the 1972 hand-drawn line
        var aPt = [pCur[0] + (pPrev[0] - pCur[0]) * 0.42, pCur[1] + (pPrev[1] - pCur[1]) * 0.42];
        var bPt = [pCur[0] + (pNext[0] - pCur[0]) * 0.42, pCur[1] + (pNext[1] - pCur[1]) * 0.42];
        ctrl.push(aPt, bPt);
      } else {
        ctrl.push([pCur[0], pCur[1]]);
      }
    }
    var endC = centers[centers.length - 1], preEnd = centers[centers.length - 2];
    ctrl.push([endC[0] + (preEnd[0] - endC[0]) * 0.44, endC[1] + (preEnd[1] - endC[1]) * 0.44]);
    ctrl.push([endC[0], endC[1]]);
    // Round waypoints BEFORE sampling so generated path matches buildBoard(layout) bit-for-bit
    ctrl = ctrl.map(function (p) { return [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]; });

    var path = buildPath(ctrl);
    var P = path.pts;
    var minPathLen = relaxed ? 4600 : (arche === 'labyrinth' ? 4800 : 5000);
    if (path.length < minPathLen) return null;

    // Verify path stays inside board bounds and never self-intersects / crowds another stretch
    for (i = 0; i < P.length; i += 2) {
      if (P[i].x < 64 || P[i].x > Wd - 64 || P[i].y < 52 || P[i].y > Hd - 64) return null;
    }
    for (i = 0; i < P.length; i += 6) {
      for (var j = i + 110; j < P.length; j += 6) {
        if (Math.hypot(P[i].x - P[j].x, P[i].y - P[j].y) < 152) return null;
      }
    }

    // Chute rails
    var chuteL = { id: 'chuteL', a: [startX - 56, 0], b: [startX - 56, 162], r: 5 };
    var chuteR = { id: 'chuteR', a: [startX + 56, 0], b: [startX + 56, 162], r: 5 };

    /* 3. Verify finish cup (30) is isolated from all earlier path stretches */
    var finCup = { n: DP.finishN, x: Math.round(endC[0]), y: Math.round(endC[1]) };
    var finGate = Infinity, finEarlyMin = Infinity;
    for (i = 0; i < P.length; i++) {
      var df = Math.hypot(P[i].x - finCup.x, P[i].y - finCup.y);
      if (finGate === Infinity && df <= PHYS.gateRadius) finGate = P[i].s;
      if (P[i].s < path.length - 440 && df < finEarlyMin) finEarlyMin = df;
    }
    if (finEarlyMin < DP.minFinishEarlyDist || finGate < path.length - 230) return null;

    /* 4. Gather & filter candidate sites for the 21 non-finish cups */
    var gateR = PHYS.gateRadius, gateR2 = gateR * gateR;
    var minCupP2 = DP.minCupPathDist * DP.minCupPathDist;
    var maxCupP2 = DP.maxCupPathDist * DP.maxCupPathDist;
    var minCCUse = relaxed ? 188 : DP.minCupCupDist;
    var minCC2 = minCCUse * minCCUse;
    function analyzeCupSite(rawX, rawY, kindBonus) {
      // Round coordinates FIRST so every distance & gate matches final integer cup positions bit-for-bit
      var x = Math.round(rawX), y = Math.round(rawY);
      if (x < 68 || x > Wd - 68 || y < 68 || y > Hd - 68) return null;
      if (y < 238 && Math.abs(x - startX) < 122) return null;
      var dfx = x - finCup.x, dfy = y - finCup.y;
      if (dfx * dfx + dfy * dfy < minCC2) return null;
      var minD2 = Infinity, minIdx = 0, gate = Infinity;
      for (var k = 0; k < P.length; k++) {
        var dx = P[k].x - x;
        if (dx > gateR || dx < -gateR) continue;
        var dy = P[k].y - y;
        if (dy > gateR || dy < -gateR) continue;
        var d2 = dx * dx + dy * dy;
        if (d2 < minD2) { minD2 = d2; minIdx = k; }
        if (gate === Infinity && d2 <= gateR2) gate = P[k].s;
      }
      if (gate === Infinity || minD2 < minCupP2 || minD2 > maxCupP2) return null;
      if (gate < 75 || gate > path.length - 260) return null;
      return { x: x, y: y, minD: Math.sqrt(minD2), minS: P[minIdx].s, gate: gate, bonus: kindBonus };
    }

    var pool = [];
    var seenSite = {};
    function pushSite(x, y, bonus) {
      var gx = Math.round(x / 18), gy = Math.round(y / 18), key = gx + ',' + gy;
      if (seenSite[key]) return;
      var st = analyzeCupSite(x, y, bonus);
      if (st) { seenSite[key] = 1; pool.push(st); }
    }

    // A. Interior grid vertices (spine hubs with organic daily offset)
    for (var vr = 0; vr < ROWS - 1; vr++) {
      for (var vc = 0; vc < COLS - 1; vc++) {
        var vx = MARGIN + vc * STEP + STEP * 0.5, vy = MARGIN + vr * STEP + STEP * 0.5;
        pushSite(vx + (rng() - 0.5) * 28, vy + (rng() - 0.5) * 28, 2.1);
        pushSite(vx + (rng() - 0.5) * 16, vy + (rng() - 0.5) * 16, 1.9);
      }
    }
    // B. Midpoints along walls separating non-adjacent cells (subtle daily offset)
    for (var wr = 0; wr < ROWS; wr++) {
      for (var wc = 0; wc < COLS; wc++) {
        var c0 = cellCenter(wc, wr);
        if (wc + 1 < COLS) {
          var iA = cellIdx[wc + ',' + wr], iB = cellIdx[(wc + 1) + ',' + wr];
          if (iA == null || iB == null || Math.abs(iA - iB) > 1) pushSite(c0[0] + STEP * 0.5 + (rng() - 0.5) * 14, c0[1] + (rng() - 0.5) * 24, 1.85);
        }
        if (wr + 1 < ROWS) {
          var iC = cellIdx[wc + ',' + wr], iD = cellIdx[wc + ',' + (wr + 1)];
          if (iC == null || iD == null || Math.abs(iC - iD) > 1) pushSite(c0[0] + (rng() - 0.5) * 24, c0[1] + STEP * 0.5 + (rng() - 0.5) * 14, 1.85);
        }
      }
    }
    // C. Outer perimeter rim sites (authentic edge/corner hazard cups)
    var rimOff = Math.floor(rng() * 44);
    for (var px = 72 + rimOff; px <= Wd - 72; px += 88) {
      pushSite(px, 72 + Math.floor(rng() * 12), 1.65);
      pushSite(px, Hd - 72 - Math.floor(rng() * 12), 1.65);
    }
    for (var py = 72 + rimOff; py <= Hd - 72; py += 88) {
      pushSite(72 + Math.floor(rng() * 12), py, 1.65);
      pushSite(Wd - 72 - Math.floor(rng() * 12), py, 1.65);
    }
    // D. Path-normal offset samples along the entire curve (guarantees complete coverage)
    var normalDists = [104, 114, 124];
    for (i = 25; i < P.length - 80; i += 24) {
      var pt = P[i], prevP = P[Math.max(0, i - 3)], nextP = P[Math.min(P.length - 1, i + 3)];
      var tx = nextP.x - prevP.x, ty = nextP.y - prevP.y, tl = Math.hypot(tx, ty) || 1;
      var nx = -ty / tl, ny = tx / tl;
      for (var nd = 0; nd < normalDists.length; nd++) {
        var dist = normalDists[nd];
        pushSite(pt.x + nx * dist, pt.y + ny * dist, 1.0);
        pushSite(pt.x - nx * dist, pt.y - ny * dist, 1.0);
      }
    }

    // Select 21 evenly distributed cups along the path
    var needCups = DP.cupValues.length - 1; // 21
    var chosen = [];
    var spanStart = 95, spanEnd = path.length - 280;
    var bucketStep = (spanEnd - spanStart) / needCups;

    // Order buckets in a slightly shuffled wave so early buckets don't starve late ones
    var bucketOrder = [];
    for (i = 0; i < needCups; i++) bucketOrder.push(i);
    for (i = bucketOrder.length - 1; i > 0; i--) {
      var sw = Math.floor(rng() * (i + 1)), tmpB = bucketOrder[i];
      bucketOrder[i] = bucketOrder[sw]; bucketOrder[sw] = tmpB;
    }

    function cupFits(cand, minCC, minGateGap) {
      if (Math.hypot(cand.x - finCup.x, cand.y - finCup.y) < minCC) return false;
      if (Math.abs(cand.gate - finGate) < 110) return false;
      for (var k = 0; k < chosen.length; k++) {
        if (Math.hypot(cand.x - chosen[k].x, cand.y - chosen[k].y) < minCC) return false;
        if (Math.abs(cand.gate - chosen[k].gate) < minGateGap) return false;
      }
      return true;
    }

    for (var bi = 0; bi < bucketOrder.length; bi++) {
      var bIdx = bucketOrder[bi];
      var targetG = spanStart + (bIdx + 0.5) * bucketStep;
      var bestSite = null, bestSc = -1e9;
      for (i = 0; i < pool.length; i++) {
        var cand = pool[i];
        var gd = Math.abs(cand.gate - targetG);
        if (gd > bucketStep * 1.15) continue;
        if (!cupFits(cand, minCCUse, 52)) continue;
        var sc = cand.bonus - (gd / bucketStep) * 1.8 - Math.abs(cand.minD - 110) * 0.03 + rng() * 0.55;
        if (sc > bestSc) { bestSc = sc; bestSite = cand; }
      }
      if (bestSite) chosen.push(bestSite);
    }
    // Fill any remaining slots across the whole pool if a tight bucket missed
    while (chosen.length < needCups) {
      var fillBest = null, fillSc = -1e9;
      for (i = 0; i < pool.length; i++) {
        var cnd = pool[i];
        if (!cupFits(cnd, minCCUse, 42)) continue;
        // Favor the largest gap between existing gates
        var nearG = Math.abs(cnd.gate - finGate);
        for (var k = 0; k < chosen.length; k++) {
          var gDiff = Math.abs(cnd.gate - chosen[k].gate);
          if (gDiff < nearG) nearG = gDiff;
        }
        var sc2 = Math.min(nearG, 400) * 0.01 + cnd.bonus - Math.abs(cnd.minD - 110) * 0.025 + rng() * 0.4;
        if (sc2 > fillSc) { fillSc = sc2; fillBest = cnd; }
      }
      if (!fillBest) return null;
      chosen.push(fillBest);
    }

    // Sort strictly by ascending gate so cup numbers match path progression 100% logically
    chosen.sort(function (a, b) { return a.gate - b.gate; });
    var cups = [];
    for (i = 0; i < needCups; i++) {
      cups.push({ n: DP.cupValues[i], x: chosen[i].x, y: chosen[i].y, _minS: chosen[i].minS, _gate: chosen[i].gate });
    }
    cups.push({ n: DP.finishN, x: finCup.x, y: finCup.y, _minS: path.length, _gate: finGate });

    // Verify strict gate monotonicity
    for (i = 1; i < cups.length; i++) {
      if (!(cups[i]._gate > cups[i - 1]._gate + 20)) return null;
    }

    /* 5. Place clear acrylic rails (cup-to-cup bridges + maze corridor dividers) */
    var rails = [chuteL, chuteR];
    var segTmp = { x: 0, y: 0, t: 0 };

    function closestPathPoint(x, y) {
      var bd = Infinity, bp = P[0];
      for (var k = 0; k < P.length; k += 2) {
        var d = Math.hypot(P[k].x - x, P[k].y - y);
        if (d < bd) { bd = d; bp = P[k]; }
      }
      return { pt: bp, d: bd };
    }
    var cupApproach = cups.map(function (c) {
      var cp = closestPathPoint(c.x, c.y);
      var gp = pathAtFrom(path, c._gate);
      return {
        cup: c,
        closePt: [cp.pt.x, cp.pt.y],
        gatePt: [gp.x, gp.y]
      };
    });

    function railValid(a, b, r, anchorA, anchorB) {
      var len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 72 || len > 310) return false;
      // Stay far enough from all 4 outer board walls so no marble gets trapped behind an interior rail
      var wallMin = 2 * R + r + DP.minRailWallClear;
      if (a[0] < wallMin || a[0] > Wd - wallMin || a[1] < wallMin || a[1] > Hd - wallMin) return false;
      if (b[0] < wallMin || b[0] > Wd - wallMin || b[1] < wallMin || b[1] > Hd - wallMin) return false;
      // Never intrude on START chute zone
      closestOnSeg(startX, 130, a, b, segTmp);
      if (Math.hypot(startX - segTmp.x, 130 - segTmp.y) < 150) return false;
      // Clear of the entire black path centerline (fast squared-distance scan)
      var pathMin = R + r + DP.minRailPathClear, pathMin2 = pathMin * pathMin;
      var minX = Math.min(a[0], b[0]) - pathMin, maxX = Math.max(a[0], b[0]) + pathMin;
      var minY = Math.min(a[1], b[1]) - pathMin, maxY = Math.max(a[1], b[1]) + pathMin;
      for (var k = 0; k < P.length; k += 2) {
        var px2 = P[k].x, py2 = P[k].y;
        if (px2 < minX || px2 > maxX || py2 < minY || py2 > maxY) continue;
        closestOnSeg(px2, py2, a, b, segTmp);
        var dxp = px2 - segTmp.x, dyp = py2 - segTmp.y;
        if (dxp * dxp + dyp * dyp < pathMin2) return false;
      }
      // Clear of cups (anchor cups allow tight authentic bridge fit; all other cups must allow an occupied marble + live marble!)
      var otherCupMin = BUMP + R + r + DP.minRailOtherCupClear;
      var anchorMin = RC + r + 8;
      for (k = 0; k < cups.length; k++) {
        var cu = cups[k];
        closestOnSeg(cu.x, cu.y, a, b, segTmp);
        var dc = Math.hypot(cu.x - segTmp.x, cu.y - segTmp.y);
        if (cu.n === DP.finishN) {
          if (dc < 140) return false;
        } else if (cu.n === anchorA || cu.n === anchorB) {
          if (dc < anchorMin) return false;
        } else {
          if (dc < otherCupMin) return false;
        }
      }
      // Never block any cup's entry corridor from the path!
      var entryMin = R + r + 14;
      for (k = 0; k < cupApproach.length; k++) {
        var ap = cupApproach[k], cu2 = ap.cup;
        if (cu2.n === DP.finishN) continue;
        // Check approach points 30% and 58% from path toward cup center
        var m1x = ap.closePt[0] + (cu2.x - ap.closePt[0]) * 0.30;
        var m1y = ap.closePt[1] + (cu2.y - ap.closePt[1]) * 0.30;
        var m2x = ap.closePt[0] + (cu2.x - ap.closePt[0]) * 0.58;
        var m2y = ap.closePt[1] + (cu2.y - ap.closePt[1]) * 0.58;
        closestOnSeg(m1x, m1y, a, b, segTmp);
        if (Math.hypot(m1x - segTmp.x, m1y - segTmp.y) < entryMin) return false;
        closestOnSeg(m2x, m2y, a, b, segTmp);
        if (Math.hypot(m2x - segTmp.x, m2y - segTmp.y) < entryMin) return false;
      }
      // Clear of existing rails (no pinch-V traps or rim wedges)
      for (k = 0; k < rails.length; k++) {
        var rl = rails[k];
        var shareAnchor = (anchorA && (anchorA === rl._a || anchorA === rl._b)) ||
                          (anchorB && (anchorB === rl._a || anchorB === rl._b));
        var dRR = segSegDist(a, b, rl.a, rl.b);
        if (shareAnchor) {
          // Two bridges meeting one cup must EITHER stay tightly angled (<= 94u tip gap, so any contact
          // sits outside the cup's 45u dimple rim) OR wide open (>= 2*R + rA + rB + 12, so a marble drops
          // cleanly into the cup). Reject the dangerous 94..(2R+rA+rB+12) rim-wedge band!
          var safeWide = 2 * R + r + rl.r + 12;
          if (dRR < 64 || (dRR > 94 && dRR < safeWide)) return false;
        } else {
          if (dRR < 2 * R + r + rl.r + DP.minRailRailClear) return false;
        }
      }
      return true;
    }

    // Score how well a rail separates two distant path stretches (blocking shortcuts!)
    function shortcutScore(a, b) {
      var mx = (a[0] + b[0]) * 0.5, my = (a[1] + b[1]) * 0.5;
      var dx = b[0] - a[0], dy = b[1] - a[1], dl = Math.hypot(dx, dy) || 1;
      var nx = -dy / dl, ny = dx / dl;
      var s1 = closestPathPoint(mx + nx * 105, my + ny * 105);
      var s2 = closestPathPoint(mx - nx * 105, my - ny * 105);
      if (s1.d > 140 || s2.d > 140) return 0.3;
      return Math.min(3.5, Math.abs(s1.pt.s - s2.pt.s) / 700);
    }

    var railCands = [];
    // Pool 1: Authentic Master-Maze cup-to-cup bridges
    for (i = 0; i < cups.length - 1; i++) {
      for (var j2 = i + 1; j2 < cups.length - 1; j2++) {
        var ca = cups[i], cb = cups[j2];
        var dAB = Math.hypot(cb.x - ca.x, cb.y - ca.y);
        if (dAB < 198 || dAB > 395) continue;
        var ux = (cb.x - ca.x) / dAB, uy = (cb.y - ca.y) / dAB;
        var trim = RC + 16; // 61u from center -> clean ~11u visual gap outside rim
        if (dAB - 2 * trim < 74) continue;
        var ra = [Math.round(ca.x + ux * trim), Math.round(ca.y + uy * trim)];
        var rb = [Math.round(cb.x - ux * trim), Math.round(cb.y - uy * trim)];
        railCands.push({
          id: ca.n + '-' + cb.n, a: ra, b: rb, r: 5, _a: ca.n, _b: cb.n,
          sc: 1.4 + shortcutScore(ra, rb) + rng() * 0.65,
          isBridge: true
        });
      }
    }
    // Pool 2: Maze wall dividers between non-consecutive adjacent grid cells
    for (var gr = 0; gr < ROWS; gr++) {
      for (var gc = 0; gc < COLS; gc++) {
        var idx1 = cellIdx[gc + ',' + gr];
        if (idx1 == null) continue;
        // Vertical wall between (gc, gr) and (gc + 1, gr)
        if (gc + 1 < COLS) {
          var idxR = cellIdx[(gc + 1) + ',' + gr];
          if (idxR != null && Math.abs(idx1 - idxR) >= 3) {
            var wx = MARGIN + gc * STEP + STEP * 0.5;
            var wy = MARGIN + gr * STEP;
            var va = [Math.round(wx), Math.round(wy - 68)], vb = [Math.round(wx), Math.round(wy + 68)];
            railCands.push({
              id: 'vw-' + gc + '-' + gr, a: va, b: vb, r: 5, _a: 0, _b: 0,
              sc: 0.9 + shortcutScore(va, vb) + rng() * 0.65,
              isBridge: false
            });
          }
        }
        // Horizontal wall between (gc, gr) and (gc, gr + 1)
        if (gr + 1 < ROWS) {
          var idxD = cellIdx[gc + ',' + (gr + 1)];
          if (idxD != null && Math.abs(idx1 - idxD) >= 3) {
            var hx = MARGIN + gc * STEP;
            var hy = MARGIN + gr * STEP + STEP * 0.5;
            var ha = [Math.round(hx - 68), Math.round(hy)], hb = [Math.round(hx + 68), Math.round(hy)];
            railCands.push({
              id: 'hw-' + gc + '-' + gr, a: ha, b: hb, r: 5, _a: 0, _b: 0,
              sc: 0.9 + shortcutScore(ha, hb) + rng() * 0.65,
              isBridge: false
            });
          }
        }
      }
    }

    railCands.sort(function (a, b) { return b.sc - a.sc; });
    var anchorCount = {}, featureBars = 0;
    for (i = 0; i < railCands.length && rails.length < 2 + DP.targetInteriorRails; i++) {
      var rc = railCands[i];
      if (rc._a && (anchorCount[rc._a] || 0) >= 2) continue;
      if (rc._b && (anchorCount[rc._b] || 0) >= 2) continue;
      // Promote 1–2 prominent central cup bridges to wider feature bars (r=9 or r=7) like Classic's '2-1 bar'
      var rRad = 5;
      if (rc.isBridge && featureBars === 0 && Math.hypot(rc.b[0] - rc.a[0], rc.b[1] - rc.a[1]) <= 170) rRad = 9;
      else if (rc.isBridge && featureBars === 1) rRad = 7;
      if (!railValid(rc.a, rc.b, rRad, rc._a, rc._b)) {
        if (rRad > 5 && railValid(rc.a, rc.b, 5, rc._a, rc._b)) rRad = 5;
        else continue;
      }
      if (rRad > 5) featureBars++;
      rails.push({ id: rc.id, a: rc.a, b: rc.b, r: rRad, _a: rc._a, _b: rc._b });
      if (rc._a) anchorCount[rc._a] = (anchorCount[rc._a] || 0) + 1;
      if (rc._b) anchorCount[rc._b] = (anchorCount[rc._b] || 0) + 1;
    }
    var minRails = relaxed ? 8 : (arche === 'labyrinth' ? 9 : 10);
    if (rails.length < minRails) return null; // ensure a rich maze with sculpted interior rails

    /* 6. Compute clean, non-overlapping printed number label offset [dx, dy] per cup */
    var placedLabels = [];
    var cupOrderForLabels = cups.slice().reverse(); // place Finish 30 first
    var angs = [
      Math.PI * 0.5, Math.PI * 0.42, Math.PI * 0.58,
      0, Math.PI, -Math.PI * 0.5,
      Math.PI * 0.25, Math.PI * 0.75, -Math.PI * 0.25, -Math.PI * 0.75,
      Math.PI * 0.14, Math.PI * 0.86, -Math.PI * 0.14, -Math.PI * 0.86
    ];
    for (i = 0; i < cupOrderForLabels.length; i++) {
      var cupL = cupOrderForLabels[i];
      var radBase = cupL.n === DP.finishN ? 88 : 78;
      var bestLbl = [0, radBase], bestLSc = -1e9;
      for (var ai = 0; ai < angs.length; ai++) {
        var ang = angs[ai];
        var dx = Math.round(Math.cos(ang) * radBase), dy = Math.round(Math.sin(ang) * radBase);
        var lx = cupL.x + dx, ly = cupL.y + dy;
        if (lx < 34 || lx > Wd - 34 || ly < 36 || ly > Hd - 34) continue;
        // Clear of START text
        if (ly < 65 && Math.abs(lx - startX) < 75) continue;
        var lSc = (ai === 0 ? 18 : ai <= 2 ? 12 : ai <= 5 ? 6 : 0);
        // Min distance to path
        var dPath = Infinity;
        for (var pk = 0; pk < P.length; pk += 3) {
          var dp2 = Math.hypot(P[pk].x - lx, P[pk].y - ly);
          if (dp2 < dPath) dPath = dp2;
        }
        lSc += Math.min(dPath, 46) * 2.2 - (dPath < 26 ? 90 : 0);
        // Min distance to rails
        var dRail = Infinity;
        for (var rk = 0; rk < rails.length; rk++) {
          closestOnSeg(lx, ly, rails[rk].a, rails[rk].b, segTmp);
          var dr2 = Math.hypot(lx - segTmp.x, ly - segTmp.y) - rails[rk].r;
          if (dr2 < dRail) dRail = dr2;
        }
        lSc += Math.min(dRail, 42) * 2.4 - (dRail < 24 ? 110 : 0);
        // Min distance to other cups
        var dCup = Infinity;
        for (var ck = 0; ck < cups.length; ck++) {
          if (cups[ck] === cupL) continue;
          var dc2 = Math.hypot(cups[ck].x - lx, cups[ck].y - ly) - (cups[ck].n === DP.finishN ? 58 : RC);
          if (dc2 < dCup) dCup = dc2;
        }
        lSc += Math.min(dCup, 46) * 2.4 - (dCup < 26 ? 120 : 0);
        // Min distance to already-placed labels
        for (var lk = 0; lk < placedLabels.length; lk++) {
          var dl2 = Math.hypot(placedLabels[lk][0] - lx, placedLabels[lk][1] - ly);
          if (dl2 < 46) lSc -= (46 - dl2) * 4;
        }
        if (lSc > bestLSc) { bestLSc = lSc; bestLbl = [dx, dy]; }
      }
      cupL.label = bestLbl;
      placedLabels.push([cupL.x + bestLbl[0], cupL.y + bestLbl[1]]);
    }

    // Strip internal scratch properties for clean public layout object
    var cleanCups = cups.map(function (c) { return { n: c.n, x: c.x, y: c.y, label: c.label }; });
    var cleanRails = rails.map(function (rl) { return { id: rl.id, a: rl.a, b: rl.b, r: rl.r }; });
    var cleanPath = ctrl.map(function (p) { return [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]; });

    return {
      archetype: arche,
      layout: {
        board: { w: Wd, h: Hd },
        marble: { r: R, count: LAYOUT.marble.count },
        cup: { r: RC },
        cups: cleanCups,
        finish: { n: DP.finishN, ring_r: LAYOUT.finish.ring_r },
        start: { x: startX, y: LAYOUT.start.y },
        rails: cleanRails,
        path: cleanPath,
        awards: DAILY_AWARDS.slice(1).map(function (a) {
          var o = { min: a.min, max: a.max, name: a.name };
          if (a.tier === 5) o.note = a.quip;
          return o;
        })
      }
    };
  }

  /* Shuffled 5-day archetype cycle: every 5-day window plays all 5 styles with zero back-to-back repeats */
  function archetypeForDate(key) {
    var p = key.split('-');
    var epochDay = Math.floor(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000);
    var block = Math.floor(epochDay / 5);
    var slot = ((epochDay % 5) + 5) % 5;
    function permOf(b) {
      var arr = [0, 1, 2, 3, 4], r = mulberry32(hashStr('MM-ARCHE-V2:' + b));
      for (var i = arr.length - 1; i > 0; i--) {
        var j = Math.floor(r() * (i + 1)), t = arr[i]; arr[i] = arr[j]; arr[j] = t;
      }
      return arr;
    }
    var cur = permOf(block);
    var prev = permOf(block - 1);
    if (cur[0] === prev[4]) { var t = cur[0]; cur[0] = cur[1]; cur[1] = t; }
    return cur[slot];
  }

  function dailyLayout(dateKey) {
    var key = parseDateKey(dateKey) || todayKey();
    var baseSeed = hashStr('MM-DAILY-V' + DAILY_PARAMS.version + ':' + key);
    var targetArche = archetypeForDate(key);
    // Try the scheduled archetype first (up to 48 attempts) so weekly variety stays crisp and balanced
    for (var attempt = 0; attempt < 48; attempt++) {
      var rng = mulberry32((baseSeed ^ Math.imul(attempt + 1, 0x9e3779b1)) >>> 0);
      var res = generateDailyCandidate(rng, targetArche, false);
      if (res) {
        res.layout.dateKey = key;
        res.layout.archetype = res.archetype;
        return res.layout;
      }
    }
    // Second pass: rotate archetypes strictly
    for (var a2 = 0; a2 < 64; a2++) {
      var rng2 = mulberry32((baseSeed ^ Math.imul(a2 + 49, 0x9e3779b1)) >>> 0);
      var res2 = generateDailyCandidate(rng2, targetArche + 1 + a2, false);
      if (res2) {
        res2.layout.dateKey = key;
        res2.layout.archetype = res2.archetype;
        return res2.layout;
      }
    }
    // Third pass: slightly relaxed thresholds, uniquely seeded per date (never returns Classic as Daily)
    var fbSeed = hashStr('MM-DAILY-FB2:' + key);
    for (var f = 0; f < 96; f++) {
      var fbRng = mulberry32((fbSeed ^ Math.imul(f + 1, 0x85ebca6b)) >>> 0);
      var fb = generateDailyCandidate(fbRng, (targetArche + f) % ARCHETYPES.length, true);
      if (fb) {
        fb.layout.dateKey = key;
        fb.layout.archetype = fb.archetype;
        return fb.layout;
      }
    }
    return LAYOUT;
  }

  var dailyCache = {};
  function getDailyBoard(dateKey) {
    var key = parseDateKey(dateKey) || todayKey();
    if (!dailyCache[key]) {
      var lay = dailyLayout(key);
      dailyCache[key] = buildBoard(lay, {
        id: 'daily:' + key,
        kind: 'daily',
        dateKey: key,
        label: 'Daily · ' + formatDateKey(key),
        archetype: lay.archetype || null,
        awards: DAILY_AWARDS
      });
    }
    return dailyCache[key];
  }

  /* ------------------------------------------------------------------ one game of five marbles */
  function createGame(board) {
    var B = board || CLASSIC_BOARD;
    var BLay = B.layout, BPath = B.path, BGates = B.gates, BCupByN = B.cupByN;
    var BW = BLay.board.w, BHH = BLay.board.h;
    var tmp = { x: 0, y: 0, t: 0 };
    var g = {
      board: B,
      marbleIndex: -1,                 // 0..4 = the marble in play (or last played); -1 before the first
      results: [],                     // { cup, points, onPath }
      total: 0,
      occupied: {},                    // cup number -> true
      progress: 0,                     // furthest arc length lit along the path for the current marble
      onPath: true,                    // is the current marble inside the path corridor right now
      done: false,
      time: 0,
      tilt: { x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0 },   // normalised: 1 = maxTiltDeg
      marble: { state: 'none', x: BLay.start.x, y: PHYS.spawnFromY, vx: 0, vy: 0, z: 0, cup: 0, contact: 0, slide: 0, age: 0, dwell: 0, pinchDwell: 0, over: 0, lipCup: 0, lipSpeed: 0 },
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

    g.canLaunch = function () { return !g.done && (mb.state === 'none' || mb.state === 'captured') && g.results.length < BLay.marble.count; };

    /* Roll the next marble in from the top lip, between the chute rails. */
    g.launch = function () {
      if (!g.canLaunch()) return false;
      g.marbleIndex = g.results.length;
      mb.state = 'spawning'; mb.x = BLay.start.x; mb.y = PHYS.spawnFromY; mb.vx = 0; mb.vy = PHYS.spawnSpeed;
      mb.z = 0; mb.cup = 0; mb.contact = 0; mb.slide = 0; mb.age = 0; mb.dwell = 0; mb.pinchDwell = 0; mb.over = 0; mb.lipCup = 0; pn = 0;
      g.progress = 0; g.onPath = true;
      emit({ type: 'spawn', index: g.marbleIndex });
      return true;
    };

    /* test hook: put the live marble somewhere with a velocity */
    g.place = function (x, y, vx, vy) {
      if (!isFinite(+x) || !isFinite(+y)) return false;
      if (mb.state === 'settling') finishSettle();
      if (mb.state === 'none' || mb.state === 'captured') { if (!g.launch()) return false; }
      mb.state = 'rolling'; mb.cup = 0; mb.z = 0; mb.dwell = 0; mb.pinchDwell = 0; mb.over = 0; mb.lipCup = 0; pn = 0;
      mb.x = Math.max(R, Math.min(BW - R, +x)); mb.y = Math.max(R, Math.min(BHH - R, +y));
      mb.vx = isFinite(+vx) ? +vx : 0; mb.vy = isFinite(+vy) ? +vy : 0; clampSpeed();
      collide();
      return true;
    };

    /* test hook: force the live marble into cup n (on the path unless offPath) */
    g.dropInto = function (n, offPath) {
      var c = BCupByN[n];
      if (!c || g.occupied[n] || g.done) return false;
      if (mb.state === 'settling') finishSettle();
      if (g.done || g.results.length >= BLay.marble.count) return false;
      if (mb.state === 'none' || mb.state === 'captured') { if (!g.launch()) return false; }
      mb.state = 'rolling'; mb.x = c.x; mb.y = c.y; mb.vx = mb.vy = 0;
      if (!offPath) g.progress = Math.max(g.progress, Math.min(BPath.length, BGates[n]));
      capture(c, !!offPath);
      return true;
    };

    function clampSpeed() {
      var sp = Math.hypot(mb.vx, mb.vy);
      if (sp > PHYS.vMax) { mb.vx *= PHYS.vMax / sp; mb.vy *= PHYS.vMax / sp; }
    }

    function capture(c, forceOff) {
      var onPath = !forceOff && g.progress >= BGates[c.n] - PHYS.gateSlack;
      var points = onPath ? c.n : 0;
      if (onPath && c.n === BLay.finish.n) g.progress = BPath.length;   // the whole line lights into the ring
      g.onPath = onPath;                                               // the verdict stands through the drop
      mb.state = 'settling'; mb.cup = c.n;
      g.occupied[c.n] = true;
      g.results.push({ cup: c.n, points: points, onPath: onPath });
      g.total += points;
      emit({ type: 'capture', cup: c.n, points: points, onPath: onPath, index: g.marbleIndex, speed: Math.hypot(mb.vx, mb.vy) });
    }

    /* the caught marble comes to rest in its cup; the fifth one ends the game */
    function finishSettle() {
      var c = BCupByN[mb.cup];
      mb.x = c.x; mb.y = c.y; mb.vx = mb.vy = 0; mb.z = -PHYS.cupDepth; mb.state = 'captured';
      rebuildBumps();
      emit({ type: 'settled', cup: c.n, index: g.marbleIndex });
      if (g.results.length >= BLay.marble.count && !g.done) { g.done = true; emit({ type: 'gameover', total: g.total }); }
    }

    /* Two separate questions each step:
       1. the frontier (scoring): how far along the line has the light been carried? It only moves
          forward, contiguously, while the marble is inside the corridor around the next stretch;
       2. the lamp (g.onPath): is the marble somewhere legitimate right now, i.e. near any stretch
          that is already lit (or about to be), or heading into a cup whose rim is lit? */
    function updateProgress() {
      var P = BPath.pts, c2 = PHYS.corridor * PHYS.corridor, i, dx, dy;
      var iNow = Math.floor(g.progress / BPath.step);
      var i1 = Math.min(P.length - 1, Math.floor((g.progress + PHYS.maxAdvance) / BPath.step));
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
        for (i = 0; i < BLay.cups.length; i++) {
          var c = BLay.cups[i];
          if (g.occupied[c.n] || g.progress < BGates[c.n] - PHYS.gateSlack) continue;
          // Keep the path lamp on through the narrow approach to a lit cup.
          var nearestY = c.topEntryY == null ? c.y : Math.max(c.topEntryY, Math.min(c.y, mb.y));
          dx = c.x - mb.x; dy = nearestY - mb.y;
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
        else if (mb.x > BW - R) { mb.x = BW - R; contactResponse(-1, 0, PHYS.eWall, 'wall'); moved = true; }
        if (mb.y > BHH - R) { mb.y = BHH - R; contactResponse(0, -1, PHYS.eWall, 'wall'); moved = true; }
        else if (mb.y < R && mb.state !== 'spawning') { mb.y = R; contactResponse(0, 1, PHYS.eWall, 'wall'); moved = true; }
        // acrylic rails: capsules
        for (i = 0; i < BLay.rails.length; i++) {
          var rl = BLay.rails[i];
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
      if (mb.x < R) mb.x = R; else if (mb.x > BW - R) mb.x = BW - R;
      if (mb.y > BHH - R) mb.y = BHH - R; else if (mb.y < R && mb.state !== 'spawning') mb.y = R;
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
      if (mb.x < R + eps) line(1, 0); else if (mb.x > BW - R - eps) line(-1, 0);
      if (mb.y > BHH - R - eps) line(0, -1); else if (mb.y < R + eps && mb.state !== 'spawning') line(0, 1);
      for (i = 0; i < BLay.rails.length && found < 2; i++) {
        rl = BLay.rails[i]; closestOnSeg(mb.x, mb.y, rl.a, rl.b, tmp);
        d = Math.hypot(mb.x - tmp.x, mb.y - tmp.y);
        if (d < R + rl.r + eps) { k = K[found++]; k.t = 0; k.x = tmp.x; k.y = tmp.y; k.r = R + rl.r; }
      }
      for (i = 0; i < bumps.length && found < 2; i++) {
        b = bumps[i]; d = Math.hypot(mb.x - b.x, mb.y - b.y);
        if (d < BUMP + eps) { k = K[found++]; k.t = 0; k.x = b.x; k.y = b.y; k.r = BUMP; }
      }
      if (found < 2) return;
      var A = K[0], B2 = K[1], px, py, n1x, n1y, n2x, n2y;
      if (A.t === 1 && B2.t === 1) {                           // a corner of the tray
        px = A.x > 0 ? R : A.x < 0 ? BW - R : (B2.x > 0 ? R : BW - R);
        py = A.y > 0 ? R : A.y < 0 ? BHH - R : (B2.y > 0 ? R : BHH - R);
        n1x = A.x; n1y = A.y; n2x = B2.x; n2y = B2.y;
      } else if (A.t === 1 || B2.t === 1) {                    // a wall and a round obstacle
        var Ln = A.t === 1 ? A : B2, C = A.t === 1 ? B2 : A, off, q;
        if (Ln.x !== 0) { px = Ln.x > 0 ? R : BW - R; off = px - C.x; q = C.r * C.r - off * off; if (q <= 0) return; q = Math.sqrt(q); py = Math.abs(C.y + q - mb.y) < Math.abs(C.y - q - mb.y) ? C.y + q : C.y - q; }
        else { py = Ln.y > 0 ? R : BHH - R; off = py - C.y; q = C.r * C.r - off * off; if (q <= 0) return; q = Math.sqrt(q); px = Math.abs(C.x + q - mb.x) < Math.abs(C.x - q - mb.x) ? C.x + q : C.x - q; }
        n1x = Ln.x; n1y = Ln.y; n2x = (px - C.x) / C.r; n2y = (py - C.y) / C.r;
      } else {                                                // two round obstacles
        var dx = B2.x - A.x, dy = B2.y - A.y, D = Math.hypot(dx, dy);
        if (D < 1e-6 || D >= A.r + B2.r) return;
        var a = (D * D + A.r * A.r - B2.r * B2.r) / (2 * D), h2 = A.r * A.r - a * a;
        if (h2 <= 0) return;
        var hh = Math.sqrt(h2), mx = A.x + dx / D * a, my = A.y + dy / D * a;
        var p1x = mx - dy / D * hh, p1y = my + dx / D * hh, p2x = mx + dy / D * hh, p2y = my - dx / D * hh;
        var d1 = (p1x - mb.x) * (p1x - mb.x) + (p1y - mb.y) * (p1y - mb.y), d2 = (p2x - mb.x) * (p2x - mb.x) + (p2y - mb.y) * (p2y - mb.y);
        px = d1 < d2 ? p1x : p2x; py = d1 < d2 ? p1y : p2y;
        n1x = (px - A.x) / A.r; n1y = (py - A.y) / A.r; n2x = (px - B2.x) / B2.r; n2y = (py - B2.y) / B2.r;
      }
      if ((px - mb.x) * (px - mb.x) + (py - mb.y) * (py - mb.y) > 1) return;   // not actually in the pinch
      if (px < R - 1e-9 || px > BW - R + 1e-9 || py < R - 1e-9 || py > BHH - R + 1e-9) return;
      mb.x = px; mb.y = py;
      cnx[0] = n1x; cny[0] = n1y; cnx[1] = n2x; cny[1] = n2y; cnN = 2;
      // at pinch speeds (no real bounce) solve both surfaces together from the velocity it came in with
      if (pvx * pvx + pvy * pvy < 4 * PHYS.vRest * PHYS.vRest) { intoCone(pvx, pvy, n1x, n1y, n2x, n2y); mb.vx = cone.x; mb.vy = cone.y; }
      else { intoCone(mb.vx, mb.vy, n1x, n1y, n2x, n2y); mb.vx = cone.x; mb.vy = cone.y; }
    }

    function rebuildBumps() {
      bumps.length = 0;
      for (var i = 0; i < BLay.cups.length; i++) {
        var c = BLay.cups[i];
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
        c = BCupByN[mb.cup]; dx = c.x - mb.x; dy = c.y - mb.y; d = Math.hypot(dx, dy);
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
      for (i = 0; i < BLay.cups.length; i++) {
        c = BLay.cups[i];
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
        // Daily safety net: if a marble is pinned by >=2 contacts at ~0 speed inside a free cup's rim, capture it cleanly
        if (B.kind !== 'classic' && mb.state === 'rolling' && d < RC && pn >= 2 && (mb.vx * mb.vx + mb.vy * mb.vy) < 400) {
          mb.pinchDwell += h;
          if (mb.pinchDwell >= 0.45) capture(inCup);
        } else mb.pinchDwell = 0;
      } else { mb.z = 0; mb.dwell = 0; mb.pinchDwell = 0; mb.over = 0; mb.lipCup = 0; }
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
    var B = (game && game.board) || CLASSIC_BOARD;
    var BPath = B.path, BGates = B.gates, BCupByN = B.cupByN;
    var o = opts || {}, mb = game.marble, out = { x: 0, y: 0 };
    if (mb.state !== 'rolling') return out;
    var cup = BCupByN[target], gate = cup ? BGates[target] : Infinity;
    var speed = o.speed || 300, look = o.look || 78, kp = o.kp || 6.5;
    // where on the lit stretch is the marble?
    var P = BPath.pts, i0 = Math.max(0, Math.floor((game.progress - 260) / BPath.step)), i1 = Math.min(P.length - 1, Math.ceil((game.progress + 30) / BPath.step));
    var bi = i0, bd = Infinity;
    for (var i = i0; i <= i1; i++) { var dx = P[i].x - mb.x, dy = P[i].y - mb.y, dd = dx * dx + dy * dy; if (dd < bd) { bd = dd; bi = i; } }
    var sNow = P[bi].s, tx, ty, vdes = speed;
    var toCup = cup ? Math.hypot(cup.x - mb.x, cup.y - mb.y) : Infinity;
    var lit = cup && game.progress >= gate - PHYS.gateSlack + 6;
    var commit = lit && (sNow >= Math.min(BPath.length - 4, gate + (o.past == null ? 60 : o.past)) || toCup < 120) && toCup < (o.reach || 215);
    if (commit) { tx = cup.x; ty = cup.y; vdes = Math.min(speed, 90 + toCup * 1.5); }
    else {
      var q = B.pathAt(Math.min(BPath.length, sNow + look)); tx = q.x; ty = q.y;
      // slow for bends: compare headings a little further on
      var q2 = B.pathAt(Math.min(BPath.length, sNow + look + 90)), q0 = B.pathAt(sNow);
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
    DAILY_AWARDS: DAILY_AWARDS, DAILY_PARAMS: DAILY_PARAMS, CLASSIC_BOARD: CLASSIC_BOARD,
    BEST_POSSIBLE: BEST_POSSIBLE, BUMP_DIST: BUMP, A_TILT: A_TILT, A_RR: A_RR, MAX_TILT: MAX_TILT, SPAWN_Y: SPAWN_Y,
    awardFor: awardFor, pathAt: pathAt, cupZ: cupZ, cupSlope: cupSlope, closestOnSeg: closestOnSeg, segSegDist: segSegDist,
    cupByN: function (n) { return CUP_BY_N[n]; },
    buildBoard: buildBoard, todayKey: todayKey, parseDateKey: parseDateKey, formatDateKey: formatDateKey,
    dailyLayout: dailyLayout, getDailyBoard: getDailyBoard,
    createGame: createGame, autopilot: autopilot
  };
});
