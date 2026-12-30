/* Master Maze — game.js
   The page: screens, turns, scoring display, analytics, storage and the frame loop.
   Physics and rules live in engine.js; drawing in render.js; sound.js and input.js are helpers.
   window.MM.state is always available (read-only). ?test adds hooks for automated play.

   Two rules this file keeps:
   - a finished game is committed (score, best, award, analytics) the instant the engine says
     "gameover"; only the walk to the results screen is delayed;
   - every delay and counter runs on the frame clock of the screen that owns it, so nothing
     ticks behind the pause sheet and nothing fires after its screen has gone. */
(function () {
  'use strict';
  var E = window.MMEngine, S = window.MMSound;
  var TEST = /[?&]test\b/.test(location.search);
  var $ = function (q, r) { return (r || document).querySelector(q); };
  var $$ = function (q, r) { return Array.prototype.slice.call((r || document).querySelectorAll(q)); };
  var app = $('#app'), stage = $('#stage'), stick = $('#stick');
  var reducedMQ = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  var reduced = !!reducedMQ.matches;
  var MARBLES = E.LAYOUT.marble.count;

  /* ------------------------------------------------------------ storage */
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
    raw: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  };
  function readBest() { return Math.max(0, Math.min(E.BEST_POSSIBLE, parseInt(store.get('mm-best', 0), 10) || 0)); }
  function readRecent() { var r = store.get('mm-recent', []); return Array.isArray(r) ? r.filter(function (x) { return x && typeof x.t === 'number'; }) : []; }
  function readDailyDay(key) {
    var d = store.get('mm-daily-' + key, null);
    if (!d || typeof d.best !== 'number' || !isFinite(d.best)) return null;
    return {
      best: Math.max(0, Math.min(125, Math.floor(d.best) || 0)),
      plays: Math.max(1, Math.min(9999, Math.floor(d.plays) || 1)),
      last: Math.max(0, Math.min(125, Math.floor(d.last) || 0)),
      bestResults: Array.isArray(d.bestResults) ? d.bestResults.slice(0, MARBLES) : null
    };
  }
  function readDailyMeta() {
    var m = store.get('mm-daily-meta', null), today = E.todayKey();
    if (!m || typeof m !== 'object') return { bestEver: 0, streak: 0, lastDate: null };
    var ld = E.parseDateKey(m.lastDate);
    if (ld && dateDiffDays(today, ld) > 0) ld = null; // ignore corrupt/future stored lastDate
    var streak = Math.max(0, Math.min(9999, Math.floor(Number(m.streak)) || 0));
    if (!ld) streak = 0;
    return { bestEver: Math.max(0, Math.min(125, Math.floor(Number(m.bestEver)) || 0)), streak: streak, lastDate: ld };
  }
  function dateDiffDays(a, b) {
    if (!a || !b) return 9999;
    var pa = a.split('-'), pb = b.split('-');
    var ta = Date.UTC(+pa[0], +pa[1] - 1, +pa[2]), tb = Date.UTC(+pb[0], +pb[1] - 1, +pb[2]);
    return Math.round((tb - ta) / 86400000);
  }
  function pruneOldDailyKeys() {
    try {
      var keys = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf('mm-daily-') === 0 && E.parseDateKey(k.slice(9))) keys.push(k);
      }
      if (keys.length <= 60) return;
      keys.sort();
      for (var j = 0; j < keys.length - 60; j++) localStorage.removeItem(keys[j]);
    } catch (e) {}
  }
  function recordDailyFinish(key, total, results) {
    var prev = readDailyDay(key), today = E.todayKey();
    var isToday = key === today;
    var isBest = !prev || total > prev.best;
    var dayBest = prev ? Math.max(prev.best, total) : total;
    var plays = Math.min(9999, prev ? prev.plays + 1 : 1);
    var ptsArr = results.map(function (r) { return r.points; });
    var bestResults = isBest ? ptsArr : (prev && prev.bestResults ? prev.bestResults : ptsArr);
    store.set('mm-daily-' + key, { best: dayBest, plays: plays, last: total, bestResults: bestResults, lastResults: ptsArr });
    pruneOldDailyKeys();
    var meta = readDailyMeta();
    var streak = meta.streak;
    // Streaks only advance when completing today's real maze (archived or future dates never alter streak)
    if (isToday) {
      if (meta.lastDate !== key) {
        var diff = dateDiffDays(meta.lastDate, key);
        streak = diff === 1 ? Math.min(9999, meta.streak + 1) : 1;
        meta.lastDate = key;
      } else if (streak < 1) {
        streak = 1;
      }
      meta.streak = streak;
    }
    meta.bestEver = Math.max(meta.bestEver, dayBest);
    store.set('mm-daily-meta', meta);
    return { isBest: isBest, dayBest: dayBest, plays: plays, streak: isToday ? meta.streak : 0, bestEver: meta.bestEver, isToday: isToday };
  }
  var best = readBest();

  /* ------------------------------------------------------------ analytics (never in the demo) */
  var hits = [];
  function hit(key) {
    if (st.mode === 'demo') return;
    if (TEST) hits.push(key);
    // Keep Classic Firebase counters pure (database.rules.json whitelists Classic keys only)
    if (st.boardKind === 'daily') return;
    try { if (window.BL && BL.stats) BL.stats.hit(key); } catch (e) {}
  }

  /* ------------------------------------------------------------ state */
  var initParams = (function () {
    var today = E.todayKey();
    try {
      var sp = new URLSearchParams(location.search);
      if (sp.has('daily')) {
        var v = sp.get('daily');
        var pinned = E.parseDateKey(v);
        // Reject future pinned dates (clamp to today so tomorrow's maze cannot be pre-played or fake streaks)
        if (pinned && dateDiffDays(today, pinned) > 0) pinned = null;
        return { kind: 'daily', dateKey: pinned || today, pinned: pinned && pinned !== today ? pinned : null };
      }
    } catch (e) {}
    var savedKind = store.raw('mm-board-kind') === 'daily' ? 'daily' : 'classic';
    return { kind: savedKind, dateKey: today, pinned: null };
  })();

  var st = {
    screen: 'title', mode: 'demo',
    boardKind: initParams.kind,
    dailyDate: initParams.dateKey,
    pinnedDate: initParams.pinned,
    board: initParams.kind === 'daily' ? E.getDailyBoard(initParams.dateKey) : E.CLASSIC_BOARD,
    game: null,
    viewGame: null,                   // a finished board shown on the results screen
    players: [], turn: 0, partyCount: 2, shown: 0,
    paused: false, sheet: null,
    timers: [], ctlKind: null, testTilt: null, testAuto: 0,
    startPending: null,               // analytics key to fire when play actually begins
    ctlPending: null,                 // first-control key held until then
    permWait: false, awaitingLaunch: false, turnToken: 0,
    demo: { target: 0, wait: 0, order: [], stuck: 0 },
    count: null, freshWait: null, turnPending: false
  };
  st.game = E.createGame(st.board);
  var view = window.MMRender.create(stage);
  view.setBoard(st.board);
  view.setReducedMotion(reduced);
  function viewCall(name) { if (typeof view[name] === 'function') view[name].apply(view, Array.prototype.slice.call(arguments, 1)); }

  var input = window.MMInput.create({
    surface: $('#surface'),
    onFirstUse: function (kind) {
      if (st.mode === 'demo' || st.screen !== 'game' || st.ctlKind) return;
      st.ctlKind = kind;                                    // once per counted game
      var key = kind === 'tilt' ? 'mm_ctlTilt' : kind === 'keys' ? 'mm_ctlKeys' : 'mm_ctlTouch';
      if (st.startPending) st.ctlPending = key;             // steering during the intro: count it only once marble 1 actually rolls
      else hit(key);
    },
    onPause: function () {
      trigger = null;                                       // a key, not a button, opened this
      if (st.sheet === 'how') return closeSheet();
      if (st.screen !== 'game' || st.sheet === 'tilt') return;
      if (st.paused) resume(); else pause();
    },
    onActivity: function () { $('#hint').classList.add('gone'); }
  });

  /* ------------------------------------------------------------ small helpers */
  /* Delays run on game time (ticked by the frame loop), so they hold while the game is paused,
     a sheet is open or the tab is hidden: nothing spawns or ends behind the pause sheet. */
  function later(ms, fn) { var t = { fn: fn, left: ms / 1000 }; st.timers.push(t); return t; }
  function clearTimers() { st.timers.length = 0; }
  function flushTimers() { var ts = st.timers.slice(); st.timers.length = 0; ts.forEach(function (t) { t.fn(); }); }
  function tickTimers(dt) {
    if (st.paused || st.sheet || !st.timers.length) return;
    var due = [], i;
    for (i = st.timers.length - 1; i >= 0; i--) { st.timers[i].left -= dt; if (st.timers[i].left <= 0) due.unshift(st.timers.splice(i, 1)[0]); }
    for (i = 0; i < due.length; i++) due[i].fn();
  }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function awardRange(a) { return a.min + '–' + a.max; }

  /* ------------------------------------------------------------ the stage follows the active screen's board slot */
  var lastRect = null, stageAnim = null, appOrigin = { left: 0, top: 0 };
  /* soft: a scroll moved the slot; only rebuild the canvases if the board actually changed size */
  function placeStage(animate, soft) {
    if (stageAnim) { try { stageAnim.cancel(); } catch (e) {} stageAnim = null; }
    var scr = $('.screen.' + st.screen), slot = scr && $('.board-slot', scr);
    if (!slot) { stage.classList.add('off'); return; }
    var a = app.getBoundingClientRect(), r = slot.getBoundingClientRect();
    appOrigin = { left: a.left, top: a.top };
    var side = Math.floor(Math.min(r.width, r.height));
    if (side < 90) { stage.classList.add('off'); return; }
    var up = 0.5;
    var x = Math.round(r.left - a.left + (r.width - side) / 2), y = Math.round(r.top - a.top + (r.height - side) * up);
    var was = lastRect, wasOff = stage.classList.contains('off');
    stage.classList.remove('off');
    stage.classList.toggle('dim', slot.hasAttribute('data-dim'));
    stage.style.width = stage.style.height = side + 'px';
    stage.style.setProperty('--S', side + 'px');
    stage.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)';
    lastRect = { x: x, y: y, side: side };
    if (!soft || !was || wasOff || was.side !== side) { view.resize(); viewCall('invalidate'); }
    if (animate && was && !wasOff && !reduced && stage.animate && (was.x !== x || was.y !== y || was.side !== side)) {
      try {
        stageAnim = stage.animate([
          { transform: 'translate3d(' + was.x + 'px,' + was.y + 'px,0) scale(' + (was.side / side) + ')' },
          { transform: 'translate3d(' + x + 'px,' + y + 'px,0) scale(1)' }
        ], { duration: 720, easing: 'cubic-bezier(.16,1,.3,1)' });
      } catch (e) {}
    }
  }

  function setScreen(name, opts) {
    if (st.screen === 'results' && name !== 'results') { st.count = null; st.viewGame = null; clearShareTimer(); }
    st.screen = name;
    app.setAttribute('data-screen', name);
    app.setAttribute('data-mode', st.mode);
    view.setPose(name === 'game' ? 'play' : name === 'results' ? 'mini' : 'hero', opts && opts.snap, true);
    placeStage(!(opts && opts.snap));   // resizes the canvases once, at the new slot size
    syncInput();
    var scr = $('.screen.' + name); if (scr) scr.scrollTop = 0;
  }
  function live() { return st.screen === 'game' && !st.paused && !st.sheet; }
  function syncInput() { input.setEnabled(live()); app.setAttribute('data-live', live() ? '1' : '0'); }   // gestures are only suppressed on the live board

  /* ------------------------------------------------------------ Smiley leans out from behind the tray to watch */
  var fan = window.BL && BL.rival ? BL.rival(stage) : null, fanT = 0, fanRect = null, fanRectT = 0;
  function seatFan() {
    fanRect = view.tray.getBoundingClientRect(); fanRectT = performance.now();
    var r = fanRect, over = r.top - (($('.g-score') || app).getBoundingClientRect().bottom), side = innerWidth - r.right;
    if (over >= 62 && innerWidth < innerHeight) { var a = Math.min(r.width * 0.27, over / 0.86); fan.place(r.left + r.width / 2, r.top - a * 0.33, a, 'translateY(85%)'); }
    else if (side >= 74) { var b = Math.min(r.height * 0.2, side / 0.94, 132); fan.place(r.right + b * 0.44, r.top + r.height * 0.58, b, 'translateX(-90%)'); }
    else return fan.show(false);
    fan.show(true);
  }
  function watchFan(now) {
    if (!fan) return;
    if (st.screen !== 'game') { if (fan.on) fan.show(false); return; }
    if (st.paused || st.sheet || now - fanT < 110) return;
    fanT = now;
    if (!fanRect || !fan.on || now - fanRectT > 700) seatFan();
    var m = st.game.marble, w = view.well.getBoundingClientRect(), P = st.board.layout.board;
    fan.look(w.left + m.x / P.w * w.width, w.top + m.y / P.h * w.height, 420);
    if (m.state !== 'rolling') { fan.mood('idle'); return; }
    var near = Math.min.apply(null, st.board.layout.cups.filter(function (c) { return !st.game.occupied[c.n]; }).map(function (c) { return Math.hypot(c.x - m.x, c.y - m.y); }));
    fan.mood(near < 105 && Math.hypot(m.vx, m.vy) > 20 ? 'worried' : 'idle');
  }
  function fanSees(e) {
    if (!fan || !fan.on) return;
    if (!e.onPath) fan.react('oops', 1500);
    else if (e.points >= 20) fan.react('celebrate', 2200);
    else fan.react(e.points >= 10 ? 'happy' : 'wink', 1300);
  }

  /* ------------------------------------------------------------ HUD */
  var odo = $('#odo'), odoH = $('#odoH'), rack = $('#rack'), lamp = $('#lamp'), lampText = $('#lampText'), statusEl = $('#status'), meterFill = $('#meterFill');
  $$('.odo-d b', odo).forEach(function (b) { var h = ''; for (var i = 0; i < 10; i++) h += '<span>' + i + '</span>'; b.innerHTML = h; });
  /* The counter rolls once, smoothly, to the new total; the score is announced once. */
  function setOdo(n, quiet) {
    var d = $$('.odo-d b', odo);
    if (odoH) odoH.hidden = st.board.bestPossible < 100;
    if (d.length >= 3) {
      d[0].style.setProperty('--n', Math.floor(n / 100) % 10);
      d[1].style.setProperty('--n', Math.floor(n / 10) % 10);
      d[2].style.setProperty('--n', n % 10);
    } else {
      d[0].style.setProperty('--n', Math.floor(n / 10) % 10);
      d[1].style.setProperty('--n', n % 10);
    }
    $('#odoSr').textContent = n + (n === 1 ? ' point' : ' points');
    if (!quiet) S.tick();
  }
  function buildMeterTicks() {            // milestone ticks on the path meter: where the big cups' rims light
    var h = '', B = st.board;
    B.milestones.forEach(function (n) {
      var g = B.gates[n];
      if (!isFinite(g)) return;
      h += '<b style="left:' + (Math.max(0, g - E.PHYS.gateSlack) / B.path.length * 100).toFixed(2) + '%" data-n="' + n + '"></b>';
    });
    $('#meterTicks').innerHTML = h;
  }
  buildMeterTicks();
  /* Paused: the wheels stop where they are (mid-roll if need be) and carry on from there. */
  function freezeOdo(on) {
    $$('.odo-d b', odo).forEach(function (b) {
      if (on) { var t = getComputedStyle(b).transform; b.style.transition = 'none'; b.style.transform = t && t !== 'none' ? t : ''; }
      else if (b.style.transition) { b.style.transition = ''; void b.offsetWidth; b.style.transform = ''; }   // rolls on from where it stopped
    });
  }
  function chipClass(r) {
    var fin = st.board.layout.finish.n, big = Math.round(fin * 0.66);
    return r.points > 0 ? 'done' + (r.points >= fin ? ' top' : r.points >= big ? ' big' : '') : 'zero';
  }
  function rackHTML(results, liveIndex) {
    var h = '';
    for (var i = 0; i < MARBLES; i++) {
      var r = results[i];
      if (r) h += '<li class="m ' + chipClass(r) + '" aria-label="Mazarble ' + (i + 1) + ': ' + (r.points > 0 ? r.points + ' points in cup ' + r.cup : 'off the path, cup ' + r.cup + ' pays 0') + '">' + r.points + '</li>';
      else h += '<li class="m ' + (i === liveIndex ? 'live' : 'todo') + '" aria-label="Mazarble ' + (i + 1) + (i === liveIndex ? ': in play' : ': waiting') + '"></li>';
    }
    return h;
  }
  function drawRack(popIndex) {
    var g = st.game;
    rack.innerHTML = rackHTML(g.results, g.marble.state === 'none' || g.marble.state === 'captured' || g.marble.state === 'settling' ? -1 : g.marbleIndex);
    if (popIndex != null && rack.children[popIndex]) rack.children[popIndex].classList.add('pop');
  }
  function ladderHTML(total, full) {
    var B = st.board, cur = total == null ? null : B.awardFor(total);
    return B.awards.slice().reverse().map(function (a) {
      return '<li class="' + (cur === a ? 'on' : '') + '" data-tier="' + a.tier + '"><span class="rg">' + awardRange(a) + '</span><span>' + esc(full ? a.label : a.name) + '</span></li>';
    }).join('');
  }
  var ladderTier = -1;
  function drawLadder(fresh) {
    var el = $('#ladder'), tier = st.board.awardFor(st.game.total).tier;
    el.innerHTML = ladderHTML(st.game.total, false);
    if (!fresh && tier > ladderTier) { var row = $('li.on', el); if (row) row.classList.add('up'); }   // climbed a bracket
    ladderTier = tier;
  }
  $('#howLadder').innerHTML = ladderHTML(null, true);
  function setStatus(html) { statusEl.innerHTML = html; }
  var lampOn = null, lastMeter = -1;
  /* The lamp tells the truth about where the marble is: near the lit line or a lit cup (on), or
     strayed (off). After a drop it keeps that drop's verdict until the next marble rolls in. */
  function updateLamp(force) {
    var g = st.game, B = st.board, on = g.marble.state === 'none' || g.marble.state === 'spawning' ? true : !!g.onPath;
    if (on !== lampOn || force) { lampOn = on; lamp.setAttribute('data-on', on ? '1' : '0'); lampText.textContent = on ? 'On the path' : 'Off the path'; }
    var p = Math.round(g.progress / B.path.length * 200) / 200;
    if (p !== lastMeter) {
      lastMeter = p; meterFill.style.setProperty('--p', p);
      $$('#meterTicks b').forEach(function (b) { b.classList.toggle('on', g.progress > 0.5 && g.progress >= B.gates[+b.getAttribute('data-n')] - E.PHYS.gateSlack); });
    }
  }
  function ctlHint() {
    if (input.tiltState === 'on') return 'Tilt your phone to tilt the maze';
    var coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    return coarse ? 'Drag anywhere to tilt the maze' : 'Drag, or use the arrow keys';
  }
  function refreshTiltKeys() {
    var on = input.tiltState === 'on';
    $('#tiltKeys').hidden = !input.tiltSupported;
    $('#tiltKey').setAttribute('aria-pressed', on ? 'true' : 'false');
    $('#zeroKey').disabled = !on;
    $('#pauseZero').hidden = !on;
    $('#hint').textContent = ctlHint();
    $('#howCtl').textContent = input.tiltSupported ? 'Tilt your phone like the real tray, or drag a finger anywhere on the board.' : 'Drag anywhere to tilt the tray, or use the arrow keys (W A S D works too).';
    $('#hoRule').textContent = on || (input.tiltSupported && store.raw('mm-tilt') === 'on') ? 'Hold the phone comfortably, then tap Ready to set level.' : 'Do not jerk or lift the maze.';
  }

  /* ------------------------------------------------------------ sound button */
  function refreshSound() {
    var on = S.isEnabled();
    var svg = on
      ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4z" fill="currentColor"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.6 7.6 0 0 1 0 11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4z" fill="currentColor"/><path d="M16 9.5l5 5M21 9.5l-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    $$('.sound-btn').forEach(function (b) { b.innerHTML = svg; b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.setAttribute('aria-label', on ? 'Sound on' : 'Sound off'); });
    $('#pauseSound span').textContent = on ? 'Sound on' : 'Sound off';
  }

  /* ------------------------------------------------------------ title + board edition + demo */
  function isArchiveDaily() { return st.boardKind === 'daily' && st.dailyDate !== E.todayKey(); }
  function refreshDailyDate() {
    if (st.pinnedDate) return false;
    var nowKey = E.todayKey();
    if (nowKey !== st.dailyDate) {
      st.dailyDate = nowKey;
      if (st.boardKind === 'daily') st.board = E.getDailyBoard(st.dailyDate);
      return true;
    }
    return false;
  }
  function checkMidnightRollover() {
    if (!refreshDailyDate()) return false;
    if (st.screen === 'title') {
      view.setBoard(st.board);
      refreshBoardChrome();
      if (st.boardKind === 'daily') demoReset();
    } else if (st.screen === 'results' && st.boardKind === 'daily') {
      refreshBoardChrome();
    }
    return true;
  }
  function refreshBoardChrome() {
    var daily = st.boardKind === 'daily', arch = isArchiveDaily(), B = st.board, fin = B.layout.finish.n;
    var dateLbl = E.formatDateKey(st.dailyDate);
    app.setAttribute('data-board', st.boardKind);
    var bClassic = $('[data-act="board-classic"]'), bDaily = $('[data-act="board-daily"]');
    if (bClassic) bClassic.setAttribute('aria-pressed', daily ? 'false' : 'true');
    if (bDaily) bDaily.setAttribute('aria-pressed', daily ? 'true' : 'false');
    if ($('#titleKickerNum')) $('#titleKickerNum').textContent = daily ? (arch ? 'Archive' : 'Daily') : '1972';
    if ($('#titleKickerText')) $('#titleKickerText').textContent = daily ? (dateLbl + ' · ' + B.layout.cups.length + ' cups') : 'The tilt maze';
    if ($('#dailyTag')) $('#dailyTag').textContent = dateLbl + ' · 22 cups';
    if ($('#soloLabel')) $('#soloLabel').textContent = daily ? (arch ? 'Play ' + dateLbl + ' maze' : 'Play daily maze') : 'Play solo';
    if ($('#soloSub')) $('#soloSub').textContent = daily ? (dateLbl + ' · 5 Mazarbles') : '5 Mazarbles';
    if ($('#titleLede')) {
      $('#titleLede').innerHTML = daily
        ? (arch ? esc(dateLbl) + ' archive: larger ' : 'Today\u2019s larger ') + B.layout.cups.length + '-cup maze from START to\u00a0' + fin + '. <em>New layout every day.</em>'
        : 'Guide five Mazarbles, one at a time, from START to\u00a025. <em>Bet you can\u2019t play it just once.</em>';
    }
    if ($('#todayJump')) $('#todayJump').hidden = !arch;
    stage.setAttribute('aria-label', daily
      ? 'The Daily Master Maze board for ' + dateLbl + ': a larger orange playfield with a black path from START to cup ' + fin + ', ' + B.layout.cups.length + ' numbered cups and clear rails'
      : 'The Master Maze board: an orange playfield with a black path from START to cup 25, seventeen numbered cups and clear rails');
    if ($('#rMax')) $('#rMax').textContent = String(B.bestPossible);
    if ($('#howGoal')) $('#howGoal').textContent = 'The best possible on this board is ' + B.bestPossible + ', and to the inventor\u2019s knowledge the maze cannot be humanly mastered.';
    if (odoH) odoH.hidden = B.bestPossible < 100;
    $('#howLadder').innerHTML = ladderHTML(null, true);
    buildMeterTicks();
    refreshBest();
  }
  function setBoardKind(kind, dateKey) {
    var nextKind = kind === 'daily' ? 'daily' : 'classic', today = E.todayKey();
    if (dateKey && E.parseDateKey(dateKey)) {
      var parsed = E.parseDateKey(dateKey);
      // Reject future dates outside ?test mode so normal users cannot pre-play tomorrow
      if (!TEST && dateDiffDays(today, parsed) > 0) parsed = today;
      st.dailyDate = parsed;
      st.pinnedDate = parsed !== today ? parsed : null;
    } else refreshDailyDate();
    var nextBoard = nextKind === 'daily' ? E.getDailyBoard(st.dailyDate) : E.CLASSIC_BOARD;
    var changed = nextKind !== st.boardKind || nextBoard !== st.board;
    st.boardKind = nextKind;
    st.board = nextBoard;
    if (!st.pinnedDate) { try { localStorage.setItem('mm-board-kind', nextKind); } catch (e) {} }
    view.setBoard(st.board);
    refreshBoardChrome();
    if (changed && st.screen === 'title') demoReset();
  }
  function jumpToTodayDaily() {
    st.pinnedDate = null;
    st.dailyDate = E.todayKey();
    st.boardKind = 'daily';
    st.board = E.getDailyBoard(st.dailyDate);
    try {
      localStorage.setItem('mm-board-kind', 'daily');
      if (history.replaceState) {
        var sp = new URLSearchParams(location.search);
        if (sp.has('daily')) {
          sp.delete('daily');
          var q = sp.toString();
          history.replaceState(null, '', location.pathname + (q ? '?' + q : '') + location.hash);
        }
      }
    } catch (e) {}
    view.setBoard(st.board);
    refreshBoardChrome();
    if (st.screen === 'title') demoReset();
  }
  function refreshBest() {
    var streakEl = $('#bestStreak');
    if (st.boardKind === 'daily') {
      var d = readDailyDay(st.dailyDate), meta = readDailyMeta(), arch = isArchiveDaily();
      $('#bestLine').hidden = !(d && d.best > 0);
      if (d && d.best > 0) {
        $('#bestLabel').textContent = arch ? ('Best on ' + E.formatDateKey(st.dailyDate)) : 'Today\u2019s best';
        $('#bestVal').textContent = d.best;
        $('#bestAward').textContent = st.board.awardFor(d.best).name;
        if (streakEl) {
          var showStreak = !arch && meta.streak >= 2;
          streakEl.hidden = !showStreak;
          streakEl.textContent = showStreak ? meta.streak + '-day streak' : '';
        }
      } else if (streakEl) {
        streakEl.hidden = true;
      }
    } else {
      $('#bestLine').hidden = !(best > 0);
      $('#bestLabel').textContent = 'Your best';
      $('#bestVal').textContent = best;
      $('#bestAward').textContent = best > 0 ? E.awardFor(best).name : '';
      if (streakEl) { streakEl.hidden = true; streakEl.textContent = ''; }
    }
  }
  // the signed-in player has a better score from another device
  window.addEventListener('bl-board-best', function () { best = Math.max(best, readBest()); refreshBest(); });
  // another tab finished a better game: take it (never lower)
  window.addEventListener('storage', function (e) {
    if (e.key && e.key !== 'mm-best' && e.key !== 'mm-daily-' + st.dailyDate && e.key !== 'mm-daily-meta') return;
    var b = readBest(); if (b > best) best = b;
    refreshBest();
  });
  function demoReset() {
    var B = st.board;
    st.game = E.createGame(B);
    view.setBoard(B);
    var pool = B.layout.cups.filter(function (c) { return c.n >= 3; }).map(function (c) { return c.n; });
    st.demo.order = pool.sort(function () { return Math.random() - 0.5; });
    st.demo.wait = 0.5; st.demo.target = 0; st.demo.stuck = 0;
    view.clearFx(); viewCall('resetGlow');
    if (reduced) {
      var picks = [B.layout.cups[Math.floor(B.layout.cups.length * 0.25)].n, B.layout.cups[Math.floor(B.layout.cups.length * 0.58)].n, B.layout.cups[B.layout.cups.length - 2].n];
      picks.forEach(function (n) { st.game.dropInto(n); st.game.stepN(400); }); st.game.takeEvents();
    }
  }
  function demoStep(dt) {
    var g = st.game, d = st.demo, fin = st.board.layout.finish.n;
    if (reduced) return;
    if (g.done) { d.wait += dt; if (d.wait > 3.2) demoReset(); return; }
    if (g.canLaunch()) {
      d.wait -= dt;
      if (d.wait <= 0) { d.target = d.order.pop() || fin; while (g.occupied[d.target] && d.order.length) d.target = d.order.pop(); g.launch(); d.stuck = 0; }
      g.step(dt); return;
    }
    var a = E.autopilot(g, d.target, { speed: 330 });
    g.setTilt(a.x, a.y);
    var ev = g.step(dt);
    for (var i = 0; i < ev.length; i++) {
      if (ev[i].type === 'capture') view.pulse(ev[i].cup, ev[i].points, ev[i].onPath);
      else if (ev[i].type === 'settled') d.wait = 0.9;
    }
    d.stuck += dt; if (d.stuck > (st.boardKind === 'daily' ? 60 : 45)) demoReset();        // the autopilot is no master either
  }
  function goTitle() {
    clearTimers(); closeSheet(true);
    freezeOdo(false); st.freshWait = null; st.turnPending = false;
    st.mode = 'demo'; st.paused = false; st.players = []; st.testTilt = null; st.testAuto = 0; st.startPending = null; st.ctlPending = null; st.awaitingLaunch = false; st.turnToken++;
    refreshDailyDate();
    refreshBoardChrome();
    demoReset();
    setScreen('title');
    S.roll(0, 0);
  }

  /* ------------------------------------------------------------ playing */
  function player() { return st.players[st.turn]; }
  function startSolo() {
    clearTimers();
    var rolled = refreshDailyDate();
    if (rolled) refreshBoardChrome();
    st.mode = 'solo'; st.players = [{ name: 'You' }]; st.turn = 0; st.ctlKind = null; st.ctlPending = null;
    st.startPending = st.boardKind === 'daily' ? 'mm_dailyStarted' : 'mm_soloStarted';
    st.rolledNote = rolled && st.boardKind === 'daily';
    maybeAskTilt(beginTurn);
  }
  function startParty(names) {
    clearTimers();
    var rolled = refreshDailyDate();
    if (rolled) refreshBoardChrome();
    st.mode = 'party'; st.turn = 0; st.ctlKind = null; st.ctlPending = null;
    st.players = names.map(function (n) { return { name: n }; });
    st.startPending = st.boardKind === 'daily' ? 'mm_dailyPartyStarted' : 'mm_partyStarted';
    st.rolledNote = rolled && st.boardKind === 'daily';
    maybeAskTilt(showHandoff);
  }
  /* On a phone, offer real tilt the first time; remember the answer. iOS needs the permission
     call to come from a tap, so enableTilt() is always called synchronously in the handler. */
  var afterAsk = null, tiltPromise = null;
  function maybeAskTilt(next) {
    var pref = store.raw('mm-tilt');
    if (!input.tiltSupported || pref === 'off') return next();
    if (pref === 'on') { if (input.tiltState !== 'on') enableTilt(); return next(); }
    afterAsk = next; openSheet('tilt');
  }
  function enableTilt() {
    var p = input.enableTilt(), mine;
    refreshTiltKeys();
    if (!p || !p.then) return;
    st.permWait = true; tiltPromise = mine = p;
    var done = function (state) {
      if (tiltPromise !== mine) return;
      tiltPromise = null; st.permWait = false;
      var failed = state !== 'on';
      if (failed) { try { localStorage.setItem('mm-tilt', 'off'); } catch (e) {} }
      refreshTiltKeys();
      if (st.screen !== 'game') return;
      if (failed) { st.freshWait = null; setStatus('Tilt is not available here. <b>Drag to steer.</b>'); }
      else if (!st.freshWait && st.game.marble.state === 'none') setStatus(marbleLine());
      releaseLaunch();
    };
    p.then(done, function () { done('denied'); });
  }

  function beginTurn(isRestart, waitFresh) {
    clearTimers();
    st.turnToken++;
    st.game = E.createGame(st.board); st.paused = false; st.testTilt = null; st.testAuto = 0; st.viewGame = null; st.farthest = 0;
    view.setBoard(st.board);
    input.resetFirstUse(); view.clearFx(); viewCall('resetGlow');
    if (st.mode === 'party' && isRestart !== true) st.turnPending = true;            // counted once, when this turn's first marble rolls
    st.freshWait = waitFresh && input.tiltState === 'on' ? { left: 1.5 } : null;
    var daily = st.boardKind === 'daily', dLbl = E.formatDateKey(st.dailyDate);
    $('#gWho').innerHTML = st.mode === 'party'
      ? '<b>' + esc(player().name) + '</b> &middot; ' + (daily ? 'Daily &middot; ' : '') + (st.turn + 1) + ' of ' + st.players.length
      : (daily ? '<b>Daily</b> &middot; ' + esc(dLbl) : '<b>Solo</b>');
    buildMeterTicks();
    setOdo(0, true); drawRack(); ladderTier = -1; drawLadder(true); refreshTiltKeys();
    lampOn = null; lastMeter = -1; updateLamp(true);
    $('#hint').classList.remove('gone');
    setScreen('game');
    st.awaitingLaunch = false;
    if (st.permWait) setStatus('Waiting for motion permission…');          // nothing rolls behind the prompt
    else if (st.freshWait) setStatus('Hold steady: <b>setting level…</b>');
    else if (st.rolledNote) { st.rolledNote = false; setStatus('New day — <b>' + esc(dLbl) + ' maze!</b>'); }
    else setStatus(marbleLine());
    later(reduced ? 250 : 950, launchNext);
  }
  function applyTilt(g) {
    if (st.testAuto) { var a = E.autopilot(g, st.testAuto); g.setTilt(a.x, a.y); }
    else if (st.testTilt) g.setTilt(st.testTilt.x, st.testTilt.y);
    else g.setTilt(input.x, input.y);
  }
  function marbleLine() { return 'Mazarble <b>' + Math.min(MARBLES, st.game.results.length + 1) + '</b> of ' + MARBLES + '. Follow the path.'; }
  /* The next marble is due. If the motion-permission prompt is still up, or we are waiting for
     this player's first fresh sensor reading, the launch is held (never dropped) and released
     exactly once when that settles. */
  function launchNext() {
    var g = st.game;
    if (st.screen !== 'game' || g.done || !g.canLaunch()) return;
    if (st.paused) { later(120, launchNext); return; }
    if (st.permWait || st.freshWait) { st.awaitingLaunch = true; return; }
    st.awaitingLaunch = false;
    if (!g.launch()) return;
    if (st.startPending) { hit(st.startPending); st.startPending = null; }           // a game has started when its first marble rolls
    if (st.ctlPending) { hit(st.ctlPending); st.ctlPending = null; }
    if (st.turnPending) { hit('mm_partyTurns'); st.turnPending = false; }
    onEvents(g.takeEvents());
  }
  function releaseLaunch() {
    if (!st.awaitingLaunch || st.permWait || st.freshWait) return;
    st.awaitingLaunch = false;
    if (st.screen === 'game') later(reduced ? 200 : 450, launchNext);
  }
  /* After Ready with tilt on: wait for the first fresh reading of how this player holds the phone
     (that becomes their level). If the sensor stays silent, fall back to drag after 1.5 s. */
  function tickFresh(dt) {
    var f = st.freshWait;
    if (!f || st.screen !== 'game' || st.paused || st.sheet || st.permWait) return;
    if (input.tiltState !== 'on' || input.tiltFresh) { st.freshWait = null; setStatus(marbleLine()); return releaseLaunch(); }
    f.left -= dt;
    if (f.left > 0) return;
    st.freshWait = null;
    input.disableTilt(); refreshTiltKeys();
    setStatus('No motion data from this phone. <b>Drag to steer.</b>');
    releaseLaunch();
  }
  function onEvents(ev) {
    var g = st.game;
    for (var i = 0; i < ev.length; i++) {
      var e = ev[i];
      if (e.type === 'spawn') {
        hit('mm_marbles'); S.spawn(); drawRack(); updateLamp(true);
        setStatus(marbleLine());
      } else if (e.type === 'hit') {
        S.hit(e.strength, e.kind);
        if (e.kind !== 'wall' && e.strength > 0.12) view.spark(e.x, e.y, e.strength, e.kind);
      } else if (e.type === 'dip') {
        // it tips over the lip: only a light tick (a fast skim barely touches). The drop is the capture.
        if (e.speed < 900) S.hit(0.16 + 0.1 * Math.min(1, e.speed / 600), 'rail');
      } else if (e.type === 'capture') {
        hit('mm_cup' + e.cup); if (!e.onPath) hit('mm_offPath');
        st.farthest = Math.max(st.farthest || 0, g.progress);       // the furthest any marble carried the light
        S.drop(); S.haptic(e.onPath ? [18, 40, 12] : 30);
        view.pulse(e.cup, e.points, e.onPath);
        fanSees(e);
        drawRack(e.index); drawLadder(); updateLamp(true);
        if (e.onPath) { setStatus('<b>+' + e.points + '</b> in cup ' + e.cup + '.'); S.score(e.points, (g.board || st.board).layout.finish.n); setOdo(g.total); }
        else { setStatus('<b>Off the path.</b> Cup ' + e.cup + ' pays 0.'); S.offPath(); }
        if (g.results.length >= MARBLES) commitTurn();        // the fifth score is safe the moment it is recorded
      } else if (e.type === 'settled') {
        if (!g.done) later(reduced ? 300 : 780, launchNext);
      } else if (e.type === 'gameover') {
        commitTurn();                                        // everything that must not be lost, now
        later(reduced ? 500 : 1350, afterTurn);              // only the walk to the next screen waits
      }
    }
  }
  /* Exactly once per finished player-game, on the engine's gameover. */
  function commitTurn() {
    var g = st.game, p = player(), B = g.board || st.board;
    if (!p || p.done || g.results.length < MARBLES) return;
    var aw = B.awardFor(g.total);
    p.done = true; p.total = g.total; p.results = g.results.slice(); p.award = aw;
    p.board = { occupied: Object.keys(g.occupied).map(Number), progress: Math.max(st.farthest || 0, g.progress), ref: B };
    hit('mm_aw' + aw.key);
    if (st.mode === 'solo') {
      if (window.BLPath) BLPath.result('mm_solo', aw.tier >= 3);   // nobody to beat but the maze: "Feather Finger" or better wins
      if (B.kind === 'daily') {
        hit('mm_dailyFinished');
        var rec = recordDailyFinish(B.dateKey || st.dailyDate, g.total, g.results);
        p.isBest = rec.isBest;
        p.dailyRec = rec;
        if (window.BLBoard) BLBoard.score('mm_daily_' + (B.dateKey || st.dailyDate), g.total);
      } else {
        hit('mm_soloFinished');
        best = Math.max(best, readBest());                     // another tab may have raised it
        p.isBest = g.total > best;
        if (p.isBest) { best = g.total; hit('mm_newBest'); }
        store.set('mm-best', best);
        if (window.BLBoard) BLBoard.score('mm_classic', g.total);
        var recent = readRecent(); recent.unshift({ t: g.total, d: Date.now() }); store.set('mm-recent', recent.slice(0, 8));
      }
    } else if (st.turn >= st.players.length - 1) {
      hit(B.kind === 'daily' ? 'mm_dailyPartyFinished' : 'mm_partyFinished');
      if (window.BLPath) BLPath.result('mm_party', ranked().filter(function (o) { return o.rank === 1; }).length === 1);
    }
  }
  function afterTurn() {
    var p = player();
    if (!p || !p.done || st.screen !== 'game') return;
    S.roll(0, 0);
    if (st.mode === 'solo') showResults();
    else if (st.turn < st.players.length - 1) { st.turn++; showHandoff(); }
    else showResults();
  }

  /* ------------------------------------------------------------ hand-off */
  function ranked() {           // equal scores share a rank
    var list = st.players.map(function (p, i) { return { p: p, i: i }; }).filter(function (o) { return o.p.done; });
    list.sort(function (a, b) { return b.p.total - a.p.total || a.i - b.i; });
    list.forEach(function (o, k) { o.rank = k > 0 && list[k - 1].p.total === o.p.total ? list[k - 1].rank : k + 1; });
    return list;
  }
  function standingsHTML(sorted) {
    var list, top = -1;
    if (sorted) { list = ranked(); top = list.length ? list[0].p.total : -1; }
    else list = st.players.map(function (p, i) { return { p: p, i: i, rank: i + 1 }; });
    return list.map(function (o) {
      var p = o.p, cls = p.done ? (sorted && p.total === top ? 'win' : '') : 'todo';
      var inner = '<span class="rk">' + o.rank + '</span><span class="nm">' + esc(p.name) + '</span><span class="aw">' + (p.done ? esc(p.award.name) : (o.i === st.turn ? 'Up next' : '')) + '</span><span class="pt">' + (p.done ? p.total : '–') + '</span>';
      if (sorted) return '<li class="' + cls + (o.i === st.shown ? ' cur' : '') + '"><button type="button" data-act="board" data-i="' + o.i + '" aria-pressed="' + (o.i === st.shown ? 'true' : 'false') + '" aria-label="' + esc(p.name) + ', ' + p.total + ' points, ' + esc(p.award.label) + '. Show this board">' + inner + '</button></li>';
      return '<li class="' + cls + '">' + inner + '</li>';
    }).join('');
  }
  function showHandoff() {
    var p = player(), prev = st.turn > 0 ? st.players[st.turn - 1] : null;
    $('#hoNum').textContent = 'Player ' + (st.turn + 1) + ' of ' + st.players.length;
    $('#hoName').textContent = p.name;
    $('#hoLast').hidden = !prev;
    if (prev) $('#hoLast').innerHTML = 'Last turn <b>' + esc(prev.name) + '</b> &middot; <b>' + prev.total + '</b>';
    $('#hoStandings').innerHTML = standingsHTML(false);
    refreshTiltKeys();
    setScreen('handoff');
    S.roll(0, 0);
  }

  /* ------------------------------------------------------------ results */
  /* A read-only board for the renderer: the cups a player filled and how far their last light got. */
  function boardOf(p) {
    var B = (p.board && p.board.ref) || st.board;
    var occ = {}; (p.board ? p.board.occupied : []).forEach(function (n) { occ[n] = true; });
    return { board: B, tilt: { x: 0, y: 0 }, marble: { state: 'none', x: B.layout.start.x, y: -99, vx: 0, vy: 0, z: 0, cup: 0, contact: 0 }, occupied: occ, results: p.results || [], progress: p.board ? p.board.progress : 0, onPath: true, bumps: [], time: 0, total: p.total || 0 };
  }
  function showBoard(i) {
    var p = st.players[i]; if (!p || !p.done) return;
    st.shown = i; st.viewGame = boardOf(p);
    view.setBoard(st.viewGame.board);
    view.clearFx(); viewCall('resetGlow'); viewCall('invalidate');
    $('#rWhose').hidden = st.mode !== 'party';
    $('#rWhose').innerHTML = '<b>' + esc(p.name) + '</b>&rsquo;s board &middot; ' + p.results.map(function (r) { return r.points; }).join(' + ') + ' = ' + p.total;
    if (st.mode === 'party') {
      var rows = $$('#rStandings button[data-act="board"]');
      if (!rows.length) $('#rStandings').innerHTML = standingsHTML(true);
      else rows.forEach(function (b) { var on = +b.getAttribute('data-i') === i; b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.parentNode.classList.toggle('cur', on); });   // in place: focus stays put
    }
  }
  var SHARE_LBL = 'Share daily', shareTimer = null;
  function clearShareTimer() {
    if (shareTimer) { clearTimeout(shareTimer); shareTimer = null; }
  }
  function shareDailyResult(btn) {
    var p = player();
    if (!p || !p.done) return;
    var B = (p.board && p.board.ref) || st.board;
    var dKey = B.dateKey || st.dailyDate, dLbl = E.formatDateKey(dKey);
    var shots = p.results.map(function (r) { return r.points; }).join(' + ');
    var text = 'Master Maze Daily (' + dLbl + '): ' + p.total + '/' + B.bestPossible + ' — ' + p.award.name + ' [' + shots + ']';
    var url = location.origin + location.pathname + '?daily=' + dKey;
    var showMsg = function (lbl) {
      if (!btn) return;
      clearShareTimer();
      btn.textContent = lbl;
      shareTimer = setTimeout(function () { shareTimer = null; if (btn) btn.textContent = SHARE_LBL; }, 2200);
    };
    var copyFallback = function () {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text + '\n' + url).then(function () { showMsg('Copied!'); }, function () { showMsg('Copy unavailable'); });
      } else {
        showMsg('Copy unavailable');
      }
    };
    if (navigator.share) {
      navigator.share({ title: 'Master Maze Daily · ' + dLbl, text: text, url: url }).catch(function (err) {
        if (err && err.name === 'AbortError') return;
        copyFallback();
      });
      return;
    }
    copyFallback();
  }
  var faceT = 0;
  function rFace(mood) { var f = $('#rFace'); if (f) f.setAttribute('data-mood', mood); }
  if ($('#rFace')) $('#rFace').addEventListener('click', function () { if (this.poke) this.poke(); });
  function showResults() {
    clearTimeout(faceT);
    var scr = $('#resultsScreen'), party = st.mode === 'party', daily = st.boardKind === 'daily', arch = isArchiveDaily(), dLbl = E.formatDateKey(st.dailyDate), p, aw, total;
    clearShareTimer();
    if ($('#rMax')) $('#rMax').textContent = String(st.board.bestPossible);
    if (party) {
      var order = ranked(); p = order[0].p; total = p.total; aw = p.award;
      var tied = order.filter(function (o) { return o.rank === 1; });
      $('#rKicker').textContent = (daily ? 'Daily Pass & Play · ' + dLbl + ' · ' : 'Pass & Play · ') + st.players.length + ' players';
      $('#rPre').textContent = tied.length > 1 ? (tied.length === 2 ? tied[0].p.name + ' and ' + tied[1].p.name + ' share the maze and the' : tied.length + ' players share the maze and the') : p.name + ' takes the maze and the';
      st.shown = order[0].i;
    } else {
      p = player(); total = p.total; aw = p.award; st.shown = st.turn;
      $('#rKicker').textContent = daily ? ('Daily · ' + dLbl + ' · five Mazarbles') : 'Solo · five Mazarbles';
      $('#rPre').textContent = 'You have earned the';
    }
    $('#rStandings').hidden = !party; $('#rRack').hidden = party; $('#rTap').hidden = !party;
    $('#rStandings').innerHTML = '';
    $('#rRack').innerHTML = rackHTML(p.results, -1);
    $('#rAward').textContent = aw.label;
    $('#rQuip').textContent = aw.quip;
    $('#rBest').hidden = party;
    if (party) {
      $('#rBest').innerHTML = '';
      $('#rRecent').hidden = true;
      $('#rRecent').textContent = '';
    } else if (daily) {
      var dr = p.dailyRec || readDailyDay(st.dailyDate) || { dayBest: total, plays: 1, streak: 0 };
      var dBestVal = dr.dayBest != null ? dr.dayBest : dr.best;
      $('#rBest').innerHTML = arch
        ? (p.isBest ? '<b>New best</b>' : '') + 'Best on ' + esc(dLbl) + ' ' + dBestVal
        : (p.isBest ? '<b>New daily best</b>' : '') + 'Today\u2019s best ' + dBestVal;
      var info = [];
      if (dr.plays > 1) info.push('Attempt #' + dr.plays + (arch ? '' : ' today'));
      if (!arch && dr.streak >= 2) info.push(dr.streak + '-day streak');
      $('#rRecent').hidden = !info.length;
      $('#rRecent').textContent = info.join(' · ');
    } else {
      $('#rBest').innerHTML = (p.isBest ? '<b>New best</b>' : '') + 'Personal best ' + best;
      var rec = readRecent().slice(1, 6).map(function (r) { return r.t; });
      $('#rRecent').hidden = !rec.length;
      $('#rRecent').textContent = rec.length ? 'Recent: ' + rec.join(' · ') : '';
    }
    if ($('#rShare')) {
      $('#rShare').hidden = !daily || party;
      $('#rShare').textContent = SHARE_LBL;
    }
    scr.setAttribute('data-tier', aw.tier); app.setAttribute('data-tier', aw.tier);
    scr.classList.remove('show', 'reveal');
    showBoard(st.shown);
    if (window.BLPath) BLPath.finish($('#rPath'));      // before the screen is measured, so the board leaves room for it
    setScreen('results');
    void scr.offsetWidth; scr.classList.add('show');
    rFace('thinking');                                       // Smiley follows the count, then has an opinion
    // the total counts up on this screen's clock; the award stamps in with the fanfare when it lands
    $('#rTotal').textContent = reduced ? total : '0';
    st.count = { n: reduced ? total : 0, total: total, acc: 0, step: Math.max(0.014, Math.min(0.06, 0.9 / Math.max(1, total))), tier: aw.tier, hold: reduced || total === 0 ? 0.25 : 0.12 };
  }
  function tickCount(dt) {
    var c = st.count;
    if (!c || st.screen !== 'results' || st.sheet) return;
    if (c.n < c.total) {
      c.acc += dt;
      var was = c.n;
      while (c.acc >= c.step && c.n < c.total) { c.acc -= c.step; c.n++; }
      if (c.n !== was) { $('#rTotal').textContent = c.n; S.tick(); }   // one tick per number shown
      if (c.n < c.total) return;
    }
    c.hold -= dt;
    if (c.hold > 0) return;
    st.count = null;
    $('#resultsScreen').classList.add('reveal');
    var tier = c.tier, mood = ['oops', 'worried', 'smug', 'happy', 'celebrate', 'dizzy'][tier];
    rFace(tier === 5 ? 'surprised' : mood);
    clearTimeout(faceT);
    faceT = setTimeout(function () { rFace(['worried', 'idle', 'idle', 'gg', 'happy', 'dizzy'][tier]); }, tier === 5 ? 900 : 2600);
    S.fanfare(c.tier);
  }

  /* ------------------------------------------------------------ sheets + pause */
  var sheets = { how: $('#howSheet'), pause: $('#pauseSheet'), tilt: $('#tiltSheet') }, sheetReturn = null, lastFocus = null;
  function setInert(on) {            // everything behind an open sheet is out of reach
    $$('#app > .screen, #app > .stage').forEach(function (el) { if (on) el.setAttribute('inert', ''); else el.removeAttribute('inert'); });
  }
  function focusables(root) { return $$('button:not([disabled]):not([hidden]), a[href], input, [tabindex]:not([tabindex="-1"])', root).filter(function (el) { return el.offsetParent !== null; }); }
  function openSheet(name, keepFocus) {
    if (st.sheet && st.sheet !== name) { if (st.sheet === 'pause' && name === 'how') sheetReturn = 'pause'; sheets[st.sheet].hidden = true; }
    else if (keepFocus) sheetReturn = null;               // back from a nested sheet: the first opener still stands
    else { sheetReturn = null; lastFocus = trigger && document.contains(trigger) ? trigger : document.activeElement; }   // Safari does not focus a clicked button, so remember the one that was pressed
    st.sheet = name; sheets[name].hidden = false; $('#scrim').hidden = false; sheets[name].scrollTop = 0;
    setInert(true); syncInput();
    var b = $('.btn-primary', sheets[name]) || focusables(sheets[name])[0];
    if (b) { try { b.focus({ preventScroll: true }); } catch (e) {} }
  }
  function closeSheet(silent) {
    if (!st.sheet) return;
    sheets[st.sheet].hidden = true;
    var was = st.sheet; st.sheet = null;
    if (!silent && sheetReturn) { var r = sheetReturn; sheetReturn = null; return openSheet(r, true); }
    sheetReturn = null;
    $('#scrim').hidden = true; setInert(false);
    if (was === 'pause') st.paused = false;
    syncInput();
    if (lastFocus && lastFocus.focus && document.contains(lastFocus)) { try { lastFocus.focus({ preventScroll: true }); } catch (e) {} }
    lastFocus = null;
  }
  // focus stays inside the open sheet
  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Tab' || !st.sheet) return;
    var f = focusables(sheets[st.sheet]); if (!f.length) { ev.preventDefault(); return; }
    // step explicitly: Safari skips buttons on Tab by default, which would walk focus out of the sheet
    ev.preventDefault();
    var i = f.indexOf(document.activeElement);
    f[i < 0 ? (ev.shiftKey ? f.length - 1 : 0) : (i + (ev.shiftKey ? -1 : 1) + f.length) % f.length].focus();
  });
  function pause() {
    if (st.screen !== 'game' || st.paused) return;
    st.paused = true; S.roll(0, 0);          // only the rumble stops: the menu still clicks
    st.game.setTilt(0, 0);
    freezeOdo(true);
    $('[data-act="restart"] span').textContent = st.mode === 'party' ? (player() && player().done ? 'Continue' : 'Restart turn') : 'Restart';
    $('#pauseNote').textContent = '';
    openSheet('pause');
  }
  function resume() {
    if (!st.paused) return;
    sheetReturn = null; closeSheet(true); st.paused = false;
    freezeOdo(false); viewCall('invalidate');
    lastT = 0; syncInput();
  }

  /* ------------------------------------------------------------ party setup */
  var nameList = $('#nameList');
  function drawNames() {
    var saved = store.get('mm-names', []); if (!Array.isArray(saved)) saved = [];
    var cur = $$('input', nameList).map(function (i) { return i.value; });
    var h = '';
    for (var i = 0; i < st.partyCount; i++) {
      var v = cur[i] != null ? cur[i] : (saved[i] || '');
      h += '<li><i>' + (i + 1) + '</i><input type="text" maxlength="14" autocomplete="off" autocapitalize="words" spellcheck="false" enterkeyhint="done" placeholder="Player ' + (i + 1) + '" aria-label="Player ' + (i + 1) + ' name" value="' + esc(v) + '"></li>';
    }
    nameList.innerHTML = h;
    $('#playerCount').textContent = st.partyCount;
    $('[data-act="fewer"]').disabled = st.partyCount <= 2; $('[data-act="more"]').disabled = st.partyCount >= 6;
  }
  function readNames() {
    var names = $$('input', nameList).map(function (inp, i) { return inp.value.replace(/\s+/g, ' ').trim().slice(0, 14) || 'Player ' + (i + 1); });
    store.set('mm-names', $$('input', nameList).map(function (inp) { return inp.value.trim().slice(0, 14); }));
    return names;
  }

  /* ------------------------------------------------------------ actions */
  var trigger = null;
  function act(name, ev, el) {
    S.unlock();
    trigger = el || null;
    var need = { solo: 'title', party: 'title', 'board-classic': 'title', 'board-daily': 'title', 'today-daily': 'title', fewer: 'setup', more: 'setup', 'party-go': 'setup', ready: 'handoff', again: 'results', board: 'results', 'share-daily': 'results', feedback: 'results', pause: 'game', zero: 'game', tilt: 'game' }[name];
    if (need && st.screen !== need) return;
    if (need && st.sheet && !(name === 'zero' && st.sheet === 'pause')) return;
    if ((name === 'resume' || name === 'restart' || name === 'quit') && st.sheet !== 'pause') return;
    if ((name === 'tilt-yes' || name === 'tilt-no') && st.sheet !== 'tilt') return;
    if (name === 'menu' && (st.sheet || st.screen === 'title')) return;
    if (name === 'how' && st.sheet && st.sheet !== 'pause') return;      // never from behind the tilt question
    var f;
    switch (name) {
      case 'sound': S.setEnabled(!S.isEnabled()); refreshSound(); S.click(); return;
      case 'board-classic': S.click(); return setBoardKind('classic');
      case 'board-daily': S.click(); return setBoardKind('daily');
      case 'today-daily': S.click(); return jumpToTodayDaily();
      case 'share-daily': S.click(); return shareDailyResult(el);
      case 'feedback': S.click(); if (window.BLFeedback) window.BLFeedback.open({ game: 'mm', theme: 'mm', mode: (st.boardKind === 'daily' ? 'daily · ' + st.dailyDate : 'classic') + (st.mode === 'party' ? ' · party' : ' · solo'), returnFocus: el }); return;
      case 'solo': S.click(); return startSolo();
      case 'party': S.click(); st.partyCount = Math.max(2, Math.min(6, st.partyCount)); st.mode = 'demo'; drawNames(); return setScreen('setup');
      case 'fewer': S.click(); st.partyCount = Math.max(2, st.partyCount - 1); return drawNames();
      case 'more': S.click(); st.partyCount = Math.min(6, st.partyCount + 1); return drawNames();
      case 'party-go': S.click(); return startParty(readNames());
      case 'ready': S.click();
        // this player's own level: zero from a fresh reading of how they hold the phone
        if (store.raw('mm-tilt') === 'on' && input.tiltState !== 'on') enableTilt();
        else if (input.tiltState === 'on') { if (input.rezero) input.rezero(); else input.calibrate(); }
        return beginTurn(false, true);
      case 'how': S.click(); return openSheet('how');
      case 'leaders': S.click(); if (window.BLBoard) BLBoard.open({ board: st.boardKind === 'daily' ? 'mm_daily_' + st.dailyDate : 'mm_classic', returnFocus: el }); return;
      case 'close': S.click(); return closeSheet();
      case 'pause': S.click(); return pause();
      case 'resume': S.click(); return resume();
      case 'restart': S.click(); sheetReturn = null; closeSheet(true); st.paused = false; freezeOdo(false);
        if (st.mode === 'party' && player() && player().done) { clearTimers(); return afterTurn(); }   // "Continue": this turn is already in the book
        if (st.mode === 'solo') { st.players = [{ name: 'You' }]; st.turn = 0; st.startPending = st.boardKind === 'daily' ? 'mm_dailyStarted' : 'mm_soloStarted'; st.ctlKind = null; st.ctlPending = null; }   // a fresh game, a fresh record
        return beginTurn(true);
      case 'quit': S.click(); return goTitle();
      case 'menu': S.click(); return goTitle();
      case 'again': S.click();
        if (st.mode === 'party') return startParty(st.players.map(function (p) { return p.name; }));
        return startSolo();
      case 'board': S.click(); return showBoard(+el.getAttribute('data-i'));
      case 'tilt': S.click();
        if (input.tiltState === 'on') { input.disableTilt(); refreshTiltKeys(); } else enableTilt();
        return;
      case 'zero': S.click(); input.calibrate(); setStatus('Zeroed. <b>This is level now.</b>'); $('#pauseNote').textContent = 'Zeroed: this is level now.'; return;
      case 'tilt-yes': S.click(); closeSheet(true); enableTilt(); f = afterAsk; afterAsk = null; if (f) f(); return;
      case 'tilt-no': S.click(); closeSheet(true); try { localStorage.setItem('mm-tilt', 'off'); } catch (e) {} refreshTiltKeys(); f = afterAsk; afterAsk = null; if (f) f(); return;
    }
  }
  app.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('[data-act]');
    if (b && !b.disabled) act(b.getAttribute('data-act'), ev, b);
  });
  $('#scrim').addEventListener('click', function () { if (st.sheet === 'how') closeSheet(); });
  nameList.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Enter') return;
    var inputs = $$('input', nameList), i = inputs.indexOf(ev.target);
    if (i >= 0 && i < inputs.length - 1) inputs[i + 1].focus(); else if (i >= 0) { ev.target.blur(); }
  });
  window.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter' && st.screen === 'results' && !st.sheet && !(ev.target && ev.target.closest && ev.target.closest('button'))) act('again');
    if (ev.key === 'Escape' && st.sheet === 'tilt') act('tilt-no');
  });
  ['pointerdown', 'keydown', 'touchend'].forEach(function (t) { window.addEventListener(t, function () { S.unlock(); }, { passive: true }); });
  // no pinch or double-tap zoom during live play; rules, menus and results can be zoomed
  ['gesturestart', 'gesturechange'].forEach(function (t) { document.addEventListener(t, function (e) { if (live()) e.preventDefault(); }, { passive: false }); });
  document.addEventListener('dblclick', function (e) { if (live() && !(e.target.closest && e.target.closest('input'))) e.preventDefault(); }, { passive: false });

  /* ------------------------------------------------------------ the 4-game switch */
  (function () {
    var sw = $('#gameSwitch'); if (!sw) return;
    var pill = $('.gs-pill', sw), tabBL = $('.gs-bl', sw), tabOG = $('.gs-og', sw), tabSTT = $('.gs-stt', sw), tabMM = $('.gs-mm', sw);
    function placePill(tab) { if (!pill || !tab) return; pill.style.setProperty('--x', tab.offsetLeft + 'px'); pill.style.setProperty('--w', tab.offsetWidth + 'px'); }
    function settle() {
      if (sw.classList.contains('go') || !tabMM.offsetWidth) return;
      placePill(tabMM);
    }
    function arm() { settle(); requestAnimationFrame(function () { requestAnimationFrame(function () { sw.classList.add('ready'); }); }); }
    settle();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(arm, arm); else arm();
    /* snap (no slide) when the tabs change size: rotation, resize, a late font swap */
    function snap() {
      if (sw.classList.contains('go')) return;
      sw.classList.remove('ready'); settle(); void pill.offsetWidth;   // flush so the new spot applies with no transition
      requestAnimationFrame(function () { requestAnimationFrame(function () { sw.classList.add('ready'); }); });
    }
    window.addEventListener('resize', snap);
    if (window.ResizeObserver) new ResizeObserver(snap).observe(tabMM);
    var navTimers = [];
    function go(e, tab, cls, key, wipeCls, wipeHtml) {
      if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      if (sw.classList.contains('go')) return;
      sw.classList.add('ready', 'go', cls); placePill(tab); S.click();
      try { sessionStorage.setItem(key, 'mastermaze'); } catch (err) {}
      navTimers.push(setTimeout(function () {
        var w = document.createElement('div'); w.className = wipeCls; w.setAttribute('aria-hidden', 'true'); w.innerHTML = wipeHtml; document.body.appendChild(w);
        navTimers.push(setTimeout(function () { location.href = tab.href; }, 520));
      }, 380));
    }
    // warm each wipe's display face on hover, so its big word never swaps font mid-slide
    [[tabBL, "400 80px 'Anton'"], [tabOG, "italic 900 80px 'Barlow Condensed'"], [tabSTT, "400 44px 'Archivo Black'"]].forEach(function (t) {
      t[0].addEventListener('pointerenter', function () { if (document.fonts) document.fonts.load(t[1]).catch(function () {}); }, { once: true });
    });
    tabBL.addEventListener('click', function (e) { go(e, tabBL, 'go-bl', 'bl-from', 'bl-wipe', '<i class="w y"></i><i class="w n"><b>BEST LIFE</b></i>'); });
    tabOG.addEventListener('click', function (e) { go(e, tabOG, 'go-og', 'og-from', 'og-wipe', '<i class="r"><b>ON</b></i><i class="b"><b>GUARD</b></i>'); });
    tabSTT.addEventListener('click', function (e) { go(e, tabSTT, 'go-stt', 'stt-from', 'stt-wipe', '<div class="sc-grid"><span>S</span><span>T</span><span>A</span><span>C</span><span></span><span>T</span><span>A</span><span>C</span><span></span><span>T</span><span>O</span><span>E</span></div>'); });
    tabMM.addEventListener('click', function (e) {
      e.preventDefault(); S.click();
      try { tabMM.animate([{ transform: 'none' }, { transform: 'scale(1.06)' }, { transform: 'none' }], { duration: 260, easing: 'ease-out' }); } catch (err) {}
    });
    window.addEventListener('pagehide', function () { navTimers.forEach(clearTimeout); navTimers = []; });
    window.addEventListener('pageshow', function (e) {
      if (!e.persisted) return;
      navTimers.forEach(clearTimeout); navTimers = [];
      $$('.bl-wipe,.og-wipe,.stt-wipe').forEach(function (w) { w.remove(); });
      sw.classList.remove('go', 'go-bl', 'go-og', 'go-stt'); settle();
    });
    var cover = $('#mmCover');
    if (cover) {
      if (document.documentElement.classList.contains('from-other')) {
        requestAnimationFrame(function () { setTimeout(function () { cover.classList.add('out'); setTimeout(function () { cover.remove(); document.documentElement.classList.remove('from-other'); }, 600); }, 70); });
      } else cover.remove();
    }
  })();

  /* ------------------------------------------------------------ frame loop */
  var lastT = 0, rafId = 0, hidden = !!document.hidden, dateCheckAcc = 0;
  function frame(t) {
    rafId = 0;
    if (hidden) return;
    rafId = requestAnimationFrame(frame);
    var dt = lastT ? Math.min(0.05, (t - lastT) / 1000) : 1 / 60; lastT = t;
    tickTimers(dt); tickCount(dt); tickFresh(dt);
    if (st.screen === 'title' && !st.pinnedDate) {
      dateCheckAcc += dt;
      if (dateCheckAcc >= 15) { dateCheckAcc = 0; checkMidnightRollover(); }
    }
    var g = st.game;
    if (st.screen === 'game') {
      input.update(dt);
      if (st.permWait && !st.paused && !st.sheet) S.roll(0, 0);   // frozen behind the motion-permission prompt: nothing rolls or scores
      if (!st.paused && !st.sheet && !st.permWait) {
        applyTilt(g);
        onEvents(g.step(dt));
        g = st.game;
        var mb = g.marble, sp = mb.state === 'rolling' ? Math.hypot(mb.vx, mb.vy) : mb.state === 'settling' ? Math.hypot(mb.vx, mb.vy) * 0.6 : 0;
        S.roll(Math.min(1, sp / 2400), mb.contact && mb.state === 'rolling' ? Math.min(1, sp / 900) : 0);
        updateLamp();
      }
      // joystick ring
      var p = input.pointer;
      if (p && p.down && !st.paused) {
        var a = appOrigin;                                  // cached in placeStage: no forced layout every frame while dragging
        stick.classList.add('on');
        stick.style.transform = 'translate3d(' + (p.ox - a.left) + 'px,' + (p.oy - a.top) + 'px,0)';
        stick.style.setProperty('--m', p.max + 'px');
        var dx = p.x - p.ox, dy = p.y - p.oy, m = Math.hypot(dx, dy); if (m > p.max) { dx *= p.max / m; dy *= p.max / m; }
        stick.style.setProperty('--kx', dx + 'px'); stick.style.setProperty('--ky', dy + 'px');
      } else stick.classList.remove('on');
    } else {
      stick.classList.remove('on');
      if (st.mode === 'demo' && st.screen === 'title' && !st.sheet) demoStep(dt);
    }
    // behind the pause sheet (or any sheet over a game) the picture is frozen: one frame, then nothing
    watchFan(performance.now());
    if (!stage.classList.contains('off')) view.draw(st.screen === 'results' && st.viewGame ? st.viewGame : st.game, st.screen === 'game' && (st.paused || st.sheet) ? 0 : dt);
  }
  function startLoop() { if (!rafId && !hidden) { lastT = 0; rafId = requestAnimationFrame(frame); } }
  document.addEventListener('visibilitychange', function () {
    hidden = document.hidden;
    if (hidden) {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }           // no frames while nobody is looking
      S.roll(0, 0);
      if (st.screen === 'game' && !st.paused && !st.sheet) pause();
      S.suspend();
    } else { S.resume(); checkMidnightRollover(); startLoop(); }
  });
  window.addEventListener('pagehide', function () { S.roll(0, 0); });
  // a screen that scrolls (six-player results on a small phone) carries the board with it
  $$('#app > .screen').forEach(function (scr) { scr.addEventListener('scroll', function () { if (!scr.classList.contains(st.screen)) return; placeStage(false, true); requestAnimationFrame(function () { placeStage(false, true); }); }, { passive: true }); });
  // the app frame itself never scrolls (scrollIntoView can nudge even an overflow:hidden box)
  app.addEventListener('scroll', function () { if (app.scrollTop || app.scrollLeft) { app.scrollTop = 0; app.scrollLeft = 0; placeStage(false); } }, { passive: true });
  var resizeRaf = 0;
  function onResize() { cancelAnimationFrame(resizeRaf); resizeRaf = requestAnimationFrame(function () { placeStage(false); }); }
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', function () { setTimeout(onResize, 250); });
  if (reducedMQ.addEventListener) reducedMQ.addEventListener('change', function (e) { reduced = e.matches; view.setReducedMotion(reduced); if (st.mode === 'demo') demoReset(); });

  /* ------------------------------------------------------------ window.MM */
  var MM = {};
  Object.defineProperty(MM, 'state', {
    enumerable: true,
    get: function () {
      var g = st.game, mb = g.marble, B = st.board;
      var dRec = readDailyDay(st.dailyDate), dMeta = readDailyMeta();
      return {
        mode: st.mode, screen: st.screen, paused: st.paused, sheet: st.sheet,
        boardKind: st.boardKind, boardId: B.id, dailyDate: st.dailyDate, bestPossible: B.bestPossible,
        marbleIndex: g.marbleIndex,
        results: g.results.map(function (r) { return { cup: r.cup, points: r.points, onPath: r.onPath }; }),
        total: g.total, done: g.done,
        marble: { state: mb.state, x: mb.x, y: mb.y, vx: mb.vx, vy: mb.vy, cup: mb.cup },
        tilt: { x: g.tilt.x, y: g.tilt.y }, tiltDeg: { x: g.tilt.x * E.PHYS.maxTiltDeg, y: g.tilt.y * E.PHYS.maxTiltDeg },
        progress: g.progress, pathLength: B.path.length, onPath: g.onPath, lamp: lampOn !== false,
        occupied: Object.keys(g.occupied).map(Number).sort(function (a, b) { return a - b; }),
        player: st.mode === 'party' && st.players[st.turn] ? st.players[st.turn].name : null, turn: st.turn,
        players: st.players.map(function (p) { return { name: p.name, total: p.done ? p.total : null, award: p.done ? p.award.label : null }; }),
        shownBoard: st.viewGame ? { player: st.players[st.shown] ? st.players[st.shown].name : null, occupied: Object.keys(st.viewGame.occupied).map(Number).sort(function (a, b) { return a - b; }), total: st.viewGame.total } : null,
        best: best, dailyBest: dRec ? dRec.best : 0, dailyStreak: dMeta.streak,
        control: st.ctlKind, inputMode: input.mode, sound: S.isEnabled(),
        waitingForPermission: !!st.permWait, waitingForSample: !!st.freshWait, awaitingLaunch: !!st.awaitingLaunch, counting: !!st.count, timers: st.timers.length, looping: !!rafId
      };
    }
  });
  if (TEST) {
    MM.setTilt = function (x, y) { st.testTilt = (x == null) ? null : { x: +x || 0, y: +y || 0 }; };
    MM.place = function (x, y, vx, vy) { return st.screen === 'game' ? st.game.place(x, y, vx, vy) : false; };
    MM.skipIntro = function () { flushTimers(); if (st.screen === 'game') launchNext(); };
    MM.dropInto = function (n, offPath) { if (st.screen !== 'game' || st.paused) return false; var ok = st.game.dropInto(n, !!offPath); if (ok) onEvents(st.game.takeEvents()); return ok; };
    MM.advance = function (seconds) { if (st.screen !== 'game') return; var n = Math.round(seconds * 240); for (var i = 0; i < n; i += 4) { applyTilt(st.game); onEvents(st.game.stepN(4)); } };
    MM.auto = function (n) { st.testAuto = n || 0; };
    MM.setBoardKind = function (kind, dateKey) { setBoardKind(kind, dateKey); };
    MM.hits = hits;
    MM.engine = E;
    MM.input = input;
    MM.view = view;
  }
  try { Object.freeze(MM); } catch (e) {}
  window.MM = MM;

  /* ------------------------------------------------------------ go */
  refreshSound(); refreshTiltKeys(); drawNames();
  refreshBoardChrome(); demoReset();
  setScreen('title', { snap: true });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { placeStage(false); }).catch(function () {});
  window.addEventListener('load', function () { placeStage(false); });
  startLoop();
})();
