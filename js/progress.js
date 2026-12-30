/* The Best Life board: one journey through all four games.

   Every win is a point, and every point moves your piece one space. The 48 spaces are the 48 cards
   in the deck, so each one collects a card and every fourth one completes a set. Bronze, Silver, Gold
   and the Hall of Fame are 12, 24, 36 and 48 points. After that the piece goes around again.

   Points = wins + 1 for each day visited + 3 for each full week in a row.
   Nothing stores the total. It is always added up from:
     - wins against the computer, which js/leaderboard.js already keeps (and syncs) per opponent
     - `mine`: wins (w) and games played (p) of every other kind, counted by this device
     - `days`: the dates this player opened any of the games

   Kept in localStorage per owner ('guest' until someone signs in). Signed-in players also sync to
     progress/<uid> = { dev: { <device>: { <kind>: { w, p } } }, days: { <date>: true }, piece }
   Each device writes only its own counters, so two devices can never overwrite or double-count. */
(function () {
  'use strict';
  const Board = window.BLBoard;
  if (!Board) return;
  const BL = (window.BL = window.BL || {});
  const KEY = 'bl-path';
  const { account } = Board;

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

  /* ------------------------------------------------------------ what this device remembers */
  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY));
      if (s && s.v === 1 && s.b && s.dev) return s;
    } catch (e) {}
    return { v: 1, dev: Math.random().toString(36).slice(2, 12).padEnd(8, '0'), b: {} };
  }
  let memory = null; // used only when the browser refuses storage
  const read = () => memory || load();
  function change(fn) {
    const s = read(), out = fn(s);
    try { localStorage.setItem(KEY, JSON.stringify(s)); memory = null; } catch (e) { memory = s; }
    return out;
  }
  const owner = () => { const who = account.me(); return who ? who.uid : 'guest'; };
  /** got: online games already counted. track/board: where the piece was last seen in each view */
  const bucket = (s, who) => (s.b[who] = Object.assign(
    { mine: {}, days: {}, got: [], track: 0, board: 0, piece: 'pawn', cloud: null }, s.b[who]));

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
    const s = read(), b = bucket(s, owner()), cloud = b.cloud || {};
    const devs = Object.assign({}, cloud.dev), own = devs[s.dev] || {};
    devs[s.dev] = {};
    for (const k of KINDS) {
      const a = b.mine[k] || {}, c = own[k] || {};
      devs[s.dev][k] = { w: Math.max(int(a.w), int(c.w)), p: Math.max(int(a.p), int(c.p)) };
    }
    const kind = (k) => Object.values(devs).reduce((sum, d) => ({ w: sum.w + int((d[k] || {}).w), p: sum.p + int((d[k] || {}).p) }), { w: 0, p: 0 });
    const games = GAMES.map((g) => {
      const t = { id: g.id, name: g.name, w: 0, p: 0 };
      for (const id of g.bots) {
        const r = Board.mine(id);
        t.w += r.w;
        t.p += r.w + r.l + (g.id === 'bl' ? r.d : 0); // Stac-Tac-Toe's draws are rounds, not games
      }
      for (const k of g.kinds) { const r = kind(k); t.w += r.w; t.p += r.p; }
      return t;
    });
    const days = Object.assign({}, cloud.days, b.days), streak = streaks(days);
    const wins = games.reduce((n, g) => n + g.w, 0), played = games.reduce((n, g) => n + g.p, 0);
    return {
      games, wins, played, streak, days, smiley: Board.mine('bl_smiley'), points: wins + streak.points,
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
  /** A finished game that isn't against a leaderboard opponent. key: counts an online game only once. */
  function result(kind, won, key) {
    if (!account.counts || !KINDS.includes(kind)) return;
    const fresh = change((s) => {
      const b = bucket(s, owner());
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
    if (fresh) { repaint(); queueSync(); }
  }
  /** today's visit. True the first time it's counted. */
  function checkIn() {
    if (!account.counts || tally().days[today()]) return false;
    change((s) => { bucket(s, owner()).days[today()] = 1; });
    queueSync();
    return true;
  }
  // The guest's own counts follow the games they choose to add to an account.
  account.onJoin((uid) => change((s) => {
    const from = s.b.guest;
    if (!from) return;
    const to = bucket(s, uid);
    bucket(s, 'guest');
    for (const k in s.b.guest.mine) {
      const r = (to.mine[k] = to.mine[k] || { w: 0, p: 0 });
      r.w = int(r.w) + int(s.b.guest.mine[k].w); r.p = int(r.p) + int(s.b.guest.mine[k].p);
    }
    Object.assign(to.days, s.b.guest.days);
    to.got = to.got.concat(s.b.guest.got).slice(-60);
    to.track = Math.max(to.track, s.b.guest.track); to.board = Math.max(to.board, s.b.guest.board);
    if (to.piece === 'pawn' && s.b.guest.piece !== 'pawn') { to.piece = s.b.guest.piece; to.picked = true; }
    delete s.b.guest;
  }));

  /* ------------------------------------------------------------ following the account */
  let synced = false;
  async function syncNow() {
    const who = account.me();
    if (!account.online || !who || navigator.onLine === false) return;
    const at = `progress/${who.uid}`, put = (path, data) => account.call(`${at}/${path}`, { method: 'PUT', body: JSON.stringify(data) });
    const cloud = (await account.call(at)) || {};
    const todo = change((s) => {
      const b = bucket(s, who.uid), own = (cloud.dev || {})[s.dev] || {};
      b.cloud = cloud;
      if (!b.picked && PIECES.some((p) => p.id === cloud.piece)) b.piece = cloud.piece;
      // never lower a counter: a cleared or restored browser picks up where the account left off
      for (const k in own) b.mine[k] = { w: Math.max(int(own[k].w), int((b.mine[k] || {}).w)), p: Math.max(int(own[k].p), int((b.mine[k] || {}).p)) };
      return {
        dev: s.dev, piece: b.picked ? b.piece : null, days: Object.keys(b.days).filter((d) => !(cloud.days || {})[d]),
        mine: Object.keys(b.mine).some((k) => int((own[k] || {}).p) !== int(b.mine[k].p)) ? b.mine : null,
      };
    });
    if (todo.mine) await put(`dev/${todo.dev}`, todo.mine);
    for (const d of todo.days) await put(`days/${d}`, true);
    if (todo.piece) { await put('piece', todo.piece); change((s) => { bucket(s, who.uid).picked = false; }); }
    synced = who.uid;
    repaint();
  }
  let line = Promise.resolve(), soon = 0;
  function sync() {
    const run = () => (navigator.locks ? navigator.locks.request(KEY, syncNow) : syncNow()).catch(() => {});
    line = line.then(run, run);
    return line;
  }
  function queueSync() { clearTimeout(soon); soon = setTimeout(sync, 400); }

  /* ------------------------------------------------------------ pieces: the deck's icons as cardboard standees */
  const PIECES = [
    { id: 'pawn', name: 'Classic pawn', base: '#e0a800', how: 'Yours from the start', open: () => true },
    { id: 'shoe', name: 'Sneaker', base: '#3e9d37', how: '3-day streak', open: (t) => t.streak.best >= 3 },
    { id: 'apple', name: 'Apple', base: '#c0281c', how: '7-day streak', open: (t) => t.streak.best >= 7 },
    { id: 'globe', name: 'Globe', base: '#2a6fb8', how: '14-day streak', open: (t) => t.streak.best >= 14 },
    { id: 'bolt', name: 'Lightning bolt', base: '#b4174c', how: '30-day streak', open: (t) => t.streak.best >= 30 },
    { id: 'heart', name: 'Heart', base: '#c6509a', how: 'Beat another player', open: (t) => t.friends >= 1 },
    { id: 'grin', name: 'Smiley', base: '#f68a0c', how: 'Beat Smiley 10 times', open: (t) => t.smiley.w >= 10 },
    { id: 'medal', name: 'Medal', base: '#2f3597', how: 'Reach the Hall of Fame', open: (t) => t.points >= SPACES },
  ];
  const pieceOf = (t) => { const p = PIECES.find((x) => x.id === t.piece); return p && p.open(t) ? p : PIECES[0]; };
  const PAWN = `<path d="M0-41c5.800 0 10 4.300 10 9.600 0 3.300-1.600 5.900-4 7.600h1.600a2 2 0 0 1 0 4H5.300C5.600-13 7.800-8.500 12-5v4c0 2.600-24 2.600-24 0v-4c4.200-3.500 6.400-8 6.700-14.800h-2.300a2 2 0 0 1 0-4H-6c-2.400-1.700-4-4.300-4-7.600C-10-36.700-5.800-41 0-41Z" fill="#ffe31a" stroke="#8a6200" stroke-width="1.600"/><path d="M-5.500-34.500c.8-2 2.500-3.300 4.500-3.500" fill="none" stroke="#fff" stroke-width="2.400" stroke-linecap="round"/><path d="M4.800-19.800C5.200-13 7.400-8.500 11.300-5.200v3.700c-1.500 1.200-5 1.500-8 1.600C5-6 4.500-13 2.500-19.800Z" fill="#d99b00" opacity=".55"/>`;
  /** drawn with its foot at 0,0 */
  const pieceArt = (p) => (p.id === 'pawn' ? PAWN
    : `<ellipse cy="1.500" rx="13" ry="5" fill="${p.base}"/><ellipse cy="1.500" rx="13" ry="5" fill="#000" opacity=".32"/><ellipse cy="-1.500" rx="13" ry="5" fill="${p.base}"/><image class="blp-stand" href="${BL.iconURI(p.id)}" x="-19" y="-40" width="38" height="38"/>`);
  const pieceSVG = (p) => `<svg viewBox="-23 -44 46 52" aria-hidden="true">${pieceArt(p)}</svg>`;

  const METAL = { bronze: ['#ffd2a6', '#c9793a', '#7a3f14'], silver: ['#ffffff', '#b9c2d3', '#69738a'], gold: ['#fff6b0', '#ffc91f', '#9a6a00'], fame: ['#fff6b0', '#ffc91f', '#9a6a00'], start: ['#6d70c4', '#4a4ca6', '#23246a'] };
  const STAR = 'M0-1 .29-.4.95-.31.48.15.59.81 0 .5-.59.81-.48.15-.95-.31-.29-.4Z';
  /** a medal, `r` in radius, centred on 0,0 */
  const medalArt = (id, r) => {
    const [hi, mid, lo] = METAL[id];
    return `<circle cy="${r * 0.12}" r="${r}" fill="${lo}"/><circle r="${r}" fill="${mid}"/><circle r="${r * 0.78}" fill="${hi}" opacity=".55"/><path d="${STAR}" transform="scale(${r * 0.6})" fill="${lo}"/>`;
  };
  const CUP = `<path d="M-15-52h-9c0 13 5 19 13 20M15-52h9c0 13-5 19-13 20" fill="none" stroke="#c98a00" stroke-width="5" stroke-linecap="round"/><path d="M-17-58h34c0 22-5 33-12 36v7h8v7h-26v-7h8v-7c-7-3-12-14-12-36Z" fill="#ffc91f" stroke="#8a6200" stroke-width="2" stroke-linejoin="round"/><path d="M-11-54c.5 14 2.500 22 6 27" fill="none" stroke="#fff6b0" stroke-width="4" stroke-linecap="round"/><path d="${STAR}" transform="translate(2 -42) scale(8)" fill="#a87200"/>`;

  /* ------------------------------------------------------------ the short track: win screens, menus, the daily visit */
  const TW = 38; // one space
  function trackSVG(t, at) {
    const from = Math.max(0, spaceOf(at) - 2), cells = [];
    for (let n = from; n <= from + 6; n++) {
      if (n > SPACES) break;
      const x = (n - from) * TW, set = n ? cardOf(n).set : null, medal = TIERS.find((q) => q.at === n && n);
      const col = set ? set.bg : '#ffffff', skew = (dx, y) => `${x + dx + (44 - y) * 0.22},${y}`;
      cells.push(`<g data-n="${n}" class="${n && n > spaceOf(at) ? 'far' : ''}"><polygon points="${skew(1, 57)} ${skew(TW - 1, 57)} ${skew(TW - 1, 50)} ${skew(1, 50)}" fill="${col}"/><polygon points="${skew(1, 57)} ${skew(TW - 1, 57)} ${skew(TW - 1, 50)} ${skew(1, 50)}" fill="#000" opacity=".4"/>
        <polygon class="top" points="${skew(1, 50)} ${skew(TW - 1, 50)} ${skew(TW - 1, 28)} ${skew(1, 28)}" fill="${col}"/>${medal ? `<g transform="translate(${x + TW / 2 + 1} 39)">${medalArt(medal.id, 9)}</g>` : !n ? `<text x="${x + TW / 2 + 1}" y="42.500" text-anchor="middle">START</text>` : ''}</g>`);
    }
    const foot = (n) => (n - from) * TW + TW / 2 + 1;
    return { from, foot, html: `<svg class="blp-track" viewBox="-4 -14 ${TW * 5 + 8} 74" aria-hidden="true">${cells.join('')}<ellipse class="blp-shade" cy="41" rx="10" ry="3.500" fill="#000" opacity=".35"/><g class="blp-piece">${pieceArt(pieceOf(t))}</g></svg>` };
  }
  const tracks = new Map();
  /** draws the track into el and hops the piece to today's total. opts.line: also say what just happened */
  function track(el, opts) {
    if (!el || !BL.SETS) return;
    const o = opts || {}, t = tally(), gain = Math.min(3, Math.max(0, t.points - t.track)), at = t.points - gain;
    const view = trackSVG(t, at), tier = tierOf(t.points);
    tracks.set(el, o);
    const up = tier.at && t.track < tier.at && t.points >= tier.at;
    const won = t.points - t.track;
    const title = o.title || (up ? `${tier.name}!` : won > 0 ? `+${plural(won, 'point')}` : plural(t.points, 'point'));
    const sub = o.sub || (won > 0 ? `${plural(t.points, 'point')}, ${goalText(t.points)}` : goalText(t.points));
    el.classList.add('blp-strip');
    el.innerHTML = `${view.html}<span class="blp-say"><b>${title}</b><span>${sub}</span></span>`;
    el.setAttribute('aria-label', `Your board. ${title}. ${sub}.`);
    const svg = el.querySelector('svg'), man = svg.querySelector('.blp-piece'), shade = svg.querySelector('.blp-shade');
    // Near the end of a lap the window can't start two spaces back, so slide it instead.
    const place = (x, z, s) => { man.setAttribute('transform', `translate(${x} ${43 - z}) scale(${2 - s} ${s})`); shade.setAttribute('cx', x); shade.setAttribute('rx', 10 - z / 5); };
    const start = spaceOf(at);
    place(view.foot(start), 0, 1);
    change((s) => { bucket(s, owner()).track = t.points; });
    if (!gain || lapOf(at) !== lapOf(t.points) || still()) { if (gain) { tracks.delete(el); track(el, Object.assign({}, o, { title, sub })); } return; }
    hop({
      from: 0, to: gain, ms: 420, delay: o.delay == null ? 550 : o.delay, alive: () => svg.isConnected,
      at: (i) => ({ x: view.foot(start + i), y: 0 }), high: 26,
      move: (p, z, s) => place(p.x, z, s),
      land: (i) => { const c = svg.querySelector(`[data-n="${start + i}"]`); if (c) { c.classList.remove('far'); c.classList.add('hit'); } },
    });
  }

  /* one hop at a time from space to space, with a little squash on landing */
  function hop({ from, to, ms, delay, at, high, move, land, alive, done }) {
    let i = from, t0 = performance.now() + (delay || 0);
    (function tick(now) {
      if (!alive()) return;
      const k = Math.max(0, (now - t0) / ms);
      if (k >= 1) {
        i++;
        move(at(i), 0, 1);
        land(i);
        if (i >= to) { if (done) done(); return; }
        t0 += ms;
      } else if (k > 0) {
        const a = at(i), b = at(i + 1), e = k < 0.12 ? 0 : (k - 0.12) / 0.88, z = Math.sin(Math.PI * e) * high;
        const squash = k < 0.12 ? 1 - k * 1.2 : e > 0.92 ? 1 - (e - 0.92) * 1.6 : 1 + Math.sin(Math.PI * e) * 0.07;
        move({ x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e }, z, squash);
      }
      requestAnimationFrame(tick);
    })(performance.now());
  }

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
  function boardSVG(L, t) {
    const roads = [], tops = [];
    for (let n = 1; n <= SPACES; n++) {
      const set = cardOf(n).set, d = L.tile(n), medal = TIERS.find((q) => q.at === n), p = L.foot(n);
      roads.push(`<path d="${d}" fill="${set.shade}"/>`);
      tops.push(`<g class="blp-tile" data-n="${n}"><path d="${d}" fill="${set.bg}"/><path class="dim" d="${d}"/>${medal ? `<g transform="translate(${p.x} ${p.y - 5})">${medalArt(medal.id, 14)}</g>` : `<circle class="dot" cx="${p.x}" cy="${p.y - 5}" r="4"/>`}</g>`);
    }
    const start = L.foot(0);
    const sites = L.sites.slice().reverse().map(({ set, k, x, y }) => `<g class="blp-site" data-set="${k}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})">
        <rect class="hit" x="-44" y="-50" width="88" height="82" rx="12"/>
        <ellipse cy="5" rx="31" ry="9.500" fill="${set.shade}"/><ellipse rx="31" ry="9.500" fill="${set.bg}"/><ellipse class="dim" rx="31" ry="9.500"/>
        <image class="ico" href="${BL.iconURI(set.icon)}" x="-21" y="-39" width="42" height="42"/>
        <g class="rays">${[0, 1, 2, 3, 4, 5, 6, 7].map((i) => `<path d="M0-30V-40" transform="translate(0 -22) rotate(${i * 45})"/>`).join('')}</g>
        <text y="26">${set.name[0] + set.name.slice(1).toLowerCase()}</text></g>`).join('');
    return `<svg class="blp-road" viewBox="0 0 ${L.W} ${L.H}" width="${L.W}" height="${L.H}" role="img" aria-label="Board with 48 spaces from Start to the Hall of Fame">
      <g transform="translate(0 9)" class="blp-side">${roads.join('')}</g>
      <circle cx="${start.x}" cy="${start.y + 4}" r="25" fill="#0f1040"/><circle cx="${start.x}" cy="${start.y - 5}" r="25" fill="#fff"/><text class="blp-start" x="${start.x}" y="${start.y - 1}">START</text>
      ${tops.join('')}
      <g class="blp-fame" transform="translate(${L.fame.x} ${L.fame.y})"><ellipse cy="9" rx="86" ry="17" fill="#0f1040"/><ellipse rx="86" ry="17" fill="#ffe31a"/><ellipse class="dim" rx="86" ry="17"/><g class="cup">${CUP}</g><text class="blp-hof" y="7">HALL OF FAME</text></g>
      ${sites}
      <ellipse class="blp-shade" rx="12" ry="4.500" fill="#000" opacity=".4"/><g class="blp-piece">${pieceArt(pieceOf(t))}</g></svg>`;
  }

  const X = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="2.600" stroke-linecap="round"/></svg>';
  let dlg = null, back = null, L = null, shown = 0, walking = false, picked = null;
  const $ = (q) => dlg.querySelector(q);

  function build() {
    if (dlg) return;
    dlg = document.createElement('dialog');
    dlg.className = 'blp';
    dlg.setAttribute('aria-labelledby', 'blpTitle');
    dlg.innerHTML = `<div class="blp-card">
      <header><h2 id="blpTitle">Your Best Life</h2><div class="blp-rank"></div><button class="blp-x" type="button" data-do="close" aria-label="Close">${X}</button></header>
      <div class="blp-body" tabindex="-1">
        <div class="blp-main"><div class="blp-map"></div><div class="blp-found" aria-live="polite"></div></div>
        <aside class="blp-info"></aside>
      </div></div>`;
    dlg.addEventListener('click', onClick);
    // keep keys away from the game underneath
    for (const type of ['keydown', 'keyup']) dlg.addEventListener(type, (e) => e.stopPropagation());
    dlg.addEventListener('close', () => {
      const to = back;
      back = null; walking = false;
      $('.blp-map').innerHTML = '';
      if (to && to.isConnected) to.focus({ preventScroll: true });
      repaint();
    });
    let wait = 0;
    addEventListener('resize', () => { clearTimeout(wait); wait = setTimeout(() => { if (dlg.open && L && Math.abs($('.blp-map').clientWidth - L.W) > 2) { walking = false; drawBoard(); } }, 150); });
  }
  function open(returnFocus) {
    if (!BL.SETS) return;
    build();
    if (dlg.open) return;
    back = returnFocus || document.activeElement;
    picked = null;
    const host = document.fullscreenElement || document.querySelector('.play-stage.fs') || document.body;
    if (dlg.parentNode !== host) host.append(dlg);
    unlockSound();
    dlg.showModal();
    const t = tally();
    shown = Math.min(t.board, t.points);
    drawInfo(t);
    drawBoard();
    $('.blp-body').focus({ preventScroll: true });
    account.pull();
    sync();
  }
  function drawBoard() {
    const t = tally(), map = $('.blp-map');
    map.innerHTML = '';
    L = layout(Math.floor(map.clientWidth));
    map.innerHTML = boardSVG(L, t);
    settle(shown, true);
    follow(spaceOf(shown), 'auto');
    if (t.points > shown) walk(t.points);
  }
  /** light the board up to p points and stand the piece there */
  function settle(p, move) {
    const all = p >= SPACES, space = spaceOf(p);
    dlg.querySelectorAll('.blp-tile').forEach((el) => el.classList.toggle('on', all || +el.dataset.n <= space));
    dlg.querySelectorAll('.blp-site').forEach((el) => {
      const have = all ? 4 : Math.max(0, Math.min(4, space - el.dataset.set * 4));
      el.classList.toggle('on', have === 4);
      el.classList.toggle('some', have > 0 && have < 4);
    });
    $('.blp-fame').classList.toggle('on', all);
    if (move) stand(L.foot(space), 0, 1);
    drawRank(p);
    drawFound(p);
  }
  function stand(at, z, s) {
    const man = $('.blp-map .blp-piece'), shade = $('.blp-map .blp-shade');
    man.setAttribute('transform', `translate(${at.x} ${at.y - z}) scale(${(2 - s) * 1.15} ${s * 1.15})`);
    shade.setAttribute('transform', `translate(${at.x} ${at.y}) scale(${1 - z / 90})`);
  }
  // on a phone everything scrolls together; with room for two columns each has its own
  const scroller = () => (getComputedStyle($('.blp-body')).display === 'grid' ? $('.blp-map') : $('.blp-body'));
  function follow(space, behavior) {
    const body = scroller(), svg = $('.blp-map svg'), y = svg.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop + L.foot(space).y;
    body.scrollTo({ top: y - body.clientHeight * 0.52, behavior: still() ? 'auto' : behavior });
  }
  function walk(to) {
    const from = shown, n = to - from, seen = () => change((s) => { bucket(s, owner()).board = to; });
    if (still()) { shown = to; seen(); settle(to, true); follow(spaceOf(to), 'auto'); return; }
    walking = true;
    const svg = $('.blp-map svg');
    hop({
      from, to, ms: Math.max(85, Math.min(430, 3600 / n)), delay: 600, high: 30,
      alive: () => walking && svg.isConnected,
      at: (p) => L.foot(spaceOf(p)), move: stand,
      land(p) {
        shown = p;
        settle(p);
        const space = spaceOf(p), tier = TIERS.find((q) => q.at === p && p);
        const tile = svg.querySelector(`[data-n="${space}"]`);
        if (tile) tile.classList.add('hit');
        if (space % 4 === 0) svg.querySelector(`[data-set="${space / 4 - 1}"]`).classList.add('done');
        if (tier && p > to - 12) cheer(tier);
        chime(tier ? 'tier' : space % 4 === 0 ? 'set' : 'step', p - from);
        if (p % 3 === 0 || p === to) follow(space, 'smooth');
      },
      done() { walking = false; seen(); drawInfo(tally()); },
    });
  }
  function cheer(tier) {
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
    const el = $('.blp-found');
    if (picked != null) {
      const set = BL.SETS[picked], have = p >= SPACES ? 4 : Math.max(0, Math.min(4, spaceOf(p) - picked * 4));
      el.style.setProperty('--c', set.bg);
      el.innerHTML = `<img src="${BL.iconURI(set.icon)}" alt=""><div><b>${set.name}<span>${have} of 4 cards</span></b>${have ? `<ul>${set.quotes.slice(0, have).map((q) => `<li>${q}</li>`).join('')}</ul>` : '<p>Reach these four spaces to collect the set.</p>'}</div>
        <button class="blp-x" type="button" data-do="unpick" aria-label="Back to your latest card">${X}</button>`;
      return;
    }
    const space = spaceOf(p);
    if (!space) {
      el.style.setProperty('--c', '#4a4ca6');
      el.innerHTML = '<div><b>Win a game to move</b><p>Each win is one point and one space. Every space collects a card from the deck.</p></div>';
      return;
    }
    const { set, n } = cardOf(space);
    el.style.setProperty('--c', set.bg);
    el.innerHTML = `<img src="${BL.iconURI(set.icon)}" alt=""><div><b>${set.name}<span>card ${n + 1} of 4</span></b><p>${set.quotes[n]}</p></div>`;
  }

  function drawInfo(t) {
    const day = t.streak.now ? ((t.streak.now - 1) % 7) + 1 : 0, s = t.smiley, who = account.me();
    const rate = t.played ? Math.round((t.wins / t.played) * 100) : 0;
    const now = pieceOf(t);
    const left = 7 - day;
    const vs = s.w + s.l ? (s.w / (s.w + s.l)) * 100 : 50;
    $('.blp-info').innerHTML = `
      <section class="blp-streak"><h3>${t.streak.now ? `${t.streak.now}-day streak` : 'Daily streak'}</h3>
        <ol aria-hidden="true">${[1, 2, 3, 4, 5, 6, 7].map((d) => `<li class="${d <= day ? 'on' : ''}${d === day ? ' now' : ''}">+${d === 7 ? 1 + WEEK_BONUS : 1}</li>`).join('')}</ol>
        <p>${left ? `Come back tomorrow for another point. ${left === 1 ? 'Tomorrow is day 7, worth' : 'Day 7 is worth'} ${1 + WEEK_BONUS}.` : `A full week! That was worth ${1 + WEEK_BONUS} points. Tomorrow starts the next one.`}</p></section>
      <section class="blp-nums"><h3 class="sr">Totals</h3><dl><div><dd>${t.played}</dd><dt>Played</dt></div><div><dd>${t.wins}</dd><dt>Won</dt></div><div><dd>${rate}%</dd><dt>Win rate</dt></div><div><dd>${t.streak.best}</dd><dt>Best streak</dt></div></dl></section>
      <section class="blp-vs"><h3>You vs Smiley</h3>
        <div class="row"><span class="who">${pieceSVG(now)}</span><b>${s.w}</b><i><u style="width:${vs.toFixed(1)}%"></u></i><b>${s.l}</b><span class="who">${BL.smileyBotHTML(s.w > s.l ? 'oops' : 'happy')}</span></div>
        <p>${s.w + s.l + s.d === 0 ? 'You haven’t played Smiley yet.' : `${s.w === s.l ? 'All square.' : s.w > s.l ? `You’re ahead by ${s.w - s.l}.` : `Smiley is ahead by ${s.l - s.w}.`}${s.d ? ` ${plural(s.d, 'tie')}.` : ''}`}</p></section>
      <section class="blp-games"><h3>Wins by game</h3><ul>${t.games.map((g) => `<li><span>${g.name}</span>${g.p ? `<b>${g.w}</b><small>of ${g.p}</small>` : '<small class="none">Not played yet</small>'}</li>`).join('')}</ul></section>
      <section class="blp-pieces"><h3>Your piece</h3><div role="group" aria-label="Choose your piece">${PIECES.map((p) => {
        const ok = p.open(t);
        return `<button type="button" data-piece="${p.id}" aria-pressed="${p === now}" ${ok ? '' : 'aria-disabled="true"'} aria-label="${p.name}${ok ? '' : `, locked. ${p.how}`}">${pieceSVG(p)}<small>${ok ? p.name : p.how}</small></button>`;
      }).join('')}</div></section>
      <section class="blp-save">${who
        ? `<p>${synced === who.uid ? `Saved to <b>${who.name}</b> on every device you sign in to.` : `Signed in as <b>${who.name}</b>. This board is saved on this device.`}</p>`
        : '<p>Saved on this device. Sign in to bring it to your other devices.</p><button type="button" data-do="signin">Sign in</button>'}</section>`;
  }

  function onClick(e) {
    if (e.target === dlg) return dlg.close();
    const site = e.target.closest('.blp-site');
    if (site) { const k = +site.dataset.set; picked = picked === k ? null : k; return drawFound(shown); }
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.do === 'close') dlg.close();
    else if (b.dataset.do === 'unpick') { picked = null; drawFound(shown); }
    else if (b.dataset.do === 'signin') { const to = back; dlg.close(); Board.open({ form: 'new', returnFocus: to }); }
    else if (b.dataset.piece && b.getAttribute('aria-disabled') !== 'true') {
      change((s) => { const k = bucket(s, owner()); k.piece = b.dataset.piece; k.picked = true; });
      const t = tally();
      $('.blp-map .blp-piece').innerHTML = pieceArt(pieceOf(t));
      drawInfo(t);
      $(`[data-piece="${b.dataset.piece}"]`).focus({ preventScroll: true });
      chime('step', 4);
      queueSync();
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
    if (!el || !account.counts) return;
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
    if (!first && el._at === `${owner()}${t.points}${t.piece}${t.streak.now}`) return;
    el._at = `${owner()}${t.points}${t.piece}${t.streak.now}`;
    const tier = tierOf(t.points);
    track(el, first ? { title: `+${Math.max(1, t.points - t.track)} for today`, sub: visitText(t), delay: 1100 }
      : { title: tier.at ? tier.name : 'Your board', sub: `${plural(t.points, 'point')}${nextOf(t.points) ? `, ${goalText(t.points)}` : ''}` });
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
    // it belongs to the title screen: gone after a moment, or as soon as a game starts
    setTimeout(go, 8000);
    new MutationObserver((_, w) => { if (app.dataset.screen !== 'title') { w.disconnect(); go(); } }).observe(app, { attributes: true, attributeFilter: ['data-screen'] });
  }

  account.onChange(repaint);
  addEventListener('storage', (e) => { if (e.key === KEY) repaint(); });
  addEventListener('online', sync);
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-path]');
    if (b) { e.preventDefault(); open(b); }
  });
  const begin = () => {
    greet();
    sync();
    if (account.me()) setTimeout(() => account.pull(), 1500);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', begin);
  else begin();
  // a tab left open overnight still counts the new day
  document.addEventListener('visibilitychange', () => { if (!document.hidden && checkIn()) repaint(); });

  window.BLPath = { result, finish, open, tally, isOpen: () => !!(dlg && dlg.open) };
})();
