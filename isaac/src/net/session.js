// MEDHAJ — Multiplayer room lifecycle: create/join/leave, player names, Marshal variant prefs,
// host settings (roundMinutes + parPerReal), Marshal rotation, round start/next/results with
// retry, 12 s reconnect grace, and explicit leave vs disconnect handling.

import CONFIG from '../config.js';

export const NAME_STORAGE_KEY = 'medhaj_name';
export const MARSHAL_PREF_STORAGE_KEY = 'medhaj_marshal_pref_v1';
export const VALID_MARSHAL_VARIANTS = ['isaac', 'coltin'];
export const DEFAULT_MARSHAL_VARIANT = 'isaac';
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 10;
export const MIN_ROUND_MINUTES = 2;
export const MAX_ROUND_MINUTES = 8;
export const DEFAULT_ROUND_MINUTES = Math.round(CONFIG.round.seconds / 60);
export const DEFAULT_PAR_PER_REAL = CONFIG.round.parPerRealDefault ?? 3;
export const RECONNECT_GRACE_MS = 12000;

export function clampInt(v, min, max, fallback) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

export function sanitizeName(raw) {
  const cleaned = String(raw || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16);
  return cleaned || 'Medhaj';
}

export function normalizeMarshalVariant(v) {
  const key = String(v || '').trim().toLowerCase();
  return key === 'coltin' ? 'coltin' : DEFAULT_MARSHAL_VARIANT;
}

export function loadPlayerName() {
  try {
    const saved = localStorage.getItem(NAME_STORAGE_KEY);
    if (saved && saved.trim()) return sanitizeName(saved);
  } catch (_) {}
  return '';
}

export function savePlayerName(name) {
  const clean = sanitizeName(name);
  try {
    localStorage.setItem(NAME_STORAGE_KEY, clean);
  } catch (_) {}
  return clean;
}

export function loadMarshalPref() {
  try {
    const saved = localStorage.getItem(MARSHAL_PREF_STORAGE_KEY);
    if (saved) return normalizeMarshalVariant(saved);
  } catch (_) {}
  return DEFAULT_MARSHAL_VARIANT;
}

export function saveMarshalPref(variant) {
  const clean = normalizeMarshalVariant(variant);
  try {
    localStorage.setItem(MARSHAL_PREF_STORAGE_KEY, clean);
  } catch (_) {}
  return clean;
}

// Marshal rotation: fewest times as Marshal, random tie-break, never repeat previous if avoidable.
export function pickMarshalUid(uids, marshalCounts = {}, prevMarshalUid = null, rng = Math.random) {
  if (!Array.isArray(uids) || uids.length === 0) return null;
  if (uids.length === 1) return uids[0];

  const pool =
    prevMarshalUid && uids.includes(prevMarshalUid) && uids.length > 1
      ? uids.filter((u) => u !== prevMarshalUid)
      : uids;

  let minCount = Infinity;
  for (const u of pool) {
    const c = Number(marshalCounts?.[u] || 0);
    if (c < minCount) minCount = c;
  }

  const candidates = pool.filter((u) => Number(marshalCounts?.[u] || 0) === minCount);
  const idx = Math.floor(rng() * candidates.length) % candidates.length;
  return candidates[idx];
}

function randomSeed() {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return (buf[0] & 0x7fffffff) || 1;
  }
  return (Math.floor(Math.random() * 0x7ffffffe) + 1) >>> 0;
}

function sortPlayerList(playersMap, hostUid, myUid) {
  const entries = Object.entries(playersMap || {}).map(([uid, p]) => ({
    uid,
    name: sanitizeName(p?.name),
    marshal: normalizeMarshalVariant(p?.marshal),
    joinedAt: Number(p?.joinedAt) || 0,
    isHost: uid === hostUid,
    isMe: uid === myUid,
  }));
  entries.sort((a, b) => {
    if (a.joinedAt !== b.joinedAt) return a.joinedAt - b.joinedAt;
    return a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0;
  });
  return entries;
}

