/* Best Life — online play (2–6 players, each on their own device) over Firebase Realtime Database.
   Bundled to js/online.js (npm run build) and loaded only when someone opens online play.

   Data layout (see database.rules.json):
     codes/<CODE>            = host uid (claims the 4-letter code)
     rooms/<CODE>/meta       = { host, status: lobby|playing|over, game }
     rooms/<CODE>/players    = { uid: { name, joined, online } }
     rooms/<CODE>/state      = public game state (counts, sets won, turn, last move)
     rooms/<CODE>/hands/uid  = { c: that player's cards, d: card they just drew, w: sets they just won, n } (only they can read it)
     rooms/<CODE>/secret/full = full state, host-only (lets the host reload)
     rooms/<CODE>/actions    = moves sent by players; the host applies and deletes them */
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously, onAuthStateChanged } from 'firebase/auth';
import {
  getDatabase, ref, get, set, update, push, remove, onValue, onChildAdded, onDisconnect, serverTimestamp,
} from 'firebase/database';

const BL = window.BL;
const E = BL.Engine;
const $ = (s) => document.querySelector(s);
const ACTION_ORDER = E.ACTION_IDS || ['act_turn', 'act_take'];
const isAction = (id) => (E.isAction ? E.isAction(id) : BL.isAction && BL.isAction(id));
const cardInfo = (id) => (BL.action && BL.action(id)) || BL.set(id);
const NAME = (id) => cardInfo(id).name;
const AN = (id) => (isAction(id) ? 'the' : /^[AEIOU]/.test(NAME(id)) ? 'an' : 'a');
const ORDER = BL.SETS.map((s) => s.id);
const ALL_ORDER = ORDER.concat(ACTION_ORDER);
const AVATARS = ['grin', 'hugface', 'medal', 'apple', 'money', 'globe'];
const CODE_ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ';
const sound = (k) => BL.sound && BL.sound(k);
const D = (ms) => (BL.D ? BL.D(ms) : ms);
const pulse = (el) => BL.pulseEl && BL.pulseEl(el);

let app, auth, db, uid = null;
let R = null; // the current room

/* ---------------- Firebase ---------------- */
async function ready() {
  if (uid) return uid;
  const cfg = window.BL_FIREBASE;
  if (!cfg || !cfg.apiKey) throw new Error('Online play isn’t switched on yet.');
  app = initializeApp(cfg);
  auth = getAuth(app);
  db = getDatabase(app);
  uid = await new Promise((res, rej) => {
    const off = onAuthStateChanged(auth, (u) => { if (u) { off(); res(u.uid); } });
    signInAnonymously(auth).catch(rej);
  });
  return uid;
}
const roomRef = (p = '') => ref(db, `rooms/${R.code}${p ? '/' + p : ''}`);
const clean = (x) => JSON.parse(JSON.stringify(x)); // Firebase rejects undefined

/* ---------------- DOM ---------------- */
const board = $('#oboard');
const els = {
  code: $('#oCode'), opps: $('#oOpps'), pile: $('#oPile'), pileWrap: $('#oPileWrap'), pileCount: $('#oPileCount'),
  turn: $('#oTurnBanner'), msg: $('#oMsg'),
  setsMe: $('#oSetsMe'), scoreMe: $('#oScoreMe'), meTag: $('#oTagMe'), meName: $('#oMeName'), meInfo: $('#oMeInfo'), meAv: $('#oMeAv'),
  hand: $('#oHand'), lobby: $('#oLobby'), end: $('#oEnd'),
};
const chip = (id) => (BL.setChip ? BL.setChip(id) : `<em>${NAME(id)}</em>`);
for (let i = 0; i < 4; i++) els.pile.append(BL.card('money', { cls: 'down', label: false }));
els.pile.setAttribute('aria-hidden', 'true');
els.hand.setAttribute('role', 'group');
els.hand.setAttribute('aria-label', 'Your cards');
// card ids are set + 0..3: the same four Connecting Points as the printed deck (Action cards have no quote)
const quoteOf = (card) => {
  const id = E.setOf(card);
  if (isAction(id)) return '';
  const q = BL.set(id).quotes;
  return q[(parseInt(card.slice(id.length), 10) || 0) % q.length];
};

const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const rawName = (pid) => (R.players[pid] && R.players[pid].name) || 'Someone';
const pname = (pid) => (pid === uid ? 'You' : esc(rawName(pid)));
const seatOf = (pid) => {
  const order = (R.state && R.state.order) || lobbyOrder();
  return Math.max(0, order.indexOf(pid));
};
const avatarOf = (pid) => AVATARS[seatOf(pid) % AVATARS.length];
function lobbyOrder() {
  return Object.entries(R.players || {})
    .filter(([, p]) => p && p.name)
    .sort((a, b) => (a[1].joined || 0) - (b[1].joined || 0))
    .map(([id]) => id);
}
const isOnline = (pid) => !!(R.players[pid] && R.players[pid].online !== false);
const onlineOrder = () => lobbyOrder().filter(isOnline);
const status = () => (R && R.meta && R.meta.status) || null;

/* Unified Turn Banner + persistent Last Move strip */
function paintTurn() {
  if (!R || !R.state || status() !== 'playing' || R.state.phase !== 'playing') {
    els.turn.className = 'turn-banner';
    els.turn.innerHTML = '';
    if (R) { R.lastBannerKind = ''; R.turnHTML = ''; R.lastTurnN = -1; }
    return;
  }
  const st = R.state;
  const bonus = st.extraTurns && st.extraTurns[uid] > 0 ? st.extraTurns[uid] : 0;
  const bPill = BL.bonusPill ? BL.bonusPill(bonus) : (bonus > 0 ? `<span class="tb-bonus" aria-label="${bonus} bonus turn${bonus > 1 ? 's' : ''}"><span aria-hidden="true">★</span> +${bonus} bonus</span>` : '');
  let kind, html, isActionable = false;
  if (st.turn === uid) {
    kind = 'mine';
    if (R.sending) {
      html = `<span class="tb-tag">Your turn</span><span class="tb-sep" aria-hidden="true">·</span><span class="tb-sub">Playing…</span>${bPill}`;
    } else {
      const lastMe = st.last && st.last.by === uid;
      const bonusUsed = !!(lastMe && st.last.kind === 'ask' && st.last.bonusTurn);
      const again = !!(lastMe && ((st.last.kind === 'ask' && st.last.again) || st.last.kind === 'action'));
      const tag = bonusUsed ? 'Bonus turn!' : again ? 'Go again!' : 'Your turn';
      const multi = targets().length > 1;
      const onlyAct = R.hand.length > 0 && R.hand.every((c) => isAction(E.setOf(c)));
      const sub = onlyAct ? 'Tap an Action Card' : multi && R.target ? `Tap a card to ask ${pname(R.target)}` : 'Tap a card';
      html = `<span class="tb-tag">${tag}</span><span class="tb-sep" aria-hidden="true">·</span><span class="tb-sub">${sub}</span>${bPill}`;
      isActionable = true;
    }
  } else {
    kind = 'other';
    const pid = st.turn;
    const away = !isOnline(pid);
    const again = R.isHost && R.full && R.full.skipped && R.full.skipped[pid];
    const skip = R.isHost && away ? ` <button class="o-skip" type="button">${again ? 'Skip again (return cards)' : 'Skip turn'}</button>` : '';
    html = `<img class="tb-av" src="${BL.iconURI(avatarOf(pid))}" alt=""><span>${pname(pid)}’s turn${away ? ' (away)' : ''}…</span>${skip}`;
  }
  if (R.turnHTML === kind + '|' + html) return;
  const turnN = st.n || 0;
  const shouldPop = kind === 'mine' && isActionable && (R.lastBannerKind !== 'mine' || R.lastTurnN !== turnN);
  R.lastBannerKind = kind;
  if (isActionable) R.lastTurnN = turnN;
  R.turnHTML = kind + '|' + html;
  els.turn.className = `turn-banner is-${kind}`;
  els.turn.innerHTML = html;
  if (shouldPop && !(BL.util && BL.util.reduce)) {
    void els.turn.offsetWidth;
    els.turn.classList.add('pop');
  }
}
function paintMsg(anim) {
  els.msg.innerHTML = R && R.lastText ? R.lastText : '';
  if (anim && R && R.lastText) els.msg.animate([{ transform: 'scale(.97)', opacity: 0.5 }, { transform: 'none', opacity: 1 }], { duration: 240, easing: 'ease-out' });
}
function say(html) { if (!R) return; R.lastText = html; paintMsg(true); }

/* ---------------- lobby screens ---------------- */
function lobby(html, keep) {
  // live views (the waiting room) re-render on every change; skip when nothing changed so focus stays put
  if (keep && els.lobby._html === html && els.lobby.classList.contains('on')) return;
  els.lobby._html = keep ? html : '';
  els.lobby.innerHTML = `<div class="o-panel">${html}</div>`;
  els.lobby.classList.add('on');
  const first = els.lobby.querySelector('input, button:not(:disabled)');
  if (first) setTimeout(() => first.focus({ preventScroll: true }), 50);
}
const savedName = () => { try { return localStorage.getItem('bl-name') || ''; } catch (e) { return ''; } };
const saveName = (n) => { try { localStorage.setItem('bl-name', n); } catch (e) {} };

