/* Master Maze — render.js
   Draws the tray, board, lid and marbles into a stage element. Everything geometric comes from
   MMEngine.LAYOUT / MMEngine.PATH (the same objects the physics uses). The tray is a real CSS-3D
   object: solid matte-black sidewalls, board, dynamic rail shadows, marbles and stepped acrylic lid
   stacked at real depths. Shaded marble sprites are cached per quantised reflection angle and idle
   frames skip all drawing. No WebGL needed. */
(function () {
  'use strict';
  var E = window.MMEngine, PHYS = E.PHYS;
  var VIS_TILT = 12;            // degrees of visible tilt at full stick (physical max is PHYS.maxTiltDeg)
  var TAU = Math.PI * 2;

  /* Where each printed number sits relative to its cup (checked against a rectified photo of the real board).
     Sized at 30 u (Outfit 500), positioned clear of rails, cup rims and lit rings. */
  var LABELS = {
    1: [2, 78], 2: [4, 80], 3: [-4, 78], 4: [-4, 76], 5: [0, 82],
    6: [64, 48], 7: [65, 52], 8: [6, 80], 9: [22, 74], 10: [-4, 76],
    11: [-2, 76], 12: [-4, 80], 13: [0, 88], 14: [-70, 44], 17: [62, 52],
    20: [-4, 78], 25: [78, 46]
  };

  var POSES = {
    play: { rx: 0, rz: 0, s: 1, x: 0, y: 0 },
    hero: { rx: 46, rz: -13, s: 0.81, x: 0, y: -0.03 },
    mini: { rx: 30, rz: 0, s: 0.92, x: 0, y: 0 }
  };

  function el(tag, cls, parent) { var e = document.createElement(tag); if (cls) e.className = cls; if (parent) parent.appendChild(e); return e; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function easeOut(t) { return 1 - Math.pow(1 - t, 3); }
  function sm(t) { return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t); }

  function create(stage) {
    stage.innerHTML = '';
    var rig = el('div', 'mm-rig', stage);
    el('div', 'mm-bounce', rig);
    var shadow = el('div', 'mm-shadow', rig);
    var tray = el('div', 'mm-tray', rig);
    el('div', 'mm-base', tray);
    el('div', 'mm-mid', tray);
    el('div', 'mm-side mm-side-t', tray);
    el('div', 'mm-side mm-side-b', tray);
    el('div', 'mm-side mm-side-l', tray);
    el('div', 'mm-side mm-side-r', tray);
    el('div', 'mm-frame', tray);

    var well = el('div', 'mm-well', tray);
    var cvBoard = el('canvas', 'mm-cv mm-cv-board', well);
    var boardFx = el('div', 'mm-board-fx', well);
    var cvRailSh = el('canvas', 'mm-cv mm-cv-rsh', boardFx);
    var sheen = el('div', 'mm-sheen', boardFx); var sheenIn = el('i', '', sheen);
    var eshT = el('div', 'mm-esh mm-esh-t', boardFx);
    var eshB = el('div', 'mm-esh mm-esh-b', boardFx);
    var eshL = el('div', 'mm-esh mm-esh-l', boardFx);
    var eshR = el('div', 'mm-esh mm-esh-r', boardFx);

    var cvOcc = el('canvas', 'mm-cv mm-cv-occ', well);
    var cvGlow = el('canvas', 'mm-cv mm-cv-glow', well);
    var cvFx = el('canvas', 'mm-cv mm-cv-fx', well);
    var cvLid = el('canvas', 'mm-cv mm-cv-lid', well);
    var glare = el('div', 'mm-glare', well); var glareIn = el('i', '', glare);
    var chuteEl = el('div', 'mm-chute', well);
    var cvPop = el('canvas', 'mm-cv mm-cv-pop', well);

    var lidEdge = el('div', 'mm-lidedge', tray);
    el('i', 'mm-lid-in', lidEdge);
    el('i', 'mm-notch mm-n-l', lidEdge);
    el('i', 'mm-notch mm-n-r', lidEdge);
    el('i', 'mm-notch mm-n-bl', lidEdge);
    el('i', 'mm-notch mm-n-br', lidEdge);
    el('i', 'mm-notch mm-n-bc', lidEdge);

    [cvBoard, cvRailSh, cvOcc, cvGlow, cvFx, cvLid, cvPop].forEach(function (c) { c.setAttribute('aria-hidden', 'true'); });

    var ctxB = cvBoard.getContext('2d');
    var ctxRS = cvRailSh.getContext('2d');
    var ctxO = cvOcc.getContext('2d');
    var ctxG = cvGlow.getContext('2d');
    var ctxF = cvFx.getContext('2d');
    var ctxL = cvLid.getContext('2d');
    var ctxP = cvPop.getContext('2d');
    var litFull = document.createElement('canvas'), ctxLit = litFull.getContext('2d');

    var B = E.CLASSIC_BOARD, L = B.layout, R = L.marble.r, RC = L.cup.r;
    var px = 0, k = 1;                               // canvas pixels, pixels per board unit
    var pose = { rx: 0, rz: 0, s: 1, x: 0, y: 0 }, poseTo = POSES.play, poseName = 'play';
    var fxList = [];                                 // ring pulses, score pops, sparks, rail glints, gate flashes
    var hadPop = false;
    var lastProgress = -1, lastLitKey = '', prevLitKey = '', glowDirty = true, fadeHold = null;
    var lastOccKey = '', occDirty = true;
    var dimBlend = 0, pathBoost = 0;

    // Marble sphere normals + two cached shaded sprites (shared captured sprite + live marble sprite)
    var sph = null;
    var capSp = document.createElement('canvas'), capCtx = capSp.getContext('2d'), capImg = null;
    var capA = 999, capB = 999, capDirty = true;
    var liveSp = document.createElement('canvas'), liveCtx = liveSp.getContext('2d'), liveImg = null;
    var liveA = 999, liveB = 999, liveOx = 999, liveOy = 999, liveDep = -1, liveDirty = true;

    // Seating animation state (driven from settling transition + marble.z)
    var seat = { active: false, cup: 0, t: 0, dur: 0.165 };
    var prevMbState = 'none', prevMbCup = 0;

    var grain = null, visTx = 0, visTy = 0;
    var reduced = false;
    var dirty = true;                                // forces next draw() to repaint
    var lastFrameSig = '';
    var lastXformKey = '';
    var lastGlowOp = '';
    var segTmp = { x: 0, y: 0, t: 0 };

    function getTargetPose(name) {
      if (name === 'hero' && window.innerHeight > window.innerWidth) {
        // Bigger hero on portrait viewports; x offset compensates rotateZ+perspective shift so
        // the tilted tray and shadow stay strictly inside the stage's horizontal extent even at 320px.
        var narrow = window.innerWidth <= 350;
        return { rx: 38, rz: -9, s: narrow ? 0.84 : 0.86, x: -0.045, y: 0.012 };
      }
      return POSES[name] || POSES.play;
    }

    function chuteSpan() {
      var xL = L.start.x - 56, xR = L.start.x + 56;
      for (var i = 0; i < L.rails.length; i++) {
        if (L.rails[i].id === 'chuteL') xL = L.rails[i].a[0];
        else if (L.rails[i].id === 'chuteR') xR = L.rails[i].a[0];
      }
      return { xL: xL, xR: xR };
    }
    function syncChute() {
      var sp = chuteSpan(), bw = L.board.w;
      chuteEl.style.left = (sp.xL / bw * 100).toFixed(3) + '%';
      chuteEl.style.width = ((sp.xR - sp.xL) / bw * 100).toFixed(3) + '%';
    }
    syncChute();

    /* ------------------------------------------------------------ sizing */
    function resize() {
      var cssW = well.clientWidth;
      if (!cssW) return;
      // Set explicit pixel perspective on rig so Safari/WebKit (which can ignore calc(var(--S)*...)) gets full 3D perspective
      var stageW = stage.clientWidth || (cssW / 0.908);
      rig.style.perspective = Math.round(stageW * 2.7) + 'px';
      var newTarget = getTargetPose(poseName);
      if (newTarget.rx !== poseTo.rx || newTarget.rz !== poseTo.rz || newTarget.s !== poseTo.s || newTarget.x !== poseTo.x || newTarget.y !== poseTo.y) {
        poseTo = newTarget;
        dirty = true;
      }
      var dpr = Math.min(2, window.devicePixelRatio || 1);
      // Keep canvas below minification threshold under 3D foreshortening so Chrome does not rope-alias rails
      var fit;
      if (poseName === 'hero') {
        fit = poseTo.s * 0.90;
      } else if (poseTo.rx > 1) {
        fit = poseTo.s * 0.80;
      } else {
        fit = poseTo.s;
      }
      var want = Math.max(240, Math.min(1500, Math.round(cssW * dpr * fit)));
      if (want === px) return;
      px = want; k = px / L.board.w;
      [cvBoard, cvRailSh, cvOcc, cvGlow, cvFx, cvLid, cvPop, litFull].forEach(function (c) { c.width = px; c.height = px; });
      hadPop = false;
      syncChute();
      buildSphere();
      drawBoard(); drawRailShadows(); drawLid(); drawLitFull();
      occDirty = true; lastOccKey = '';
      glowDirty = true; lastProgress = -1; dirty = true;
    }

    /* ------------------------------------------------------------ helpers */
    function unit(ctx) { ctx.setTransform(k, 0, 0, k, 0, 0); }
    function tracePath(ctx, sMax, sMin) {
      var P = B.path.pts, step = B.path.step;
      var i0 = sMin ? Math.min(P.length - 1, Math.ceil(sMin / step)) : 0;
      var n = sMax == null ? P.length - 1 : Math.min(P.length - 1, Math.floor(sMax / step));
      ctx.beginPath();
      if (sMin && sMin > 0) {
        var p0 = B.pathAt(sMin);
        ctx.moveTo(p0.x, p0.y);
        for (var j = i0; j <= n; j++) ctx.lineTo(P[j].x, P[j].y);
      } else {
        ctx.moveTo(P[0].x, P[0].y);
        for (var i = 1; i <= n; i++) ctx.lineTo(P[i].x, P[i].y);
      }
      if (sMax != null && n < P.length - 1) { var q = B.pathAt(sMax); ctx.lineTo(q.x, q.y); }
    }
    function capsule(ctx, rl, w, style, ox, oy) {
      ctx.beginPath(); ctx.moveTo(rl.a[0] + (ox || 0), rl.a[1] + (oy || 0)); ctx.lineTo(rl.b[0] + (ox || 0), rl.b[1] + (oy || 0));
      ctx.lineWidth = w; ctx.strokeStyle = style; ctx.lineCap = 'round'; ctx.stroke();
    }
    function makeGrain() {
      var c = document.createElement('canvas'); c.width = c.height = 160;
      var x = c.getContext('2d'), d = x.createImageData(160, 160), s = 1234567;
      for (var i = 0; i < d.data.length; i += 4) {
        s = (s * 1664525 + 1013904223) >>> 0;
        var v = (s >>> 24) / 255;
        d.data[i] = d.data[i + 1] = d.data[i + 2] = v > 0.5 ? 255 : 0;
        d.data[i + 3] = Math.abs(v - 0.5) * 20;
      }
      x.putImageData(d, 0, 0);
      return c;
    }

    /* ------------------------------------------------------------ the printed board (static) */
    function drawBoard() {
      var c = ctxB, i, g;
      var BW = L.board.w, BH = L.board.h, uScale = clamp(BW / 1000, 1, 1.24);
      c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, px, px); unit(c);
      // playfield: burnt orange, slightly warmer/brighter toward the upper-left light
      g = c.createRadialGradient(BW * 0.36, BH * 0.27, BW * 0.05, BW * 0.5, BH * 0.5, BW * 0.88);
      g.addColorStop(0, '#EF732A'); g.addColorStop(0.45, '#E2651E'); g.addColorStop(1, '#CC4D14');
      c.fillStyle = g; c.fillRect(0, 0, BW, BH);
      if (!grain) grain = makeGrain();
      c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 0.45; c.fillStyle = c.createPattern(grain, 'repeat'); c.fillRect(0, 0, px, px); c.restore();
      // subtle base edge AO (stronger tilt-dependent recess shadows live in .mm-esh-*)
      var edge = 28 * uScale, sides = [[0, 0, 0, edge], [0, BH, 0, BH - edge], [0, 0, edge, 0], [BW, 0, BW - edge, 0]];
      for (i = 0; i < 4; i++) {
        g = c.createLinearGradient(i < 2 ? 0 : sides[i][0], i < 2 ? sides[i][1] : 0, i < 2 ? 0 : sides[i][2], i < 2 ? sides[i][3] : 0);
        g.addColorStop(0, 'rgba(36,7,0,.22)'); g.addColorStop(1, 'rgba(36,7,0,0)');
        c.fillStyle = g; c.fillRect(0, 0, BW, BH);
      }
      // soft shadow under the top chute entry port
      var cs = chuteSpan();
      g = c.createLinearGradient(0, 0, 0, 22);
      g.addColorStop(0, 'rgba(18,4,0,.44)'); g.addColorStop(1, 'rgba(18,4,0,0)');
      c.fillStyle = g; c.fillRect(cs.xL + 4, 0, cs.xR - cs.xL - 8, 22);

      // the hand-drawn black path
      c.lineJoin = 'round'; c.lineCap = 'round';
      tracePath(c); c.lineWidth = 11.8 * uScale; c.strokeStyle = '#0d0a08'; c.stroke();
      // finish cup: the thick black ring at the end of the line
      var fin = B.cupByN[L.finish.n];
      c.beginPath(); c.arc(fin.x, fin.y, L.finish.ring_r + 2.5, 0, TAU); c.fillStyle = '#0d0a08'; c.fill();

      // START — tucked between the chute rails, close to the top lip
      c.fillStyle = '#17100b'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = '600 ' + (16.5 * uScale).toFixed(1) + 'px Outfit, Helvetica, Arial, sans-serif';
      var word = 'START', sp = 16.5 * uScale;
      for (i = 0; i < word.length; i++) c.fillText(word[i], L.start.x + (i - 2) * sp, 19 * uScale);

      // smoky acrylic cups and their printed numbers
      for (i = 0; i < L.cups.length; i++) drawCup(c, L.cups[i]);
      c.font = '500 ' + Math.round(30 * uScale) + 'px Outfit, Helvetica, Arial, sans-serif'; c.fillStyle = '#17100b';
      for (i = 0; i < L.cups.length; i++) {
        var cu = L.cups[i], lb = cu.label || LABELS[cu.n] || [0, 80];
        c.fillText(String(cu.n), cu.x + lb[0], cu.y + lb[1]);
      }
    }

    function drawCup(c, cu) {
      var x = cu.x, y = cu.y, g;
      if (cu.n !== L.finish.n) {
        // soft dimple recess shadow into the orange vinyl
        g = c.createRadialGradient(x + 3, y + 4.5, RC - 2, x + 3, y + 4.5, RC + 15);
        g.addColorStop(0, 'rgba(54,12,0,.44)'); g.addColorStop(1, 'rgba(54,12,0,0)');
        c.fillStyle = g; c.beginPath(); c.arc(x + 3, y + 4.5, RC + 15, 0, TAU); c.fill();
      }
      c.save(); c.beginPath(); c.arc(x, y, RC, 0, TAU); c.clip();
      // darker smoky charcoal-slate acrylic interior (less flat grey, deeper bowl)
      g = c.createRadialGradient(x - 7, y - 9, 3, x + 2, y + 2, RC * 1.05);
      g.addColorStop(0, '#5a5855');
      g.addColorStop(0.38, '#3b3937');
      g.addColorStop(0.76, '#232220');
      g.addColorStop(1, '#141312');
      c.fillStyle = g; c.fillRect(x - RC, y - RC, RC * 2, RC * 2);

      // directional bowl wall shading (upper-left lip blocks light; far wall catches soft light)
      g = c.createLinearGradient(x - RC * 0.78, y - RC * 0.78, x + RC * 0.78, y + RC * 0.78);
      g.addColorStop(0, 'rgba(0,0,0,.64)');
      g.addColorStop(0.42, 'rgba(0,0,0,.08)');
      g.addColorStop(0.75, 'rgba(255,255,255,.07)');
      g.addColorStop(1, 'rgba(255,255,255,.22)');
      c.fillStyle = g; c.fillRect(x - RC, y - RC, RC * 2, RC * 2);

      // warm orange bleed/refraction at the outer bevel
      g = c.createRadialGradient(x, y, RC * 0.68, x, y, RC);
      g.addColorStop(0, 'rgba(226,101,30,0)');
      g.addColorStop(0.72, 'rgba(232,108,32,.14)');
      g.addColorStop(1, 'rgba(255,138,54,.34)');
      c.fillStyle = g; c.fillRect(x - RC, y - RC, RC * 2, RC * 2);

      // molded optical rings: one soft outer bevel band (so the far-lip crescent carries the depth) + one crisp inner ring
      c.beginPath(); c.arc(x, y, RC * 0.73, 0, TAU); c.lineWidth = 4.6; c.strokeStyle = 'rgba(255,255,255,.055)'; c.stroke();
      c.beginPath(); c.arc(x, y, RC * 0.69, 0, TAU); c.lineWidth = 3.2; c.strokeStyle = 'rgba(0,0,0,.11)'; c.stroke();
      c.beginPath(); c.arc(x, y, RC * 0.37, 0, TAU); c.lineWidth = 1.4; c.strokeStyle = 'rgba(255,255,255,.15)'; c.stroke();
      c.beginPath(); c.arc(x, y, 6.0, 0, TAU); c.fillStyle = 'rgba(255,255,255,.06)'; c.fill();
      c.beginPath(); c.arc(x, y, 6.0, 0, TAU); c.lineWidth = 0.9; c.strokeStyle = 'rgba(0,0,0,.18)'; c.stroke();

      // subtle secondary opposing micro-catchlight on the upper-left inner bevel
      c.lineCap = 'round';
      c.beginPath(); c.arc(x, y, 36.5, 3.45, 4.25); c.lineWidth = 2.2; c.strokeStyle = 'rgba(255,255,255,.24)'; c.stroke();
      c.restore();

      // polished acrylic rim + subtle warm orange outer bleed
      g = c.createLinearGradient(x - RC, y - RC, x + RC, y + RC);
      g.addColorStop(0, 'rgba(255,255,255,.94)');
      g.addColorStop(0.45, 'rgba(255,244,232,.58)');
      g.addColorStop(1, 'rgba(255,204,158,.42)');
      c.beginPath(); c.arc(x, y, RC - 0.5, 0, TAU); c.lineWidth = 2.6; c.strokeStyle = g; c.stroke();
      c.beginPath(); c.arc(x, y, RC + 1.6, 0, TAU); c.lineWidth = 1.4; c.strokeStyle = 'rgba(42,10,0,.38)'; c.stroke();
    }

    /* ------------------------------------------------------------ static rail shadow layer (shifted by tilt) */
    function drawRailShadows() {
      var c = ctxRS;
      c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, px, px); unit(c);
      for (var i = 0; i < L.rails.length; i++) {
        var rl = L.rails[i];
        capsule(c, rl, rl.r * 2 + 16, 'rgba(56,12,0,.07)', 0, 0);
        capsule(c, rl, rl.r * 2 + 9, 'rgba(56,12,0,.11)', 0, 0);
        capsule(c, rl, rl.r * 2 + 3, 'rgba(46,10,0,.18)', 0, 0);
      }
    }

    /* ------------------------------------------------------------ the clear lid: acrylic rails (static) */
    function drawLid() {
      var c = ctxL;
      c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, px, px); unit(c);
      // Scale edge stroke softly at lower k or tilted hero pose so Chrome's 3D bilinear sampling stays free of "rope" moire
      var tinyK = k < 0.52;
      var lowK = k < 0.75 || poseName === 'hero';
      var minHi = Math.max(2.2, (tinyK ? 2.15 : lowK ? 1.95 : 1.45) / k);
      var minLo = Math.max(1.7, (tinyK ? 1.90 : lowK ? 1.70 : 1.25) / k);
      for (var i = 0; i < L.rails.length; i++) {
        var rl = L.rails[i], ax = rl.a[0], ay = rl.a[1], bx = rl.b[0], by = rl.b[1];
        var dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1;
        var ux = dx / len, uy = dy / len;
        var nx = -uy, ny = ux;
        if (nx + ny > 0) { nx = -nx; ny = -ny; }            // (nx,ny) = side facing upper-left light
        // faint ~1 px dark-amber contact line along the shadow side where the rail meets the board
        var co = rl.r + (tinyK ? 0.65 / k : 0.45 / k);
        c.lineCap = 'round';
        c.beginPath(); c.moveTo(ax - nx * co, ay - ny * co); c.lineTo(bx - nx * co, by - ny * co);
        c.lineWidth = Math.max(1.0, (tinyK ? 1.45 : 1.05) / k);
        c.strokeStyle = tinyK ? 'rgba(68,20,2,.18)' : (lowK ? 'rgba(68,20,2,.25)' : 'rgba(68,20,2,.34)');
        c.stroke();
        // orange refractive acrylic core + pale glass body
        capsule(c, rl, rl.r * 2.08, 'rgba(255,132,48,.30)');
        capsule(c, rl, rl.r * 1.75, 'rgba(255,232,210,.17)');
        if (k > 0.55) {
          capsule(c, rl, rl.r * 0.95, 'rgba(130,42,4,.17)', -nx * rl.r * 0.22, -ny * rl.r * 0.22);
        }
        var o = rl.r - (tinyK ? 1.6 : lowK ? 1.3 : 0.9);
        c.lineCap = 'round';
        // strong bright frosted-white edge on light-facing bevel
        c.beginPath(); c.moveTo(ax + nx * o, ay + ny * o); c.lineTo(bx + nx * o, by + ny * o);
        c.lineWidth = minHi; c.strokeStyle = tinyK ? 'rgba(255,255,255,.78)' : (lowK ? 'rgba(255,255,255,.85)' : 'rgba(255,255,255,.94)'); c.stroke();
        // subdued warm amber-white opposing edge
        c.beginPath(); c.moveTo(ax - nx * o, ay - ny * o); c.lineTo(bx - nx * o, by - ny * o);
        c.lineWidth = minLo; c.strokeStyle = tinyK ? 'rgba(255,214,172,.30)' : (lowK ? 'rgba(255,214,172,.38)' : 'rgba(255,214,172,.50)'); c.stroke();
        // wide rail ('2-1 bar') gets an internal ridge catch-light
        if (rl.r > 8) {
          c.beginPath(); c.moveTo(ax + nx * 2.2, ay + ny * 2.2); c.lineTo(bx + nx * 2.2, by + ny * 2.2);
          c.lineWidth = Math.max(1.4, 1.0 / k); c.strokeStyle = 'rgba(255,244,230,.34)'; c.stroke();
        }
        // rounded pin-like cap highlights (skip ends flush against top wall y <= 1)
        var baseAng = Math.atan2(ny, nx);
        for (var e = 0; e < 2; e++) {
          var px0 = e === 0 ? ax : bx, py0 = e === 0 ? ay : by;
          if (py0 <= 1) continue;
          var capAng = e === 0 ? Math.atan2(-uy, -ux) : Math.atan2(uy, ux);
          // glossy crescent along the rounded end cap
          c.beginPath(); c.arc(px0, py0, Math.max(2, rl.r - 0.8), capAng - 1.05, capAng + 1.05);
          c.lineWidth = Math.max(1.5, 1.15 / k); c.strokeStyle = 'rgba(255,255,255,.76)'; c.stroke();
          // pinpoint specular highlight on the light-facing side of the cap
          c.beginPath(); c.arc(px0 + Math.cos(baseAng) * o * 0.48, py0 + Math.sin(baseAng) * o * 0.48, Math.max(1.7, rl.r * 0.32), 0, TAU);
          c.fillStyle = 'rgba(255,255,255,.90)'; c.fill();
        }
      }
    }

    /* ------------------------------------------------------------ the light in the path */
    function drawLitFull() {
      var c = ctxLit;
      c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, px, px); unit(c);
      c.lineJoin = 'round'; c.lineCap = 'round';
      // Ensure black border stays clearly visible AND cream core stays >= 2.3 canvas px wide on 320px hero (no Chrome rope aliasing)
      var borderW = clamp(12.8 + 2.6 / k, 13.4, 19.2);
      var creamW = k < 0.50 ? clamp(2.35 / k, 5.8, 7.0) : clamp(6.6 - 0.3 / k, 5.6, 6.4);
      var coreW = clamp(3.0 - 0.15 / k, 2.4, 3.0);
      tracePath(c); c.lineWidth = 40; c.strokeStyle = 'rgba(255,170,60,.15)'; c.stroke();
      tracePath(c); c.lineWidth = 24; c.strokeStyle = 'rgba(255,204,106,.28)'; c.stroke();
      tracePath(c); c.lineWidth = borderW; c.strokeStyle = '#0d0a08'; c.stroke();
      tracePath(c); c.lineWidth = creamW; c.strokeStyle = '#FFE8B4'; c.stroke();
      tracePath(c); c.lineWidth = coreW; c.strokeStyle = '#FFFBF0'; c.stroke();
    }

    function litKey(game) {
      var key = '', res = {}, results = (game && game.results) || [], occ = (game && game.occupied) || {};
      var prog = (game && game.progress) || 0;
      for (var j = 0; j < results.length; j++) res[results[j].cup] = results[j].points > 0 ? 1 : 2;
      for (var i = 0; i < L.cups.length; i++) {
        var n = L.cups[i].n;
        if (res[n]) key += res[n] === 1 ? 'w' : 'x';
        else if (occ[n]) key += 'o';
        else key += (prog > 0.5 && prog >= B.gates[n] - PHYS.gateSlack ? 'l' : '-');
      }
      return key;
    }

    function occKeyFrom(key) {
      var out = poseName === 'mini' ? 'm:' : 'p:';
      for (var i = 0; i < key.length; i++) {
        var ch = key[i];
        out += (ch === 'w' || ch === 'x' || ch === 'o') ? ch : '-';
      }
      return out;
    }

    /* Occupied-cup indicators live on their own non-fading canvas (A14) so scored rings stay steady
       across the 0.28s path-glow fade between marbles and off-path dimming. */
    function drawOcc(key) {
      var c = ctxO, i;
      c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, px, px); unit(c);
      var isMini = poseName === 'mini';
      for (i = 0; i < L.cups.length; i++) {
        var ch = key[i], cu = L.cups[i], isFin = cu.n === L.finish.n;
        var rr = isFin ? L.finish.ring_r + 6 : RC + 6.5;

        if (isMini) {
          if (ch === 'w' || ch === 'o') {
            c.beginPath(); c.arc(cu.x, cu.y, rr + 1, 0, TAU); c.lineWidth = 15; c.strokeStyle = 'rgba(255,176,70,.36)'; c.stroke();
            c.beginPath(); c.arc(cu.x, cu.y, rr + 1, 0, TAU); c.lineWidth = 5.2; c.strokeStyle = '#FFF8E2'; c.stroke();
            if (isFin) {
              c.beginPath(); c.arc(cu.x, cu.y, L.finish.ring_r - 2.5, 0, TAU); c.lineWidth = 2.6; c.strokeStyle = '#F2B233'; c.stroke();
            }
          } else if (ch === 'x') {
            c.beginPath(); c.arc(cu.x, cu.y, rr, 0, TAU); c.lineWidth = 7; c.strokeStyle = 'rgba(18,8,4,.52)'; c.stroke();
            c.beginPath(); c.arc(cu.x, cu.y, rr, 0, TAU); c.lineWidth = 2.8; c.strokeStyle = 'rgba(243,235,218,.42)'; c.stroke();
          }
          continue;
        }

        if (ch !== 'w') continue;
        if (isFin) {
          c.beginPath(); c.arc(cu.x, cu.y, rr, 0, TAU); c.lineWidth = 17; c.strokeStyle = 'rgba(255,168,54,.28)'; c.stroke();
          c.beginPath(); c.arc(cu.x, cu.y, rr, 0, TAU); c.lineWidth = 3.6; c.strokeStyle = 'rgba(255,244,214,.74)'; c.stroke();
          c.beginPath(); c.arc(cu.x, cu.y, L.finish.ring_r - 2.6, 0, TAU); c.lineWidth = 2.3; c.strokeStyle = 'rgba(242,178,51,.72)'; c.stroke();
        } else {
          c.beginPath(); c.arc(cu.x, cu.y, rr, 0, TAU); c.lineWidth = 11; c.strokeStyle = 'rgba(255,176,70,.22)'; c.stroke();
          c.beginPath(); c.arc(cu.x, cu.y, rr, 0, TAU); c.lineWidth = 3; c.strokeStyle = 'rgba(255,244,214,.62)'; c.stroke();
        }
      }
    }

    function drawGlow(game, key) {
      var c = ctxG, i;
      var prog = (game && game.progress) || 0;
      var atEnd = prog >= B.path.length - 2;
      var isMini = poseName === 'mini';
      c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = 'source-over'; c.clearRect(0, 0, px, px);

      if (prog > 0.5) {
        if (isMini) {
          // Results mini pose: clean rounded cap right at prog, no comet taper or head
          unit(c); c.lineJoin = 'round'; c.lineCap = 'round';
          var borderW = clamp(12.8 + 2.2 / k, 13.4, 17.5);
          var creamW = clamp(6.6 - 0.3 / k, 5.4, 6.4);
          var coreW = clamp(3.0 - 0.15 / k, 2.3, 3.0);
          c.save(); c.globalAlpha = 0.94;
          tracePath(c, prog); c.lineWidth = 40; c.strokeStyle = 'rgba(255,170,60,.15)'; c.stroke();
          tracePath(c, prog); c.lineWidth = 24; c.strokeStyle = 'rgba(255,204,106,.28)'; c.stroke();
          tracePath(c, prog); c.lineWidth = borderW; c.strokeStyle = '#0d0a08'; c.stroke();
          tracePath(c, prog); c.lineWidth = creamW; c.strokeStyle = '#FFE8B4'; c.stroke();
          tracePath(c, prog); c.lineWidth = coreW; c.strokeStyle = '#FFFBF0'; c.stroke();
          c.restore();
        } else {
          var taperLen = atEnd ? 0 : Math.min(28, prog * 0.45);
          var sBody = Math.max(0, prog - taperLen);
          if (sBody > 0.5) {
            // Older lit sections settle slightly softer (0.84 alpha), leaving headroom for the brighter frontier
            unit(c); c.lineJoin = 'round'; c.lineCap = 'round';
            tracePath(c, sBody); c.lineWidth = 46; c.strokeStyle = '#000'; c.stroke();
            c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = 'source-in';
            c.globalAlpha = atEnd ? 0.96 : 0.84;
            c.drawImage(litFull, 0, 0);
            c.globalAlpha = 1;
            c.globalCompositeOperation = 'source-over';

            // Newly lit stretch near the frontier shines brightest
            if (!atEnd && sBody > 12) {
              unit(c);
              var sFresh = Math.max(0, sBody - 220);
              var segs = 4;
              for (var si = 0; si < segs; si++) {
                var sa = sFresh + (sBody - sFresh) * (si / segs);
                var sb = sFresh + (sBody - sFresh) * ((si + 1) / segs);
                var wAmt = (si + 1) / segs;
                tracePath(c, sb, sa);
                c.lineWidth = 4.6; c.lineCap = 'round';
                c.strokeStyle = 'rgba(255,251,240,' + (0.28 * wAmt).toFixed(3) + ')';
                c.stroke();
              }
            }
          }
          // Tapered comet head feather over the final ~26 units instead of a flat butt cut
          if (taperLen > 0.5) {
            unit(c); c.lineJoin = 'round'; c.lineCap = 'round';
            var steps = 6;
            var creamW2 = clamp(6.4 - 0.3 / k, 5.2, 6.2);
            for (var ti = 0; ti < steps; ti++) {
              var u0 = ti / steps, u1 = (ti + 1) / steps;
              var ta = sBody + taperLen * u0, tb = sBody + taperLen * u1;
              var um = (u0 + u1) * 0.5;
              var fall = 1 - um;
              tracePath(c, tb, ta);
              c.lineWidth = Math.max(1.4, creamW2 * (0.3 + 0.7 * fall));
              c.strokeStyle = 'rgba(255,244,210,' + (0.95 * fall * fall + 0.12 * fall).toFixed(3) + ')';
              c.stroke();
              if (fall > 0.35) {
                tracePath(c, tb, ta);
                c.lineWidth = Math.max(1, 2.8 * fall);
                c.strokeStyle = 'rgba(255,253,245,' + (0.95 * fall).toFixed(3) + ')';
                c.stroke();
              }
            }
          }
        }
      }

      if (isMini) return;
      unit(c);
      for (i = 0; i < L.cups.length; i++) {
        var ch = key[i], cu = L.cups[i], isFin = cu.n === L.finish.n;
        if (ch !== 'l') continue;
        var rr = isFin ? L.finish.ring_r + 6 : RC + 6.5;
        if (isFin) {
          // Cup 25: richer finish ring (cream/gold hair-ring inside the thick black ring + stronger halo)
          c.beginPath(); c.arc(cu.x, cu.y, rr, 0, TAU); c.lineWidth = 17; c.strokeStyle = 'rgba(255,168,54,.28)'; c.stroke();
          c.beginPath(); c.arc(cu.x, cu.y, rr, 0, TAU); c.lineWidth = 3.6; c.strokeStyle = '#FFF3CE'; c.stroke();
          c.beginPath(); c.arc(cu.x, cu.y, L.finish.ring_r - 2.6, 0, TAU); c.lineWidth = 2.3; c.strokeStyle = '#F2C04E'; c.stroke();
        } else {
          c.beginPath(); c.arc(cu.x, cu.y, rr, 0, TAU); c.lineWidth = 11; c.strokeStyle = 'rgba(255,176,70,.22)'; c.stroke();
          c.beginPath(); c.arc(cu.x, cu.y, rr, 0, TAU); c.lineWidth = 3; c.strokeStyle = '#FFF1CC'; c.stroke();
        }
      }
    }

    /* ------------------------------------------------------------ dynamic cup specular crescents */
    function drawCupCrescents(c, tx, ty, key, occupied, liveCup) {
      // Base upper-left light puts far-lip crescent around +0.85 rad (bottom-right); tilt shifts it subtly
      var ang = Math.atan2(0.76 + ty * 0.48, 0.72 + tx * 0.48);
      var offX = Math.cos(ang) * 1.4, offY = Math.sin(ang) * 1.4;
      c.lineCap = 'round';
      for (var i = 0; i < L.cups.length; i++) {
        var cu = L.cups[i];
        if (occupied[cu.n] || cu.n === liveCup) continue;
        var armed = key[i] === 'l';
        var x = cu.x + offX, y = cu.y + offY;
        // soft wide frosted far-lip reflection
        c.beginPath(); c.arc(x, y, 30.5, ang - 0.76, ang + 0.84);
        c.lineWidth = 10; c.strokeStyle = armed ? 'rgba(255,232,175,.14)' : 'rgba(255,255,255,.10)'; c.stroke();
        // uneven bright crescent arc
        c.beginPath(); c.arc(x, y, 35.5, ang - 0.46, ang + 0.48);
        c.lineWidth = 4.2; c.strokeStyle = armed ? 'rgba(255,246,216,.84)' : 'rgba(255,255,255,.80)'; c.stroke();
        // crisp hot specular peak slightly offset along the crescent
        c.beginPath(); c.arc(x, y, 35.8, ang - 0.14, ang + 0.24);
        c.lineWidth = 2.4; c.strokeStyle = 'rgba(255,255,255,.94)'; c.stroke();
      }
    }

    /* ------------------------------------------------------------ marble shading + caching */
    function buildSphere() {
      var D = Math.max(12, Math.ceil(R * 2 * k) + 4), n = D * D;
      sph = { D: D, nx: new Float32Array(n), ny: new Float32Array(n), nz: new Float32Array(n), al: new Float32Array(n) };
      var c = (D - 1) / 2, rad = D / 2 - 2;
      for (var y = 0; y < D; y++) for (var x = 0; x < D; x++) {
        var i = y * D + x, dx = (x - c) / rad, dy = (y - c) / rad, r = Math.sqrt(dx * dx + dy * dy);
        var a = clamp((1 - r) * rad + 0.5, 0, 1);
        sph.al[i] = a;
        if (a <= 0) continue;
        if (r > 0.9985) { dx *= 0.9985 / r; dy *= 0.9985 / r; r = 0.9985; }
        sph.nx[i] = dx; sph.ny[i] = dy; sph.nz[i] = Math.sqrt(1 - r * r);
      }
      capSp.width = capSp.height = D; capImg = capCtx.createImageData(D, D); capDirty = true;
      liveSp.width = liveSp.height = D; liveImg = liveCtx.createImageData(D, D); liveDirty = true;
    }

    /* a, b: how far the room leans in board coords (rad). ox, oy: position parallax.
       cupFactor: 0 on orange board, 1 seated inside smoky dimple.
       Wet obsidian-black polished steel ball: smooth horizon blend, one curved tapered softbox
       crescent hugging the upper-left shoulder, a tiny razor-sharp offset pinpoint catchlight,
       a thin cool top-left rim kicker, and a saturated burnt-orange bounce on the lower rim only. */
    function shadeInto(targetCtx, targetImg, a, b, ox, oy, cupFactor) {
      var D = sph.D, n = D * D, d = targetImg.data, NX = sph.nx, NY = sph.ny, NZ = sph.nz, AL = sph.al;
      var dim = 1 - 0.14 * cupFactor;
      var orangeBounce = 1 - 0.80 * cupFactor;

      // Exact orthonormal rotations for reflection vector W (full tilt a,b) and half-normal M (half tilt)
      var ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
      var ha = a * 0.5, hb = b * 0.5;
      var cha = Math.cos(ha), sha = Math.sin(ha), chb = Math.cos(hb), shb = Math.sin(hb);

      // Softbox crescent center L1 ≈ normalize(-0.36, -0.50, 0.79) shifted subtly by marble parallax
      var l1x = -0.37 - ox * 0.65, l1y = -0.49 - oy * 0.65, l1z = 0.79;
      var l1Len = Math.hypot(l1x, l1y, l1z) || 1;
      l1x /= l1Len; l1y /= l1Len; l1z /= l1Len;
      var l1Theta = Math.acos(clamp(l1z, -1, 1));
      var lr = Math.hypot(l1x, l1y) || 1;
      var erx = l1x / lr, ery = l1y / lr;             // radial direction toward upper-left shoulder
      var etx = -ery, ety = erx;                      // tangential (rim-hugging) direction along shoulder

      // Razor-sharp offset pinpoint catchlight cleanly separated from the crescent peak
      var l2x = -0.10 - ox * 0.65, l2y = -0.43 - oy * 0.65, l2z = 0.897;
      var l2Len = Math.hypot(l2x, l2y, l2z) || 1;
      l2x /= l2Len; l2y /= l2Len; l2z /= l2Len;
      // Keep pinpoint crisp (~2-3 px pure white core at phone size) without vanishing at tiny mini sizes
      var pinVar = Math.max(0.00105, 1.25 / (D * D));

      // Anisotropic crescent widths: uniform polar thickness across tilts, long sleek arc along shoulder
      var invSr = 1 / 0.068;
      var invSt = 1 / 0.345;

      for (var i = 0, j = 0; i < n; i++, j += 4) {
        var al = AL[i];
        if (al <= 0) { d[j + 3] = 0; continue; }
        var nx = NX[i], ny = NY[i], nz = NZ[i];

        // Reflection vector R rotated by room tilt (a, b) -> unit vector W
        var rx = 2 * nz * nx, ry = 2 * nz * ny, rz = 2 * nz * nz - 1;
        var tx1 = rx * ca + rz * sa;
        var tz1 = rz * ca - rx * sa;
        var wz = tz1 * cb - ry * sb;

        // Tilted surface normal M (moves smoothly with tilt/pose so highlights slide naturally)
        var mx1 = nx * cha + nz * sha;
        var mz1 = nz * cha - nx * sha;
        var mx = mx1;
        var my = ny * chb + mz1 * shb;
        var mz = mz1 * chb - ny * shb;

        // Schlick Fresnel for polished obsidian-black steel
        var f1 = 1 - nz, f2 = f1 * f1, f = 0.045 + 0.955 * f2 * f2 * f1;

        // Smooth horizon blend — zero concentric seam at r ≈ 0.707
        var sky = sm((wz + 0.14) / 0.30);

        // Dark studio room ambient (keeps obsidian core deep & wet, not grey)
        var amb = 0.042 + 0.080 * (1 - (wz > 0 ? wz : 0));

        // Saturated burnt-orange board bounce on LOWER rim only (fades toward sides, absent at top)
        var lowerMask = sm((ny + 0.05) / 0.74);
        var down = wz < 0 ? -wz : 0;
        var occ = 1 - 0.62 * sm((down - 0.56) / 0.44);
        var bAmt = lowerMask * occ * orangeBounce;
        // Subtle neutral smoky cup-bowl fill when seated inside a cup
        var cupFill = cupFactor * 0.052 * (1 - down * 0.5);

        var envR = sky * (amb * 0.90) + (1 - sky) * (0.040 + cupFill + 2.95 * bAmt);
        var envG = sky * (amb * 0.94) + (1 - sky) * (0.042 + cupFill + 0.84 * bAmt);
        var envB = sky * (amb * 1.04) + (1 - sky) * (0.050 + cupFill * 1.05 + 0.07 * bAmt);

        // Curved, tapered softbox crescent hugging the upper-left shoulder (polar-angle uniform across tilts)
        var cresc = 0;
        var mRad = mx * erx + my * ery;
        if (mRad > 0.04) {
          var mTan = mx * etx + my * ety;
          var mTheta = Math.acos(clamp(mz, -1, 1));
          // Follow constant polar shoulder arc with gentle outward sweep toward the tapered tips
          var dRad = (mTheta - l1Theta) - 0.14 * mTan * mTan;
          var q = (dRad * invSr) * (dRad * invSr) + (mTan * invSt) * (mTan * invSt);
          if (q < 12) {
            cresc = Math.exp(-q * 2.05) * 1.22 + Math.exp(-q * 0.50) * 0.15;
          }
        }

        // Tiny razor-sharp offset pinpoint catchlight (pure white core)
        var dot2 = mx * l2x + my * l2y + mz * l2z;
        var pin = dot2 > 0.92 ? Math.exp(-(1 - dot2) / pinVar) * 2.25 : 0;

        // Subtle cool blue-white rim kicker along the top-left grazing edge (thin, low intensity)
        var ul = -(nx * 0.58 + ny * 0.81);
        var kicker = 0;
        if (ul > 0.15) {
          var rg = sm((1 - nz - 0.40) / 0.52);
          kicker = sm((ul - 0.15) / 0.65) * rg * rg * 0.28;
        }

        // Very gentle broad spherical sheen so the obsidian core still reads as a glossy sphere
        var sh = nx * -0.36 + ny * -0.50 + nz * 0.79;
        var sheen = sh > 0 ? sh * sh * sh * 0.026 : 0;

        // Tight Fresnel-weighted warm orange kiss hugging the very bottom rim (absent at top/sides)
        var lowRim = ny > 0.30 ? sm((ny - 0.30) / 0.65) * f2 * f1 * 0.48 * orangeBounce : 0;

        var spec = cresc + pin;
        var cr = (0.012 + sheen + f * envR + lowRim * 1.58 + spec * 0.99 + kicker * 0.72) * dim;
        var cg = (0.012 + sheen + f * envG + lowRim * 0.43 + spec * 0.99 + kicker * 0.88) * dim;
        var cbl = (0.015 + sheen * 1.06 + f * envB + lowRim * 0.03 + spec * 1.03 + kicker * 1.04) * dim;   // blue channel (not cb: that is cos(b) above)
        d[j] = cr >= 1 ? 255 : cr * 255;
        d[j + 1] = cg >= 1 ? 255 : cg * 255;
        d[j + 2] = cbl >= 1 ? 255 : cbl * 255;
        d[j + 3] = al * 255;
      }
      targetCtx.putImageData(targetImg, 0, 0);
    }

    function getCapturedSprite(a, b) {
      if (capDirty || Math.abs(a - capA) + Math.abs(b - capB) > 0.004) {
        capA = a; capB = b; capDirty = false;
        shadeInto(capCtx, capImg, a, b, 0, 0, 1);
      }
      return capSp;
    }

    function getLiveSprite(a, b, ox, oy, depth) {
      if (liveDirty ||
          Math.abs(a - liveA) + Math.abs(b - liveB) > 0.004 ||
          Math.abs(ox - liveOx) + Math.abs(oy - liveOy) > 0.006 ||
          Math.abs(depth - liveDep) > 0.06) {
        liveA = a; liveB = b; liveOx = ox; liveOy = oy; liveDep = depth; liveDirty = false;
        shadeInto(liveCtx, liveImg, a, b, ox, oy, depth);
      }
      return liveSp;
    }

    function drawMarble(c, x, y, z, a, b, isCaptured, scX, scY, seatAmt) {
      var depth = clamp(-z / PHYS.cupDepth, 0, 1);
      var sAmt = seatAmt != null ? seatAmt : (isCaptured ? 1 : 0);
      var sc = 1 - 0.055 * depth;
      var sxScale = (scX != null ? scX : 1) * sc;
      var syScale = (scY != null ? scY : 1) * sc;
      var g;

      // Layer 1: softer directional cast shadow moving with tilt (contracts mostly upon seating)
      var shDep = depth * 0.35 + sAmt * 0.65;
      var csx = x + (10 + visTx * 11) * (1 - shDep * 0.65);
      var csy = y + (13 + visTy * 11) * (1 - shDep * 0.65);
      var csr = R * (1.24 - 0.16 * shDep);
      g = c.createRadialGradient(csx, csy, R * 0.25, csx, csy, csr);
      g.addColorStop(0, 'rgba(28,5,0,' + (0.46 - 0.12 * shDep).toFixed(2) + ')');
      g.addColorStop(0.58, 'rgba(28,5,0,' + (0.24 - 0.08 * shDep).toFixed(2) + ')');
      g.addColorStop(1, 'rgba(28,5,0,0)');
      c.fillStyle = g; c.beginPath(); c.arc(csx, csy, csr, 0, TAU); c.fill();

      // Layer 2: tight deep contact occlusion spot — contracts timed to seating, not capture start
      var ox = x + (1.8 + visTx * 2) * (1 - sAmt * 0.65);
      var oy = y + (2.4 + visTy * 2) * (1 - sAmt * 0.65);
      var or = R * (0.60 - 0.14 * sAmt);
      g = c.createRadialGradient(ox, oy, 0, ox, oy, or);
      g.addColorStop(0, 'rgba(8,2,0,' + (0.78 + 0.12 * sAmt).toFixed(2) + ')');
      g.addColorStop(0.55, 'rgba(14,3,0,.44)');
      g.addColorStop(1, 'rgba(14,3,0,0)');
      c.fillStyle = g; c.beginPath(); c.arc(ox, oy, or, 0, TAU); c.fill();

      var sp = isCaptured
        ? getCapturedSprite(a, b)
        : getLiveSprite(a, b, (x - L.board.w * 0.5) / L.board.w * 0.2, (y - L.board.h * 0.5) / L.board.h * 0.2, depth);
      var dw = sph.D / k * sxScale;
      var dh = sph.D / k * syScale;
      c.drawImage(sp, x - dw / 2, y - dh / 2, dw, dh);
    }

    /* ------------------------------------------------------------ effects */
    function pulse(n, points, onPath) {
      var cu = B.cupByN[n]; if (!cu) return;
      var pts = onPath ? (points || 0) : 0;
      var finN = L.finish.n, isFin = n === finN;
      var t3Min = Math.ceil(finN * 0.52), t2Min = Math.ceil(finN * 0.24);
      if (!onPath) {
        fxList.push({ type: 'ring', x: cu.x, y: cu.y, t: 0, dur: 0.72, style: 'off', maxR: 54 });
        fxList.push({ type: 'pop', x: cu.x, y: cu.y, t: 0, dur: 1.55, text: '0', sub: 'OFF THE PATH', tier: 0 });
      } else if (isFin) {
        // Tier 4 (finish): grand moment — triple cream/gold shockwave, radial ticks, whole-path flash, larger +finish
        fxList.push({ type: 'ring', x: cu.x, y: cu.y, t: 0, dur: 0.85, style: 'gold', maxR: 92, baseR: L.finish.ring_r + 6 });
        if (!reduced) {
          fxList.push({ type: 'ring', x: cu.x, y: cu.y, t: -0.11, dur: 0.95, style: 'cream', maxR: 112, baseR: L.finish.ring_r + 6 });
          fxList.push({ type: 'ring', x: cu.x, y: cu.y, t: -0.22, dur: 1.05, style: 'orange', maxR: 130, baseR: L.finish.ring_r + 6 });
          fxList.push({ type: 'ticks', x: cu.x, y: cu.y, t: 0, dur: 0.62, count: 14, baseR: L.finish.ring_r + 10, color: '#FFE8A3' });
          pathBoost = 1;
        }
        fxList.push({ type: 'pop', x: cu.x, y: cu.y, t: 0, dur: 1.75, text: '+' + pts, sub: '', tier: 4 });
      } else if (pts >= t3Min) {
        // Tier 3 (upper half): cream + orange double ring + radial spark ticks
        fxList.push({ type: 'ring', x: cu.x, y: cu.y, t: 0, dur: 0.76, style: 'cream', maxR: 72 });
        if (!reduced) {
          fxList.push({ type: 'ring', x: cu.x, y: cu.y, t: -0.12, dur: 0.86, style: 'orange', maxR: 86 });
          fxList.push({ type: 'ticks', x: cu.x, y: cu.y, t: 0, dur: 0.50, count: 10, baseR: RC + 10, color: '#FFF1CC' });
        }
        fxList.push({ type: 'pop', x: cu.x, y: cu.y, t: 0, dur: 1.55, text: '+' + pts, sub: '', tier: 3 });
      } else if (pts >= t2Min) {
        // Tier 2 (6–12): two crisp cream rings
        fxList.push({ type: 'ring', x: cu.x, y: cu.y, t: 0, dur: 0.72, style: 'cream', maxR: 62 });
        if (!reduced) fxList.push({ type: 'ring', x: cu.x, y: cu.y, t: -0.14, dur: 0.82, style: 'cream', maxR: 70 });
        fxList.push({ type: 'pop', x: cu.x, y: cu.y, t: 0, dur: 1.45, text: '+' + pts, sub: '', tier: 2 });
      } else {
        // Tier 1 (1–5): one crisp cream ring and a compact +N
        fxList.push({ type: 'ring', x: cu.x, y: cu.y, t: 0, dur: 0.65, style: 'cream', maxR: 52 });
        fxList.push({ type: 'pop', x: cu.x, y: cu.y, t: 0, dur: 1.35, text: '+' + pts, sub: '', tier: 1 });
      }
      dirty = true;
    }

    function spark(x, y, strength, kind) {
      if (fxList.length > 28) return;
      var s = clamp(strength || 0.3, 0.15, 1);
      if (!reduced) {
        fxList.push({ type: 'spark', x: x, y: y, t: 0, dur: 0.16, s: s });
        if (kind === 'rail') {
          var bestRail = null, bestD = Infinity, bestT = 0.5;
          for (var i = 0; i < L.rails.length; i++) {
            var rl = L.rails[i];
            E.closestOnSeg(x, y, rl.a, rl.b, segTmp);
            var dd = Math.hypot(x - segTmp.x, y - segTmp.y);
            if (dd < bestD) { bestD = dd; bestRail = rl; bestT = segTmp.t; }
          }
          if (bestRail) {
            fxList.push({ type: 'railGlint', rail: bestRail, t0: bestT, t: 0, dur: 0.125, s: s });
          }
        }
        dirty = true;
      }
    }

    function triggerGatePulse(cu) {
      if (reduced) return;
      var rr = cu.n === L.finish.n ? L.finish.ring_r + 6 : RC + 6.5;
      fxList.push({ type: 'gateFlash', x: cu.x, y: cu.y, r: rr, t: 0, dur: 0.21 });
      fxList.push({ type: 'gateRing', x: cu.x, y: cu.y, r: rr, t: 0, dur: 0.44 });
    }

    function drawFx(c, cPop, dt) {
      var hasPop = false, i;
      for (i = 0; i < fxList.length; i++) { if (fxList[i].type === 'pop') { hasPop = true; break; } }
      if (hasPop || hadPop) {
        cPop.setTransform(1, 0, 0, 1, 0, 0); cPop.clearRect(0, 0, px, px);
        if (hasPop) unit(cPop);
      }
      var drewPop = false;
      for (i = fxList.length - 1; i >= 0; i--) {
        var f = fxList[i]; f.t += dt;
        if (f.t >= f.dur) { fxList.splice(i, 1); continue; }
        if (f.t < 0) continue;
        var t = f.t / f.dur, e = reduced ? 0.35 : easeOut(t);

        if (f.type === 'ring') {
          var rad = (f.baseR || (RC + 8)) + (reduced ? 18 : e * (f.maxR || 62));
          var al = reduced ? (t < 0.7 ? 0.7 : 0.7 * (1 - (t - 0.7) / 0.3)) : (1 - t);
          c.beginPath(); c.arc(f.x, f.y, rad, 0, TAU);
          c.lineWidth = reduced ? 4 : (7 * (1 - t) + 1.2);
          if (f.style === 'off') c.strokeStyle = 'rgba(20,8,2,' + (0.55 * al).toFixed(3) + ')';
          else if (f.style === 'orange') c.strokeStyle = 'rgba(255,122,43,' + (0.92 * al).toFixed(3) + ')';
          else if (f.style === 'gold') c.strokeStyle = 'rgba(255,234,158,' + (0.96 * al).toFixed(3) + ')';
          else c.strokeStyle = 'rgba(255,241,204,' + (0.90 * al).toFixed(3) + ')';
          c.stroke();

        } else if (f.type === 'ticks') {
          var cnt = f.count || 10, baseR = f.baseR || (RC + 10);
          var rIn = baseR + e * 24, rOut = baseR + 12 + e * 38;
          var tal = (1 - t) * 0.92;
          c.save(); c.strokeStyle = f.color || '#FFF1CC'; c.globalAlpha = tal;
          c.lineWidth = 3.2 * (1 - t) + 1; c.lineCap = 'round';
          for (var ti = 0; ti < cnt; ti++) {
            var ang = (ti / cnt) * TAU + 0.18;
            c.beginPath();
            c.moveTo(f.x + Math.cos(ang) * rIn, f.y + Math.sin(ang) * rIn);
            c.lineTo(f.x + Math.cos(ang) * rOut, f.y + Math.sin(ang) * rOut);
            c.stroke();
          }
          c.restore();

        } else if (f.type === 'gateFlash') {
          var ga = 1 - t;
          c.beginPath(); c.arc(f.x, f.y, f.r, 0, TAU);
          c.lineWidth = 14 * ga + 3; c.strokeStyle = 'rgba(255,244,214,' + (0.58 * ga).toFixed(3) + ')'; c.stroke();
          c.beginPath(); c.arc(f.x, f.y, f.r, 0, TAU);
          c.lineWidth = 4.5; c.strokeStyle = 'rgba(255,253,245,' + (0.95 * ga).toFixed(3) + ')'; c.stroke();

        } else if (f.type === 'gateRing') {
          var gr = f.r + e * 30, gal = (1 - t) * 0.72;
          c.beginPath(); c.arc(f.x, f.y, gr, 0, TAU);
          c.lineWidth = 4 * (1 - t) + 1; c.strokeStyle = 'rgba(255,228,158,' + gal.toFixed(3) + ')'; c.stroke();

        } else if (f.type === 'spark') {
          var sr = 10 + 22 * f.s * e;
          var g = c.createRadialGradient(f.x, f.y, 0, f.x, f.y, sr);
          g.addColorStop(0, 'rgba(255,255,255,' + (0.85 * (1 - t) * f.s).toFixed(3) + ')');
          g.addColorStop(1, 'rgba(255,255,255,0)');
          c.fillStyle = g; c.beginPath(); c.arc(f.x, f.y, sr, 0, TAU); c.fill();

        } else if (f.type === 'railGlint') {
          var rl = f.rail, ax = rl.a[0], ay = rl.a[1], bx = rl.b[0], by = rl.b[1];
          var spread = 0.14 + e * 0.62;
          var tA = clamp(f.t0 - spread, 0, 1), tB = clamp(f.t0 + spread, 0, 1);
          var x0 = ax + (bx - ax) * tA, y0 = ay + (by - ay) * tA;
          var x1 = ax + (bx - ax) * tB, y1 = ay + (by - ay) * tB;
          var gx = c.createLinearGradient(x0, y0, x1, y1);
          var alG = (1 - t) * (0.45 + 0.55 * f.s);
          gx.addColorStop(0, 'rgba(255,255,255,0)');
          gx.addColorStop(0.5, 'rgba(255,252,240,' + alG.toFixed(3) + ')');
          gx.addColorStop(1, 'rgba(255,255,255,0)');
          c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1);
          c.lineCap = 'round'; c.lineWidth = rl.r * 1.9 + 2; c.strokeStyle = gx; c.stroke();

        } else if (f.type === 'pop') {
          drewPop = true;
          var a = reduced
            ? (t > 0.8 ? 1 - (t - 0.8) / 0.2 : 1)
            : (t < 0.12 ? t / 0.12 : t > 0.72 ? 1 - (t - 0.72) / 0.28 : 1);
          var fSize = f.sub ? 56 : (f.tier === 4 ? 78 : f.tier === 3 ? 68 : f.tier === 2 ? 62 : 54);
          var drift = reduced ? 0 : e * 28;
          // Place clear of marble (R=46) and printed cup number; scale text consistently on larger boards
          var BW2 = L.board.w, BH2 = L.board.h, uPop = clamp(BW2 / 1000, 1, 1.32);
          var fSizeS = Math.round(fSize * uPop);
          var subFont = Math.round(20 * uPop);
          var below = f.sub ? (f.y < 200 * uPop) : (f.y < 150 * uPop);
          var yy;
          if (below) {
            var belowBase = (reduced ? 122 : 112) * Math.min(1.15, uPop);
            yy = clamp(f.y + belowBase + drift * 0.75, 112, f.sub ? BH2 - 122 * uPop : BH2 - 70 * uPop);
          } else {
            yy = clamp(f.y - (f.sub ? 114 : 84) * Math.min(1.15, uPop) - drift, 70 * uPop, f.sub ? BH2 - 122 * uPop : BH2 - 70 * uPop);
          }
          cPop.save(); cPop.globalAlpha = a; cPop.textAlign = 'center'; cPop.textBaseline = 'middle'; cPop.lineJoin = 'round';
          cPop.font = '800 ' + fSizeS + 'px Unbounded, Outfit, sans-serif';
          var textW = cPop.measureText(f.text).width;
          var pillW = 0;
          if (f.sub) {
            cPop.font = '500 ' + subFont + 'px "DM Mono", Menlo, monospace';
            pillW = cPop.measureText(f.sub).width + Math.round(32 * uPop);
            cPop.font = '800 ' + fSizeS + 'px Unbounded, Outfit, sans-serif';
          }
          var halfW = Math.max(textW * 0.5, pillW * 0.5) + 10;
          var xx = clamp(f.x, Math.min(BW2 * 0.5, 60 + halfW), Math.max(BW2 * 0.5, BW2 - 60 - halfW));

          cPop.lineWidth = (f.tier === 4 ? 15 : 13) * uPop; cPop.strokeStyle = '#0d0a08'; cPop.strokeText(f.text, xx, yy);
          cPop.fillStyle = f.sub ? '#F3EBDA' : (f.tier === 4 ? '#FFE9A3' : '#FFF1CC');
          cPop.fillText(f.text, xx, yy);
          if (f.sub) {
            var pillY = yy + Math.round(34 * uPop), pillH = Math.round(34 * uPop);
            cPop.font = '500 ' + subFont + 'px "DM Mono", Menlo, monospace';
            cPop.fillStyle = '#0d0a08'; roundRect(cPop, xx - pillW / 2, pillY, pillW, pillH, pillH * 0.5); cPop.fill();
            cPop.fillStyle = '#F3EBDA'; cPop.fillText(f.sub, xx, pillY + pillH * 0.53);
          }
          cPop.restore();
        }
      }
      hadPop = drewPop;
    }

    function roundRect(c, x, y, w, h, r) {
      c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
    }

    /* ------------------------------------------------------------ per frame */
    function draw(game, dt) {
      if (game && game.board && game.board !== B) setBoard(game.board);
      if (!px) { resize(); if (!px) return false; }
      dt = clamp(dt || 0, 0, 0.05);

      var tilt = (game && game.tilt) || { x: 0, y: 0 };
      var mb = (game && game.marble) || { state: 'none', x: 0, y: 0, z: 0, cup: 0 };
      var occupied = (game && game.occupied) || {};
      var progress = (game && game.progress) || 0;
      var onPath = (game && game.onPath !== undefined) ? !!game.onPath : true;
      var bumps = (game && game.bumps) || [];
      var gtime = (game && game.time) || 0;

      var tx = clamp(tilt.x || 0, -1.2, 1.2), ty = clamp(tilt.y || 0, -1.2, 1.2);
      visTx = tx; visTy = ty;

      // Detect seating completion (settling/rolling -> captured) to time rebound + contact-shadow contraction
      if (mb.state !== prevMbState || mb.cup !== prevMbCup) {
        if (!reduced && mb.state === 'captured' && (prevMbState === 'settling' || prevMbState === 'rolling')) {
          seat.active = true; seat.cup = mb.cup; seat.t = 0;
          dirty = true;
        } else if (mb.state === 'none' || mb.state === 'spawning' || mb.state === 'rolling') {
          seat.active = false;
        }
        prevMbState = mb.state; prevMbCup = mb.cup;
      }

      // Compute pose easing status
      var poseMoving = Math.abs(poseTo.rx - pose.rx) > 0.005 || Math.abs(poseTo.rz - pose.rz) > 0.005 ||
                       Math.abs(poseTo.s - pose.s) > 0.0002 || Math.abs(poseTo.x - pose.x) > 0.0002 ||
                       Math.abs(poseTo.y - pose.y) > 0.0002;
      // Off-path dim easing status
      var dimTarget = (mb.state === 'rolling' && !onPath) ? 1 : 0;
      var dimMoving = Math.abs(dimTarget - dimBlend) > 0.002;
      // Check if any captured marble has an active micro-rattle from a bump (driven purely by game.time:
      // never forces repaints when game.time is frozen, e.g. while paused — A13)
      var bumpSig = '';
      if (!reduced && bumps.length) {
        for (var bi = 0; bi < bumps.length; bi++) {
          var b = bumps[bi], dh = gtime - b.hit;
          if (dh >= 0 && dh < 0.19) { bumpSig += b.n + ':' + dh.toFixed(4) + ','; }
        }
      }

      var key = litKey(game);
      var occK = occKeyFrom(key);
      var occNeedsRedraw = occDirty || occK !== lastOccKey;
      var progressDropped = progress < lastProgress - 1 && fadeHold === null && !reduced;
      var glowNeedsRedraw = glowDirty || key !== lastLitKey || Math.abs(progress - lastProgress) > 1.5;

      // Build compact state signature to skip idle frames completely (0 canvas clears, 0 putImageData, 0 style writes)
      // the path head only pulses while the marble is actually moving; a marble resting at START costs 0 repaints
      var rollingHead = poseName !== 'mini' && mb.state === 'rolling' && (Math.abs(mb.vx || 0) + Math.abs(mb.vy || 0)) > 0.5 && progress > 1 && progress < B.path.length - 2;
      var sig = tx.toFixed(4) + ',' + ty.toFixed(4) + '|' +
        pose.rx.toFixed(2) + ',' + pose.rz.toFixed(2) + ',' + pose.s.toFixed(4) + ',' + pose.x.toFixed(4) + ',' + pose.y.toFixed(4) + '|' +
        mb.state + ',' + (mb.x || 0).toFixed(2) + ',' + (mb.y || 0).toFixed(2) + ',' + (mb.z || 0).toFixed(2) + ',' + (mb.cup || 0) + '|' +
        progress.toFixed(1) + '|' + key + '|' + (onPath ? 1 : 0) + '|' +
        (rollingHead && !reduced ? gtime.toFixed(4) : '0') + '|' + bumpSig;

      var dtAnim = dt > 0 && (poseMoving || dimMoving || fadeHold !== null || fxList.length > 0 || seat.active || pathBoost > 0);
      var hasAnim = dtAnim || progressDropped || glowNeedsRedraw || occNeedsRedraw;

      if (!dirty && !hasAnim && sig === lastFrameSig) {
        return false;
      }
      dirty = false;

      // Advance pose
      if (poseMoving) {
        var pk = reduced ? 1 : 1 - Math.exp(-dt * 6.5);
        pose.rx += (poseTo.rx - pose.rx) * pk; pose.rz += (poseTo.rz - pose.rz) * pk;
        pose.s += (poseTo.s - pose.s) * pk; pose.x += (poseTo.x - pose.x) * pk; pose.y += (poseTo.y - pose.y) * pk;
        if (Math.abs(poseTo.rx - pose.rx) <= 0.005 && Math.abs(poseTo.rz - pose.rz) <= 0.005 &&
            Math.abs(poseTo.s - pose.s) <= 0.0002 && Math.abs(poseTo.x - pose.x) <= 0.0002 &&
            Math.abs(poseTo.y - pose.y) <= 0.0002) {
          pose.rx = poseTo.rx; pose.rz = poseTo.rz; pose.s = poseTo.s; pose.x = poseTo.x; pose.y = poseTo.y;
        }
      }

      // Advance off-path dim blend (~150ms)
      if (dimMoving) {
        if (reduced) dimBlend = dimTarget;
        else {
          dimBlend += (dimTarget - dimBlend) * (1 - Math.exp(-dt * 14));
          if (Math.abs(dimTarget - dimBlend) <= 0.002) dimBlend = dimTarget;
        }
      }

      // Advance 3D transforms & dynamic board lighting layers only when tilt or pose changed
      var xformKey = tx.toFixed(4) + ',' + ty.toFixed(4) + ',' + pose.rx.toFixed(2) + ',' + pose.rz.toFixed(2) + ',' + pose.s.toFixed(4) + ',' + pose.x.toFixed(4) + ',' + pose.y.toFixed(4);
      if (xformKey !== lastXformKey) {
        lastXformKey = xformKey;
        tray.style.transform = 'translate3d(' + (pose.x * 100).toFixed(2) + '%,' + (pose.y * 100).toFixed(2) + '%,0) scale(' + pose.s.toFixed(4) + ') rotateX(' + pose.rx.toFixed(2) + 'deg) rotateZ(' + pose.rz.toFixed(2) + 'deg) rotateX(' + (-ty * VIS_TILT).toFixed(2) + 'deg) rotateY(' + (tx * VIS_TILT).toFixed(2) + 'deg)';
        shadow.style.transform = 'translate3d(' + (pose.x * 100 - tx * 2.2).toFixed(2) + '%,' + (4.5 + pose.rx * 0.14 - ty * 2.2 + pose.y * 100).toFixed(2) + '%,0) scale(' + (pose.s * (1 - pose.rx * 0.0018)).toFixed(4) + ',' + (pose.s * Math.cos(pose.rx * Math.PI / 180)).toFixed(4) + ') rotate(' + pose.rz.toFixed(2) + 'deg)';
        glareIn.style.transform = 'translate3d(' + (tx * 9).toFixed(2) + '%,' + (ty * 9 - pose.rx * 0.2).toFixed(2) + '%,0)';
        // board glossy coat sheen shifts separately from lid glare
        sheenIn.style.transform = 'translate3d(' + (tx * 13).toFixed(2) + '%,' + (ty * 13 - pose.rx * 0.16).toFixed(2) + '%,0)';
        // rail cast shadow layer shifts with tilt
        cvRailSh.style.transform = 'translate3d(' + (0.45 + tx * 0.75).toFixed(3) + '%,' + (0.72 + ty * 0.75).toFixed(3) + '%,0)';
        // edge-recess shadow strength shifts with tilt (raised wall casts deeper shade)
        eshT.style.opacity = clamp(0.46 + ty * 0.34, 0.14, 0.85).toFixed(3);
        eshB.style.opacity = clamp(0.24 - ty * 0.30, 0.10, 0.78).toFixed(3);
        eshL.style.opacity = clamp(0.42 + tx * 0.34, 0.14, 0.84).toFixed(3);
        eshR.style.opacity = clamp(0.22 - tx * 0.30, 0.10, 0.78).toFixed(3);
      }

      // Detect newly lit cup gates for one-shot activation pulse
      if (prevLitKey && prevLitKey.length === key.length && fadeHold === null && progress > 1) {
        for (var ki = 0; ki < L.cups.length; ki++) {
          if (prevLitKey[ki] === '-' && key[ki] === 'l') triggerGatePulse(L.cups[ki]);
        }
      }
      prevLitKey = key;

      // Occupied-cup indicators (non-fading layer, A14)
      if (occNeedsRedraw) {
        drawOcc(key); lastOccKey = occK; occDirty = false;
      }

      // Path glow updates + fade-out on new marble + off-path dimming
      if (progressDropped) { fadeHold = 0.28; }
      var glowOp;
      if (fadeHold !== null) {
        fadeHold -= dt;
        glowOp = clamp(fadeHold / 0.28, 0, 1).toFixed(3);
        if (fadeHold <= 0) { fadeHold = null; glowOp = (1 - 0.35 * dimBlend).toFixed(3); glowDirty = true; lastProgress = -1; }
      } else {
        if (glowNeedsRedraw) {
          drawGlow(game, key); lastProgress = progress; lastLitKey = key; glowDirty = false;
        }
        glowOp = (1 - 0.35 * dimBlend).toFixed(3);
      }
      if (glowOp !== lastGlowOp) { lastGlowOp = glowOp; cvGlow.style.opacity = glowOp; }

      // Advance seating animation & 25-point path boost timers
      if (seat.active) {
        seat.t += dt;
        if (seat.t >= seat.dur) seat.active = false;
      }
      if (pathBoost > 0) {
        pathBoost = Math.max(0, pathBoost - dt * 1.85);
      }

      // Render dynamic canvas (cup crescents, path boost, marbles, comet head, effects)
      var c = ctxF, i;
      c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, px, px); unit(c);

      var liveCup = (mb.state === 'settling' || mb.state === 'captured') ? mb.cup : 0;

      // Tilt-dependent uneven bright crescents on unoccupied cups
      drawCupCrescents(c, tx, ty, key, occupied, liveCup);

      // Brief brightening of the whole lit path on a 25-point capture
      if (pathBoost > 0 && progress > 1) {
        c.save(); c.lineJoin = 'round'; c.lineCap = 'round';
        tracePath(c, progress);
        c.lineWidth = 28; c.strokeStyle = 'rgba(255,214,110,' + (0.34 * pathBoost).toFixed(3) + ')'; c.stroke();
        tracePath(c, progress);
        c.lineWidth = 7.5; c.strokeStyle = 'rgba(255,253,242,' + (0.65 * pathBoost).toFixed(3) + ')'; c.stroke();
        c.restore();
      }

      // Comet head glow at frontier (hides at end & mini pose; ~20% tighter diffuse radius on phones)
      if (rollingHead && fadeHold === null) {
        var hp = B.pathAt(progress);
        var pr = 17.5 + (reduced ? 0 : Math.sin(gtime * 7) * 2.4);
        var outerR = pr * (k < 0.9 ? 1.48 : 1.85);
        var midStop = k < 0.9 ? 0.42 : 0.36;
        var al = 1 - 0.12 * dimBlend;
        var hr = 255, hg = Math.round(251 - 98 * dimBlend), hb = Math.round(240 - 208 * dimBlend);
        var mr = 255, mg = Math.round(214 - 122 * dimBlend), mbc = Math.round(130 - 118 * dimBlend);
        var g = c.createRadialGradient(hp.x, hp.y, 0, hp.x, hp.y, outerR);
        g.addColorStop(0, 'rgba(' + hr + ',' + hg + ',' + hb + ',' + al.toFixed(3) + ')');
        g.addColorStop(midStop, 'rgba(' + mr + ',' + mg + ',' + mbc + ',' + (0.68 * al).toFixed(3) + ')');
        g.addColorStop(1, 'rgba(255,120,24,0)');
        c.fillStyle = g; c.beginPath(); c.arc(hp.x, hp.y, outerR, 0, TAU); c.fill();
      }

      // Reflection angles for marble shading
      var a = tx * VIS_TILT * Math.PI / 180 * 1.5;
      var bAng = ty * VIS_TILT * Math.PI / 180 * 1.5 - pose.rx * Math.PI / 180 * 0.45;

      // Map bump hit times by cup number for captured marble micro-rattle
      var bumpMap = null;
      if (!reduced && bumps.length) {
        bumpMap = {};
        for (i = 0; i < bumps.length; i++) bumpMap[bumps[i].n] = bumps[i].hit;
      }

      // Captured marbles resting in cups (share one cached sprite; micro-rattle + rim glint on impact)
      for (i = 0; i < L.cups.length; i++) {
        var cu = L.cups[i];
        if (occupied[cu.n] && cu.n !== liveCup) {
          var rx = 0, ry = 0, hitGlint = 0;
          if (bumpMap && bumpMap[cu.n] != null) {
            var dtHit = gtime - bumpMap[cu.n];
            if (dtHit >= 0 && dtHit < 0.18) {
              var amp = 1.6 * Math.exp(-dtHit * 18);
              rx = Math.sin(dtHit * 195) * amp;
              ry = Math.cos(dtHit * 155) * amp * 0.75;
              hitGlint = 1 - dtHit / 0.18;
            }
          }
          drawMarble(c, cu.x + rx, cu.y + ry, -PHYS.cupDepth, a, bAng, true, 1, 1, 1);
          if (hitGlint > 0.02) {
            c.beginPath(); c.arc(cu.x, cu.y, RC + 3, 0, TAU);
            c.lineWidth = 2.6; c.strokeStyle = 'rgba(255,246,222,' + (0.48 * hitGlint).toFixed(3) + ')'; c.stroke();
          }
        }
      }

      // Live marble (seating rebound + contact-shadow contraction timed to the moment it seats)
      if (mb.state !== 'none') {
        var mz = mb.state === 'captured' ? -PHYS.cupDepth : (mb.z || 0);
        var scX = 1, scY = 1, seatAmt = 0;
        if (seat.active && !reduced) {
          var su = clamp(seat.t / seat.dur, 0, 1);
          var rebound = Math.sin(su * Math.PI * 2.2) * Math.exp(-su * 4.5) * 0.036;
          scX = 1 + rebound; scY = 1 - rebound * 0.85;
          seatAmt = easeOut(su);
        } else if (mb.state === 'captured') {
          seatAmt = 1;
        }
        drawMarble(c, mb.x, mb.y, mz, a, bAng, mb.state === 'captured' && !seat.active, scX, scY, seatAmt);
      }

      drawFx(c, ctxP, dt);

      // Refresh stored signature using post-update pose so settled next frame skips cleanly
      lastFrameSig = tx.toFixed(4) + ',' + ty.toFixed(4) + '|' +
        pose.rx.toFixed(2) + ',' + pose.rz.toFixed(2) + ',' + pose.s.toFixed(4) + ',' + pose.x.toFixed(4) + ',' + pose.y.toFixed(4) + '|' +
        mb.state + ',' + (mb.x || 0).toFixed(2) + ',' + (mb.y || 0).toFixed(2) + ',' + (mb.z || 0).toFixed(2) + ',' + (mb.cup || 0) + '|' +
        progress.toFixed(1) + '|' + key + '|' + (onPath ? 1 : 0) + '|' +
        (rollingHead && !reduced ? gtime.toFixed(4) : '0') + '|' + bumpSig;

      return true;
    }

    function setPose(name, immediate, deferResize) {   // deferResize: the caller resizes right after (one canvas rebuild, not two)
      poseName = POSES[name] ? name : 'play';
      poseTo = getTargetPose(poseName);
      if (immediate) { pose.rx = poseTo.rx; pose.rz = poseTo.rz; pose.s = poseTo.s; pose.x = poseTo.x; pose.y = poseTo.y; }
      stage.setAttribute('data-pose', poseName);
      occDirty = true; glowDirty = true; dirty = true;
      if (!deferResize) resize();
    }

    function resetGlow() {
      if (px) {
        ctxG.setTransform(1, 0, 0, 1, 0, 0);
        ctxG.globalCompositeOperation = 'source-over';
        ctxG.clearRect(0, 0, px, px);
        ctxO.setTransform(1, 0, 0, 1, 0, 0);
        ctxO.clearRect(0, 0, px, px);
      }
      cvGlow.style.opacity = '';
      lastGlowOp = '';
      lastProgress = -1; lastLitKey = ''; prevLitKey = '';
      lastOccKey = ''; occDirty = true;
      fadeHold = null; dimBlend = 0; pathBoost = 0; glowDirty = true;
      dirty = true;
    }

    function clearFx() {
      fxList.length = 0;
      if (px && hadPop) {
        ctxP.setTransform(1, 0, 0, 1, 0, 0);
        ctxP.clearRect(0, 0, px, px);
        hadPop = false;
      }
      seat.active = false;
      pathBoost = 0;
      dirty = true;
    }

    function setBoard(board) {
      var next = board || E.CLASSIC_BOARD;
      if (next === B) return;
      B = next; L = B.layout; R = L.marble.r; RC = L.cup.r;
      syncChute();
      if (px) {
        k = px / L.board.w;
        buildSphere();
        drawBoard(); drawRailShadows(); drawLid(); drawLitFull();
      }
      resetGlow();
      clearFx();
      dirty = true;
    }

    function invalidate() {
      dirty = true;
    }

    resize();
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(function () { if (px) { drawBoard(); dirty = true; } }).catch(function () {});
    }

    return {
      el: stage, well: well, tray: tray,
      resize: resize, draw: draw, setPose: setPose, setBoard: setBoard, pulse: pulse, spark: spark,
      resetGlow: resetGlow, invalidate: invalidate,
      redraw: function () { if (px) { drawBoard(); drawRailShadows(); drawLid(); drawLitFull(); capDirty = true; liveDirty = true; occDirty = true; glowDirty = true; dirty = true; } },
      clearFx: clearFx,
      setReducedMotion: function (v) { reduced = !!v; dirty = true; },
      get pose() { return poseName; },
      get board() { return B; }
    };
  }

  window.MMRender = { create: create, VIS_TILT: VIS_TILT };
})();