function normalizeSettings(raw) {
  const roundMinutes = clampInt(
    raw?.roundMinutes ?? (raw?.roundSeconds ? raw.roundSeconds / 60 : DEFAULT_ROUND_MINUTES),
    MIN_ROUND_MINUTES,
    MAX_ROUND_MINUTES,
    DEFAULT_ROUND_MINUTES
  );
  const parPerReal = clampInt(
    raw?.parPerReal ?? DEFAULT_PAR_PER_REAL,
    2,
    4,
    DEFAULT_PAR_PER_REAL
  );
  return {
    roundMinutes,
    roundSeconds: roundMinutes * 60,
    parPerReal,
  };
}

function buildPerPlayerStats(stats, round, knownNames) {
  const out = [];
  const rawMap = new Map();

  // Accept either stats.playerStats ({ [uid]: {...} } or Array) or stats.players ({ [uid]: {...} } or Array)
  const source = stats?.playerStats ?? stats?.players;
  if (Array.isArray(source)) {
    for (const item of source) {
      if (item && item.uid) rawMap.set(item.uid, item);
    }
  } else if (source && typeof source === 'object') {
    for (const [uid, item] of Object.entries(source)) {
      if (item && typeof item === 'object') rawMap.set(uid, item);
    }
  }

  const marshalUid = round?.marshalUid || null;
  const medhajUids = Array.isArray(round?.medhajUids) ? round.medhajUids : [];

  if (marshalUid) {
    const p = rawMap.get(marshalUid) || {};
    out.push({
      uid: marshalUid,
      name: knownNames.get(marshalUid) || sanitizeName(p.name || 'Marshal'),
      role: 'marshal',
      points: 0,
      farts: 0,
      bonks: Number(p.bonks ?? stats?.realsTagged ?? 0),
      clonesBonked: Number(p.clonesBonked ?? stats?.clonesBonked ?? 0),
      tagged: false,
    });
  }

  for (const uid of medhajUids) {
    const p = rawMap.get(uid) || {};
    out.push({
      uid,
      name: knownNames.get(uid) || sanitizeName(p.name || 'Medhaj'),
      role: 'medhaj',
      points: Number(p.points ?? 0),
      farts: Number(p.farts ?? 0),
      bonks: Number(p.bonks ?? 0),
      tagged: Boolean(p.tagged),
    });
  }

  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createSession(transport, { reconnectGraceMs = RECONNECT_GRACE_MS } = {}) {
  if (!transport) throw new Error('createSession requires a transport');

  const graceMs = Number.isFinite(reconnectGraceMs) && reconnectGraceMs >= 0
    ? reconnectGraceMs
    : RECONNECT_GRACE_MS;

  const listeners = new Map(); // eventName -> Set<fn>
  const knownNames = new Map(); // uid -> name (preserved if player leaves mid-round)

  let unsubs = [];
  let hostGraceTimer = null;
  let hostSeenInPlayers = false;
  let closedEmitted = false;
  let leaving = false;
  let inRoom = false;

  // Reconnect grace tracking (FIXES_R1 §A.4)
  let localDisconnected = false;
  let reconnectingState = { active: false, reason: null, message: '' };
  const pendingLeftTimers = new Map(); // uid -> { timer, name, role }
  const explicitLeftUids = new Set();

  // Round / results state
  let lastStartedRoundN = null;
  let lastResultsRoundN = null;
  let endingRoundN = null;
  let pendingResultsPatch = null;
  let prevPhase = 'idle';

  const state = {
    code: null,
    name: loadPlayerName(),
    marshalPref: loadMarshalPref(),
    players: {},
    playerList: [],
    meta: null,
    settings: normalizeSettings(null),
  };

  function emit(event, ...args) {
    const set = listeners.get(event);
    if (!set || set.size === 0) return;
    for (const fn of [...set]) {
      try {
        fn(...args);
      } catch (err) {
        console.error(`[session] listener error for "${event}":`, err);
      }
    }
  }

  function on(event, fn) {
    if (typeof fn !== 'function') return () => {};
    let set = listeners.get(event);
    if (!set) {
      set = new Set();
      listeners.set(event, set);
    }
    set.add(fn);
    return () => off(event, fn);
  }

  function off(event, fn) {
    const set = listeners.get(event);
    if (set) set.delete(fn);
  }

  function syncReconnectingBanner() {
    let next;
    if (localDisconnected) {
      next = { active: true, reason: 'self', message: 'Reconnecting…' };
    } else if (hostGraceTimer !== null) {
      next = { active: true, reason: 'host', message: 'Reconnecting…' };
    } else {
      next = { active: false, reason: null, message: '' };
    }
    if (
      next.active !== reconnectingState.active ||
      next.reason !== reconnectingState.reason ||
      next.message !== reconnectingState.message
    ) {
      reconnectingState = next;
      emit('reconnecting', { ...next });
    }
  }

  function clearHostGraceTimer() {
    if (hostGraceTimer !== null) {
      clearTimeout(hostGraceTimer);
      hostGraceTimer = null;
      syncReconnectingBanner();
    }
  }

  function startHostGraceTimer() {
    if (isHost() || hostGraceTimer !== null || !inRoom || leaving || closedEmitted) return;
    hostGraceTimer = setTimeout(() => {
      hostGraceTimer = null;
      syncReconnectingBanner();
      if (!inRoom || leaving || closedEmitted) return;
      const hostUid = state.meta?.hostUid;
      const hostMissing = Boolean(hostUid && !state.players[hostUid]);
      const metaClosed = !state.meta || state.meta.phase === 'closed';
      if (metaClosed || hostMissing) {
        triggerClosed('host_left', 'Host left the game.');
      }
    }, graceMs);
    syncReconnectingBanner();
  }

  function clearAllPendingLeftTimers() {
    for (const entry of pendingLeftTimers.values()) {
      clearTimeout(entry.timer);
    }
    pendingLeftTimers.clear();
    explicitLeftUids.clear();
  }

  function clearSubscriptions() {
    clearHostGraceTimer();
    clearAllPendingLeftTimers();
    localDisconnected = false;
    syncReconnectingBanner();
    const list = unsubs;
    unsubs = [];
    for (const u of list) {
      try {
        if (typeof u === 'function') u();
      } catch (_) {}
    }
  }

  function getUid() {
    return transport.uid || null;
  }

  function isHost() {
    const uid = getUid();
    return Boolean(uid && state.meta?.hostUid && state.meta.hostUid === uid);
  }

  function getRole(uid = getUid()) {
    const round = state.meta?.round;
    if (!round || !uid) return null;
    if (round.marshalUid === uid) return 'marshal';
    if (Array.isArray(round.medhajUids) && round.medhajUids.includes(uid)) return 'medhaj';
    return 'spectator';
  }

  function getPlayerName(uid) {
    if (!uid) return 'Player';
    if (state.players[uid]?.name) return sanitizeName(state.players[uid].name);
    if (knownNames.has(uid)) return knownNames.get(uid);
    return 'Player';
  }

  function triggerClosed(reason = 'host_left', message = 'Host left the game.', skipTransportLeave = false) {
    if (closedEmitted || leaving) return;
    closedEmitted = true;
    inRoom = false;
    pendingResultsPatch = null;
    clearSubscriptions();
    if (!skipTransportLeave) {
      Promise.resolve(transport.leave?.()).catch(() => {});
    }
    state.code = null;
    state.meta = null;
    state.players = {};
    state.playerList = [];
    prevPhase = 'closed';
    emit('closed', { reason, message });
  }

  function finalizePlayerLeft(uid, fallbackName = null) {
    const pending = pendingLeftTimers.get(uid);
    if (pending) {
      clearTimeout(pending.timer);
      pendingLeftTimers.delete(uid);
    }
    explicitLeftUids.delete(uid);
    if (!inRoom || leaving || closedEmitted) return;
    const name = knownNames.get(uid) || sanitizeName(fallbackName || pending?.name || 'Player');
    const role = pending?.role ?? getRole(uid);
    emit('playerLeft', { uid, name, role });
    if (isHost() && typeof transport.syncSeats === 'function') {
      transport.syncSeats(Object.keys(state.players).length).catch(() => {});
    }
  }

  function markExplicitLeave(uid) {
    if (!uid || !inRoom || leaving || closedEmitted) return;
    explicitLeftUids.add(uid);
    // If already in reconnect grace (or already gone from state.players), flush immediately.
    if (pendingLeftTimers.has(uid)) {
      finalizePlayerLeft(uid);
    } else if (state.players[uid]) {
      // Remove locally right away if we're in an active round so host responds without waiting.
      const prev = state.players[uid];
      const next = { ...state.players };
      delete next[uid];
      state.players = next;
      state.playerList = sortPlayerList(next, state.meta?.hostUid, getUid());
      emit('players', state.players, state.playerList);
      finalizePlayerLeft(uid, prev?.name);
    }
  }

  function handleMeta(meta) {
    if (!inRoom || leaving || closedEmitted) return;

    if (!meta) {
      triggerClosed('host_left', 'Host left the game.');
      return;
    }

    if (meta.phase === 'closed') {
      state.meta = meta;
      if (meta.closedReason === 'host_left') {
        // Explicit host leave closes immediately.
        triggerClosed('host_left', 'Host left the game.');
      } else {
        // Unexpected host disconnect (onDisconnect): hold for 12 s grace (FIXES_R1 §A.4).
        startHostGraceTimer();
      }
      return;
    }

    // Host is alive and room is open -> clear any pending host-closed grace timer.
    const hostUid = meta.hostUid;
    if (!hostUid || state.players[hostUid] || isHost()) {
      clearHostGraceTimer();
    }

    const oldPhase = prevPhase;
    state.meta = meta;
    state.settings = normalizeSettings(meta.settings);
    state.playerList = sortPlayerList(state.players, meta.hostUid, getUid());
    prevPhase = meta.phase || 'lobby';

    emit('meta', meta);

    if (meta.phase === 'playing' && meta.round && meta.round.n !== lastStartedRoundN) {
      lastStartedRoundN = meta.round.n;
      endingRoundN = null;
      pendingResultsPatch = null;
      emit('roundStart', meta.round, meta);
    } else if (
      meta.phase === 'results' &&
      meta.results &&
      (meta.results.roundN ?? meta.lastRoundN ?? meta.results.endedAt) !== lastResultsRoundN
    ) {
      lastResultsRoundN = meta.results.roundN ?? meta.lastRoundN ?? meta.results.endedAt;
      pendingResultsPatch = null;
      emit('results', meta.results, meta);
    } else if (meta.phase === 'lobby' && oldPhase !== 'lobby' && oldPhase !== 'idle') {
      pendingResultsPatch = null;
      emit('lobby', meta);
    }
  }

  function handlePlayers(rawPlayers) {
    if (!inRoom || leaving || closedEmitted) return;

    const nextMap = rawPlayers && typeof rawPlayers === 'object' ? rawPlayers : {};
    const prevMap = state.players || {};

    for (const [uid, info] of Object.entries(nextMap)) {
      if (info?.name) knownNames.set(uid, sanitizeName(info.name));
      explicitLeftUids.delete(uid);
      // Player reconnected within the 12 s grace window -> keep them!
      if (pendingLeftTimers.has(uid)) {
        const pending = pendingLeftTimers.get(uid);
        clearTimeout(pending.timer);
        pendingLeftTimers.delete(uid);
        emit('playerReconnected', {
          uid,
          name: knownNames.get(uid) || pending.name,
          role: getRole(uid),
        });
      }
    }

    const vanishedUids = Object.keys(prevMap).filter((uid) => !nextMap[uid]);

    state.players = nextMap;
    state.playerList = sortPlayerList(nextMap, state.meta?.hostUid, getUid());

    const hostUid = state.meta?.hostUid;
    if (hostUid && nextMap[hostUid]) {
      hostSeenInPlayers = true;
      if (state.meta?.phase !== 'closed') {
        clearHostGraceTimer();
      }
    } else if (!isHost() && hostSeenInPlayers && hostUid && !nextMap[hostUid]) {
      if (state.meta?.closedReason === 'host_left') {
        triggerClosed('host_left', 'Host left the game.');
        return;
      }
      startHostGraceTimer();
    }

    emit('players', state.players, state.playerList);

    const myUid = getUid();
    for (const uid of vanishedUids) {
      if (uid === myUid) continue;
      if (explicitLeftUids.has(uid)) {
        finalizePlayerLeft(uid, prevMap[uid]?.name);
        continue;
      }
      // Give a 12 s reconnect grace before emitting playerLeft (FIXES_R1 §A.4).
      if (!pendingLeftTimers.has(uid)) {
        const name = knownNames.get(uid) || sanitizeName(prevMap[uid]?.name);
        const role = getRole(uid);
        emit('playerReconnecting', { uid, name, role, graceMs });
        const timer = setTimeout(() => {
          if (inRoom && !leaving && !closedEmitted && !state.players[uid]) {
            finalizePlayerLeft(uid, name);
          } else {
            pendingLeftTimers.delete(uid);
          }
        }, graceMs);
        pendingLeftTimers.set(uid, { timer, name, role });
      }
    }

    // NOTE (FIXES_R1 §A.8): session.js NEVER calls endRound() directly with zeroed stats.
    // NetHost listens to 'playerLeft' and builds authoritative results for Marshal-left / all-Medhajs-left.
  }

  function retryPendingResults() {
    if (!pendingResultsPatch || !inRoom || !isHost() || leaving || closedEmitted) return;
    if (state.meta?.phase !== 'playing') {
      pendingResultsPatch = null;
      return;
    }
    const patch = pendingResultsPatch;
    transport.setMeta(patch).then(() => {
      if (pendingResultsPatch === patch) {
        pendingResultsPatch = null;
        if (inRoom && lastResultsRoundN !== patch.results.roundN) {
          handleMeta({ ...(state.meta || {}), ...patch });
        }
      }
    }).catch(() => {});
  }

  function attachTransportListeners() {
    clearSubscriptions();

    if (typeof transport.onError === 'function') {
      const uErr = transport.onError((err) => {
        if (leaving) return;
        if (err && (err.code === 'DUPLICATE_SESSION' || err.message === 'DUPLICATE_SESSION')) {
          triggerClosed('duplicate_session', err.friendly || 'Connected from another tab.', true);
          return;
        }
        emit('error', err);
      });
      if (typeof uErr === 'function') unsubs.push(uErr);
    }

    if (typeof transport.onConnectionChange === 'function') {
      const uConn = transport.onConnectionChange((connected) => {
        if (!inRoom || leaving || closedEmitted) return;
        localDisconnected = !connected;
        syncReconnectingBanner();
        if (connected) {
          retryPendingResults();
        }
      });
      if (typeof uConn === 'function') unsubs.push(uConn);
    }

    if (typeof transport.onExplicitLeave === 'function') {
      const uExp = transport.onExplicitLeave((uid) => {
        markExplicitLeave(uid);
      });
      if (typeof uExp === 'function') unsubs.push(uExp);
    }

    if (isHost() && typeof transport.onAction === 'function') {
      const uAct = transport.onAction((fromUid, act) => {
        if (act && act.a === 'leave' && fromUid) {
          markExplicitLeave(fromUid);
        }
      });
      if (typeof uAct === 'function') unsubs.push(uAct);
    }

    const uPlayers = transport.onPlayers((players) => handlePlayers(players));
    if (typeof uPlayers === 'function') unsubs.push(uPlayers);

    const uMeta = transport.onMeta((meta) => handleMeta(meta));
    if (typeof uMeta === 'function') unsubs.push(uMeta);
  }

  async function create(name, { roundMinutes, parPerReal } = {}) {
    if (inRoom) await leave();
    leaving = false;
    closedEmitted = false;
    hostSeenInPlayers = false;
    lastStartedRoundN = null;
    lastResultsRoundN = null;
    endingRoundN = null;
    pendingResultsPatch = null;
    prevPhase = 'idle';
    knownNames.clear();

    const cleanName = savePlayerName(name);
    state.name = cleanName;
    state.marshalPref = loadMarshalPref();
    const settings = normalizeSettings({
      roundMinutes: roundMinutes ?? state.settings.roundMinutes,
      parPerReal: parPerReal ?? state.settings.parPerReal,
    });
    state.settings = settings;

    await transport.init();
    const initialMeta = {
      hostUid: transport.uid,
      phase: 'lobby',
      closedReason: null,
      settings,
      marshalCounts: {},
      lastRoundN: 0,
      lastMarshalUid: null,
    };

    const code = await transport.createRoom(initialMeta);
    state.code = code;
    state.meta = { ...initialMeta, createdAt: Date.now() };
    state.players = {};
    knownNames.set(transport.uid, cleanName);
    inRoom = true;
    prevPhase = 'lobby';

    await transport.setPlayer({ name: cleanName, marshal: state.marshalPref });
    state.players = {
      [transport.uid]: { name: cleanName, marshal: state.marshalPref, joinedAt: Date.now() },
    };
    state.playerList = sortPlayerList(state.players, transport.uid, transport.uid);

    attachTransportListeners();

    emit('meta', state.meta);
    emit('players', state.players, state.playerList);

    return { code, uid: transport.uid, meta: state.meta };
  }

  async function join(rawCode, name) {
    if (inRoom) await leave();
    leaving = false;
    closedEmitted = false;
    hostSeenInPlayers = false;
    lastStartedRoundN = null;
    lastResultsRoundN = null;
    endingRoundN = null;
    pendingResultsPatch = null;
    prevPhase = 'idle';
    knownNames.clear();

    const cleanName = savePlayerName(name);
    state.name = cleanName;
    state.marshalPref = loadMarshalPref();

    const code = String(rawCode || '').trim().toUpperCase();
    await transport.init();
    const meta = await transport.joinRoom(code);

    state.code = code;
    state.meta = meta;
    state.settings = normalizeSettings(meta?.settings);
    state.players = {};
    knownNames.set(transport.uid, cleanName);
    inRoom = true;

    await transport.setPlayer({ name: cleanName, marshal: state.marshalPref });
    state.players = {
      [transport.uid]: { name: cleanName, marshal: state.marshalPref, joinedAt: Date.now() },
    };
    state.playerList = sortPlayerList(state.players, meta?.hostUid, transport.uid);

    attachTransportListeners();

    handleMeta(meta);
    emit('players', state.players, state.playerList);

    return { code, uid: transport.uid, meta: state.meta };
  }

  async function setMarshalPref(variant) {
    const clean = saveMarshalPref(variant);
    state.marshalPref = clean;
    const uid = getUid();
    if (inRoom && uid) {
      if (state.players[uid]) {
        state.players = {
          ...state.players,
          [uid]: { ...state.players[uid], marshal: clean },
        };
        state.playerList = sortPlayerList(state.players, state.meta?.hostUid, uid);
      }
      await transport.setPlayer({ name: state.name || 'Medhaj', marshal: clean });
      emit('players', state.players, state.playerList);
    }
    return clean;
  }

  async function setSettings(patch = {}) {
    if (!inRoom) return;
    if (!isHost()) throw new Error('NOT_HOST');
    const next = normalizeSettings({ ...state.settings, ...patch });
    state.settings = next;
    if (state.meta) state.meta = { ...state.meta, settings: next };
    await transport.setMeta({ settings: next });
    return next;
  }

  async function startRound() {
    if (!inRoom) throw new Error('NO_ROOM');
    if (!isHost()) throw new Error('NOT_HOST');

    const ordered = sortPlayerList(state.players, state.meta?.hostUid, getUid());
    if (ordered.length < MIN_PLAYERS) {
      const err = new Error('MIN_PLAYERS');
      err.code = 'MIN_PLAYERS';
      err.friendly = 'Need at least 2 players to start.';
      throw err;
    }

    const uids = ordered.map((p) => p.uid);
    const prevCounts = state.meta?.marshalCounts || {};
    const prevMarshal = state.meta?.lastMarshalUid ?? state.meta?.round?.marshalUid ?? null;
    const marshalUid = pickMarshalUid(uids, prevCounts, prevMarshal);
    const medhajUids = uids.filter((u) => u !== marshalUid); // preserves stable join order

    // FIXES_R1 §A.13: copy chosen Marshal's preferred variant into meta.round.marshalVariant.
    const marshalVariant = normalizeMarshalVariant(state.players[marshalUid]?.marshal);

    const nextCounts = { ...prevCounts };
    nextCounts[marshalUid] = (Number(nextCounts[marshalUid]) || 0) + 1;

    const n = Math.max(Number(state.meta?.lastRoundN) || 0, Number(state.meta?.round?.n) || 0) + 1;
    const settings = normalizeSettings(state.settings);

    const round = {
      n,
      seed: randomSeed(),
      marshalUid,
      marshalVariant,
      medhajUids,
      settings,
      startedAt: Date.now(),
    };

    endingRoundN = null;
    pendingResultsPatch = null;

    const patch = {
      phase: 'playing',
      closedReason: null,
      round,
      marshalCounts: nextCounts,
      lastMarshalUid: marshalUid,
      lastRoundN: n,
      settings,
      results: null,
    };
    await transport.setMeta(patch);

    if (inRoom && lastStartedRoundN !== round.n) {
      handleMeta({ ...(state.meta || {}), ...patch });
    }

    return round;
  }

  // Publish authoritative results (built by NetHost) with retry on failure (FIXES_R1 §A.8).
  async function endRound(stats = {}) {
    if (!inRoom || !isHost()) return null;
    const round = state.meta?.round;
    if (!round) return null;
    if (state.meta?.phase !== 'playing' || endingRoundN === round.n) return state.meta?.results || null;

    endingRoundN = round.n;

    const totalReals = round.medhajUids?.length || 1;
    const parPerReal = round.settings?.parPerReal ?? DEFAULT_PAR_PER_REAL;
    const results = {
      roundN: round.n,
      result: {
        winner: stats?.result?.winner === 'medhajs' ? 'medhajs' : 'marshal',
        reason: String(stats?.result?.reason || ''),
      },
      marshalUid: round.marshalUid,
      marshalName: getPlayerName(round.marshalUid),
      marshalVariant: normalizeMarshalVariant(round.marshalVariant ?? state.players[round.marshalUid]?.marshal),
      medhajUids: round.medhajUids || [],
      teamScore: Number(stats?.teamScore ?? 0),
      par: Number(stats?.par ?? CONFIG.par(totalReals, parPerReal)),
      elapsedPlay: Number(stats?.elapsedPlay ?? 0),
      shotsFired: Number(stats?.shotsFired ?? 0),
      shotsLeft: Number(stats?.shotsLeft ?? 0),
      clonesBonked: Number(stats?.clonesBonked ?? 0),
      realsTagged: Number(stats?.realsTagged ?? 0),
      totalReals: Number(stats?.totalReals ?? totalReals),
      fartsRipped: Number(stats?.fartsRipped ?? 0),
      players: buildPerPlayerStats(stats, round, knownNames),
      endedAt: Date.now(),
    };

    const patch = {
      phase: 'results',
      closedReason: null,
      results,
    };
    pendingResultsPatch = patch;

    const backoffs = [0, 400, 1000, 2000];
    let lastErr = null;
    for (let attempt = 0; attempt < backoffs.length; attempt++) {
      if (backoffs[attempt] > 0) await sleep(backoffs[attempt]);
      if (!inRoom || leaving || closedEmitted || state.meta?.round?.n !== round.n) {
        endingRoundN = null;
        pendingResultsPatch = null;
        return null;
      }
      if (state.meta?.phase === 'results') {
        pendingResultsPatch = null;
        return state.meta?.results || results;
      }
      try {
        await transport.setMeta(patch);
        pendingResultsPatch = null;
        if (inRoom && lastResultsRoundN !== results.roundN) {
          handleMeta({ ...(state.meta || {}), ...patch });
        }
        return results;
      } catch (err) {
        lastErr = err;
      }
    }

    // Never leave the round permanently stuck in "ending": allow subsequent retry or reconnect flush.
    endingRoundN = null;
    if (lastErr) throw lastErr;
    return null;
  }

  async function returnToLobby() {
    if (!inRoom || !isHost()) return;
    pendingResultsPatch = null;
    endingRoundN = null;
    const patch = {
      phase: 'lobby',
      closedReason: null,
      round: null,
      results: null,
    };
    await transport.setMeta(patch);

    if (inRoom && prevPhase !== 'lobby') {
      handleMeta({ ...(state.meta || {}), ...patch });
    }
  }

  async function nextRound() {
    if (!inRoom || !isHost()) return null;
    const ordered = sortPlayerList(state.players, state.meta?.hostUid, getUid());
    if (ordered.length < MIN_PLAYERS) {
      await returnToLobby();
      return null;
    }
    return startRound();
  }

  async function leave() {
    if (leaving) return;
    const wasInRoom = inRoom;
    const wasHost = isHost();
    leaving = true;
    inRoom = false;
    pendingResultsPatch = null;
    clearSubscriptions();
    try {
      // Notify host of intentional leave so host resolves immediately (skipping 12 s disconnect grace).
      if (wasInRoom && !wasHost && typeof transport.sendAction === 'function') {
        await Promise.resolve(transport.sendAction({ a: 'leave' })).catch(() => {});
      }
      await transport.leave?.();
    } catch (_) {}
    state.code = null;
    state.meta = null;
    state.players = {};
    state.playerList = [];
    prevPhase = 'idle';
    lastStartedRoundN = null;
    lastResultsRoundN = null;
    endingRoundN = null;
    leaving = false;
  }

  return {
    transport,
    on,
    off,
    create,
    join,
    leave,
    setMarshalPref,
    setSettings,
    startRound,
    endRound,
    nextRound,
    returnToLobby,
    getPlayerName,
    getRole,

    get uid() { return getUid(); },
    get myUid() { return getUid(); },
    get code() { return state.code; },
    get name() { return state.name; },
    get marshalPref() { return state.marshalPref; },
    get players() { return state.players; },
    get playerList() { return state.playerList; },
    get meta() { return state.meta; },
    get hostUid() { return state.meta?.hostUid || null; },
    get isHost() { return isHost(); },
    get phase() { return state.meta?.phase || prevPhase; },
    get round() { return state.meta?.round || null; },
    get results() { return state.meta?.results || null; },
    get settings() { return state.settings; },
    get inRoom() { return inRoom; },
    get reconnecting() { return reconnectingState.active; },
    get reconnectingState() { return { ...reconnectingState }; },
  };
}

export default createSession;