function openCreate() {
  show();
  lobby(`<h3>Start a game</h3><p>You’ll get a join code to send to family. 2 to 6 players, each on their own phone.</p>
    <form id="oCreateForm" class="o-form"><label>Your name<input id="oName" maxlength="16" autocomplete="nickname" value="${esc(savedName())}" required placeholder="e.g. Sam"></label>
    <button class="btn btn-y" type="submit">Create game</button></form>
    <button class="o-link" type="button" data-act="back">Back</button>`);
  $('#oCreateForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('#oName').value.trim().slice(0, 16);
    if (!name) return;
    saveName(name);
    busy('Creating your game…');
    try { await createRoom(name); } catch (err) { fail(err); }
  });
}

function openJoin(code = '') {
  show();
  lobby(`<h3>Join a game</h3><p>Ask the person who started the game for the 4-letter code.</p>
    <form id="oJoinForm" class="o-form"><label>Join code<input id="oJoinCode" class="o-code-in" maxlength="4" pattern="[A-Za-z]{4}" title="The join code is 4 letters, like ABCD" autocapitalize="characters" autocomplete="off" value="${esc(code)}" required placeholder="ABCD"></label>
    <label>Your name<input id="oName" maxlength="16" autocomplete="nickname" value="${esc(savedName())}" required placeholder="e.g. Sam"></label>
    <p class="o-err" id="oJoinErr" role="alert"></p>
    <button class="btn btn-y" type="submit">Join game</button></form>
    <button class="o-link" type="button" data-act="back">Back</button>`);
  const codeIn = $('#oJoinCode'), errEl = $('#oJoinErr');
  codeIn.addEventListener('input', () => { codeIn.value = codeIn.value.toUpperCase().replace(/[^A-Z]/g, ''); errEl.textContent = ''; });
  if (code) setTimeout(() => { const n = $('#oName'); if (n) n.focus({ preventScroll: true }); }, 60);
  $('#oJoinForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const c = codeIn.value.trim().toUpperCase(), name = $('#oName').value.trim().slice(0, 16);
    if (c.length !== 4) { errEl.textContent = 'The join code is 4 letters, like ABCD.'; codeIn.focus(); return; }
    if (!name) { errEl.textContent = 'Please type your name so everyone knows who you are.'; $('#oName').focus(); return; }
    saveName(name);
    busy('Joining…');
    try { await joinRoom(c, name); } catch (err) { fail(err, () => openJoin(c)); }
  });
}

function busy(text) { lobby(`<div class="o-spin" aria-hidden="true"></div><p>${esc(text)}</p>`); }
function fail(err, retry) {
  console.warn(err);
  lobby(`<h3>Hmm…</h3><p>${esc(err && err.message ? friendly(err.message) : 'Something went wrong.')}</p>
    <button class="btn btn-y" type="button" data-act="${retry ? 'retry' : 'back'}">${retry ? 'Try again' : 'Back'}</button>`);
  els.lobby._retry = retry;
}
function friendly(m) {
  if (/PERMISSION_DENIED/i.test(m)) return 'That didn’t work. Please check the code and try again.';
  if (/network|offline|unavailable/i.test(m)) return 'Can’t reach the game server. Check your internet connection.';
  return m;
}

/* tap once to arm, tap again within 4s to do it (for things that end the game for others) */
function twoTap(btn, text, fn) {
  if (btn.dataset.armed) { fn(); return; }
  const old = btn.textContent;
  btn.dataset.armed = '1';
  btn.textContent = text;
  btn.classList.add('armed');
  setTimeout(() => { if (btn.isConnected && btn.dataset.armed) { delete btn.dataset.armed; btn.textContent = old; btn.classList.remove('armed'); } }, 4000);
}
const othersHere = () => (R ? lobbyOrder().filter((p) => p !== uid && isOnline(p)).length : 0);
function leaveToMenu() { leave(); BL.playMenu && BL.playMenu(); }

els.lobby.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  if (act === 'back') leaveToMenu();
  if (act === 'retry' && els.lobby._retry) els.lobby._retry();
  if (act === 'start') startGame();
  if (act === 'share') share();
  if (act === 'leave') {
    if (R && R.isHost && othersHere()) twoTap(b, 'Tap again to close the game for everyone', leaveToMenu);
    else leaveToMenu();
  }
});

function renderWaiting() {
  const order = lobbyOrder();
  const host = R.meta && R.meta.host;
  const list = order.map((pid) => `<li><img src="${BL.iconURI(avatarOf(pid))}" alt=""><span>${pname(pid)}${pid === host ? ' <em>host</em>' : ''}</span>${isOnline(pid) ? '' : '<small>offline</small>'}</li>`).join('');
  const n = Math.min(6, onlineOrder().length);
  const startBtn = R.isHost
    ? `<button class="btn btn-y" type="button" data-act="start" ${n < 2 ? 'disabled' : ''}>${n < 2 ? 'Waiting for players…' : `Start game (${n} players)`}</button>`
    : `<p class="o-wait">Waiting for ${pname(host)} to start the game…</p>`;
  lobby(`<h3>Your join code</h3>
    <div class="o-bigcode" aria-label="Join code ${R.code.split('').join(' ')}">${R.code}</div>
    <button class="btn btn-ghost o-share" type="button" data-act="share">Send the invite</button>
    <p class="o-tip">Family can open <b>bestlifecards.com</b>, tap <b>Join with a code</b>, and type <b>${R.code}</b>.</p>
    <ul class="o-players">${list}</ul>
    ${startBtn}
    <button class="o-link" type="button" data-act="leave">${R.isHost ? 'Close this game' : 'Leave'}</button>`, true);
}

