/* The Best Life board: one journey through all four games.

   Every win is a point, and every point moves your piece one space. The 48 spaces are the 48 cards
   in the deck, so each one collects a card and every fourth one completes a set. Bronze, Silver, Gold
   and the Hall of Fame are 12, 24, 36 and 48 points. After that the piece goes around again.

   Points = wins + 1 for each day visited + 3 for each full week in a row.
   Nothing stores the total. It is always added up from:
     - wins against the computer, kept per opponent by js/record.js
     - `mine`: wins (w) and games played (p) of every other kind
     - `days`: the dates this player opened any of the games
   It all lives on this device, in localStorage. There are no accounts. */
(function () {
  'use strict';
  const Record = window.BLRecord;
  if (!Record) return;
  const BL = (window.BL = window.BL || {});
  const KEY = 'bl-path';

  const SPACES = 48, WEEK_BONUS = 3;
  const TIERS = [
    { at: 0, id: 'start', name: 'Just starting' },
    { at: 12, id: 'bronze', name: 'Bronze' },
    { at: 24, id: 'silver', name: 'Silver' },
    { at: 36, id: 'gold', name: 'Gold' },
    { at: 48, id: 'fame', name: 'Hall of Fame' },
  ];
  const GAMES = [
    { id: 'bl', name: 'Best Life', bots: ['bl_smiley'], kinds: ['bl_online'] },
    { id: 'og', name: 'On Guard', bots: ['og_gentle', 'og_classic', 'og_sharp'], kinds: ['og_online', 'og_local'] },
    { id: 'stt', name: 'Stac-Tac-Toe', bots: ['stt_chill', 'stt_clever', 'stt_master', 'stt_draw'], kinds: ['stt_online', 'stt_local'] },
    { id: 'mm', name: 'Master Maze', bots: [], kinds: ['mm_solo', 'mm_party'] },
  ];
  const KINDS = GAMES.flatMap((g) => g.kinds);
  const FRIENDS = KINDS.filter((k) => k !== 'mm_solo');

  const int = (n) => Math.max(0, Math.floor(Number(n)) || 0);
  const pad = (n) => String(n).padStart(2, '0');
  const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = () => dayKey(new Date());
  const dayAfter = (key, n) => { const [y, m, d] = key.split('-').map(Number); return dayKey(new Date(y, m - 1, d + n)); };
  const isDay = (k) => /^20\d\d-[01]\d-[0-3]\d$/.test(k);
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ------------------------------------------------------------ what this device remembers
     got: online games already counted. track/board: where the piece was last seen in each view */
  const FRESH = { v: 2, mine: {}, days: {}, got: [], track: 0, board: 0, piece: 'pawn' };
  let memory = null; // used only when the browser refuses storage
  function read() {
    if (memory) return memory;
    let s = null;
    try { s = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
    return Object.assign({}, FRESH, { mine: {}, days: {}, got: [] }, s && s.v === 2 ? s : null);
  }
  function change(fn) {
    const s = read(), out = fn(s);
    try { localStorage.setItem(KEY, JSON.stringify(s)); memory = null; } catch (e) { memory = s; }
    return out;
  }

  /* ------------------------------------------------------------ adding it up */
  function streaks(days) {
    const list = Object.keys(days).filter((k) => isDay(k) && k <= today()).sort();
    let run = 0, best = 0, weeks = 0;
    list.forEach((k, i) => {
      run = i && dayAfter(list[i - 1], 1) === k ? run + 1 : 1;
      if (run % 7 === 0) weeks++;
      best = Math.max(best, run);
    });
    const last = list[list.length - 1];
    const now = last === today() || last === dayAfter(today(), -1) ? run : 0;
    return { now, best, points: list.length + weeks * WEEK_BONUS };
  }
  function tally() {
    const b = read(), kind = (k) => ({ w: int((b.mine[k] || {}).w), p: int((b.mine[k] || {}).p) });
    const games = GAMES.map((g) => {
      const t = { id: g.id, name: g.name, w: 0, p: 0 };
      for (const id of g.bots) {
        const r = Record.get(id);
        t.w += r.w;
        t.p += r.w + r.l + (g.id === 'bl' ? r.d : 0); // Stac-Tac-Toe's draws are rounds, not games
      }
      for (const k of g.kinds) { const r = kind(k); t.w += r.w; t.p += r.p; }
      return t;
    });
    const { days } = b, streak = streaks(days);
    const wins = games.reduce((n, g) => n + g.w, 0), played = games.reduce((n, g) => n + g.p, 0);
    return {
      games, wins, played, streak, days, smiley: Record.get('bl_smiley'), points: wins + streak.points,
      friends: FRIENDS.reduce((n, k) => n + kind(k).w, 0), piece: b.piece, track: b.track, board: b.board,
    };
  }
  /** where a number of points puts the piece: space 0 is START, 1-48 are the cards */
  const spaceOf = (p) => (p <= 0 ? 0 : ((p - 1) % SPACES) + 1);
  const lapOf = (p) => (p <= 0 ? 0 : Math.floor((p - 1) / SPACES));
  const tierOf = (p) => TIERS.filter((t) => p >= t.at).pop();
  const nextOf = (p) => TIERS.find((t) => p < t.at);
  const cardOf = (space) => ({ set: BL.SETS[Math.floor((space - 1) / 4)], n: (space - 1) % 4 });
  function goalText(p) {
    const next = nextOf(p);
    if (next) return `${next.at - p} to ${next.name === 'Hall of Fame' ? 'the Hall of Fame' : next.name}`;
    const stars = Math.floor(p / SPACES);
    return `${stars === 1 ? 'Hall of Fame' : `Hall of Fame ×${stars}`}`;
  }

  /* ------------------------------------------------------------ results and visits */
  /** A finished game that isn't against a computer opponent. key: counts an online game only once. */
  function result(kind, won, key) {
    if (!Record.counts || !KINDS.includes(kind)) return;
    const fresh = change((b) => {
      if (key) {
        const id = `${kind}:${key}`;
        if (b.got.includes(id)) return false;
        b.got = b.got.concat(id).slice(-60);
      }
      const r = (b.mine[kind] = b.mine[kind] || { w: 0, p: 0 });
      r.p = int(r.p) + 1;
      if (won) r.w = int(r.w) + 1;
      return true;
    });
    if (fresh) repaint();
  }
  /** today's visit. True the first time it's counted. */
  function checkIn() {
    if (!Record.counts || tally().days[today()]) return false;
    change((s) => { s.days[today()] = 1; });
    return true;
  }
  /* ------------------------------------------------------------ the piece is Smiley. What you unlock is what Smiley wears. */
  const LOOKS = [ // the ids are what earlier versions saved
    { id: 'pawn', name: 'Just Smiley', skin: 'smiley', how: 'Yours from the start', open: () => true },
    { id: 'shoe', name: 'Headband', skin: 'smiley-band', how: '3-day streak', open: (t) => t.streak.best >= 3 },
    { id: 'apple', name: 'Shades', skin: 'smiley-shades', how: '7-day streak', open: (t) => t.streak.best >= 7 },
    { id: 'globe', name: 'Party hat', skin: 'smiley-party', how: '14-day streak', open: (t) => t.streak.best >= 14 },
    { id: 'bolt', name: 'Top hat', skin: 'smiley-top', how: '30-day streak', open: (t) => t.streak.best >= 30 },
    { id: 'heart', name: 'Love glasses', skin: 'smiley-hearts', how: 'Beat another player', open: (t) => t.friends >= 1 },
    { id: 'grin', name: 'Cap', skin: 'smiley-cap', how: 'Beat Smiley 10 times', open: (t) => t.smiley.w >= 10 },
    { id: 'medal', name: 'Crown', skin: 'smiley-crown', how: 'Reach the Hall of Fame', open: (t) => t.points >= SPACES },
  ];
  const lookOf = (t) => { const p = LOOKS.find((x) => x.id === t.piece); return p && p.open(t) ? p : LOOKS[0]; };

  const METAL = { bronze: ['#ffd2a6', '#c9793a', '#7a3f14'], silver: ['#ffffff', '#b9c2d3', '#69738a'], gold: ['#fff6b0', '#ffc91f', '#9a6a00'], fame: ['#fff6b0', '#ffc91f', '#9a6a00'], start: ['#6d70c4', '#4a4ca6', '#23246a'] };
  const STAR = 'M0-1 .29-.4.95-.31.48.15.59.81 0 .5-.59.81-.48.15-.95-.31-.29-.4Z';
  /** a medal, `r` in radius, centred on 0,0 */
  const medalArt = (id, r) => {
    const [hi, mid, lo] = METAL[id];
    if (id === 'fame') return `<circle cy="${r * 0.12}" r="${r}" fill="${lo}"/><circle r="${r}" fill="${mid}"/><circle r="${r * 0.82}" fill="#3a2a9c"/><g transform="scale(${r / 40}) translate(0 33)">${CUP}</g>`;
    return `<circle cy="${r * 0.12}" r="${r}" fill="${lo}"/><circle r="${r}" fill="${mid}"/><circle r="${r * 0.78}" fill="${hi}" opacity=".55"/><path d="${STAR}" transform="scale(${r * 0.6})" fill="${lo}"/>`;
  };
  const CUP = `<path d="M-15-52h-9c0 13 5 19 13 20M15-52h9c0 13-5 19-13 20" fill="none" stroke="#c98a00" stroke-width="5" stroke-linecap="round"/><path d="M-17-58h34c0 22-5 33-12 36v7h8v7h-26v-7h8v-7c-7-3-12-14-12-36Z" fill="#ffc91f" stroke="#8a6200" stroke-width="2" stroke-linejoin="round"/><path d="M-11-54c.5 14 2.500 22 6 27" fill="none" stroke="#fff6b0" stroke-width="4" stroke-linecap="round"/><path d="${STAR}" transform="translate(2 -42) scale(8)" fill="#a87200"/>`;

  /* ------------------------------------------------------------ the short track: win screens, menus, the daily visit
     A flight of twelve steps from the last medal up to the next, in the colors of the cards they collect,
     with Smiley climbing them. */
  const STEP_W = 28.5, FROM_X = 34, DEEP = 106;
  function stepsSVG(at, base) {
    const top = (i) => (i >= 12 ? 38 : 79 - i * 2.9);
    const foot = (p) => { const i = p - base; return { x: i <= 0 ? 17 : i >= 12 ? 374 : FROM_X + (i - 0.5) * STEP_W, y: top(i) }; };
    const medalAt = (p) => TIERS[(((p / 12) - 1) % 4) + 1].id, steps = [];
    const block = (x, w, y, r) => `M${x} ${DEEP + 8}V${y + r}Q${x} ${y} ${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${DEEP + 8}Z`;
    for (let p = base + 1; p < base + 12; p++) {
      const { set } = cardOf(spaceOf(p)), i = p - base, x = FROM_X + (i - 1) * STEP_W, y = top(i), cx = x + STEP_W / 2;
      steps.push(`<g class="step-b${p <= at ? ' lit' : ''}" data-n="${p}" style="--c:${set.bg};--d:${set.shade}"><path class="side" d="${block(x, STEP_W + 0.6, y, 4)}"/><path class="top" d="M${x + 2.5} ${y + 2.4}H${x + STEP_W - 2}"/><circle class="disc" cx="${cx}" cy="${y + 15.500}" r="10.400"/><image href="${BL.iconURI(set.icon)}" x="${cx - 8.5}" y="${(y + 7).toFixed(1)}" width="17" height="17"/><path class="edge" d="M${x + STEP_W - 1} ${y + 5}V${DEEP}"/></g>`);
    }
    return { base, foot, html: `<div class="blp-track"><div class="blp-steps"><svg viewBox="0 0 400 ${DEEP}" aria-hidden="true">
      <path class="ledge" d="M-4 ${DEEP + 8}V79H${FROM_X}V${DEEP + 8}Z"/><path class="ledge-top" d="M-4 80.200H${FROM_X}"/>${base ? `<g transform="translate(14 92)">${medalArt(medalAt(base), 6)}</g>` : ''}
      ${steps.join('')}<g class="goal${at >= base + 12 ? ' lit' : ''}" data-n="${base + 12}"><path class="side" d="${block(347.5, 56, 38, 6)}"/><path class="top" d="M352 40.600H400"/><g transform="translate(374 69)"><g class="b">${medalArt(medalAt(base + 12), 17)}</g></g></g></svg></div>
      <div class="blp-climber"><i></i><div></div></div></div>` };
  }
  /** a few sparks off the step Smiley just landed on */
  function sparkle(box, p, f) {
    if (still()) return;
    const el = document.createElement('div'), col = cardOf(spaceOf(p)).set.bg;
    el.className = 'blp-sparks';
    el.style.left = `${f.x / 4}%`; el.style.top = `${(f.y / DEEP) * 100}%`;
    el.innerHTML = [-1, -0.6, 0.6, 1].map((d) => `<i style="--dx:${d * 28}px;--dy:${Math.abs(d) < 1 ? -26 : -10}px;background:${Math.abs(d) < 1 ? '#ffe31a' : col}"></i>`).join('');
    box.append(el);
    setTimeout(() => el.remove(), 700);
  }
  /** draws the track into el and hops the piece to today's total */
  function track(el, opts) {
    if (!el || !BL.SETS) return;
    const o = opts || {}, t = tally(), won = t.points - t.track, tier = tierOf(t.points);
    // show the stretch the last point was on, so a new medal is seen being reached
    const from = still() ? t.points : Math.max(t.points - Math.min(3, Math.max(0, won)), Math.floor(Math.max(0, t.points - 1) / 12) * 12), gain = t.points - from;
    const view = stepsSVG(from, Math.floor(Math.max(0, t.points - 1) / 12) * 12), up = tier.at && t.track < tier.at && t.points >= tier.at;
    const title = o.title || (up ? `${tier.name}!` : won > 0 ? `+${plural(won, 'point')}` : plural(t.points, 'point')), sub = o.sub || (nextOf(t.points) ? goalText(t.points) : t.points === SPACES ? '48 cards collected' : `Hall of Fame, lap ${lapOf(t.points) + 1}`);
    el.classList.add('blp-strip');
    el.classList.remove('scored');
    el.innerHTML = `<span class="blp-say"><b>${title}</b><span>${sub}</span></span>${view.html}`;
    el.setAttribute('aria-label', `Your board. ${title}. ${sub}.`);
    const box = el.querySelector('.blp-track'), man = box.querySelector('.blp-climber'), body = man.lastElementChild;
    body.innerHTML = BL.faceHTML ? BL.faceHTML(lookOf(t).skin) : '';
    const face = body.firstElementChild;
    const place = (f, z, s, lean = 0) => {
      man.style.left = `${f.x / 4}%`; man.style.top = `${(f.y / DEEP) * 100}%`;
      body.style.transform = `translateY(${(-z).toFixed(1)}px) rotate(${lean.toFixed(1)}deg) scale(${(1 / Math.sqrt(s)).toFixed(3)}, ${s.toFixed(3)})`;
      man.firstElementChild.style.transform = `scale(${(1 - z / 44).toFixed(3)})`;
    };
    place(view.foot(from), 0, 1);
    change((s) => { s.track = t.points; });
    if (!gain) return;
    const wait = o.delay == null ? 550 : o.delay;
    if (face) setTimeout(() => { if (face.isConnected && face.look) face.look(28, -8, 500 + gain * 460); }, Math.max(0, wait - 350));
    hop({
      from, to: t.points, ms: 460, delay: wait, alive: () => box.isConnected, at: view.foot, high: 22, move: place,
      land: (p) => {
        const c = box.querySelector(`[data-n="${p}"]`);
        if (c) { c.classList.add('lit', 'hit'); sparkle(box, p, view.foot(p)); }
        if (p >= t.points) { el.classList.add('scored'); if (face && face.react) setTimeout(() => { if (face.isConnected) face.react(up ? 'celebrate' : 'happy', up ? 2600 : 1500); }, 260); }
      },
    });
  }

  /* A hop: crouch, a thrown arc that leans the way it's going, and a landing that squashes and rings out.
     move(place, height, stretch, lean) draws the piece. */
  function hop({ from, to, ms, delay, at, high, move, land, alive, done }) {
    let i = from, t0 = performance.now() + (delay || 0), rest = 0;
    const settle = (t) => 1 - 0.2 * Math.exp(-t / 95) * Math.cos(t / 34);
    (function tick(now) {
      if (!alive()) return;
      if (rest) { // the last landing takes a moment to die away
        const t = now - rest;
        move(at(to), t < 0 ? 0 : Math.max(0, Math.sin(t / 60) * 5 * Math.exp(-t / 90)), settle(Math.max(0, t)), 0);
        if (t < 620) requestAnimationFrame(tick); else move(at(to), 0, 1, 0);
        return;
      }
      let k = (now - t0) / ms;
      while (k >= 1 && !rest) { // a slow frame may cover more than one space
        i++; land(i);
        if (i >= to) { rest = now; if (done) done(); } else { t0 += ms; k -= 1; }
      }
      if (rest) { move(at(to), 0, 0.8, 0); requestAnimationFrame(tick); return; }
      if (k > 0) {
        const a = at(i), b = at(i + 1), dip = 0.16, e = k < dip ? 0 : (k - dip) / (1 - dip), z = 4 * e * (1 - e) * high;
        const stretch = k < dip ? 1 - Math.sin((k / dip) * Math.PI * 0.5) * 0.2 : 1 + Math.abs(1 - 2 * e) * 0.17 - 0.02;
        const lean = clamp((b.x - a.x) * 0.24, -13, 13) * (e < 0.5 ? 1 : 1 - (e - 0.5) * 2.6);
        move({ x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e, h: a.h + (b.h - a.h) * e }, z, stretch, k < dip ? 0 : lean);
      }
      requestAnimationFrame(tick);
    })(performance.now());
  }
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  /* ------------------------------------------------------------ the big board */
  /** The road: rows joined by half circles, from the bottom left up to the Hall of Fame. Every row plus
      its turn is the same number of spaces, so each set's four spaces sit beside its own landmark. */
  function layout(W) {
    const wide = W >= 540, perRow = wide ? 12 : 8, rows = SPACES / perRow;
    const half = wide ? 21 : 19, pitch = wide ? 119 : 120, R = pitch / 2;
    const xL = 14 + half + R, xR = W - xL, run = xR - xL, turn = Math.PI * R, T = (run + turn) / perRow;
    const top = 98, H = top + pitch * rows + half + 30;
    const rowY = (r) => H - 30 - half - r * pitch;
    const point = (s) => {
      if (s < 0) return { x: xL + s, y: rowY(0), nx: 0, ny: -1 };
      const r = Math.min(rows, Math.floor(s / (run + turn))), d = s - r * (run + turn), dir = r % 2 ? -1 : 1;
      const x0 = dir > 0 ? xL : xR, x1 = dir > 0 ? xR : xL;
      if (d <= run) return { x: x0 + dir * d, y: rowY(r), nx: 0, ny: -1 };
      const a = (d - run) / R;
      return { x: x1 + dir * Math.sin(a) * R, y: rowY(r) - R + Math.cos(a) * R, nx: -dir * Math.sin(a), ny: -Math.cos(a) };
    };
    const edge = (s, off) => { const p = point(s); return `${(p.x + p.nx * off).toFixed(1)} ${(p.y + p.ny * off).toFixed(1)}`; };
    const tile = (n) => {
      const a = (n - 1) * T, out = [], back = [];
      // stop a hair short: the road's left and right swap where one row ends and the next begins
      for (let k = 0; k <= 6; k++) { const s = a + 0.01 + ((T - 0.02) * k) / 6; out.push(edge(s, -half)); back.unshift(edge(s, half)); }
      return `M${out.concat(back).join('L')}Z`;
    };
    const foot = (n) => { const p = point(n ? (n - 0.5) * T : -36); return { x: p.x, y: p.y + 5 }; };
    const sites = BL.SETS.map((set, k) => {
      const per = perRow / 4, r = Math.floor(k / per), i = k % per, f = per === 3 ? [0.1, 0.46, 0.83][i] : [0.2, 0.76][i];
      return { set, k, x: r % 2 ? xR - f * run : xL + f * run, y: rowY(r) - half - 32 };
    });
    return { W, H, half, tile, foot, sites, fame: { x: W / 2, y: 84 } };
  }
  function boardSVG(L) {
    const roads = [], tops = [];
    for (let n = 1; n <= SPACES; n++) {
      const set = cardOf(n).set, d = L.tile(n), medal = TIERS.find((q) => q.at === n), p = L.foot(n);
      roads.push(`<path d="${d}" fill="${set.shade}"/>`);
      tops.push(`<g class="blp-tile" data-n="${n}" style="--n:${n}"><path d="${d}" fill="${set.bg}"/><path class="dim" d="${d}"/>${medal ? `<g transform="translate(${p.x} ${p.y - 5})">${medalArt(medal.id, 14)}</g>` : `<circle class="dot" cx="${p.x}" cy="${p.y - 5}" r="4"/>`}</g>`);
    }
    const start = L.foot(0);
    const sites = L.sites.slice().reverse().map(({ set, k, x, y }) => `<g class="blp-site" data-set="${k}" style="--n:${k * 4 + 4}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})">
        <rect class="hit" x="-44" y="-50" width="88" height="82" rx="12"/>
        <ellipse cy="5" rx="31" ry="9.500" fill="${set.shade}"/><ellipse rx="31" ry="9.500" fill="${set.bg}"/><ellipse class="dim" rx="31" ry="9.500"/>
        <g class="stand"><image class="ico" href="${BL.iconURI(set.icon)}" x="-21" y="-39" width="42" height="42"/></g>
        <g class="rays">${[0, 1, 2, 3, 4, 5, 6, 7].map((i) => `<path d="M0-30V-40" transform="translate(0 -22) rotate(${i * 45})"/>`).join('')}</g>
        <text y="26">${set.name[0] + set.name.slice(1).toLowerCase()}</text></g>`).join('');
    return `<svg class="blp-road" viewBox="0 0 ${L.W} ${L.H}" width="${L.W}" height="${L.H}" role="img" aria-label="Board with 48 spaces from Start to the Hall of Fame">
      <g transform="translate(0 9)" class="blp-side">${roads.join('')}</g>
      <circle cx="${start.x}" cy="${start.y + 4}" r="25" fill="#0f1040"/><circle cx="${start.x}" cy="${start.y - 5}" r="25" fill="#fff"/><text class="blp-start" x="${start.x}" y="${start.y - 1}">START</text>
      ${tops.join('')}
      <g class="blp-fame" transform="translate(${L.fame.x} ${L.fame.y})"><ellipse cy="9" rx="86" ry="17" fill="#0f1040"/><ellipse rx="86" ry="17" fill="#ffe31a"/><ellipse class="dim" rx="86" ry="17"/><g class="cup">${CUP}</g><text class="blp-hof" y="7">HALL OF FAME</text></g>
      ${sites}
      <ellipse class="blp-shade" rx="12" ry="4.500" fill="#000" opacity=".4"/></svg>`;
  }

  const X = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="2.600" stroke-linecap="round"/></svg>';
  let here = null, dlg = null, back = null, L = null, shown = 0, walking = false, picked = null;
  const $ = (q) => dlg.querySelector(q);

  function build() {
    if (dlg) return;
    dlg = document.createElement('dialog');
    dlg.className = 'blp';
    dlg.setAttribute('aria-labelledby', 'blpTitle');
    dlg.innerHTML = `<div class="blp-card">
      <header><h2 id="blpTitle">Your Best Life</h2><div class="blp-rank"></div><button class="blp-x" type="button" data-do="close" aria-label="Close">${X}</button></header>
      <div class="blp-body" tabindex="-1">
        <div class="blp-main"><div class="blp-map"></div><div class="blp-found"><div class="blp-got" aria-live="polite"></div></div></div>
        <aside class="blp-info"></aside>
      </div></div>`;
    dlg.addEventListener('click', onClick);
    // keep keys away from the game underneath
    dlg.addEventListener('pointerdown', () => { if (ctx && ctx.state !== 'running') unlockSound(); });
    for (const type of ['keydown', 'keyup']) dlg.addEventListener(type, (e) => e.stopPropagation());
    dlg.addEventListener('close', () => {
      document.dispatchEvent(new Event('bl-path-close'));
      const to = back;
      back = null; walking = false; here = null;
      clearTimeout(lively);
      drawing++; V = null;
      if (solid) solid.onframe = null;
      cast = null;
      if (solid) $('.blp-map').replaceChildren(solid.canvas); else $('.blp-map').innerHTML = ''; // still attached, so it comes straight back
      if (to && to.isConnected) to.focus({ preventScroll: true });
      repaint();
    });
    let wait = 0;
    addEventListener('resize', () => { clearTimeout(wait); wait = setTimeout(() => { if (!dlg.open || !V) return; if (V.resize && solid.wide === ($('.blp-map').clientWidth >= 540)) { V.resize(); follow(spaceOf(shown), 'auto'); } else { walking = false; drawBoard(); } }, 150); });
    dlg.addEventListener('pointerover', (e) => { const b = e.target.closest && e.target.closest('[data-piece]'), f = b && !b.contains(e.relatedTarget) && b.querySelector('bl-face'); if (f && f.react && e.pointerType === 'mouse') f.react('happy', 900); });
    // the board leans a touch with the pointer
    dlg.addEventListener('pointermove', (e) => { if (solid && V && e.pointerType === 'mouse') solid.drift((e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1); });
  }
  function open(returnFocus) {
    if (!BL.SETS) return;
    build();
    if (dlg.open) return;
    back = returnFocus || document.activeElement;
    picked = null;
    const host = document.fullscreenElement || document.querySelector('.play-stage.fs') || document.body;
    if (dlg.parentNode !== host) host.append(dlg);
    dlg.showModal();
    document.dispatchEvent(new Event('bl-path-open'));
    const t = tally();
    shown = Math.min(t.board, t.points);
    drawInfo(t);
    $('.blp-info').classList.add('fresh');
    setTimeout(() => $('.blp-info').classList.remove('fresh'), 1400);
    drawBoard(true);
    enliven();
    $('.blp-body').focus({ preventScroll: true });
  }
  /* Two ways to show the board, and the rest of this file can't tell them apart:
       foot(n), px(foot, height) -> where that is and how big things are there, stand(foot, height),
       settle(space, all, justLanded), at(n) -> page pixels, hit(n), built(), perform(k), pals
     `solid` is the 3D one (js/board3d.js, fetched the first time it's wanted). `flat` is drawn here, for
     browsers without WebGL or when that file can't be reached. */
  function flatView(stage, width) {
    L = layout(Math.floor(width));
    stage.innerHTML = boardSVG(L);
    const svg = stage.firstElementChild, shade = svg.querySelector('.blp-shade');
    const site = (k) => svg.querySelector(`[data-set="${k}"]`);
    return {
      el: svg, high: 34, foot: L.foot, pals: [],
      enter() { svg.classList.add('enter'); setTimeout(() => svg.classList.remove('enter'), 1300); },
      px: (at, z) => ({ x: at.x, y: at.y - z, k: 40 }),
      stand(at, z) { shade.setAttribute('transform', `translate(${at.x} ${at.y}) scale(${1 - z / 90})`); if (this.onframe) this.onframe(); },
      settle(space, all, landed) {
        svg.querySelectorAll('.blp-tile').forEach((el) => el.classList.toggle('on', all || +el.dataset.n <= space));
        svg.querySelectorAll('.blp-site').forEach((el) => {
          const have = all ? 4 : clamp(space - el.dataset.set * 4, 0, 4);
          if (landed && have === 4 && !el.classList.contains('on')) el.classList.add('done');
          el.classList.toggle('on', have === 4);
          el.classList.toggle('some', have > 0 && have < 4);
        });
        svg.querySelector('.blp-fame').classList.toggle('on', all);
      },
      at(n) { const r = svg.getBoundingClientRect(), f = L.foot(n); return { x: r.left + f.x, y: r.top + f.y }; },
      hit(n) { const c = svg.querySelector(`[data-n="${n}"]`); if (c) c.classList.add('hit'); },
      built: () => [...svg.querySelectorAll('.blp-site.on')].map((el) => +el.dataset.set),
      perform: (k) => perform(site(k)), pick: (e) => { const el = e.target.closest('.blp-site'); return el ? +el.dataset.set : null; },
      resize: null, busy() {},
    };
  }
  /* The characters: the same living faces as everywhere else, standing on the board. */
  const PIECE = 1.15, HOPPING = 1.32, PAL = 1.02; // in tiles
  function castOf(view, stage, t) {
    const el = document.createElement('div'), pose = { at: null, z: 0, s: 1, lean: 0 };
    el.className = 'blp-cast';
    el.innerHTML = `${view.pals.map((p, i) => `<div data-pal="${p.id}" style="--w:${i}">${BL.faceHTML(p.id)}</div>`).join('')}<div class="me">${BL.faceHTML(lookOf(t).skin)}</div>`;
    stage.append(el);
    const me = el.lastElementChild, pals = view.pals.map((p, i) => ({ ...p, el: el.children[i], face: el.children[i].firstElementChild }));
    const put = (node, p, z, size, s, lean) => {
      const q = view.px(p, z), k = (q.k * size) / 100;
      const at = `translate(${(q.x - 50).toFixed(1)}px, ${(q.y - 79).toFixed(1)}px) rotate(${lean.toFixed(1)}deg) scale(${(k / Math.sqrt(s)).toFixed(4)}, ${(k * s).toFixed(4)})`;
      if (node.was === at) return; // most frames, most of them haven't moved
      node.was = at;
      node.style.transform = at;
      node.style.zIndex = Math.round(view.px(p, 0).y);
    };
    const place = () => { pals.forEach((p) => put(p.el, p.at, 0, PAL, 1, 0)); if (pose.at) put(me, pose.at, pose.z, PIECE + (HOPPING - PIECE) * Math.min(1, pose.z / 14), pose.s, pose.lean); };
    const near = (n, d) => pals.filter((p) => Math.abs(p.n - n) <= d);
    return {
      el, face: me.firstElementChild, pals, place,
      move(at, z, s, lean) { Object.assign(pose, { at, z, s, lean }); },
      wear(skin) { me.firstElementChild.setAttribute('skin', skin); },
      enter() { el.classList.add('enter'); setTimeout(() => el.classList.remove('enter'), 2100); },
      watch() { const r = me.firstElementChild.getBoundingClientRect(); pals.forEach((p) => p.face.lookAt && p.face.lookAt(r.left + r.width / 2, r.top + r.height / 2, 1500)); },
      cheer(n, big) { (big ? pals : near(n, 3)).forEach((p, i) => setTimeout(() => { if (p.face.isConnected) p.face.react(big ? 'celebrate' : 'happy', big ? 2600 : 1300); }, i * 110)); },
    };
  }
  let solid = null, solidFile = null;
  const HOME = document.currentScript ? new URL('.', document.currentScript.src).href : '';
  const load3D = () => (solidFile = solidFile || new Promise((ok) => {
    const tag = document.createElement('script');
    tag.src = `${HOME}board3d.js?v=7`;
    tag.onload = () => ok(window.BLBoard3D || null);
    tag.onerror = () => { solidFile = null; tag.remove(); ok(null); };
    document.head.append(tag);
  }));
  /** how tall the board may be before it would need scrolling. On a phone it scrolls with everything else. */
  const roomFor = (map) => (getComputedStyle($('.blp-body')).display === 'grid' ? map.clientHeight : 0);
  /** the 3D board, built for this size of space. One at a time: whoever asks while it's being built gets the same one. */
  let making = null;
  const build3D = (width, most) => (making = making || window.BLBoard3D.create({ sets: BL.SETS, icon: BL.iconURI, reduced: still(), width, most, budget: () => (dlg && dlg.open ? 13 : 5) }).then((b) => { making = null; solid = b; return b; }, (e) => { making = null; throw e; }));
  async function solidView(map, stage) {
    const width = map.clientWidth, most = roomFor(map), wide = width >= 540;
    if (!solid) await build3D(width, most);
    if (solid.wide !== wide) { solid.dispose(); solid = null; await build3D(width, most); }
    solid.resize(map.clientWidth, roomFor(map));
    stage.append(solid.canvas);
    const b = solid;
    return {
      el: b.canvas, high: 32, foot: b.foot, px: b.px, pals: b.pals, stand: b.stand, settle: b.settle, hit: b.hit, built: b.built, perform: b.perform, enter: b.enter,
      at: (n) => { const r = b.canvas.getBoundingClientRect(), p = b.spot(n); return { x: r.left + p.x, y: r.top + p.y }; },
      pick: (e) => (e.target === b.canvas ? b.pick(e.clientX, e.clientY) : null), set onframe(fn) { b.onframe = fn; },
      resize: () => b.resize(map.clientWidth, roomFor(map)), busy: b.near,
    };
  }
  let V = null, cast = null, drawing = 0;
  async function drawBoard(first) {
    const map = $('.blp-map'), turn = ++drawing, mine = () => turn === drawing && dlg.open;
    let view = null;
    if (!solid) map.innerHTML = ''; else solid.canvas.style.opacity = 0;
    V = cast = null;
    const stage = document.createElement('div');
    stage.className = 'blp-stage';
    try {
      if (!solid) map.innerHTML = '<p class="blp-wait"><i></i><i></i><i></i><span>Setting up the board</span></p>';
      if (!window.BLBoard3D) {
        const lib = await Promise.race([load3D(), new Promise((ok) => setTimeout(ok, 7000))]);
        if (!mine()) return;
        if (!lib) throw new Error('flat');
      }
      if (first) { // let the panel finish opening. Starting sound can hold everything up for a tenth of a second, so it happens while nothing is moving
        if (!still()) await new Promise((ok) => setTimeout(ok, 320));
        if (!mine()) return;
        unlockSound();
        await new Promise((ok) => setTimeout(ok, 30));
      }
      if (!mine()) return;
      view = await solidView(map, stage);
      if (!mine()) return;
      map.replaceChildren(stage);
      view.el.style.opacity = 0;
      view.settle(spaceOf(shown), shown >= SPACES);
      view.el.style.opacity = '';
    } catch (e) {
      if (!mine()) return;
      if (solid) { try { solid.dispose(); } catch (x) {} solid = null; }
      map.replaceChildren(stage);
      stage.innerHTML = '';
      view = flatView(stage, map.clientWidth);
    }
    V = view;
    const t = tally();
    cast = castOf(view, stage, t);
    view.onframe = cast.place;
    settle(shown, true);
    cast.place();
    if (first && !still()) { V.enter(); cast.enter(); }
    follow(spaceOf(shown), 'auto');
    if (t.points > shown) walk(t.points, first ? 1500 : 500);
  }
  /** light the board up to p points. move: stand the piece there. landed: it just got there */
  function settle(p, move, landed) {
    const all = p >= SPACES, space = spaceOf(p);
    if (V) { V.settle(space, all, landed); if (move) stand(V.foot(space), 0, 1); }
    drawRank(p);
    drawFound(p);
  }
  const me = () => (cast && cast.face.react ? cast.face : null);
  function stand(at, z, s, lean = 0) { if (V) { cast.move(at, z, s, lean); V.stand(at, z); } here = at; }
  // on a phone everything scrolls together; with room for two columns each has its own
  const scroller = () => (getComputedStyle($('.blp-body')).display === 'grid' ? $('.blp-map') : $('.blp-body'));
  function follow(space, behavior) {
    if (!V) return;
    const body = scroller(), bar = body.contains($('.blp-found')) ? $('.blp-found').offsetHeight : 0;
    if (V.el.getBoundingClientRect().height <= body.clientHeight - bar + 32) { body.scrollTo({ top: 0, behavior: still() ? 'auto' : behavior }); return; } // it all fits
    const y = V.at(space).y - body.getBoundingClientRect().top + body.scrollTop;
    body.scrollTo({ top: y - body.clientHeight * 0.52, behavior: still() ? 'auto' : behavior });
  }
  function walk(to, delay = 600) {
    const from = shown, n = to - from, seen = () => change((s) => { s.board = to; });
    if (still()) { shown = to; seen(); settle(to, true); follow(spaceOf(to), 'auto'); return; }
    if (!V) return;
    walking = true;
    const view = V;
    setTimeout(() => { if (walking && V === view) view.busy(true); }, Math.max(0, delay - 550));
    hop({
      from, to, ms: Math.max(85, Math.min(430, 3600 / n)), delay, high: view.high,
      alive: () => walking && V === view && dlg.open,
      at: (p) => view.foot(spaceOf(p)), move: stand,
      land(p) {
        shown = p;
        settle(p, false, true);
        const space = spaceOf(p), tier = TIERS.find((q) => q.at === p && p);
        view.hit(space);
        if (tier && p > to - 12) cheer(tier);
        const f = me();
        if (f) { if (p === to) setTimeout(() => { if (f.isConnected) f.react(tier || space % 4 === 0 ? 'celebrate' : pick(['happy', 'wink', 'happy']), tier ? 3000 : 1700); }, 280); else f.look(space % 32 > 16 ? -26 : 26, -4, 500); }
        cast.watch(); cast.cheer(space, !!tier);
        if (p === to) dealCard(space);
        chime(tier ? 'tier' : space % 4 === 0 ? 'set' : 'step', p - from);
        if (p % 3 === 0 || p === to) follow(space, 'smooth');
      },
      done() { walking = false; setTimeout(() => { if (V === view && !walking) view.busy(false); }, 1500); seen(); drawInfo(tally()); },
    });
  }
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  /** the card on this space turns over above it, then drops into the bar */
  function dealCard(space) {
    if (still()) return;
    const main = $('.blp-main'), img = $('.blp-got img'), { set } = cardOf(space);
    if (!V || !img) return;
    const at = V.at(space), m = main.getBoundingClientRect(), to = img.getBoundingClientRect();
    const x = clamp(at.x - m.left, 48, m.width - 48), y = Math.max(60, at.y - m.top - 84), tx = to.left - m.left + to.width / 2, ty = to.top - m.top + to.height / 2;
    const el = document.createElement('div');
    el.className = 'blp-deal';
    el.style.setProperty('--c', set.bg);
    el.innerHTML = `<div class="b">BEST<br>LIFE</div><div class="f"><b>${set.name}</b><img src="${BL.iconURI(set.icon)}" alt=""></div>`;
    main.append(el);
    const pos = (px, py, s, ry, rz) => `translate(${px}px, ${py}px) translate(-50%, -50%) perspective(500px) rotateY(${ry}deg) rotate(${rz}deg) scale(${s})`;
    img.style.opacity = 0;
    const go = el.animate([
      { transform: pos(x, y + 66, 0.2, 180, -12), opacity: 0 },
      { transform: pos(x, y, 1, 180, -4), opacity: 1, offset: 0.2, easing: 'cubic-bezier(.4,0,.3,1)' },
      { transform: pos(x, y - 6, 1.12, 0, 3), offset: 0.44 },
      { transform: pos(x, y - 6, 1.08, 0, 0), offset: 0.72, easing: 'cubic-bezier(.5,0,.75,.3)' },
      { transform: pos(tx, ty, 0.42, 0, 8), opacity: 1, offset: 0.97 },
      { transform: pos(tx, ty, 0.3, 0, 8), opacity: 0 },
    ], { duration: 1700, delay: 260, fill: 'both' });
    const end = () => { el.remove(); img.style.opacity = ''; if (img.isConnected && img.animate) img.animate([{ transform: 'scale(.5)' }, { transform: 'scale(1.22)', offset: 0.45 }, { transform: 'none' }], { duration: 420, easing: 'ease-out' }); };
    go.onfinish = end; go.oncancel = end;
  }

  /* Finished landmarks come to life, one at a time. Each moves like the thing it is. */
  const swing = (deg, oy) => ({ o: `0 ${oy}px`, k: [0, deg, -deg * 0.8, deg * 0.55, -deg * 0.3, 0].map((d) => ({ transform: `rotate(${d}deg)` })) });
  const MOVES = {
    medal: { ms: 1300, ...swing(17, -38) }, bell: { ms: 1200, ...swing(24, -36) }, hugface: { ms: 1500, ...swing(9, 4) },
    grin: { ms: 900, k: ['none', 'scale(1.12,.84)', 'translateY(-13px) rotate(-9deg) scale(.95,1.08)', 'translateY(0) scale(1.1,.88)', 'none'].map((transform) => ({ transform })) },
    books: { ms: 850, k: ['none', 'scale(1.06,.88)', 'translateY(-8px) skewX(7deg)', 'skewX(-5deg)', 'skewX(2deg)', 'none'].map((transform) => ({ transform })) },
    shoe: { ms: 1300, k: ['none', 'translateX(-5px) rotate(7deg)', 'translate(12px,-7px) rotate(-11deg)', 'translate(16px,0) rotate(4deg)', 'translate(6px,-6px) rotate(-7deg)', 'none'].map((transform) => ({ transform })) },
    money: { ms: 1500, k: ['none', 'translateY(-6px) scaleX(.84)', 'translateY(-10px) scaleX(1.08)', 'translateY(-13px) scaleX(.84)', 'translateY(-13px) scaleX(1.08)', 'translateY(-5px) scaleX(.9)', 'none'].map((transform) => ({ transform })) },
    mountain: { ms: 1000, k: ['none', 'scale(1.09,.9)', 'scale(.95,1.15)', 'scale(1.03,.97)', 'none'].map((transform) => ({ transform })) },
    apple: { ms: 1100, k: ['none', 'translateX(-7px) rotate(-22deg)', 'translateX(7px) rotate(20deg)', 'translateX(-2px) rotate(-7deg)', 'none'].map((transform) => ({ transform })) },
    globe: { ms: 1200, k: ['none', 'scaleX(.08)', 'none', 'scaleX(.08)', 'none'].map((transform) => ({ transform })) },
    heart: { ms: 1100, k: ['none', 'scale(1.2)', 'scale(.96)', 'scale(1.26)', 'none', 'none'].map((transform) => ({ transform })) },
    bolt: { ms: 750, k: [{ transform: 'none', filter: 'brightness(1)' }, { transform: 'translate(-3px,-7px) scale(1.12)', filter: 'brightness(1.9)' }, { transform: 'translate(3px,2px)', filter: 'brightness(1)' }, { transform: 'scale(1.1)', filter: 'brightness(1.7)' }, { transform: 'none', filter: 'brightness(1)' }] },
  };
  function perform(site) {
    const move = MOVES[BL.SETS[+site.dataset.set].icon], el = site.querySelector('.stand');
    if (!move || still() || !el.animate) return;
    el.style.transformOrigin = move.o || '0 2px';
    el.animate(move.k, { duration: move.ms, easing: 'ease-in-out' });
  }
  /* At rest the board itself is a still picture, which costs nothing. The characters carry it, and every few
     seconds one of the finished pictures shows off. */
  let lively = 0, quiet = 0;
  function enliven() {
    clearTimeout(lively);
    if (!dlg.open || still()) return;
    lively = setTimeout(() => {
      if (!document.hidden && V && cast && !walking) {
        const done = V.built(), f = me(), r = Math.random();
        if (++quiet >= 3 && done.length) { quiet = 0; V.perform(pick(done)); }
        else if (r < 0.4) cast.watch();
        else if (r < 0.7 && cast.pals.length) { const p = pick(cast.pals).face; if (p.react) p.react(pick(['wink', 'happy', 'surprised', 'gg']), 1200); }
        else if (f) f.react(pick(['wink', 'happy']), 1000);
      }
      enliven();
    }, 1300 + Math.random() * 1200);
  }

  function confetti(host) {
    if (still()) return;
    const cv = document.createElement('canvas'), w = host.clientWidth, h = host.clientHeight, dpr = Math.min(devicePixelRatio || 1, 2);
    cv.className = 'blp-confetti'; cv.width = w * dpr; cv.height = h * dpr;
    host.append(cv);
    const c = cv.getContext('2d'), cols = BL.SETS.map((q) => q.bg).concat('#ffe31a', '#ffffff');
    c.scale(dpr, dpr);
    const bits = Array.from({ length: 110 }, (_, i) => ({ x: i % 2 ? -8 : w + 8, y: h * 0.62, vx: (i % 2 ? 1 : -1) * (150 + Math.random() * 430), vy: -330 - Math.random() * 480, r: 4 + Math.random() * 5, a: Math.random() * 6, va: (Math.random() - 0.5) * 14, f: Math.random() * 6, c: pick(cols) }));
    let last = performance.now(), age = 0;
    (function tick(now) {
      const dt = Math.min(0.04, (now - last) / 1000); last = now; age += dt;
      if (age > 3 || !cv.isConnected) return cv.remove();
      c.clearRect(0, 0, w, h);
      for (const b of bits) {
        b.vy += 620 * dt; b.vx *= 1 - 1.3 * dt; b.vy *= 1 - 0.7 * dt; b.x += (b.vx + Math.sin(age * 5 + b.f) * 26) * dt; b.y += b.vy * dt; b.a += b.va * dt;
        c.save(); c.globalAlpha = Math.min(1, (3 - age) * 2); c.translate(b.x, b.y); c.rotate(b.a); c.scale(1, Math.cos(age * 9 + b.f)); c.fillStyle = b.c; c.fillRect(-b.r, -b.r * 0.6, b.r * 2, b.r * 1.2); c.restore();
      }
      requestAnimationFrame(tick);
    })(last);
  }
  function cheer(tier) {
    confetti($('.blp-card'));
    const el = document.createElement('div');
    el.className = 'blp-cheer';
    el.innerHTML = `<svg viewBox="-60 -60 120 120" aria-hidden="true">${Array.from({ length: 12 }, (_, i) => `<path class="beam" d="M0-34 5-58H-5Z" transform="rotate(${i * 30})"/>`).join('')}${medalArt(tier.id, 30)}</svg><b>${tier.name}!</b>`;
    $('.blp-card').append(el);
    setTimeout(() => el.remove(), 2600);
  }

  function drawRank(p) {
    const tier = tierOf(p), next = nextOf(p), from = tier.at, lap = lapOf(p);
    const share = next ? (p - from) / (next.at - from) : (p - lap * SPACES) / SPACES;
    $('.blp-rank').innerHTML = `<svg viewBox="-15 -15 30 31" aria-hidden="true">${medalArt(tier.id, 14)}</svg>
      <div><p><b>${plural(p, 'point')}</b><span>${next ? goalText(p) : lap ? `${goalText(p)}, lap ${lap + 1}` : goalText(p)}</span></p><i><u style="width:${(share * 100).toFixed(1)}%"></u></i></div>`;
  }
  /** the card on the space you're standing on, or the set you tapped */
  function drawFound(p) {
    const el = $('.blp-got'), bar = $('.blp-found');
    if (picked != null) {
      const set = BL.SETS[picked], have = p >= SPACES ? 4 : Math.max(0, Math.min(4, spaceOf(p) - picked * 4));
      bar.style.setProperty('--c', set.bg);
      el.innerHTML = `<img src="${BL.iconURI(set.icon)}" alt=""><div><b>${set.name}<span>${have} of 4 cards</span></b>${have ? `<ul>${set.quotes.slice(0, have).map((q) => `<li>${q}</li>`).join('')}</ul>` : '<p>Reach these four spaces to collect the set.</p>'}</div>
        <button class="blp-x" type="button" data-do="unpick" aria-label="Back to your latest card">${X}</button>`;
      return;
    }
    const space = spaceOf(p);
    if (!space) {
      bar.style.setProperty('--c', '#4a4ca6');
      el.innerHTML = '<div><b>Win a game to move</b><p>Each win is one point and one space. Every space collects a card from the deck.</p></div>';
      return;
    }
    const { set, n } = cardOf(space);
    bar.style.setProperty('--c', set.bg);
    el.innerHTML = `<img src="${BL.iconURI(set.icon)}" alt=""><div><b>${set.name}<span>card ${n + 1} of 4</span></b><p>${set.quotes[n]}</p></div>`;
  }

  function drawInfo(t) {
    const day = t.streak.now ? ((t.streak.now - 1) % 7) + 1 : 0, s = t.smiley;
    const rate = t.played ? Math.round((t.wins / t.played) * 100) : 0;
    const now = lookOf(t);
    const left = 7 - day;
    const vs = s.w + s.l ? (s.w / (s.w + s.l)) * 100 : 50;
    $('.blp-info').innerHTML = `
      <section class="blp-streak"><h3>${t.streak.now ? `${t.streak.now}-day streak` : 'Daily streak'}</h3>
        <ol aria-hidden="true">${[1, 2, 3, 4, 5, 6, 7].map((d) => `<li style="--d:${d}" class="${d <= day ? 'on' : ''}${d === day ? ' now' : ''}">+${d === 7 ? 1 + WEEK_BONUS : 1}</li>`).join('')}</ol>
        <p>${left ? `Come back tomorrow for another point. ${left === 1 ? 'Tomorrow is day 7, worth' : 'Day 7 is worth'} ${1 + WEEK_BONUS}.` : `A full week! That was worth ${1 + WEEK_BONUS} points. Tomorrow starts the next one.`}</p></section>
      <section class="blp-pieces"><h3>Dress up Smiley</h3><div role="group" aria-label="What Smiley wears on the board">${LOOKS.map((p) => {
        const ok = p.open(t);
        return `<button type="button" data-piece="${p.id}" aria-pressed="${p === now}" ${ok ? '' : 'aria-disabled="true"'} aria-label="${p.name}${ok ? '' : `, locked. ${p.how}`}">${BL.faceHTML(p.skin, 'idle', '', 'data-still')}<small>${ok ? p.name : p.how}</small></button>`;
      }).join('')}</div></section>
      <section class="blp-nums"><h3 class="sr">Totals</h3><dl><div><dd>${t.played}</dd><dt>Played</dt></div><div><dd>${t.wins}</dd><dt>Won</dt></div><div><dd>${rate}%</dd><dt>Win rate</dt></div><div><dd>${t.streak.best}</dd><dt>Best streak</dt></div></dl></section>
      <section class="blp-vs"><h3>You vs Smiley</h3>
        <div class="row"><span class="you">You</span><b>${s.w}</b><i><u style="width:${vs.toFixed(1)}%"></u></i><b>${s.l}</b><span class="who">${BL.smileyBotHTML(s.w > s.l ? 'worried' : s.w < s.l ? 'smug' : 'idle')}</span></div>
        <p>${s.w + s.l + s.d === 0 ? 'You haven’t played Smiley yet.' : `${s.w === s.l ? 'All square.' : s.w > s.l ? `You’re ahead by ${s.w - s.l}.` : `Smiley is ahead by ${s.l - s.w}.`}${s.d ? ` ${plural(s.d, 'tie')}.` : ''}`}</p></section>
      <section class="blp-games"><h3>Wins by game</h3><ul>${t.games.map((g) => `<li><span>${g.name}</span>${g.p ? `<b>${g.w}</b><small>of ${g.p}</small>` : '<small class="none">Not played yet</small>'}</li>`).join('')}</ul></section>`;
  }

  function onClick(e) {
    if (e.target === dlg) return dlg.close();
    const smiley = e.target.closest('bl-face');
    if (smiley && smiley.poke && !smiley.closest('[data-piece]')) return smiley.poke();
    const k = V ? V.pick(e) : null;
    if (k != null) { if (V.built().includes(k)) { V.perform(k); chime('set'); } picked = picked === k ? null : k; return drawFound(shown); }
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.do === 'close') dlg.close();
    else if (b.dataset.do === 'unpick') { picked = null; drawFound(shown); }
    else if (b.dataset.piece && b.getAttribute('aria-disabled') !== 'true') {
      change((s) => { s.piece = b.dataset.piece; });
      const t = tally();
      if (cast) { cast.wear(lookOf(t).skin); cast.face.react('happy', 1400); }
      drawInfo(t);
      $(`[data-piece="${b.dataset.piece}"]`).focus({ preventScroll: true });
      chime('step', 4);
    }
  }

  /* ------------------------------------------------------------ sound: each game's own mute button applies */
  let ctx = null;
  const page = () => { const p = location.pathname.toLowerCase(); return /\/onguard/.test(p) ? 'og' : /\/stactactoe/.test(p) ? 'stt' : /\/mastermaze/.test(p) ? 'mm' : 'bl'; };
  const muted = () => { try { return localStorage.getItem(`${page()}-sound`) === 'off'; } catch (e) { return false; } };
  function unlockSound() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (muted() || !AC) return;
    try { if (!ctx) { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; ctx = new AC(); } if (ctx.state !== 'running') ctx.resume().catch(() => {}); } catch (e) {}
  }
  function chime(kind, i) {
    if (!ctx || ctx.state !== 'running' || muted() || document.hidden) return;
    const notes = kind === 'step' ? [[60 + [0, 2, 4, 7, 9][i % 5] + 12 * (Math.floor(i / 5) % 2), 0]] : kind === 'set' ? [[72, 0], [76, 0.07], [79, 0.14]] : [[72, 0], [76, 0.1], [79, 0.2], [84, 0.32], [88, 0.32]];
    for (const [m, wait] of notes) {
      const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + 0.01 + wait, len = kind === 'step' ? 0.16 : 0.6;
      o.type = 'triangle'; o.frequency.value = 440 * Math.pow(2, (m - 69) / 12);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.1, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t + len + 0.05);
    }
  }

  /* ------------------------------------------------------------ on the page */
  /** the track under a finished game. Call it after the result is recorded. */
  function finish(el) {
    if (!el || !Record.counts) return;
    if (!el.firstElementChild) {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('data-path', '');
      el.classList.add('blp-end');
      el.append(b);
    }
    track(el.firstElementChild, { delay: 700 });
  }
  function repaint() {
    document.querySelectorAll('[data-path-points]').forEach((el) => { el.textContent = tally().points; });
    if (dlg && dlg.open && !walking) {
      const t = tally();
      drawInfo(t);
      if (t.points > shown) walk(t.points);
      else if (t.points < shown) { shown = t.points; settle(shown, true); }
    }
    const homeTrack = document.getElementById('homePath');
    if (homeTrack && !(dlg && dlg.open) && homeTrack.offsetParent) homeStrip(homeTrack);
  }
  function homeStrip(el, first) {
    const t = tally();
    if (!first && el._at === `${t.points}${t.piece}${t.streak.now}`) return;
    el._at = `${t.points}${t.piece}${t.streak.now}`;
    track(el, first ? { title: `+${Math.max(1, t.points - t.track)} for today`, delay: 1100 } : {});
  }
  const visitText = (t) => (t.streak.now > 1 ? `${t.streak.now}-day streak` : t.wins || t.streak.best > 1 ? 'Visit tomorrow for a streak' : 'Win games to move ahead');

  function greet() {
    const first = checkIn();
    repaint();
    const home = document.getElementById('homePath');
    if (home) { homeStrip(home, first); return; }
    const app = document.getElementById('app');
    if (!first || !app || app.dataset.screen !== 'title') return;
    const t = tally(), el = document.createElement('div');
    el.className = 'blp-toast';
    el.setAttribute('role', 'status');
    el.innerHTML = `<button type="button" data-path></button><button class="blp-x" type="button" aria-label="Dismiss">${X}</button>`;
    document.body.append(el);
    track(el.firstElementChild, { title: `+${Math.max(1, t.points - t.track)} for today`, sub: visitText(t), delay: 1000 });
    const go = () => { if (el.isConnected) { el.classList.add('out'); setTimeout(() => el.remove(), 300); } };
    el.addEventListener('click', go);
    const away = (e) => { if (!el.contains(e.target)) { document.removeEventListener('pointerdown', away, true); go(); } };
    document.addEventListener('pointerdown', away, true);
    // it belongs to the title screen: gone after a moment, or as soon as a game starts
    setTimeout(go, 8000);
    new MutationObserver((_, w) => { if (app.dataset.screen !== 'title') { w.disconnect(); go(); } }).observe(app, { attributes: true, attributeFilter: ['data-screen'] });
  }

  /* Get the board ready before it's asked for: as soon as someone reaches for it, and on a computer whenever the
     page has nothing better to do. A phone only fetches the file early, to go easy on its memory. */
  async function prepare() {
    if (solid || making || (dlg && dlg.open) || !BL.SETS) return;
    const lib = await load3D();
    if (!lib || solid || making || (dlg && dlg.open)) return;
    build();
    if (!dlg.isConnected) document.body.append(dlg);
    // measure the space it will have, without showing anything
    dlg.style.visibility = 'hidden'; dlg.setAttribute('open', '');
    drawRank(tally().points); drawFound(tally().points);
    const map = $('.blp-map'), width = map.clientWidth, most = roomFor(map);
    dlg.removeAttribute('open'); dlg.style.visibility = '';
    if (width) build3D(width, most).catch(() => {});
  }
  /** a real graphics chip, not one the browser is imitating: building ahead would only slow those machines down */
  function quickGraphics() {
    try {
      const c = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true }), ok = !!c;
      if (c) { const x = c.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); }
      return ok;
    } catch (e) { return false; }
  }
  const whenIdle = (fn, ms) => setTimeout(() => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout: 4000 }) : fn()), ms);
  function getAhead() {
    const link = navigator.connection;
    if (link && link.saveData) return;
    whenIdle(() => { if (matchMedia('(hover: hover) and (min-width: 860px)').matches && quickGraphics()) prepare(); else load3D(); }, 1800);
  }
  // reaching for it
  for (const type of ['pointerover', 'touchstart', 'focusin']) document.addEventListener(type, (e) => { if (!solid && !making && e.target.closest && e.target.closest('[data-path]')) prepare(); }, { passive: true });
  Record.onChange(repaint);
  addEventListener('storage', (e) => { if (e.key === KEY) repaint(); });
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-path]');
    if (b) { e.preventDefault(); open(b); }
  });
  const begin = () => {
    greet();
    if (document.getElementById('homePath')) { if (document.readyState === 'complete') getAhead(); else addEventListener('load', getAhead, { once: true }); }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', begin);
  else begin();
  // a tab left open overnight still counts the new day
  document.addEventListener('visibilitychange', () => { if (!document.hidden && checkIn()) repaint(); });

  window.BLPath = { result, finish, open, tally, isOpen: () => !!(dlg && dlg.open) };
})();
