/* Shared leaderboards for Best Life, On Guard, Stac-Tac-Toe & Master Maze.

   Every finished game against the computer is kept on this device first, so playing never
   needs an account. Signing in (username + password) puts those results on the public boards
   and brings the same record to every device that uses the name.

   Data (rules in database.rules.json):
     lb/boards/<board>/<uid> = { n: name, w, d, l, q: last batch id, r: rank value, at }   games
                             = { n: name, s: best score, r, at }                           Master Maze
   Accounts are Firebase email/password users whose address is <username>@players.bestlifecards.com.
   Nothing is ever mailed there. Zero dependencies: plain REST calls. */
(function () {
  'use strict';

  const KEY = 'bl-board';
  const DOMAIN = '@players.bestlifecards.com';
  const cfg = window.BL_FIREBASE;
  // Sped-up and automated games never count. Other hosts keep a local record but never go online.
  const AUTOPLAY = /[?&](fast|test)\b/.test(location.search);
  const ONLINE = !!(cfg && cfg.databaseURL) && !AUTOPLAY && !navigator.webdriver &&
    /^(www\.)?(bestlifecards\.com|bestlifecardgame\.us)$/i.test(location.hostname);

  /* house = this site's own counters since launch, read from the bot's side: [wins, losses, draws] */
  const GAMES = [
    { id: 'bl', name: 'Best Life', boards: [
      { id: 'bl_smiley', tab: 'Smiley', bot: 'Smiley', house: ['bl_soloLosses', 'bl_soloWins', 'bl_soloTies'], draws: 'ties' }] },
    { id: 'og', name: 'On Guard', boards: [
      { id: 'og_gentle', tab: 'Gentle', bot: 'the Gentle computer', house: ['og_lossGentle', 'og_winGentle'] },
      { id: 'og_classic', tab: 'Classic', bot: 'the Classic computer', house: ['og_lossClassic', 'og_winClassic'] },
      { id: 'og_sharp', tab: 'Sharp', bot: 'the Sharp computer', house: ['og_lossSharp', 'og_winSharp'] }] },
    { id: 'stt', name: 'Stac-Tac-Toe', boards: [
      { id: 'stt_chill', tab: 'Chill', bot: 'Chill AI', house: ['stt_lossChill', 'stt_winChill', 'stt_rDrawChill'], draws: 'drawn rounds' },
      { id: 'stt_clever', tab: 'Clever', bot: 'Clever AI', house: ['stt_lossClever', 'stt_winClever', 'stt_rDrawClever'], draws: 'drawn rounds' },
      { id: 'stt_master', tab: 'Master', bot: 'Master AI', house: ['stt_lossMaster', 'stt_winMaster', 'stt_rDrawMaster'], draws: 'drawn rounds' },
      { id: 'stt_draw', tab: 'Draw', bot: 'Draw AI', house: ['stt_lossDraw', 'stt_winDraw', 'stt_rDrawDraw'], draws: 'drawn rounds' }] },
    { id: 'mm', name: 'Master Maze', boards: [
      { id: 'mm_classic', tab: 'Classic', score: true },
      { id: 'mm_daily', tab: 'Daily maze', score: true, daily: true }] },
  ];
  const isScore = (id) => id.startsWith('mm_');
  const boardOf = (id) => {
    const base = id.startsWith('mm_daily') ? 'mm_daily' : id;
    for (const g of GAMES) for (const b of g.boards) if (b.id === base) return { game: g, board: b };
    return { game: GAMES[0], board: GAMES[0].boards[0] };
  };
  const pad = (n) => String(n).padStart(2, '0');
  const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = () => dayKey(new Date());
  const dayFrom = (key, step) => { const [y, m, d] = key.split('-').map(Number); return dayKey(new Date(y, m - 1, d + step)); };
  const dayLabel = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); };
  const FIRST_DAY = '2026-12-07'; // daily mazes began
  const int = (n) => Math.max(0, Math.floor(Number(n)) || 0);
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  /* ------------------------------------------------------------ what this device remembers
     me   = the signed-in player { uid, name, rt } or null
     b    = results by owner ('guest' until someone signs in):
            r: games not sent yet, send: the batch being sent, s: best scores, c: last row seen online */
  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY));
      if (s && s.v === 1 && s.b) return s;
    } catch (e) {}
    return { v: 1, me: null, b: {}, old: false };
  }
  let memory = null; // used only when the browser refuses storage
  const read = () => memory || load();
  function change(fn) {
    const s = read();
    const out = fn(s);
    try { localStorage.setItem(KEY, JSON.stringify(s)); memory = null; } catch (e) { memory = s; }
    return out;
  }
  const bucket = (s, who) => (s.b[who] = Object.assign({ r: {}, send: {}, s: {}, c: {} }, s.b[who]));
  const owner = (s) => (s.me ? s.me.uid : 'guest');
  const me = () => read().me;

  // Master Maze has always saved its best scores on the device. Bring them in once.
  function importOldScores() {
    if (AUTOPLAY || read().old) return;
    change((s) => {
      const b = bucket(s, owner(s));
      const keep = (id, v, max) => { v = Math.min(max, int(v)); if (v > int(b.s[id])) b.s[id] = v; };
      try {
        keep('mm_classic', JSON.parse(localStorage.getItem('mm-best') || '0'), 89);
        for (let i = 0; i < localStorage.length; i++) {
          const m = /^mm-daily-(\d{4}-\d{2}-\d{2})$/.exec(localStorage.key(i) || '');
          if (!m || m[1] > today()) continue;
          try { keep(`mm_daily_${m[1]}`, (JSON.parse(localStorage.getItem(m[0])) || {}).best, 125); } catch (e) {}
        }
      } catch (e) {}
      s.old = true;
    });
  }

  /** a player's record on one board: everything online plus everything still waiting to go */
  function mine(id, who) {
    const s = read(), b = bucket(s, who || owner(s)), c = b.c[id] || {};
    if (isScore(id)) return { s: Math.max(int(c.s), int(b.s[id])) };
    const sum = (k) => int(c[k]) + int((b.r[id] || {})[k]) + int((b.send[id] || {})[k]);
    return { w: sum('w'), d: sum('d'), l: sum('l') };
  }
  const played = (rec) => (rec.s != null ? rec.s > 0 : rec.w + rec.d + rec.l > 0);
  function guestGames() {
    const s = read(), b = bucket(s, 'guest');
    let n = Object.keys(b.s).filter((k) => b.s[k] > 0).length;
    for (const k in b.r) n += int(b.r[k].w) + int(b.r[k].d) + int(b.r[k].l);
    return n;
  }

  /* ------------------------------------------------------------ results coming from the games */
  function record(id, result) {
    if (AUTOPLAY || !/^[wdl]$/.test(result)) return;
    change((s) => {
      const b = bucket(s, owner(s)), r = (b.r[id] = b.r[id] || { w: 0, d: 0, l: 0 });
      r[result] = int(r[result]) + 1;
    });
    changed();
    queueSync();
  }
  function score(id, points) {
    points = int(points);
    if (AUTOPLAY || !points) return;
    change((s) => { const b = bucket(s, owner(s)); b.s[id] = Math.max(int(b.s[id]), points); });
    changed();
    queueSync();
  }
  const listeners = new Set();
  const joined = new Set(); // told when a guest's games move to an account (js/progress.js moves its own)
  const changed = () => listeners.forEach((fn) => { try { fn(); } catch (e) {} });

  /* ------------------------------------------------------------ talking to Firebase */
  class Refused extends Error {}
  async function call(url, opts) {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 10000);
    try {
      const res = await fetch(url, Object.assign({ signal: stop.signal, cache: 'no-store' }, opts));
      const body = await res.json().catch(() => null);
      if (res.ok) return body;
      const code = body && body.error && (body.error.message || body.error);
      throw Object.assign(new Refused(String(code || res.status)), { status: res.status });
    } finally { clearTimeout(timer); }
  }
  const post = (url, data) => call(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  const account = (action, data) => post(`https://identitytoolkit.googleapis.com/v1/accounts:${action}?key=${cfg.apiKey}`, data);
  const db = (path, query) => `${cfg.databaseURL}/${path}.json${query ? '?' + query : ''}`;

  let pass = null; // { uid, token, until }
  async function token() {
    const who = me();
    if (!who) return null;
    if (pass && pass.uid === who.uid && pass.until > Date.now()) return pass.token;
    try {
      const t = await call(`https://securetoken.googleapis.com/v1/token?key=${cfg.apiKey}`, {
        method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: who.rt }),
      });
      pass = { uid: who.uid, token: t.id_token, until: Date.now() + (int(t.expires_in) - 120) * 1000 };
      change((s) => { if (s.me && s.me.uid === who.uid) s.me.rt = t.refresh_token || s.me.rt; });
      return pass.token;
    } catch (e) {
      // Only a real "this session is over" signs the player out. A bad connection never does.
      if (e instanceof Refused && /TOKEN_EXPIRED|USER_NOT_FOUND|USER_DISABLED|INVALID_REFRESH_TOKEN/.test(e.message)) {
        change((s) => { if (s.me && s.me.uid === who.uid) s.me = null; });
        changed();
      }
      throw e;
    }
  }

  const rank = (x) => x.w * 100000000 + x.d * 10000 - x.l;
  /** the part of a batch the rules will take in one go; the rest stays for the next one */
  function take(r, room) {
    const out = {};
    for (const k of ['w', 'd', 'l']) { out[k] = Math.min(int(r[k]), room); room -= out[k]; }
    return out;
  }
  const size = (r) => (r ? int(r.w) + int(r.d) + int(r.l) : 0);
  const batchId = () => Math.random().toString(36).slice(2, 12).padEnd(8, '0');

  async function sendGames({ uid, name }, id, tk) {
    const path = db(`lb/boards/${id}/${uid}`, `auth=${tk}`);
    for (let turn = 0; turn < 4; turn++) {
      const row = await call(path);
      const batch = change((s) => {
        const b = bucket(s, uid);
        b.c[id] = row || undefined;
        // the last send may have landed even though the answer never came back
        if (b.send[id] && row && row.q === b.send[id].q) delete b.send[id];
        if (!b.send[id] && size(b.r[id])) {
          const room = row ? 3 + Math.floor(Math.max(0, Date.now() - row.at) / 20000) : 200;
          const part = take(b.r[id], room);
          for (const k of ['w', 'd', 'l']) b.r[id][k] = int(b.r[id][k]) - part[k];
          b.send[id] = Object.assign({ q: batchId() }, part);
        }
        if (!size(b.r[id])) delete b.r[id];
        return b.send[id] ? Object.assign({}, b.send[id]) : null;
      });
      if (!batch) return;
      const total = { w: batch.w + int(row && row.w), d: batch.d + int(row && row.d), l: batch.l + int(row && row.l) };
      const saved = await call(path, {
        method: 'PUT',
        body: JSON.stringify(Object.assign({ n: name, q: batch.q, r: rank(total), at: { '.sv': 'timestamp' } }, total)),
      });
      change((s) => {
        const b = bucket(s, uid);
        b.c[id] = saved;
        if (b.send[id] && b.send[id].q === batch.q) delete b.send[id];
      });
    }
  }
  async function sendScore({ uid, name }, id, tk) {
    const path = db(`lb/boards/${id}/${uid}`, `auth=${tk}`);
    let row = await call(path);
    const best = int(bucket(read(), uid).s[id]);
    if (best > int(row && row.s)) {
      row = await call(path, { method: 'PUT', body: JSON.stringify({ n: name, s: best, r: best, at: { '.sv': 'timestamp' } }) });
    }
    change((s) => { bucket(s, uid).c[id] = row || undefined; });
  }
  const waiting = (uid) => {
    const b = bucket(read(), uid);
    return [...new Set([
      ...Object.keys(b.send), ...Object.keys(b.r).filter((k) => size(b.r[k])),
      ...Object.keys(b.s).filter((k) => int(b.s[k]) > int((b.c[k] || {}).s)),
    ])];
  };

  async function syncNow() {
    const who = me();
    if (!ONLINE || !who || navigator.onLine === false) return;
    const ids = waiting(who.uid);
    if (!ids.length) return;
    const tk = await token();
    for (const id of ids) {
      if (!me() || me().uid !== who.uid) return;
      try { await (isScore(id) ? sendScore : sendGames)(who, id, tk); }
      catch (e) { if (!(e instanceof Refused)) throw e; } // refused for now: it stays saved here and goes next time
    }
    changed();
  }
  let line = Promise.resolve();
  /** one at a time, across this player's open tabs too */
  function sync() {
    const run = () => (navigator.locks ? navigator.locks.request('bl-board', syncNow) : syncNow()).catch(() => {});
    line = line.then(run, run);
    return line;
  }
  let soon = 0;
  function queueSync() { clearTimeout(soon); soon = setTimeout(sync, 250); }

  /** latest rows for one game (or every game), so a record made on another device shows up here */
  async function pull(gameId) {
    const who = me();
    if (!ONLINE || !who) return;
    try {
      const tk = await token();
      const ids = GAMES.filter((g) => !gameId || g.id === gameId).flatMap((g) => g.boards).map((b) => (b.daily ? `mm_daily_${today()}` : b.id));
      const rows = await Promise.all(ids.map((id) => call(db(`lb/boards/${id}/${who.uid}`, `auth=${tk}`))));
      change((s) => { if (owner(s) === who.uid) ids.forEach((id, i) => { if (rows[i]) bucket(s, who.uid).c[id] = rows[i]; }); });
      shareMazeBest();
      changed();
    } catch (e) {}
  }
  // "Your best" on the Master Maze title follows the account
  function shareMazeBest() {
    if (!me()) return;
    try {
      const best = mine('mm_classic').s;
      if (best > int(JSON.parse(localStorage.getItem('mm-best') || '0'))) {
        localStorage.setItem('mm-best', String(best));
        dispatchEvent(new Event('bl-board-best'));
      }
    } catch (e) {}
  }

  /* ------------------------------------------------------------ accounts */
  const ROUGH = /fuck|shit|cunt|bitch|nigg|fagg|whore|slut|penis|vagina|dildo|porn|rapist|hitler|nazi|pussy|asshole|retard/;
  const plain = (n) => n.toLowerCase().replace(/[_-]/g, '').replace(/0/g, 'o').replace(/[1!]/g, 'i').replace(/3/g, 'e').replace(/4/g, 'a').replace(/5/g, 's').replace(/7/g, 't');
  function nameProblem(n) {
    if (n.length < 3) return 'Use at least 3 characters for your username.';
    if (!/^[A-Za-z0-9_-]{3,16}$/.test(n)) return 'Usernames can use letters, numbers, _ and -, up to 16 characters.';
    if (ROUGH.test(plain(n))) return 'Pick a different username.';
    return '';
  }
  function accountProblem(e) {
    const m = e instanceof Refused ? e.message : '';
    if (/EMAIL_EXISTS/.test(m)) return 'That username is taken. If it’s yours, sign in instead.';
    if (/EMAIL_NOT_FOUND|INVALID_PASSWORD|INVALID_LOGIN_CREDENTIALS/.test(m)) return 'That username and password don’t match.';
    if (/WEAK_PASSWORD|PASSWORD_DOES_NOT_MEET/.test(m)) return 'Use a longer password.';
    if (/TOO_MANY_ATTEMPTS/.test(m)) return 'Too many tries. Wait a few minutes, then try again.';
    if (/USER_DISABLED/.test(m)) return 'This account has been turned off.';
    if (m) return 'Accounts aren’t working right now. Your games are still saved on this device.';
    return 'Couldn’t connect. Check your internet and try again.';
  }
  const tokenName = (t) => {
    try { return String(JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).name || ''); } catch (e) { return ''; }
  };
  async function enter(kind, name, password, addGames) {
    if (!ONLINE) throw new Refused('OFFLINE');
    const got = await account(kind === 'new' ? 'signUp' : 'signInWithPassword', {
      email: name.toLowerCase() + DOMAIN, password, returnSecureToken: true,
    });
    let shown = name;
    if (kind === 'new') await account('update', { idToken: got.idToken, displayName: name, returnSecureToken: false }).catch(() => {});
    else { // show the name the way it was first written
      const first = got.displayName || tokenName(got.idToken);
      if (first.toLowerCase() === name.toLowerCase()) shown = first;
    }
    pass = { uid: got.localId, token: got.idToken, until: Date.now() + (int(got.expiresIn) - 120) * 1000 };
    change((s) => {
      s.me = { uid: got.localId, name: shown, rt: got.refreshToken };
      if (!addGames || !s.b.guest) return;
      const to = bucket(s, got.localId), from = bucket(s, 'guest');
      for (const id in from.r) {
        const r = (to.r[id] = to.r[id] || { w: 0, d: 0, l: 0 });
        for (const k of ['w', 'd', 'l']) r[k] = int(r[k]) + int(from.r[id][k]);
      }
      for (const id in from.s) to.s[id] = Math.max(int(to.s[id]), int(from.s[id]));
      delete s.b.guest;
    });
    if (addGames) joined.forEach((fn) => { try { fn(got.localId); } catch (e) {} });
    changed();
    await sync();
    pull();
  }
  async function leave() {
    await Promise.race([sync(), new Promise((r) => setTimeout(r, 2500))]);
    pass = null;
    change((s) => { s.me = null; });
    changed();
  }

  /* ------------------------------------------------------------ reading the boards */
  const TOP = 50;
  async function standings(id) {
    const rows = await call(db(`lb/boards/${id}`, `orderBy="r"&limitToLast=${TOP}`));
    const list = Object.entries(rows || {}).map(([uid, x]) => Object.assign({ uid }, x))
      .sort((a, b) => b.r - a.r || a.at - b.at);
    list.forEach((x, i) => { x.rank = i && list[i - 1].r === x.r ? list[i - 1].rank : i + 1; });
    return list;
  }
  let totals = null;
  const siteTotals = () => (totals = totals || call(db('stats')).catch(() => { totals = null; return null; }));

  const words = (rec, board) => {
    if (rec.s != null) return `best score ${rec.s}`;
    const out = [plural(rec.w, 'win', 'wins'), plural(rec.l, 'loss', 'losses')];
    if (board.draws && rec.d) out.push(rec.d === 1 ? `1 ${board.draws === 'ties' ? 'tie' : 'drawn round'}` : `${rec.d} ${board.draws}`);
    return out.join(', ');
  };

  /* ------------------------------------------------------------ looks: one layout, each game's own type and colors */
  const CSS = `
.blb{position:fixed;inset:0;margin:0;border:0;width:100%;height:100%;max-width:none;max-height:none;box-sizing:border-box;display:flex;align-items:center;justify-content:center;background:rgba(7,8,16,.76);padding:max(12px,env(safe-area-inset-top)) max(12px,env(safe-area-inset-right)) max(12px,env(safe-area-inset-bottom)) max(12px,env(safe-area-inset-left))}
.blb:not([open]){display:none}
.blb::backdrop{background:transparent}
.blb,.blb-line{--bg:#1c1e58;--well:#141545;--fg:#fff;--mute:#c3c5ec;--rule:rgba(255,255,255,.17);--acc:#ffe31a;--on:#1d1c4d;--mine:rgba(255,227,26,.13);--bad:#ffa69e;--disp:'Anton','Impact',sans-serif;--dw:400;--ds:30px;--text:'Archivo',system-ui,sans-serif;--rad:16px;--rad2:999px}
[data-lb="og"]{--bg:#fff;--well:#eef0f4;--fg:#0b0d12;--mute:#555b68;--rule:#d9dde5;--acc:#1f6bff;--on:#fff;--mine:#e6eeff;--bad:#c40f26;--disp:'Barlow Condensed','Arial Narrow',sans-serif;--dw:900;--ds:32px;--text:'Barlow',system-ui,sans-serif;--rad:6px;--rad2:4px}
[data-lb="stt"]{--bg:#18191d;--well:#0f1012;--fg:#f2eee4;--mute:#bdb9ae;--rule:#373940;--acc:#ffdc14;--on:#121316;--mine:rgba(255,220,20,.1);--bad:#ff9b7a;--disp:'Archivo Black','Arial Black',sans-serif;--ds:23px;--text:'Barlow',system-ui,sans-serif;--rad:6px;--rad2:4px}
[data-lb="mm"]{--bg:#161618;--well:#0c0c0e;--fg:#f3ebda;--mute:#b9b09e;--rule:#3a3a40;--acc:#e2651e;--on:#130c07;--mine:rgba(226,101,30,.16);--bad:#ff9f7d;--disp:'Unbounded','Arial Black',sans-serif;--dw:800;--ds:20px;--text:'Outfit',system-ui,sans-serif;--rad:8px;--rad2:6px}
.blb *,.blb-line *{box-sizing:border-box}
.blb-card{display:flex;flex-direction:column;width:min(480px,100%);height:min(660px,100%);background:var(--bg);color:var(--fg);border-radius:var(--rad);padding:18px 18px 14px;font:500 15px/1.4 var(--text);text-align:left;box-shadow:0 28px 70px rgba(0,0,0,.5);overflow:hidden}
.blb button,.blb input{font:inherit;color:inherit;letter-spacing:inherit}
.blb button{cursor:pointer;-webkit-tap-highlight-color:transparent}
.blb :focus-visible,.blb-line :focus-visible{outline:2px solid var(--acc);outline-offset:2px}
.blb-head{display:flex;align-items:center;justify-content:space-between;gap:12px}
.blb-head h2{margin:0;font:var(--dw) var(--ds)/1.15 var(--disp);color:var(--fg);letter-spacing:0;text-transform:none}
[data-lb="og"] .blb-head h2{font-style:italic}
.blb-x{flex:none;display:grid;place-items:center;width:44px;height:44px;margin:-6px -8px -6px 0;padding:0;border:0;border-radius:var(--rad2);background:none}
.blb-x svg{width:20px;height:20px}
.blb-me{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:14px 0 12px;min-height:44px;color:var(--mute)}
.blb-me b{color:var(--fg);font-weight:700;overflow-wrap:anywhere}
.blb .blb-go{flex:none;min-height:44px;padding:8px 18px;border:0;border-radius:var(--rad2);background:var(--acc);color:var(--on);font-weight:700}
.blb-link{flex:none;min-height:44px;padding:8px 4px;border:0;background:none;text-decoration:underline;text-underline-offset:3px}
.blb .blb-link{color:var(--mute)}
.blb-tabs{display:flex;gap:4px;padding:4px;background:var(--well);border-radius:var(--rad2)}
.blb-tabs button{flex:1 1 auto;min-height:40px;padding:4px 8px;border:0;border-radius:var(--rad2);background:none;font-weight:700;font-size:13.5px;line-height:1.15;color:var(--mute);white-space:nowrap}
.blb-tabs button[aria-pressed="true"]{background:var(--fg);color:var(--bg)}
.blb-bots{display:flex;gap:18px;margin-top:6px;border-bottom:1px solid var(--rule)}
.blb-bots button{min-height:44px;padding:4px 0;border:0;border-bottom:3px solid transparent;margin-bottom:-1px;background:none;font-weight:600;color:var(--mute);white-space:nowrap}
.blb-bots button[aria-pressed="true"]{color:var(--fg);border-color:var(--acc)}
.blb-day{display:flex;align-items:center;justify-content:space-between;margin-top:4px;font-weight:700}
.blb-day button{width:44px;height:44px;padding:0;border:0;background:none;display:grid;place-items:center}
.blb-day button:disabled{opacity:.3;cursor:default}
.blb-day svg{width:18px;height:18px}
.blb-house{margin:10px 0 0;color:var(--mute);font-size:14px}
.blb-house b{color:var(--fg)}
.blb-list{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;margin:6px -18px 0;padding:0 18px}
.blb-list table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
.blb-list th{position:sticky;top:0;background:var(--bg);padding:8px 6px;font-size:12.5px;font-weight:600;color:var(--mute);text-align:right}
.blb-list td{height:44px;padding:4px 6px;border-top:1px solid var(--rule);text-align:right;font-weight:600}
.blb-list th:first-child,.blb-list td:first-child{width:40px;text-align:left;padding-left:8px}
.blb-list th:nth-child(2),.blb-list td:nth-child(2){text-align:left;width:auto}
.blb-list td:first-child{color:var(--mute)}
.blb-list td:nth-child(2){font-weight:700;overflow-wrap:anywhere}
.blb-list th:last-child,.blb-list td:last-child{padding-right:8px}
.blb-list td.blb-n{font-weight:800;font-size:17px}
.blb-list tr.blb-top td:first-child{color:var(--fg);font-weight:800}
.blb-list tr.blb-you td{background:var(--mine)}
.blb-list tr.blb-you small{font-size:12.5px;font-weight:600;color:var(--mute);margin-left:7px}
.blb-note{margin:0;padding:26px 8px;text-align:center;color:var(--mute);text-wrap:balance}
.blb-note b{display:block;color:var(--fg);font-size:17px;margin-bottom:4px}
.blb-note button{margin-top:12px}
.blb-foot{margin:0;padding-top:10px;border-top:1px solid var(--rule);font-size:13px;color:var(--mute)}
.blb-form{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;margin:12px -18px 0;padding:2px 18px 4px}
.blb-form label{display:block;margin:14px 0 6px;font-weight:700}
.blb-form input:not([type=checkbox]){display:block;width:100%;min-height:48px;padding:10px 12px;border:1px solid var(--mute);border-radius:min(var(--rad),10px);background:var(--well);font-size:16px;user-select:text;-webkit-user-select:text}
.blb-form .blb-hint{margin:6px 0 0;font-size:13.5px;color:var(--mute)}
.blb-form .blb-add{display:flex;gap:10px;align-items:center;min-height:44px;margin:12px 0 0;font-weight:500}
.blb-form .blb-add input{width:20px;height:20px;margin:0;accent-color:var(--acc);flex:none}
.blb-form .blb-err{margin:12px 0 0;color:var(--bad);font-weight:600}
.blb-form .blb-err:empty{display:none}
.blb-form .blb-acts{display:flex;gap:14px;align-items:center;margin-top:16px}
.blb-form .blb-go{flex:1;min-height:50px}
.blb-go:disabled{opacity:.6;cursor:default}
.blb-line{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:2px 12px;margin:10px auto 0;font:600 14.5px/1.35 var(--text);letter-spacing:0;text-transform:none;text-align:center;color:inherit}
.blb-line:empty{display:none}
.blb-line[data-lb="stt"]{justify-content:space-between;text-align:left}
.blb-line[data-lb="stt"] button{margin-left:-4px}
.blb-line button{min-height:44px;padding:6px 4px;border:0;background:none;color:inherit;font:700 14.5px/1.2 var(--text);letter-spacing:0;text-transform:none;text-decoration:underline;text-underline-offset:3px;cursor:pointer}
.blb-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@media (max-width:400px){.blb-card{padding:14px 14px 12px}.blb-list,.blb-form{margin-inline:-14px;padding-inline:14px}.blb-tabs button{font-size:12.5px;padding-inline:4px}.blb-bots{gap:15px}}
@media (max-height:540px){.blb-card{overflow-y:auto;height:100%;width:min(640px,100%);padding-top:10px}.blb-list,.blb-form{flex:none;overflow:visible}.blb-me{margin:8px 0 6px}.blb-list th{position:static}}
@media (prefers-reduced-motion:no-preference){.blb[open] .blb-card{animation:blb-in .22s cubic-bezier(.16,1,.3,1)}@keyframes blb-in{from{opacity:0;transform:translateY(10px)}}}`;
  let styled = false;
  function addStyles() {
    if (styled) return;
    styled = true;
    const st = document.createElement('style');
    st.textContent = CSS;
    document.head.append(st);
  }

  /* ------------------------------------------------------------ the dialog */
  const X = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';
  const chev = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  let dlg = null, card = null, back = null, asked = 0;
  const ui = { board: 'bl_smiley', day: null, form: null, busy: false };
  const boardId = () => (ui.board === 'mm_daily' ? `mm_daily_${ui.day || today()}` : ui.board);
  const pageGame = () => {
    const p = location.pathname.toLowerCase();
    return /^\/onguard/.test(p) ? 'og' : /^\/stactactoe/.test(p) ? 'stt' : /^\/mastermaze/.test(p) ? 'mm' : 'bl';
  };

  function build() {
    if (dlg) return;
    addStyles();
    dlg = document.createElement('dialog');
    dlg.className = 'blb';
    dlg.setAttribute('aria-labelledby', 'blbTitle');
    dlg.innerHTML = '<div class="blb-card"></div>';
    card = dlg.firstChild;
    dlg.addEventListener('click', onClick);
    dlg.addEventListener('submit', onSubmit);
    // keep typing and Escape away from the game's own keys
    dlg.addEventListener('keydown', (e) => e.stopPropagation());
    dlg.addEventListener('keyup', (e) => e.stopPropagation());
    dlg.addEventListener('close', () => {
      const to = back;
      back = null;
      if (to && to.isConnected) to.focus({ preventScroll: true });
    });
  }
  function open(opts) {
    const o = opts || {};
    build();
    if (dlg.open) return;
    const at = boardOf(o.board || GAMES.find((g) => g.id === pageGame()).boards[0].id);
    ui.board = at.board.id;
    const day = /^mm_daily_(.+)$/.exec(o.board || '');
    ui.day = day ? day[1] : null;
    ui.form = o.form || null;
    ui.busy = false;
    back = o.returnFocus || document.activeElement;
    dlg.setAttribute('data-lb', pageGame());
    const host = document.fullscreenElement || document.querySelector('.play-stage.fs') || document.body;
    if (dlg.parentNode !== host) host.append(dlg);
    paint();
    dlg.showModal();
    if (ui.form) card.querySelector('#blbName').focus();
  }

  function paint(keepFocus) {
    const held = keepFocus && document.activeElement && card.contains(document.activeElement) ? document.activeElement.getAttribute('data-k') : null;
    card.innerHTML = ui.form ? formHTML() : boardHTML();
    if (!ui.form) fill();
    if (held) { const el = card.querySelector(`[data-k="${held}"]`); if (el) el.focus({ preventScroll: true }); }
    card.scrollTop = 0;
  }
  function boardHTML() {
    const { game, board } = boardOf(ui.board), who = me(), day = ui.day || today();
    const tabs = GAMES.map((g) => `<button type="button" data-k="g-${g.id}" data-game="${g.id}" aria-pressed="${g === game}">${g.name}</button>`).join('');
    const bots = game.boards.length > 1
      ? `<div class="blb-bots" role="group" aria-label="${game.id === 'mm' ? 'Maze' : 'Opponent'}">${game.boards.map((b) => `<button type="button" data-k="b-${b.id}" data-board="${b.id}" aria-pressed="${b === board}">${b.tab}</button>`).join('')}</div>` : '';
    const days = board.daily
      ? `<div class="blb-day"><button type="button" data-k="d-1" data-day="-1" aria-label="Day before" ${day <= FIRST_DAY ? 'disabled' : ''}>${chev('M15 5l-7 7 7 7')}</button><span>${day === today() ? 'Today, ' : ''}${dayLabel(day)}</span><button type="button" data-k="d+1" data-day="1" aria-label="Day after" ${day >= today() ? 'disabled' : ''}>${chev('M9 5l7 7-7 7')}</button></div>` : '';
    return `<div class="blb-head"><h2 id="blbTitle">Leaderboard</h2><button class="blb-x" type="button" data-do="close" aria-label="Close">${X}</button></div>
      <div class="blb-me">${who
    ? `<span>Signed in as <b>${esc(who.name)}</b></span><button class="blb-link" type="button" data-k="out" data-do="out">Sign out</button>`
    : '<span>Sign in to join the board and keep your record on every device.</span><button class="blb-go" type="button" data-k="in" data-do="in">Sign in</button>'}</div>
      <div class="blb-tabs" role="group" aria-label="Game">${tabs}</div>${bots}${days}
      <p class="blb-house" hidden></p>
      <div class="blb-list" aria-live="polite"><p class="blb-note">Loading…</p></div>
      <p class="blb-foot">${board.score ? 'Ranked by best solo score.' : board.draws === 'drawn rounds' ? 'Ranked by matches won, then rounds drawn, then fewest losses.' : board.draws ? 'Ranked by wins, then ties, then fewest losses.' : 'Ranked by wins, then fewest losses.'}</p>`;
  }
  const note = (title, text, extra) => `<div class="blb-note"><b>${title}</b>${text}${extra || ''}</div>`;

  async function fill() {
    const id = boardId(), { board } = boardOf(ui.board), turn = ++asked;
    const still = () => turn === asked && dlg.open !== false && !ui.form;
    const list = card.querySelector('.blb-list'), house = card.querySelector('.blb-house');
    if (board.house || id === 'mm_classic') {
      if (ONLINE) siteTotals().then((t) => {
        if (!t || !still()) return;
        if (id === 'mm_classic') {
          const n = int(t.mm_soloFinished);
          if (n) { house.innerHTML = `<b>${plural(n, 'solo game', 'solo games')}</b> finished by everyone so far`; house.hidden = false; }
          return;
        }
        const [w, l, d] = board.house.map((k) => int(t[k]));
        if (w + l + int(d) === 0) return;
        house.innerHTML = `${board.bot[0].toUpperCase() + board.bot.slice(1)} against everyone: <b>${words({ w, l, d: int(d) }, board)}</b>`;
        house.hidden = false;
      });
    }
    let rows;
    try {
      if (!ONLINE) throw new Error('local');
      await Promise.race([sync(), new Promise((r) => setTimeout(r, 2500))]);
      rows = await standings(id);
    } catch (e) {
      if (!still()) return;
      const rec = mine(id);
      list.innerHTML = note('Couldn’t load the board', played(rec) ? `Your record here: ${words(rec, board)}.` : 'Your games are still saved on this device.',
        '<br><button class="blb-link" type="button" data-do="retry">Try again</button>');
      return;
    }
    if (!still()) return;
    list.innerHTML = tableHTML(rows, id, board);
  }
  function tableHTML(rows, id, board) {
    const who = me(), rec = mine(id), beat = board.score ? 'Finish a solo game' : `Finish a game against ${board.bot}`;
    const cells = (x) => (board.score ? `<td class="blb-n">${int(x.s)}</td>`
      : `<td class="blb-n">${int(x.w)}</td>${board.draws ? `<td>${int(x.d)}</td>` : ''}<td>${int(x.l)}</td>`);
    const tr = (cls, place, name, tag, x) => `<tr class="${cls}"><td>${place}</td><td>${esc(name)}${tag ? `<small>${tag}</small>` : ''}</td>${cells(x)}</tr>`;
    const lines = rows.map((x) => {
      const you = who && x.uid === who.uid;
      return tr(`${x.rank === 1 ? 'blb-top' : ''}${you ? ' blb-you' : ''}`, x.rank, x.n, you ? 'You' : '', x);
    });
    if (played(rec) && !(who && rows.some((x) => x.uid === who.uid))) {
      // not on this board (yet): show the record where it would land
      const at = who ? -1 : rows.findIndex((x) => x.r < (rec.s != null ? rec.s : rank(rec)));
      lines.splice(at < 0 ? lines.length : at, 0, who ? tr('blb-you', `${TOP}+`, who.name, 'You', rec) : tr('blb-you', '–', 'You', 'Not signed in', rec));
    }
    const body = lines.join('');
    if (!body) {
      const past = board.daily && ui.day && ui.day !== today();
      return note('No one is on this board yet', past ? 'Nobody signed in and played this maze.' : who ? `${beat} to take first place.` : `${beat}, then sign in to take first place.`);
    }
    const head = board.score ? '<th scope="col">Best</th>'
      : `<th scope="col">Won</th>${board.draws ? `<th scope="col">${board.draws === 'ties' ? 'Tied' : 'Drawn'}</th>` : ''}<th scope="col">Lost</th>`;
    return `<table><thead><tr><th scope="col"><span class="blb-sr">Rank</span>#</th><th scope="col">Player</th>${head}</tr></thead><tbody>${body}</tbody></table>`;
  }

  /* ---------- the username form ---------- */
  function formHTML() {
    const isNew = ui.form === 'new', n = guestGames();
    let hint = '';
    if (isNew) for (const k of ['bl-name', 'og-name', 'stt-name']) { // a name they already use for online games
      try { const v = (localStorage.getItem(k) || '').trim(); if (!hint && !nameProblem(v)) hint = v; } catch (e) {}
    }
    return `<div class="blb-head"><h2 id="blbTitle">${isNew ? 'Create a username' : 'Sign in'}</h2><button class="blb-x" type="button" data-do="close" aria-label="Close">${X}</button></div>
      <form class="blb-form" novalidate>
        <div class="blb-tabs" role="group" aria-label="Account"><button type="button" data-k="f-new" data-form="new" aria-pressed="${isNew}">I’m new</button><button type="button" data-k="f-old" data-form="old" aria-pressed="${!isNew}">I have a username</button></div>
        <label for="blbName">Username</label>
        <input id="blbName" name="username" maxlength="16" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" value="${esc(ui.typed || hint)}">
        ${isNew ? '<p class="blb-hint">Everyone can see this, so skip your full name.</p>' : ''}
        <label for="blbPass">Password</label>
        <input id="blbPass" name="password" type="password" maxlength="64" autocomplete="${isNew ? 'new-password' : 'current-password'}">
        ${isNew ? '<p class="blb-hint">At least 6 characters. It can’t be reset, so pick one you’ll remember.</p>' : ''}
        ${n ? '<label class="blb-add"><input type="checkbox" id="blbAdd" checked>Add the games already played on this device</label>' : ''}
        <p class="blb-err" role="alert"></p>
        <div class="blb-acts"><button class="blb-go" type="submit">${isNew ? 'Create username' : 'Sign in'}</button><button class="blb-link" type="button" data-do="cancel">Not now</button></div>
      </form>`;
  }
  async function onSubmit(e) {
    e.preventDefault();
    if (ui.busy) return;
    const f = e.target, err = f.querySelector('.blb-err'), go = f.querySelector('.blb-go');
    const nameEl = f.querySelector('#blbName'), passEl = f.querySelector('#blbPass'), add = f.querySelector('#blbAdd');
    const name = nameEl.value.trim(), kind = ui.form;
    const bad = nameProblem(name);
    if (bad) { err.textContent = kind === 'new' ? bad : 'Enter your username.'; nameEl.focus(); return; }
    if (passEl.value.length < 6) { err.textContent = kind === 'new' ? 'Use at least 6 characters for your password.' : 'Enter your password.'; passEl.focus(); return; }
    ui.busy = true;
    err.textContent = '';
    go.disabled = true;
    go.textContent = kind === 'new' ? 'Creating…' : 'Signing in…';
    try {
      await enter(kind, name, passEl.value, !add || add.checked);
      ui.form = null; ui.typed = '';
      if (dlg.open) { paint(); card.querySelector('.blb-x').focus(); }
    } catch (x) {
      if (!f.isConnected) return;
      err.textContent = accountProblem(x);
      go.disabled = false;
      go.textContent = kind === 'new' ? 'Create username' : 'Sign in';
    } finally { ui.busy = false; }
  }
  async function onClick(e) {
    if (e.target === dlg) return dlg.close();
    const b = e.target.closest('button');
    if (!b || b.type === 'submit' || ui.busy) return;
    const d = b.dataset;
    if (d.do === 'close') dlg.close();
    else if (d.do === 'in') { ui.form = read().known ? 'old' : 'new'; paint(); card.querySelector('#blbName').focus(); }
    else if (d.do === 'cancel') { ui.form = null; paint(); card.querySelector('.blb-x').focus(); }
    else if (d.do === 'retry') paint();
    else if (d.do === 'out') { b.disabled = true; b.textContent = 'Signing out…'; await leave(); change((s) => { s.known = true; }); paint(); card.querySelector('.blb-x').focus(); }
    else if (d.form) { ui.typed = card.querySelector('#blbName').value.trim(); ui.form = d.form; paint(true); }
    else if (d.game) { ui.board = GAMES.find((g) => g.id === d.game).boards[0].id; ui.day = null; paint(true); }
    else if (d.board) { ui.board = d.board; ui.day = null; paint(true); }
    else if (d.day) { ui.day = dayFrom(ui.day || today(), Number(d.day)); paint(true); }
  }

  /* ------------------------------------------------------------ the line under a finished game */
  /** el shows "You vs Smiley: 3 wins, 2 losses" and a way onto the board. Repaints itself as results land. */
  function result(el, id) {
    if (!el) return;
    addStyles();
    el.classList.add('blb-line');
    el.setAttribute('data-lb', pageGame());
    el._lb = id;
    if (!el._lbOn) {
      el._lbOn = true;
      el.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        e.stopPropagation();
        open({ board: el._lb, returnFocus: b });
      });
      listeners.add(() => { if (el.isConnected && el._lb) draw(); });
    }
    const draw = () => {
      const { board } = boardOf(el._lb), rec = mine(el._lb), who = me();
      const text = board.score || !played(rec) ? '' : `<span>You vs ${board.bot}: ${words(rec, board)}</span>`;
      const html = `${text}<button type="button">${who ? 'See the leaderboard' : 'Join the leaderboard'}</button>`;
      if (el._html !== html) { el._html = html; el.innerHTML = html; }
    };
    draw();
  }
  function hide(el) { if (el) { el._lb = null; el._html = ''; el.innerHTML = ''; } }

  importOldScores();
  if (ONLINE) {
    const start = () => { sync().then(() => pull(pageGame())); };
    if (document.readyState === 'complete') setTimeout(start, 800);
    else addEventListener('load', () => setTimeout(start, 800), { once: true });
    addEventListener('online', sync);
    addEventListener('pageshow', (e) => { if (e.persisted) start(); });
  }
  addEventListener('storage', (e) => { if (e.key === KEY) changed(); });
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-leaderboard]');
    if (b) { e.preventDefault(); open({ board: b.getAttribute('data-leaderboard') || undefined, returnFocus: b }); }
  });

  window.BLBoard = {
    record, score, open, result, hide, mine, isOpen: () => !!(dlg && dlg.open),
    // what js/progress.js needs to keep its own record under the same account
    account: {
      me, pull, counts: !AUTOPLAY, online: ONLINE,
      onChange: (fn) => listeners.add(fn),
      onJoin: (fn) => joined.add(fn),
      async call(path, opts) { return call(db(path, `auth=${await token()}`), opts); },
    },
  };
})();