async function share() {
  const url = `${location.origin}${location.pathname}?join=${R.code}`;
  const text = `Come play Best Life with me! Join code: ${R.code}`;
  try {
    if (navigator.share) { await navigator.share({ title: 'Play Best Life', text, url }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(`${text}\n${url}`); toastLobby('Invite link copied! Paste it in a text.'); }
  catch (e) { toastLobby(url); }
}
function toastLobby(t) {
  const p = els.lobby.querySelector('.o-tip');
  if (p) { p.textContent = t; p.classList.add('flash'); }
}

/* ---------------- room lifecycle ---------------- */
async function createRoom(name) {
  await ready();
  let code = null;
  for (let i = 0; i < 10 && !code; i++) {
    const c = Array.from({ length: 4 }, () => CODE_ABC[Math.floor(Math.random() * CODE_ABC.length)]).join('');
    try { await set(ref(db, `codes/${c}`), uid); code = c; } catch (e) { /* taken: try another */ }
  }
  if (!code) throw new Error('Couldn’t make a join code. Please try again.');
  await set(ref(db, `rooms/${code}`), clean({ meta: { host: uid, kind: 'bestlife', status: 'lobby', game: 0, created: Date.now() }, players: { [uid]: { name, joined: Date.now(), online: true } } }));
  BL.stats && BL.stats.hit('onlineRooms');
  await enterRoom(code);
}

async function joinRoom(code, name) {
  await ready();
  const metaSnap = await get(ref(db, `rooms/${code}/meta`)).catch(() => null);
  if (!metaSnap || !metaSnap.exists()) throw new Error(`There’s no game with the code ${code}. Check the letters and try again.`);
  const meta = metaSnap.val();
  if (meta.kind && meta.kind !== 'bestlife') throw new Error(`The code ${code} is for a different game. Check the letters and try again.`);
  const playersSnap = await get(ref(db, `rooms/${code}/players`));
  const players = playersSnap.val() || {};
  const already = !!(players[uid] && players[uid].name);
  if (!already && meta.status !== 'lobby') throw new Error('That game has already started. Ask them to tap “Back to the table” after this round, then join.');
  if (!already && Object.keys(players).length >= 6) throw new Error('That game is full (6 players max).');
  await update(ref(db, `rooms/${code}/players/${uid}`), already ? { online: true } : { name, joined: Date.now(), online: true });
  BL.stats && BL.stats.hit('onlineJoins');
  await enterRoom(code);
}

async function enterRoom(code) {
  leave(true);
  R = { code, players: {}, meta: null, state: null, hand: [], prevCards: new Set(), myDraw: null, myTaken: null, myLost: null, offs: [], isHost: false, target: null, pendingSet: null,
    lastAsked: null, seenN: -1, full: null, busyActions: Promise.resolve(), lastText: '', turnHTML: '', lastBannerKind: '' };
  show();
  if (els.code) { els.code.innerHTML = `<span class="code-lbl">Code</span> <b>${code}</b>`; els.code.hidden = false; }
  try { history.replaceState(null, '', `${location.pathname}?join=${code}${location.hash}`); } catch (e) {}

  const hostSnap = await get(ref(db, `codes/${code}`));
  R.isHost = hostSnap.val() === uid;
  if (R.isHost) {
    // after a reload the host picks the game back up from its private copy
    const sec = await get(roomRef('secret/full')).catch(() => null);
    if (sec && sec.exists()) R.full = sec.val();
  }
  // presence: mark me online, and again after every reconnect (onDisconnect fires on each drop)
  R.offs.push(onValue(ref(db, '.info/connected'), (s) => {
    if (s.val() !== true || !R || R.code !== code) return;
    const me = ref(db, `rooms/${code}/players/${uid}/online`);
    onDisconnect(me).set(false).then(() => set(me, true)).catch(() => {});
  }));
  R.offs.push(onValue(roomRef('players'), (s) => {
    R.players = s.val() || {};
    // host: someone who was skipped while away is back, so deal them back in at their next turn
    if (R.isHost && R.full && R.full.skipped) {
      Object.keys(R.full.skipped).filter(isOnline).forEach((pid) => { R.busyActions = R.busyActions.then(() => hostRejoin(pid)); });
    }
    refresh();
  }));
  R.offs.push(onValue(roomRef('meta'), (s) => {
    if (!s.exists()) { R.meta = null; ended('The host closed this game.'); return; }
    R.meta = s.val(); refresh();
  }));
  R.offs.push(onValue(roomRef('state'), (s) => { const prev = R.state; R.state = s.val(); onState(prev); }));
  R.offs.push(onValue(roomRef(`hands/${uid}`), (s) => {
    const v = s.val();
    const obj = v && !Array.isArray(v) && ('c' in v || 'n' in v || 'd' in v || 't' in v || 'l' in v);
    R.hand = arr(obj ? v.c : v);
    R.myDraw = obj && v.d ? { d: v.d, n: v.n } : null;
    R.myTaken = obj && v.t ? { t: arr(v.t), n: v.n } : null;
    R.myLost = obj && v.l ? { l: arr(v.l), n: v.n } : null;
    R.myWon = obj && v.w ? arr(v.w) : [];
    renderHand();
    // refresh description (& Action Spotlight if thief) when private cards arrive after public state
    const last = R.state && R.state.last;
    if (R.awaitDraw != null && last && (last.n || 0) === R.awaitDraw) {
      const hasPrivate = (R.myDraw && R.myDraw.n === R.awaitDraw)
        || (R.myTaken && R.myTaken.n === R.awaitDraw)
        || (R.myLost && R.myLost.n === R.awaitDraw);
      if (hasPrivate) {
        R.awaitDraw = null;
        describe(last, R.state);
        if (last.kind === 'action' && last.action === 'act_take' && last.by === uid && R.myTaken && R.myTaken.t && R.myTaken.t.length && !arr(last.sets).length) {
          BL.updateAction && BL.updateAction(board, { result: `★ Took ${R.myTaken.t.map((c) => NAME(E.setOf(c))).join(' & ')}! Keep going!`, good: true, hold: 2100 });
        }
      }
    }
  }));
  if (R.isHost) R.offs.push(onChildAdded(roomRef('actions'), (s) => { R.busyActions = R.busyActions.then(() => hostApply(s.key, s.val())); }));
  refresh();
}
const arr = (x) => (Array.isArray(x) ? x.filter((v) => v != null) : x && typeof x === 'object' ? Object.values(x) : []);

function leave(silent) {
  els.lobby._html = '';
  els.end._html = '';
  if (!R) return;
  R.offs.forEach((off) => { try { off(); } catch (e) {} });
  clearTimeout(R.sendT);
  if (db && uid) {
    const code = R.code;
    onDisconnect(ref(db, `rooms/${code}/players/${uid}/online`)).cancel().catch(() => {});
    if (R.isHost && !silent) {
      // the host leaving closes the game for everyone (and frees the join code)
      remove(ref(db, `rooms/${code}`)).then(() => remove(ref(db, `codes/${code}`))).catch(() => {});
    } else if (R.meta && R.meta.status === 'lobby' && !R.isHost) remove(ref(db, `rooms/${code}/players/${uid}`)).catch(() => {});
    else set(ref(db, `rooms/${code}/players/${uid}/online`), false).catch(() => {});
  }
  R = null;
  BL.hideAction && BL.hideAction(board);
  els.turn.className = 'turn-banner';
  els.turn.innerHTML = '';
  els.msg.innerHTML = '';
  els.hand.innerHTML = '';
  els.setsMe.innerHTML = '';
  els.setsMe._n = -1;
  if (!silent) {
    try { history.replaceState(null, '', location.pathname + location.hash); } catch (e) {}
  }
  BL.syncBar && BL.syncBar();
}

function ended(text) {
  if (!R) return;
  els.end.classList.remove('on');
  lobby(`<h3>Game closed</h3><p>${esc(text)}</p><button class="btn btn-y" type="button" data-act="leave">Back to menu</button>`);
}

/* ---------------- host: start + apply moves ---------------- */
async function startGame() {
  if (!R || !R.isHost || R.starting) return;
  const order = onlineOrder().slice(0, 6);
  if (order.length < 2) { refresh(); return; }
  R.starting = true;
  try {
    const s = E.newGame(order);
    R.full = s;
    const game = ((R.meta && R.meta.game) || 0) + 1;
    await update(roomRef(), clean({ ...writeAll(s), actions: null, 'meta/status': 'playing', 'meta/game': game }));
    BL.stats && BL.stats.hit('onlineGamesStarted');
  } catch (e) { console.warn(e); say(friendly(e.message || 'Couldn’t start the game.')); }
  if (R) R.starting = false;
}

/* host: back to the lobby with the same code, so latecomers can join before the next round */
async function backToTable() {
  if (!R || !R.isHost) return;
  R.full = null;
  await update(roomRef(), { 'meta/status': 'lobby', state: null, hands: null, secret: null, actions: null }).catch((e) => console.warn(e));
}

function writeAll(s) {
  const out = { state: E.publicView(s), 'secret/full': s };
  const l = s.last;
  s.order.forEach((p) => {
    const h = { c: E.hand(s, p), n: s.n || 0 };
    const d = E.privateDraw(s, p);
    if (d) h.d = d; // the card I just drew
    const t = E.privateTaken && E.privateTaken(s, p);
    if (t) h.t = t; // cards I just took via Action Card
    const lost = E.privateLost && E.privateLost(s, p);
    if (lost) h.l = lost; // cards just taken from me via Action Card
    if (l && (l.kind === 'ask' || l.kind === 'action') && l.by === p && l.sets && l.sets.length) h.w = l.sets;
    out[`hands/${p}`] = h;
  });
  return out;
}

async function hostApply(key, a) {
  if (!R || !R.isHost) return;
  const upd = { [`actions/${key}`]: null };
  try {
    if (!R.full) throw new Error('no game');
    if (a.type !== 'skip' && a.n != null && a.n !== (R.full.n || 0)) throw new Error('stale move');
    let s;
    if (a.type === 'skip') { if (a.by !== uid) throw new Error('only host can skip'); s = E.skip(R.full); }
    else if (a.type === 'action') s = E.playAction(R.full, a.by, a.action, a.target || null);
    else s = E.ask(R.full, a.by, a.target, a.set);
    R.full = s;
    Object.assign(upd, writeAll(s));
    if (s.phase === 'over') { upd['meta/status'] = 'over'; BL.stats && BL.stats.hit('onlineGamesFinished'); }
  } catch (e) { /* stale or invalid move: just drop it */ }
  await update(roomRef(), clean(upd)).catch((e) => console.warn(e));
}

async function hostRejoin(pid) {
  if (!R || !R.isHost || !R.full || !R.full.skipped || !R.full.skipped[pid]) return;
  R.full = E.rejoin(R.full, pid);
  await update(roomRef(), clean({ 'secret/full': R.full })).catch((e) => console.warn(e));
}

function sendAsk(target, setId) {
  if (!myTurn() || isAction(setId) || !R.hand.some((c) => E.setOf(c) === setId)) return;
  const n = R.state.n || 0;
  R.sending = true;
  R.pendingSet = null;
  R.lastAsked = { target, set: setId, n };
  renderOpps(); paintTurn(); renderHandHints();
  clearTimeout(R.sendT);
  // if the host never answers (lost connection, or they reloaded mid-move), give the turn back
  R.sendT = setTimeout(() => {
    if (!R || !R.sending || (R.state && (R.state.n || 0) !== n)) return;
    R.sending = false;
    R.lastAsked = null;
    say('Hmm, that didn’t go through. Please try again.');
    refresh();
  }, 12000);
  push(roomRef('actions'), { by: uid, target, set: setId, n, at: serverTimestamp() })
    .catch((e) => { if (!R) return; R.sending = false; R.lastAsked = null; say(friendly(e.message)); refresh(); });
}
function sendAction(actionId, target = null) {
  if (!myTurn() || !isAction(actionId) || !R.hand.some((c) => E.setOf(c) === actionId)) return;
  if (actionId === 'act_take' && (!target || !(R.state.counts && R.state.counts[target] > 0))) return;
  const n = R.state.n || 0;
  R.sending = true;
  R.pendingSet = null;
  R.lastAsked = target ? { target, action: actionId, n } : null;
  renderOpps(); paintTurn(); renderHandHints();
  clearTimeout(R.sendT);
  R.sendT = setTimeout(() => {
    if (!R || !R.sending || (R.state && (R.state.n || 0) !== n)) return;
    R.sending = false;
    R.lastAsked = null;
    say('Hmm, that didn’t go through. Please try again.');
    refresh();
  }, 12000);
  push(roomRef('actions'), { by: uid, type: 'action', action: actionId, target: target || null, n, at: serverTimestamp() })
    .catch((e) => { if (!R) return; R.sending = false; R.lastAsked = null; say(friendly(e.message)); refresh(); });
}
function sendSkip() { if (R && R.isHost) push(roomRef('actions'), { by: uid, type: 'skip', at: serverTimestamp() }); }

/* ---------------- rendering ---------------- */
function refresh() {
  if (!R) return;
  BL.syncBar && BL.syncBar();
  const st = status();
  if (!st) return;
  if (st === 'lobby') { els.end.classList.remove('on'); renderWaiting(); renderOpps(); return; }
  if (R.state && R.state.order && !R.state.order.includes(uid)) {
    lobby(`<h3>Already started</h3><p>This round started before you joined. When it ends, ask ${pname(R.meta.host)} to tap <b>Back to the table</b>, and you’ll be in the next one.</p>
      <button class="btn btn-y" type="button" data-act="back">Back to menu</button>`, true);
    return;
  }
  els.lobby.classList.remove('on');
  els.lobby._html = '';
  renderOpps();
  renderMe();
  paintTurn();
  renderHandHints();
  if (R.state && R.state.phase === 'over') showEnd(R.state);
  else els.end.classList.remove('on');
}

const myTurn = () => !!(R && R.state && status() === 'playing' && R.state.phase === 'playing' && R.state.turn === uid && !R.sending);

/** who I may ask: anyone holding cards (or, if nobody else has any, anyone, so the game never stalls) */
function targets() {
  if (!R.state) return [];
  const others = R.state.order.filter((p) => p !== uid);
  const withCards = others.filter((p) => (R.state.counts[p] || 0) > 0);
  return withCards.length ? withCards : others;
}
function syncTarget() {
  if (!myTurn()) return;
  const t = targets();
  if (R.target && !t.includes(R.target)) R.target = null;
  if (!R.target && t.length === 1) R.target = t[0];
  if (R.pendingSet && !R.hand.some((c) => E.setOf(c) === R.pendingSet)) R.pendingSet = null;
}

function renderOpps() {
  syncTarget();
  const st = R.state, order = st && status() !== 'lobby' ? st.order : lobbyOrder();
  const others = order.filter((p) => p !== uid);
  const multi = others.length > 1;
  const mine = myTurn(), can = mine ? targets() : [];
  els.opps.dataset.opps = String(others.length);
  els.opps.style.setProperty('--n', Math.max(1, Math.min(5, others.length)));
  els.opps.innerHTML = '';
  for (const pid of others) {
    const away = !isOnline(pid);
    const count = st && st.counts ? st.counts[pid] || 0 : 0;
    const wonSets = st && st.won ? arr(st.won[pid]) : [];
    const pick = multi && can.includes(pid);
    const isTurn = !!(st && st.turn === pid && status() === 'playing');
    const isSel = !!(mine && multi && R.target === pid);
    const prevN = (R.prevCounts && R.prevCounts[pid]) || 0, shown = Math.min(count, 10);
    const fan = Array.from({ length: shown }, (_, k) => `<i style="--k:${k - (shown - 1) / 2}"${k >= prevN && st ? ' class="in"' : ''}></i>`).join('');
    const bonusN = st && st.extraTurns && st.extraTurns[pid] > 0 ? st.extraTurns[pid] : 0;
    const bonusBadge = bonusN ? `<span class="opp-badge is-bonus" aria-label="${bonusN} bonus turn${bonusN > 1 ? 's' : ''}"><span aria-hidden="true">★</span> +${bonusN}</span>` : '';
    const badge = (isTurn ? '<span class="opp-badge is-turn">Turn</span>' : isSel ? '<span class="opp-badge is-sel">Ask</span>' : away ? '<span class="opp-badge is-away">Away</span>' : '') + bonusBadge;
    const wsHTML = wonSets.length
      ? `<span class="ws">${wonSets.map((id) => `<i style="background:${BL.set(id).bg}" title="${NAME(id)}"><img src="${BL.iconURI(BL.set(id).icon)}" alt=""></i>`).join('')}</span>`
      : '';
    const fanHTML = shown
      ? `<span class="fan" aria-hidden="true" style="--step:${Math.min(9, 64 / Math.max(1, shown)).toFixed(1)}deg">${fan}</span>`
      : '';
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'opp' + (isTurn ? ' turn' : '') + (isSel ? ' sel' : '') + (pick && !isSel ? ' pick' : '') + (away ? ' away' : '');
    b.dataset.pid = pid;
    b.disabled = !pick;
    b.innerHTML = `<span class="av"><img src="${BL.iconURI(avatarOf(pid))}" alt=""></span>
      <span class="opp-top"><span class="nm">${pname(pid)}</span>${badge}</span>
      <span class="opp-meta"><span class="ct">${count} card${count === 1 ? '' : 's'}${wonSets.length ? ` · ${wonSets.length} set${wonSets.length === 1 ? '' : 's'}` : ''}</span>${fanHTML}</span>
      ${wsHTML}`;
    b.setAttribute('aria-label', `${pname(pid)}, ${count} cards, ${wonSets.length} sets${isTurn ? '. Their turn.' : ''}${pick ? (isSel ? '. Selected.' : '. Tap to ask them.') : ''}`);
    if (pick) b.setAttribute('aria-pressed', String(isSel));
    els.opps.append(b);
  }
  if (st && st.counts) R.prevCounts = Object.assign({}, st.counts);
}
els.opps.addEventListener('click', (e) => {
  const b = e.target.closest('.opp');
  if (!b || b.disabled || !myTurn()) return;
  R.target = R.target === b.dataset.pid ? null : b.dataset.pid;
  // picked a set first (by tapping a card)? then this tap asks
  if (R.pendingSet && R.target) { sendAsk(R.target, R.pendingSet); return; }
  renderOpps();
  paintTurn();
});

function renderMe() {
  const st = R.state;
  els.meAv.src = BL.iconURI(avatarOf(uid));
  els.meName.textContent = (R.players[uid] && R.players[uid].name) || 'You';
  const mine = st && st.won ? arr(st.won[uid]) : [];
  els.meInfo.textContent = `${R.hand.length} card${R.hand.length === 1 ? '' : 's'}`;
  els.scoreMe.innerHTML = `<b>${mine.length}</b>set${mine.length === 1 ? '' : 's'}`;
  els.meTag.classList.toggle('turn', !!st && st.turn === uid && status() === 'playing');
  if (els.setsMe._n !== mine.length) {
    els.setsMe.innerHTML = mine.map((id) => `<div class="won" style="background:${BL.set(id).bg}" title="${NAME(id)}"><img src="${BL.iconURI(BL.set(id).icon)}" alt=""></div>`).join('');
    els.setsMe._n = mine.length;
  }
  BL.fitWonSets && BL.fitWonSets(els.setsMe, mine.length);
  els.pileCount.textContent = st ? st.deck : 0;
  els.pileWrap.classList.toggle('empty', !st || !st.deck);
}

function groupedHand() {
  const map = new Map();
  R.hand.forEach((c) => {
    const id = E.setOf(c);
    if (!map.has(id)) map.set(id, []);
    map.get(id).push(c);
  });
  return ALL_ORDER.filter((id) => map.has(id)).map((id) => [id, map.get(id)]);
}

/* tapping a card in my hand brings it up big;
   for Best Life sets: Connecting Points + "Help me with…"; for Action cards: description + Play button(s) */
function openCard(gEl, kbd) {
  if (!R || !gEl || !gEl.dataset.set) return;
  BL.hideAction && BL.hideAction(board);
  const set = gEl.dataset.set, can = myTurn();
  const held = R.hand.filter((c) => E.setOf(c) === set);
  if (!held.length) return;
  const act = BL.action && BL.action(set);
  if (act) {
    let buttons = [];
    let note = !can ? (R.state && status() === 'playing' ? 'Wait for your turn to play this Action Card.' : '') : act.desc;
    if (can && set === 'act_turn') {
      buttons = [{ text: 'Play: Take Another Turn!', act: () => { if (myTurn()) sendAction('act_turn', null); } }];
    } else if (can && set === 'act_take') {
      syncTarget();
      const withCards = (R.state ? R.state.order.filter((p) => p !== uid && (R.state.counts[p] || 0) > 0) : []);
      const pick = R.target && withCards.includes(R.target) ? [R.target] : withCards;
      if (!pick.length) {
        note = 'Nobody else has cards right now.';
      } else if (pick.length === 1) {
        const k = Math.min(2, R.state.counts[pick[0]] || 0);
        buttons = [{ text: `Take ${k} card${k > 1 ? 's' : ''} from ${pname(pick[0])}!`, act: () => { if (myTurn()) sendAction('act_take', pick[0]); } }];
      } else {
        note = 'Pick a player to take up to 2 random cards from:';
        buttons = pick.map((pid) => {
          const k = Math.min(2, R.state.counts[pid] || 0);
          return { text: `Take ${k} from ${pname(pid)}`, act: () => { if (myTurn()) sendAction('act_take', pid); } };
        });
      }
    }
    BL.cardPop({ set, fromEl: gEl, kbd, buttons, note, closeText: can ? 'Pick another card' : 'Close' });
    return;
  }
  if (can) syncTarget();
  const t = can ? (R.target ? [R.target] : targets()) : [];
  const ask = (pid) => () => { if (myTurn()) sendAsk(pid, set); };
  BL.cardPop({
    set,
    quotes: held.map(quoteOf),
    fromEl: gEl,
    kbd,
    buttons: t.length === 1 ? [{ text: `Help me with ${NAME(set)}!`, act: ask(t[0]) }] : t.map((pid) => ({ text: `Ask ${pname(pid)}`, act: ask(pid) })),
    note: !can ? (R.state && status() === 'playing' ? 'Wait for your turn to ask.' : '') : t.length > 1 ? `Who do you want to ask for ${NAME(set)}?` : `Ask ${pname(t[0])}:`,
    closeText: can ? 'Pick another card' : 'Close',
  });
}
els.hand.addEventListener('click', (e) => openCard(e.target.closest('.hand-group'), e.detail === 0));
els.hand.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const gEl = e.target.closest('.hand-group');
  if (gEl) { e.preventDefault(); openCard(gEl, true); }
});
function renderHandHints() {
  els.hand.classList.toggle('locked', !myTurn());
}

/* my grouped hand, with accurate source tracking (Help Stack vs exact opponent) & slow readable arrivals */
function renderHand() {
  if (!R) return;
  const before = new Map([...els.hand.children].map((e) => [e.dataset.set, { rect: e.getBoundingClientRect(), count: Number(e.dataset.count || 1) }]));
  R.groupRects = new Map([...before.entries()].map(([k, v]) => [k, v.rect]));
  const prevCards = R.prevCards || new Set();
  R.hand.sort((a, b) => ALL_ORDER.indexOf(E.setOf(a)) - ALL_ORDER.indexOf(E.setOf(b)) || (a < b ? -1 : 1));
  const groups = groupedHand();
  const keepSets = new Set(groups.map(([id]) => id));
  const setsTarget = els.setsMe.getBoundingClientRect();

  const last = R.state && R.state.last;
  const drawn = R.myDraw && (R.myDraw.n || 0) > (R.revealedN ?? -1) && !prevCards.has(R.myDraw.d) ? R.myDraw.d : null;
  const drawnSet = drawn ? E.setOf(drawn) : null;
  const takenSetIds = new Set(R.myTaken && R.myTaken.t ? R.myTaken.t.map(E.setOf) : []);
  const sourceForSet = (setId) => {
    if (last && last.kind === 'ask' && last.by === uid && last.got && last.set === setId) {
      return els.opps.querySelector(`[data-pid="${last.target}"]`) || els.pile;
    }
    if (last && last.kind === 'action' && last.action === 'act_take' && last.by === uid && (takenSetIds.has(setId) || (R.myWon || []).includes(setId))) {
      return els.opps.querySelector(`[data-pid="${last.target}"]`) || els.pile;
    }
    if (R.lastAsked && (R.lastAsked.set === setId || (R.lastAsked.action === 'act_take' && (takenSetIds.has(setId) || (R.myWon || []).includes(setId))))) {
      return els.opps.querySelector(`[data-pid="${R.lastAsked.target}"]`) || els.pile;
    }
    return els.pile;
  };
  let usedLastAsked = false;

  // remove sets no longer in hand; if won, fly the completing card in first, then swoop all 4 to my sets bar
  [...els.hand.children].forEach((e) => {
    const sid = e.dataset.set;
    if (!keepSets.has(sid)) {
      const prev = before.get(sid);
      if ((R.myWon || []).includes(sid) && prev && BL.flyVisual) {
        const swoopSet = () => BL.flyVisual(prev.rect, setsTarget, sid, 4, {
          arc: true, duration: 960, stagger: 120, cardW: Math.min(118, prev.rect.width),
          onDone: () => pulse(els.meTag),
        });
        if (drawn && drawnSet === sid) {
          R.revealedN = R.myDraw.n || 0;
          pulse(els.pile);
          sound('flick');
          BL.flyVisual(els.pile.getBoundingClientRect(), prev.rect, sid, 1, {
            duration: 820, cardW: prev.rect.width, onDone: swoopSet,
          });
          usedLastAsked = true;
        } else {
          const srcEl = sourceForSet(sid);
          if (srcEl && srcEl !== els.pile) {
            pulse(srcEl);
            sound('flick');
            const needed = Math.max(1, 4 - prev.count);
            BL.flyVisual(srcEl.getBoundingClientRect(), prev.rect, sid, needed, {
              duration: 860, stagger: 130, cardW: prev.rect.width, onDone: swoopSet,
            });
            usedLastAsked = true;
          } else {
            swoopSet();
          }
        }
      }
      e.remove();
    }
  });

  const nodes = groups.map(([setId, cards]) => {
    let gEl = els.hand.querySelector(`.hand-group[data-set="${setId}"]`);
    const q = quoteOf(cards[cards.length - 1]);
    if (!gEl) gEl = BL.buildHandGroup(setId, q, cards.length);
    else BL.syncHandGroup(gEl, setId, q, cards.length);
    gEl.dataset.cards = cards.join(',');
    return gEl;
  });
  nodes.forEach((e) => els.hand.append(e));
  sizeHand();

  let k = 0;
  let pulsedPile = false;
  const pulsedOpps = new Set();

  nodes.forEach((gEl) => {
    const setId = gEl.dataset.set;
    const prev = before.get(setId);
    const b = gEl.getBoundingClientRect();
    const newCount = Number(gEl.dataset.count || 1);
    const q = gEl.querySelector('.f-cp p')?.textContent || '';
    if (drawn && setId === drawnSet) {
      R.revealedN = R.myDraw.n || 0;
      if (prev && newCount > prev.count) BL.syncHandGroup(gEl, setId, q, prev.count);
      revealDraw(gEl, drawn, !prev, newCount, q);
      usedLastAsked = true;
      return;
    }
    const srcEl = sourceForSet(setId);
    const fromOpp = !!(srcEl && srcEl !== els.pile);
    const origin = (srcEl || els.pile).getBoundingClientRect();
    if (!prev) {
      const dx = origin.left + (origin.width - b.width) / 2 - b.left;
      const dy = origin.top + (origin.height - b.height) / 2 - b.top;
      if (Math.abs(dx) >= 1 || Math.abs(dy) >= 1) {
        if (fromOpp) {
          if (!pulsedOpps.has(srcEl)) { pulse(srcEl); pulsedOpps.add(srcEl); }
          usedLastAsked = true;
        } else if (!pulsedPile) {
          pulse(els.pile); pulsedPile = true;
        }
        const dur = fromOpp ? 1080 : 820;
        const stg = fromOpp ? 160 : 120;
        const delay = D(k * stg);
        const cardEl = gEl.querySelector('.gcard');
        gEl.classList.add('dealing');
        gEl.style.zIndex = 80;
        if (!fromOpp && cardEl) {
          cardEl.classList.add('down');
          BL.flipFaceUp && BL.flipFaceUp(cardEl, delay + D(Math.round(dur * 0.48)));
        }
        if (k < 8) setTimeout(() => sound('flick'), delay);
        const isWide = origin.width > origin.height * 1.3;
        const sx = isWide ? 0.68 : Math.max(0.45, Math.min(1.6, origin.width / b.width));
        const a = gEl.animate([
          { transform: `translate(${dx}px, ${dy}px) scale(${sx}) rotate(-8deg)`, opacity: 1 },
          { transform: `translate(${dx * 0.88}px, ${dy * 0.88 - 8}px) scale(${Math.max(sx, 0.88)}) rotate(-5deg)`, opacity: 1, offset: 0.16 },
          { transform: `translate(${dx * 0.44}px, ${dy * 0.44 - 36}px) scale(1.04) rotate(-2deg)`, opacity: 1, offset: 0.52 },
          { transform: 'none', opacity: 1 },
        ], { duration: D(dur), delay, easing: 'cubic-bezier(.42, 0, .28, 1)', fill: 'backwards' });
        k++;
        a.finished.then(() => {
          gEl.style.zIndex = '';
          gEl.classList.remove('dealing');
          if (newCount >= 2) BL.bumpBadge && BL.bumpBadge(gEl);
        }, () => { gEl.style.zIndex = ''; gEl.classList.remove('dealing'); });
      }
    } else {
      const dx = prev.rect.left - b.left, dy = prev.rect.top - b.top;
      if (Math.abs(dx) >= 1 || Math.abs(dy) >= 1) {
        gEl.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }],
          { duration: D(420), easing: 'cubic-bezier(.22, 1, .36, 1)' });
      }
      if (newCount > prev.count && BL.flyVisual) {
        if (fromOpp) {
          if (!pulsedOpps.has(srcEl)) { pulse(srcEl); pulsedOpps.add(srcEl); }
          usedLastAsked = true;
        } else if (!pulsedPile) {
          pulse(els.pile); pulsedPile = true;
        }
        BL.syncHandGroup(gEl, setId, q, prev.count);
        sound('flick');
        BL.flyVisual(origin, b, setId, newCount - prev.count, {
          duration: fromOpp ? 1080 : 820, stagger: 160, cardW: b.width,
          onDone: () => {
            if (!gEl.isConnected) return;
            BL.syncHandGroup(gEl, setId, q, newCount);
            BL.bumpBadge && BL.bumpBadge(gEl);
          },
        });
      }
    }
  });

  if (usedLastAsked) R.lastAsked = null;
  R.prevCards = new Set(R.hand);
  renderMe();
  paintTurn();
  renderHandHints();
}

function sizeHand() {
  if (!R || board.hidden) return;
  const groupCount = new Set(R.hand.map(E.setOf)).size;
  BL.layoutHand && BL.layoutHand(els.hand, groupCount, board);
}
if (typeof ResizeObserver !== 'undefined') {
  const ro = new ResizeObserver(() => { if (R) sizeHand(); });
  ro.observe(board);
  ro.observe(els.hand);
}
addEventListener('resize', () => { if (R) sizeHand(); });
addEventListener('bl-fit', () => { if (R) sizeHand(); });

/* the card I drew glides from the Best Life Help Stack to center with a clear caption, then slowly into its group */
async function revealDraw(groupEl, cardId, isNewGroup, finalCount, finalQuote) {
  if (isNewGroup) { groupEl.style.visibility = 'hidden'; groupEl.classList.add('dealing'); }
  const setId = E.setOf(cardId);
  const act = BL.action && BL.action(setId);
  const last = R && R.state && R.state.last;
  const drawN = R && R.myDraw ? (R.myDraw.n || 0) : -1;
  const lastIsMe = !!(last && last.kind === 'ask' && last.by === uid && (drawN < 0 || (last.n || 0) === drawN));
  const askedSet = lastIsMe ? last.set : (R && R.lastAsked && R.lastAsked.set ? R.lastAsked.set : null);
  const hit = !act && (lastIsMe ? !!(last.drewSet && last.drewSet === last.set) : !!(askedSet && askedSet === setId));
  const bonusUsed = !!(lastIsMe && last.bonusTurn);
  const caption = act
    ? `★ Action Card! ${act.short}`
    : hit
    ? `★ Drew ${NAME(setId)} — Go again!`
    : bonusUsed
    ? `★ Bonus turn! You drew ${NAME(setId)} — Go again!`
    : askedSet
    ? `No ${NAME(askedSet)} · You drew ${NAME(setId)}`
    : `You drew ${NAME(setId)}`;
  let big = null;
  try {
    pulse(els.pile);
    big = await BL.reveal(setId, quoteOf(cardId), els.pile.getBoundingClientRect(), D(1650), { caption, good: !!(hit || act || bonusUsed) });
    if (!groupEl.isConnected) return;
    const f = big.getBoundingClientRect(), b = groupEl.getBoundingClientRect();
    if (isNewGroup) {
      groupEl.style.transformOrigin = '0 0';
      groupEl.style.zIndex = 80;
      groupEl.style.visibility = '';
      big.remove();
      big = null;
      const dx = f.left - b.left, dy = f.top - b.top, sc = f.width / b.width;
      await groupEl.animate([
        { transform: `translate(${dx}px, ${dy}px) scale(${sc})` },
        { transform: `translate(${dx * 0.45}px, ${dy * 0.45 - 18}px) scale(${(sc + 1) / 2})`, offset: 0.5 },
        { transform: 'none' },
      ], { duration: D(840), easing: 'cubic-bezier(.42, 0, .28, 1)' }).finished;
      groupEl.style.zIndex = '';
      groupEl.classList.remove('dealing');
    } else {
      big.style.transformOrigin = '0 0';
      const dx = b.left - f.left, dy = b.top - f.top, sc = b.width / f.width;
      await big.animate([
        { transform: 'none' },
        { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 18}px) scale(${(1 + sc) / 2})`, offset: 0.5 },
        { transform: `translate(${dx}px, ${dy}px) scale(${sc})` },
      ], { duration: D(840), easing: 'cubic-bezier(.42, 0, .28, 1)' }).finished;
      big.remove();
      big = null;
      if (finalCount != null) BL.syncHandGroup(groupEl, setId, finalQuote || quoteOf(cardId), finalCount);
      BL.bumpBadge && BL.bumpBadge(groupEl);
    }
  } catch (err) { /* left the game mid-reveal */ } finally {
    if (big) big.remove();
    groupEl.style.visibility = '';
    groupEl.style.zIndex = '';
    groupEl.style.transformOrigin = '';
    groupEl.classList.remove('dealing');
  }
}

/* slow, easy-to-follow curved flight between Help Stack & players with source/destination highlights */
function fly(fromTarget, toEl, setId, n = 1, opts = {}) {
  if (!fromTarget || !toEl || !BL.flyVisual) return;
  const isEl = typeof fromTarget.getBoundingClientRect === 'function';
  if (isEl) pulse(fromTarget);
  const a = isEl ? fromTarget.getBoundingClientRect() : fromTarget;
  const b = toEl.getBoundingClientRect();
  const pileW = els.pile.getBoundingClientRect().width || 72;
  const w = Math.round(Math.max(60, Math.min(132, pileW * 0.88)));
  sound('flick');
  BL.flyVisual(a, b, setId, n, {
    faceDown: !setId,
    duration: opts.duration || 1150,
    stagger: opts.stagger || 165,
    fadeOut: true,
    cardW: w,
    onDone: () => {
      if (toEl.isConnected) pulse(toEl);
    },
  });
}

/* Big center spotlight when someone asks for a card */
function spotlightAsk(last, holdOverride) {
  if (!BL.showAction || !last || last.kind !== 'ask') return;
  if (last.by === uid && !last.got && last.drew) return;
  const by = pname(last.by);
  const sets = arr(last.sets);
  let result, good = false, cp = '', hold = 2500;
  if (sets.length) {
    result = `🏆 SET! ${last.by === uid ? 'You' : by} got all four ${NAME(sets[0])}!`;
    good = true;
    cp = cpFor(sets[0], last.n);
    hold = 3400;
  } else if (last.got) {
    result = last.target === uid
      ? `You gave ${last.got} · ${by} goes again`
      : last.by === uid
      ? `★ You got ${last.got}! Go again!`
      : `★ ${by} got ${last.got}! Goes again`;
    good = true;
  } else if (last.drew && last.bonusTurn) {
    result = `★ Bonus turn! ${by} goes again!`;
    good = true;
  } else if (last.drew && last.again) {
    result = `★ ${by} drew ${NAME(last.set)}! Goes again!`;
    good = true;
  } else if (last.drew) {
    result = `No luck · ${by} drew from the Help Stack`;
  } else if (last.bonusTurn) {
    result = `No luck · ★ Bonus turn! ${by} goes again!`;
    good = true;
  } else {
    result = 'No luck · Help Stack is empty';
  }
  BL.showAction({
    boardEl: board,
    set: last.set,
    byName: by, byAv: avatarOf(last.by),
    targetName: pname(last.target), targetAv: avatarOf(last.target),
    headline: `“Help me with <em>${NAME(last.set)}</em>!”`,
    result, good, cp, hold: holdOverride !== undefined ? holdOverride : hold,
  });
}

/* Big center spotlight when anyone plays an Action Card */
function spotlightAction(last, holdOverride) {
  if (!BL.showAction || !last || last.kind !== 'action') return;
  const by = pname(last.by);
  const sets = arr(last.sets);
  let headline, result, good = last.by === uid, cp = '', hold = 2500;
  if (last.action === 'act_turn') {
    headline = '<em>Take Another Turn!</em>';
    result = last.by === uid ? '★ Bonus turn banked · Keep going!' : `${by} banked a bonus turn!`;
  } else {
    headline = '<em>Take 2 Cards From Any Player!</em>';
    const tg = last.target === uid ? 'you' : pname(last.target);
    if (sets.length) {
      result = `🏆 SET! ${by} took ${last.took} from ${tg} & won ${NAME(sets[0])}!`;
      good = true;
      cp = cpFor(sets[0], last.n);
      hold = 3400;
    } else if (last.by === uid) {
      const taken = R.myTaken && R.myTaken.n === (last.n || 0) ? R.myTaken.t : null;
      result = taken && taken.length
        ? `★ Took ${taken.map((c) => NAME(E.setOf(c))).join(' & ')}! Keep going!`
        : `★ Took ${last.took} card${last.took > 1 ? 's' : ''} from ${tg}! Keep going!`;
    } else {
      result = `${by} took ${last.took} card${last.took > 1 ? 's' : ''} from ${tg}!`;
    }
  }
  BL.showAction({
    boardEl: board,
    set: last.action,
    byName: by, byAv: avatarOf(last.by),
    targetName: last.target ? pname(last.target) : '', targetAv: last.target ? avatarOf(last.target) : '',
    headline, result, good, cp, hold: holdOverride !== undefined ? holdOverride : hold,
  });
}

function onState(prev) {
  if (!R) return;
  const st = R.state;
  R.sending = false;
  clearTimeout(R.sendT);
  if (!st) { R.seenN = -1; R.lastText = ''; R.awaitDraw = null; R.lastAsked = null; R.myTaken = null; R.myLost = null; els.msg.innerHTML = ''; BL.hideAction && BL.hideAction(board); refresh(); return; }
  if (!prev || st.n !== prev.n || st.turn !== prev.turn) { R.target = null; R.pendingSet = null; }
  const last = st.last;
  const isNew = last && (last.n || 0) !== R.seenN;
  if (isNew && last.by !== uid) R.lastAsked = null;
  // Refresh opponent tiles FIRST so source/destination pulses & flights target live DOM elements
  refresh();
  if (isNew) {
    R.seenN = last.n || 0;
    describe(last, st);
    if (last.kind === 'ask') spotlightAsk(last);
    if (last.kind === 'action') {
      sound('action');
      spotlightAction(last);
      if (last.action === 'act_take' && last.by !== uid && last.took) {
        const code = R.code;
        const fromMe = last.target === uid;
        if (fromMe) pulse(els.meTag);
        else pulse(els.opps.querySelector(`[data-pid="${last.target}"]`));
        const myFromRect = fromMe ? els.hand.getBoundingClientRect() : null;
        setTimeout(() => {
          if (!R || R.code !== code) return;
          const toEl = els.opps.querySelector(`[data-pid="${last.by}"]`);
          if (!toEl) return;
          if (fromMe) fly(myFromRect, toEl, null, last.took);
          else fly(els.opps.querySelector(`[data-pid="${last.target}"]`), toEl, null, last.took);
        }, D(380));
      } else if (last.action === 'act_turn') {
        pulse(last.by === uid ? els.meTag : els.opps.querySelector(`[data-pid="${last.by}"]`));
      }
    }
    if (last.kind === 'ask' && last.by !== uid) {
      const code = R.code;
      const myGroup = last.got && last.target === uid ? els.hand.querySelector(`.hand-group[data-set="${last.set}"]`) : null;
      if (myGroup) myGroup.classList.add('give');
      const myFromRect = last.got && last.target === uid
        ? (myGroup ? myGroup.getBoundingClientRect() : (R.groupRects && R.groupRects.get(last.set)) || els.hand.getBoundingClientRect())
        : null;
      // Highlight the source immediately, then launch the card after a short beat so eyes catch the Spotlight & origin
      if (last.got && last.target !== uid) pulse(els.opps.querySelector(`[data-pid="${last.target}"]`));
      else if (last.got && last.target === uid) pulse(els.meTag);
      else if (!last.got && last.drew) pulse(els.pile);
      setTimeout(() => {
        if (!R || R.code !== code) return;
        const toEl = els.opps.querySelector(`[data-pid="${last.by}"]`);
        if (!toEl) return;
        if (last.got && last.target !== uid) fly(els.opps.querySelector(`[data-pid="${last.target}"]`), toEl, last.set, last.got);
        if (last.got && last.target === uid) fly(myFromRect, toEl, last.set, last.got);
        if (!last.got && last.drew) fly(els.pile, toEl, null, 1);
      }, D(380));
    }
    if (last.kind === 'skip' && last.returned) {
      const fromTile = els.opps.querySelector(`[data-pid="${last.by}"]`);
      if (fromTile) fly(fromTile, els.pile, null, Math.min(4, last.returned));
    }
    if (last.kind === 'deal') {
      const oppTiles = [...els.opps.querySelectorAll('.opp')];
      const perOpp = oppTiles.length <= 2 ? 3 : 2;
      const code = R.code;
      oppTiles.forEach((tile, idx) => {
        setTimeout(() => {
          if (!R || R.code !== code || !tile.isConnected) return;
          fly(els.pile, tile, null, perOpp, { duration: 820, stagger: 115 });
        }, D(idx * 130));
      });
    }
    if (last.kind === 'deal' && arr(last.sets).length) {
      const ds = arr(last.sets), code = R.code;
      setTimeout(() => {
        if (!R || R.code !== code || !R.state || (R.state.last && R.state.last.kind !== 'deal')) return;
        sound('set');
        ds.forEach((x) => {
          const toEl = x.by === uid ? els.setsMe : els.opps.querySelector(`[data-pid="${x.by}"]`);
          fly(els.pile, toEl, x.set, 4);
          if (x.by === uid) BL.confetti && BL.confetti(BL.set(x.set), 60, board);
        });
        const first = ds[0];
        BL.showAction && BL.showAction({
          boardEl: board, set: first.set,
          byName: pname(first.by), byAv: avatarOf(first.by),
          headline: `Lucky deal! All four <em>${NAME(first.set)}</em>!`,
          result: first.by === uid ? '🏆 Set is already yours!' : `🏆 ${pname(first.by)} starts with that set!`,
          good: true, cp: cpFor(first.set, 0), hold: 3400,
        });
      }, D(1150));
    } else if (last.sets && last.sets.length) {
      sound('set');
      if (last.by === uid) BL.confetti && BL.confetti(BL.set(last.sets[0]), 60, board);
    }
  } else if (!R.lastText) paintMsg(false);
  if (st.phase === 'playing' && st.turn === uid && (!prev || prev.turn !== uid)) setTimeout(() => sound('turn'), isNew && last.sets && last.sets.length ? 900 : 350);
}

/* a Connecting Point to celebrate a set; everyone sees the same one */
const cpFor = (setId, n) => { const q = BL.set(setId).quotes; return q[(n || 0) % q.length]; };

function describe(last, st) {
  let t = '';
  if (last.kind === 'deal') {
    // a lucky deal: four of a kind is a set straight away, so that player starts with 4 fewer cards
    const ds = arr(last.sets);
    t = `Dealt ${last.per} cards each.`;
    ds.forEach((x) => {
      const left = last.per - 4 * ds.filter((y) => y.by === x.by).length;
      t += x.by === uid
        ? ` <b>SET!</b> You were dealt all four ${chip(x.set)}, so that set is already yours! You start with ${left} card${left === 1 ? '' : 's'}.`
        : ` <b>SET!</b> ${pname(x.by)} was dealt all four ${chip(x.set)}, so that set is already theirs. They start with ${left} card${left === 1 ? '' : 's'}.`;
    });
    if (ds.length) t += `<span class="cp">“${esc(cpFor(ds[0].set, 0))}”</span>`;
  } else if (last.kind === 'skip') {
    t = last.returned
      ? `${pname(last.by)} is still away, so their ${last.returned} card${last.returned === 1 ? '' : 's'} went back into the Help Stack. They’ll be dealt back in when they return.`
      : `${pname(last.by)} was skipped.`;
  } else if (last.kind === 'action') {
    const by = pname(last.by);
    if (last.action === 'act_turn') {
      t = `<b>ACTION CARD!</b> ${by} played ${chip('act_turn')} — ${last.by === uid ? 'you banked a bonus turn!' : 'they banked a bonus turn!'}`;
    } else {
      const tg = last.target === uid ? 'you' : pname(last.target);
      if (last.by === uid) {
        const taken = R.myTaken && R.myTaken.n === (last.n || 0) ? R.myTaken.t : null;
        if (taken && taken.length) t = `<b>ACTION CARD!</b> You played ${chip('act_take')} and took ${taken.map((c) => chip(E.setOf(c))).join(' and ')} from ${tg}!`;
        else { t = `<b>ACTION CARD!</b> You played ${chip('act_take')} and took ${last.took} card${last.took > 1 ? 's' : ''} from ${tg}!`; R.awaitDraw = last.n || 0; }
      } else if (last.target === uid) {
        const lost = R.myLost && R.myLost.n === (last.n || 0) ? R.myLost.l : null;
        if (lost && lost.length) t = `<b>ACTION CARD!</b> ${by} played ${chip('act_take')} and took ${lost.map((c) => chip(E.setOf(c))).join(' and ')} from you.`;
        else { t = `<b>ACTION CARD!</b> ${by} played ${chip('act_take')} and took ${last.took} card${last.took > 1 ? 's' : ''} from you.`; R.awaitDraw = last.n || 0; }
      } else {
        t = `<b>ACTION CARD!</b> ${by} played ${chip('act_take')} and took ${last.took} card${last.took > 1 ? 's' : ''} from ${tg}!`;
      }
      const sets = arr(last.sets);
      if (sets.length) {
        t += ` <b>SET!</b> ${by} collected all four ${sets.map((s) => chip(s)).join(' and ')}.`;
        t += `<span class="cp">“${esc(cpFor(sets[0], last.n))}”</span>`;
      }
    }
  } else if (last.kind === 'ask') {
    const by = pname(last.by), tg = last.target === uid ? 'you' : pname(last.target), set = chip(last.set);
    t = last.target === uid ? `${by} looked directly at you: <span class="say">“Help me with ${set}!”</span> ` : `${by} asked ${tg}: <span class="say">“Help me with ${set}!”</span> `;
    if (last.got) t += last.target === uid ? `You handed over ${last.got}.` : `${last.by === uid ? 'You' : 'They'} got ${last.got}!`;
    else if (last.drew) {
      if (last.by === uid) {
        const mine = R.myDraw && R.myDraw.n === (last.n || 0) ? E.setOf(R.myDraw.d) : last.drewSet;
        if (mine) t += isAction(mine)
          ? `No luck, so you drew an Action Card: ${chip(mine)}!`
          : `No luck, so you drew ${AN(mine)} ${chip(mine)}${last.drewSet === last.set ? ', just what you wanted!' : '.'}`;
        else { t += 'No luck, so you drew from the Help Stack.'; R.awaitDraw = last.n || 0; }
      } else t += `No luck, so ${by} drew from the Help Stack${last.drewSet === last.set ? ` and got the ${chip(last.set)} they wanted!` : '.'}`;
    } else t += 'No luck, and the Help Stack is empty.';
    if (last.bonusTurn) t += ` <b>BONUS TURN!</b> ${last.by === uid ? 'Your' : `${by}’s`} ${chip('act_turn')} keeps it ${last.by === uid ? 'your' : 'their'} turn!`;
    const sets = arr(last.sets);
    if (sets.length) {
      t += ` <b>SET!</b> ${by} collected all four ${sets.map((s) => chip(s)).join(' and ')}.`;
      t += `<span class="cp">“${esc(cpFor(sets[0], last.n))}”</span>`;
    }
  }
  say(t);
}
els.turn.addEventListener('click', (e) => { if (e.target.closest('.o-skip')) sendSkip(); });

function resultsText(st, order, winners) {
  const n = (p) => arr(st.won[p]).length;
  const rest = order.filter((p) => !winners.includes(p)).map((p) => `${rawName(p)} ${n(p)}`).join(', ');
  const names = winners.map(rawName);
  const lead = winners.length > 1
    ? `We just played Best Life, and ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} tied with ${n(winners[0])} sets each!`
    : `We just played Best Life, and ${names[0]} won with ${n(winners[0])} set${n(winners[0]) === 1 ? '' : 's'}!`;
  return `${lead}${rest ? ` (${rest})` : ''} 🏆`;
}

function showEnd(st) {
  const order = st.order.slice().sort((a, b) => arr(st.won[b]).length - arr(st.won[a]).length);
  const best = arr(st.won[order[0]]).length;
  const winners = order.filter((p) => arr(st.won[p]).length === best);
  const title = winners.length > 1 ? 'It’s a tie!' : winners[0] === uid ? 'You win!' : `${pname(winners[0])} wins!`;
  const ws = arr(st.won[winners[0]]);
  const cpSet = ws[ws.length - 1] || ORDER[(st.n || 0) % ORDER.length];
  const live = Math.min(6, onlineOrder().length);
  const host = R.isHost
    ? `<button class="btn btn-y" type="button" data-end="again" ${live < 2 ? 'disabled' : ''}>${live < 2 ? 'Waiting for players…' : 'Play again'}</button>
       <button class="btn btn-ghost" type="button" data-end="table">Back to the table</button>
       <p class="o-tip">Back to the table keeps code <b>${R.code}</b> open so more family can join.</p>`
    : `<p class="o-wait">Waiting for ${pname(R.meta.host)} to start another round…</p>`;
  const html = `<div class="o-panel"><h3>${title}</h3>
    <ol class="o-results">${order.map((p) => `<li${winners.includes(p) ? ' class="win"' : ''}><img src="${BL.iconURI(avatarOf(p))}" alt=""><span>${pname(p)}</span><b>${arr(st.won[p]).length} set${arr(st.won[p]).length === 1 ? '' : 's'}</b></li>`).join('')}</ol>
    <p class="end-cp">“${esc(cpFor(cpSet, st.n))}”<small>${NAME(cpSet)} Connecting Point</small></p>
    <div class="o-end-btns">${host}</div>
    <button class="btn btn-ghost o-share-res" type="button" data-end="share">Share results</button>
    <button class="o-link" type="button" data-end="leave">${R.isHost ? 'End game for everyone' : 'Leave game'}</button></div>`;
  if (els.end._html !== html) {
    els.end._html = html;
    els.end.innerHTML = html;
    els.end._share = resultsText(st, order, winners);
  }
  if (!els.end.classList.contains('on')) {
    els.end.classList.add('on');
    const won = winners.includes(uid);
    setTimeout(() => sound(won ? 'win' : 'end'), 300);
    if (won) for (let i = 0; i < 3; i++) setTimeout(() => BL.confetti && BL.confetti(BL.SETS[(i * 5) % 12], 110, board), i * 250);
    const first = els.end.querySelector('button:not(:disabled)');
    if (first) setTimeout(() => first.focus({ preventScroll: true }), 60);
  }
}
els.end.addEventListener('click', (e) => {
  const b = e.target.closest('[data-end]');
  if (!b || b.disabled) return;
  const k = b.dataset.end;
  if (k === 'again') startGame();
  if (k === 'table') backToTable();
  if (k === 'share') BL.shareText && BL.shareText(els.end._share, b);
  if (k === 'leave') leaveToMenu();
});

/* ---------------- show / hide the online board ---------------- */
function show() {
  BL.showBoard && BL.showBoard('online');
}

/* the stage bar's leave button (game.js) asks how to label itself and whether to confirm */
function leaveInfo() {
  if (!R) return { label: 'Leave game', confirm: null };
  if (R.isHost) return { label: 'End game', confirm: othersHere() ? 'Tap again to end it for everyone' : null };
  return { label: 'Leave game', confirm: status() === 'playing' ? 'Tap again to leave' : null };
}

BL.online = { openCreate, openJoin, leave: () => leave(), leaveInfo, get room() { return R && { code: R.code, isHost: R.isHost }; } };

// Local layout/UI test hook (active ONLY with ?fast; never touches Firebase)
if (/[?&]fast\b/.test(location.search)) {
  BL._onlineMock = ({ me = 'p1', code = 'TEST', isHost = true, players, state, hand = [], myDraw = null, target = null, showSpotlight = false } = {}) => {
    uid = me;
    els.hand.innerHTML = '';
    BL.hideAction && BL.hideAction(board);
    R = {
      code, players: players || {}, meta: { host: isHost ? me : 'host', status: state && state.phase === 'over' ? 'over' : 'playing' },
      state: state || null, hand: hand.slice(), prevCards: new Set(hand), myDraw: null, myTaken: null, myLost: null, offs: [], isHost, target, pendingSet: null,
      lastAsked: null, seenN: state && state.last ? (state.last.n || 0) : -1, full: null, busyActions: Promise.resolve(), lastText: '', turnHTML: '', lastBannerKind: '',
    };
    show();
    if (els.code) { els.code.innerHTML = `<span class="code-lbl">Code</span> <b>${code}</b>`; els.code.hidden = false; }
    els.lobby.classList.remove('on');
    els.end.classList.remove('on');
    if (state && state.last) describe(state.last, state);
    const groups = groupedHand();
    groups.forEach(([setId, cards]) => {
      const gEl = BL.buildHandGroup(setId, quoteOf(cards[cards.length - 1]), cards.length);
      gEl.dataset.cards = cards.join(',');
      els.hand.append(gEl);
    });
    renderOpps();
    renderMe();
    paintTurn();
    renderHandHints();
    sizeHand();
    if (showSpotlight && state && state.last) {
      if (state.last.kind === 'action') spotlightAction(state.last, 0);
      else spotlightAsk(state.last, 0);
    }
    if (myDraw) {
      R.myDraw = myDraw;
      R.revealedN = -1;
      R.hand.push(myDraw.d);
      renderHand();
    }
    return {
      sizeHand, revealDraw, spotlightAsk, spotlightAction, fly,
      pushState: (nextState) => { const prev = R.state; R.state = nextState; onState(prev); },
      pushHand: ({ c, d = null, t = null, l = null, n = 0, w = [] }) => {
        R.hand = arr(c);
        R.myDraw = d ? { d, n } : null;
        R.myTaken = t ? { t: arr(t), n } : null;
        R.myLost = l ? { l: arr(l), n } : null;
        R.myWon = arr(w);
        renderHand();
      },
      setLastAsked: (targetPid, setId, n = 0, action = null) => { R.lastAsked = action ? { target: targetPid, action, n } : { target: targetPid, set: setId, n }; },
    };
  };
}
