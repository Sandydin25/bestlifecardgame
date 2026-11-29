// MEDHAJ — multiplayer transport factory, LocalTransport (BroadcastChannel + localStorage),
// and shared compact packet constants. Implements SPEC_MULTIPLAYER §4.

export const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // A-Z without I, O
export const MAX_ROOM_PLAYERS = 10;
const CODE_RE = /^[A-Z]{4}$/;
const STORAGE_PREFIX = 'medhaj_local_v1:';
const HEARTBEAT_MS = 2000;
const HEARTBEAT_TIMEOUT_MS = 25000;

// ------------------------------------------------------------------ compact protocol tables
export const MEDHAJ_POSES = [
  'idle', 'walk', 'crouch', 'sit', 'clap', 'phone', 'practice',
  'swing', 'follow', 'ride', 'air', 'duck', 'yips', 'stare', 'tagged', 'freeze',
  'berserk', 'tackle', 'exhausted',
];
export const MEDHAJ_POSE_INDEX = Object.fromEntries(MEDHAJ_POSES.map((p, i) => [p, i]));

export const MARSHAL_POSES = [
  'idle', 'walk', 'run', 'aim', 'drive', 'horn', 'plant', 'stunned', 'tagged',
];
export const MARSHAL_POSE_INDEX = Object.fromEntries(MARSHAL_POSES.map((p, i) => [p, i]));

export const BALL_STATES = ['lie', 'flight', 'roll', 'rest', 'sunk', 'gone'];
export const BALL_STATE_INDEX = Object.fromEntries(BALL_STATES.map((s, i) => [s, i]));

// Quantization helpers (FIXES_R1 §A.9): positions to 0.05 m, yaw/pitch to 0.02 rad.
export const POS_STEP = 0.05;
export const YAW_STEP = 0.02;
export const PARAM_STEP = 0.05;

export function qPos(v) {
  return Number.isFinite(v) ? Math.round(v * 20) : 0;
}
export function dqPos(q) {
  return Number.isFinite(q) ? q * POS_STEP : 0;
}
export function qYaw(v) {
  return Number.isFinite(v) ? Math.round(v * 50) : 0;
}
export function dqYaw(q) {
  return Number.isFinite(q) ? q * YAW_STEP : 0;
}
export function qParam(v) {
  return Number.isFinite(v) ? Math.round(v * 20) : 0;
}
export function dqParam(q) {
  return Number.isFinite(q) ? q * PARAM_STEP : 0;
}

export function round2(v) {
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
}

function randomConnId() {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const b = new Uint8Array(6);
    crypto.getRandomValues(b);
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  }
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

function makeError(code, friendly) {
  const err = new Error(code);
  err.code = code;
  if (friendly) err.friendly = friendly;
  return err;
}

function randomUid() {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const b = new Uint8Array(8);
    crypto.getRandomValues(b);
    return 'loc_' + Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  }
  return 'loc_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

function generateRoomCode() {
  const bytes = new Uint8Array(4);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 4; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += ROOM_ALPHABET[bytes[i] % ROOM_ALPHABET.length];
  }
  return code;
}

function readJson(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

function writeJson(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch (_) {}
}

function removeKey(key) {
  try {
    localStorage.removeItem(key);
  } catch (_) {}
}

function metaKey(code) {
  return `${STORAGE_PREFIX}${code}:meta`;
}

function playerKey(code, uid) {
  return `${STORAGE_PREFIX}${code}:p:${uid}`;
}

function playerKeyPrefix(code) {
  return `${STORAGE_PREFIX}${code}:p:`;
}

/**
 * BroadcastChannel + localStorage transport for multi-tab testing on one machine (`?net=local`).
 * Simulates player disconnects via `pagehide` / `beforeunload` plus heartbeat timeouts.
 */
export class LocalTransport {
  constructor() {
    this.kind = 'local';
    this.uid = null;
    this.code = null;
    this.isHost = false;
    this._connId = randomConnId();

    this._channel = null;
    this._joinedAt = null;
    this._playerName = null;
    this._playerMarshal = 'isaac';
    this._lastPhase = 'lobby';
    this._connected = true;
    this._heartbeatTimer = null;
    this._sweepTimer = null;

    this._metaCbs = new Set();
    this._playerCbs = new Set();
    this._snapCbs = new Set();
    this._avatarCbs = new Set();
    this._actionCbs = new Set();
    this._errorCbs = new Set();
    this._connectionCbs = new Set();
    this._explicitLeaveCbs = new Set();

    this._avatars = Object.create(null);
    this._lastSnap = null;
    this._lastPlayersJson = '';
    this._lastMetaJson = '';
    this._sawHostPlayer = false;

    this._onPageHide = () => {
      if (this.code) this._leaveSync(false);
    };
    this._onStorage = (e) => {
      if (!this.code || !this._connected || !e.key) return;
      if (e.key === metaKey(this.code)) {
        this._emitMetaIfChanged();
      } else if (e.key.startsWith(playerKeyPrefix(this.code))) {
        this._checkSuperseded();
        this._emitPlayersIfChanged();
      }
    };
  }

  onError(cb) {
    if (typeof cb !== 'function') return () => {};
    this._errorCbs.add(cb);
    return () => this._errorCbs.delete(cb);
  }

  onConnectionChange(cb) {
    if (typeof cb !== 'function') return () => {};
    this._connectionCbs.add(cb);
    return () => this._connectionCbs.delete(cb);
  }

  onExplicitLeave(cb) {
    if (typeof cb !== 'function') return () => {};
    this._explicitLeaveCbs.add(cb);
    return () => this._explicitLeaveCbs.delete(cb);
  }

  _emitConnection(connected) {
    for (const cb of [...this._connectionCbs]) {
      try { cb(connected); } catch (_) {}
    }
  }

  _emitError(err) {
    for (const cb of [...this._errorCbs]) {
      try { cb(err); } catch (_) {}
    }
  }

  _checkSuperseded() {
    if (!this.code || !this.uid || !this._connected) return false;
    const mine = readJson(playerKey(this.code, this.uid));
    if (mine && mine.connId && mine.connId !== this._connId) {
      // Another active connection with the same uid took over this seat; detach locally without deleting their node.
      this._detachLocal();
      this._emitError(makeError('DUPLICATE_SESSION', 'Connected from another tab.'));
      return true;
    }
    return false;
  }

  _detachLocal() {
    this.code = null;
    this.isHost = false;
    this._joinedAt = null;
    this._playerName = null;
    this._lastSnap = null;
    this._avatars = Object.create(null);
    if (this._heartbeatTimer) { clearInterval(this._heartbeatTimer); this._heartbeatTimer = null; }
    if (this._sweepTimer) { clearInterval(this._sweepTimer); this._sweepTimer = null; }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', this._onPageHide);
      window.removeEventListener('beforeunload', this._onPageHide);
      window.removeEventListener('storage', this._onStorage);
    }
    if (this._channel) {
      try { this._channel.close(); } catch (_) {}
      this._channel = null;
    }
    this._metaCbs.clear();
    this._playerCbs.clear();
    this._snapCbs.clear();
    this._avatarCbs.clear();
    this._actionCbs.clear();
    this._explicitLeaveCbs.clear();
  }

  async init() {
    if (!this.uid) {
      this.uid = randomUid();
    }
    return this.uid;
  }

  _readMeta(code = this.code) {
    if (!code) return null;
    return readJson(metaKey(code));
  }

  _readPlayersRaw(code = this.code) {
    const out = {};
    if (!code) return out;
    const prefix = playerKeyPrefix(code);
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith(prefix)) continue;
        const uid = k.slice(prefix.length);
        const val = readJson(k);
        if (val && typeof val === 'object') out[uid] = val;
      }
    } catch (_) {}
    return out;
  }

  _pruneAndReadPlayers(code = this.code) {
    const raw = this._readPlayersRaw(code);
    const now = Date.now();
    const clean = {};
    const removed = [];
    for (const [uid, entry] of Object.entries(raw)) {
      const seen = entry.lastSeen ?? entry.joinedAt ?? 0;
      if (uid !== this.uid && now - seen > HEARTBEAT_TIMEOUT_MS) {
        removeKey(playerKey(code, uid));
        delete this._avatars[uid];
        removed.push(uid);
      } else {
        clean[uid] = {
          name: entry.name || 'Player',
          joinedAt: entry.joinedAt ?? now,
          ...(entry.marshal ? { marshal: entry.marshal } : {}),
          ...(entry.connId ? { connId: entry.connId } : {}),
        };
      }
    }
    return { players: clean, removed };
  }

  _openRoom(code, isHost) {
    this.code = code;
    this.isHost = isHost;
    this._connected = true;
    this._joinedAt = Date.now();
    this._avatars = Object.create(null);
    this._lastSnap = null;
    this._lastPlayersJson = '';
    this._lastMetaJson = '';
    this._sawHostPlayer = isHost;

    if (typeof BroadcastChannel !== 'undefined') {
      this._channel = new BroadcastChannel(`medhaj_room_${code}`);
      this._channel.onmessage = (ev) => this._handleMessage(ev.data);
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', this._onPageHide);
      window.addEventListener('beforeunload', this._onPageHide);
      window.addEventListener('storage', this._onStorage);
    }

    this._heartbeatTimer = setInterval(() => this._sendHeartbeat(), HEARTBEAT_MS);
    this._sweepTimer = setInterval(() => this._sweepStalePlayers(), HEARTBEAT_MS);
  }

  _post(msg) {
    if (!this._channel || !this._connected) return;
    try {
      this._channel.postMessage(msg);
    } catch (_) {}
  }

  _sendHeartbeat() {
    if (!this.code || !this.uid || !this._playerName || !this._connected) return;
    const now = Date.now();
    const key = playerKey(this.code, this.uid);
    const cur = readJson(key) || {
      name: this._playerName,
      joinedAt: this._joinedAt ?? now,
      marshal: this._playerMarshal,
      connId: this._connId,
    };
    if (cur.connId && cur.connId !== this._connId) {
      this._checkSuperseded();
      return;
    }
    cur.lastSeen = now;
    cur.marshal = cur.marshal || this._playerMarshal;
    cur.connId = this._connId;
    writeJson(key, cur);
    this._post({ t: 'hb', uid: this.uid, ts: now });
  }

  _sweepStalePlayers() {
    if (!this.code || !this._connected) return;
    const { players, removed } = this._pruneAndReadPlayers(this.code);
    const meta = this._readMeta(this.code);
    if (meta && players[meta.hostUid]) {
      this._sawHostPlayer = true;
    }

    if (removed.length > 0) {
      this._emitPlayers(players);
    }
  }

  _handleMessage(msg) {
    if (!msg || typeof msg !== 'object' || !this.code || !this._connected) return;
    switch (msg.t) {
      case 'meta':
        if (msg.meta) this._emitMeta(msg.meta);
        else this._emitMetaIfChanged();
        break;
      case 'players':
        this._checkSuperseded();
        if (this.code) this._emitPlayersIfChanged(true);
        break;
      case 'leave':
        if (msg.uid && msg.uid in this._avatars) {
          delete this._avatars[msg.uid];
        }
        if (msg.explicit && msg.uid) {
          for (const cb of [...this._explicitLeaveCbs]) {
            try { cb(msg.uid); } catch (_) {}
          }
        }
        this._emitPlayersIfChanged(true);
        if (msg.isHost) this._emitMetaIfChanged(true);
        break;
      case 'disconnect':
        if (msg.uid && msg.uid in this._avatars) {
          delete this._avatars[msg.uid];
        }
        this._emitPlayersIfChanged(true);
        if (msg.isHost) this._emitMetaIfChanged(true);
        break;
      case 'snap':
        this._lastSnap = msg.snap;
        this._emitSnap(msg.snap);
        break;
      case 'av':
        if (msg.uid) {
          if (msg.pkt == null) {
            delete this._avatars[msg.uid];
          } else {
            this._avatars[msg.uid] = msg.pkt;
            // Deliver ONLY the changed uid (fixes avatar replay bug, FIXES_R1 §A.5).
            this._emitSingleAvatar(msg.uid, msg.pkt);
          }
        }
        break;
      case 'act':
        if (msg.uid && msg.obj !== undefined) {
          this._emitAction(msg.uid, msg.obj);
        }
        break;
      case 'hb':
        break;
      default:
        break;
    }
  }

  _emitMeta(meta) {
    const json = JSON.stringify(meta);
    if (json === this._lastMetaJson) return;
    this._lastMetaJson = json;
    for (const cb of [...this._metaCbs]) {
      try { cb(meta); } catch (_) {}
    }
  }

  _emitMetaIfChanged(force = false) {
    const meta = this._readMeta();
    if (force) this._lastMetaJson = '';
    this._emitMeta(meta);
  }

  _emitPlayers(players) {
    const json = JSON.stringify(players);
    if (json === this._lastPlayersJson) return;
    this._lastPlayersJson = json;
    for (const cb of [...this._playerCbs]) {
      try { cb(players); } catch (_) {}
    }
  }

  _emitPlayersIfChanged(force = false) {
    const { players } = this._pruneAndReadPlayers();
    if (force) this._lastPlayersJson = '';
    this._emitPlayers(players);
  }

  _emitSnap(snap) {
    if (snap === null || snap === undefined) return;
    for (const cb of [...this._snapCbs]) {
      try { cb(snap); } catch (_) {}
    }
  }

  _emitSingleAvatar(uid, pkt) {
    const delta = { [uid]: pkt };
    for (const cb of [...this._avatarCbs]) {
      try { cb(delta); } catch (_) {}
    }
  }

  _emitAction(uid, obj) {
    for (const cb of [...this._actionCbs]) {
      try { cb(uid, obj); } catch (_) {}
    }
  }

  async createRoom(meta = {}) {
    await this.init();
    if (this.code) await this.leave();

    let code = null;
    for (let attempt = 0; attempt < 24; attempt++) {
      const cand = generateRoomCode();
      const existing = this._readMeta(cand);
      if (!existing || existing.phase === 'closed' || Date.now() - (existing.createdAt || 0) > 6 * 3600 * 1000) {
        code = cand;
        break;
      }
    }
    if (!code) throw makeError('CREATE_FAILED', 'Could not allocate a room code.');

    // Clear any stale player keys from an ancient closed room sharing this code.
    const prefix = playerKeyPrefix(code);
    try {
      const toClear = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(prefix)) toClear.push(k);
      }
      for (const k of toClear) removeKey(k);
    } catch (_) {}

    const fullMeta = {
      ...(meta || {}),
      hostUid: this.uid,
      phase: 'lobby',
      closedReason: null,
      createdAt: Date.now(),
    };
    this._lastPhase = 'lobby';
    writeJson(metaKey(code), fullMeta);
    this._openRoom(code, true);
    return code;
  }

  async joinRoom(rawCode) {
    await this.init();
    if (this.code) await this.leave();

    const code = String(rawCode || '').trim().toUpperCase();
    if (!CODE_RE.test(code)) {
      throw makeError('NO_ROOM', 'Room not found. Enter a 4-letter room code.');
    }

    const meta = this._readMeta(code);
    if (!meta) {
      throw makeError('NO_ROOM', `Room "${code}" does not exist.`);
    }
    if (meta.phase === 'closed' || !['lobby', 'playing', 'results'].includes(meta.phase)) {
      throw makeError('CLOSED', 'That room has already closed.');
    }

    const { players } = this._pruneAndReadPlayers(code);
    const otherCount = Object.keys(players).filter((u) => u !== this.uid).length;
    if (otherCount >= MAX_ROOM_PLAYERS) {
      throw makeError('FULL', `Room "${code}" is full (max ${MAX_ROOM_PLAYERS} players).`);
    }

    this._lastPhase = meta.phase || 'lobby';
    this._openRoom(code, meta.hostUid === this.uid);
    if (players[meta.hostUid]) this._sawHostPlayer = true;
    return meta;
  }

  async setPlayer(info = {}) {
    if (!this.code || !this.uid) return;
    const now = Date.now();
    const name = String(info.name || this._playerName || 'Player').trim().slice(0, 20) || 'Player';
    const marshal = info.marshal === 'coltin' ? 'coltin' : (info.marshal === 'isaac' ? 'isaac' : this._playerMarshal);
    this._playerName = name;
    this._playerMarshal = marshal;
    this._joinedAt = info.joinedAt ?? this._joinedAt ?? now;
    if (!this._connected) return;
    writeJson(playerKey(this.code, this.uid), {
      name,
      marshal,
      connId: this._connId,
      joinedAt: this._joinedAt,
      lastSeen: now,
    });
    this._post({ t: 'players' });
    queueMicrotask(() => {
      if (this.code && this._connected) this._emitPlayersIfChanged(true);
    });
  }

  onPlayers(cb) {
    if (!this.code || typeof cb !== 'function') return () => {};
    this._playerCbs.add(cb);
    const { players } = this._pruneAndReadPlayers();
    queueMicrotask(() => {
      if (this._playerCbs.has(cb) && this.code) {
        try { cb(players); } catch (_) {}
      }
    });
    return () => this._playerCbs.delete(cb);
  }

  async setMeta(patch = {}) {
    if (!this.code) return;
    if (patch.phase && patch.phase !== 'closed') {
      this._lastPhase = patch.phase;
    }
    if (!this._connected) {
      throw makeError('NETWORK', 'Currently disconnected.');
    }
    const cur = this._readMeta() || {};
    const next = { ...cur };
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) delete next[k];
      else next[k] = v;
    }
    writeJson(metaKey(this.code), next);
    this._post({ t: 'meta', meta: next });
    queueMicrotask(() => {
      if (this.code && this._connected) this._emitMeta(next);
    });
  }

  onMeta(cb) {
    if (!this.code || typeof cb !== 'function') return () => {};
    this._metaCbs.add(cb);
    const cur = this._readMeta();
    queueMicrotask(() => {
      if (this._metaCbs.has(cb) && this.code) {
        try { cb(cur); } catch (_) {}
      }
    });
    return () => this._metaCbs.delete(cb);
  }

  sendSnapshot(obj) {
    if (!this.code || !this._connected) return Promise.resolve();
    this._lastSnap = obj;
    this._post({ t: 'snap', snap: obj });
    if (this._snapCbs.size > 0) {
      queueMicrotask(() => {
        if (this.code && this._connected) this._emitSnap(obj);
      });
    }
    return Promise.resolve();
  }

  onSnapshot(cb) {
    if (!this.code || typeof cb !== 'function') return () => {};
    this._snapCbs.add(cb);
    if (this._lastSnap !== null) {
      const snap = this._lastSnap;
      queueMicrotask(() => {
        if (this._snapCbs.has(cb) && this.code) {
          try { cb(snap); } catch (_) {}
        }
      });
    }
    return () => this._snapCbs.delete(cb);
  }

  sendAvatar(obj) {
    if (!this.code || !this.uid || !this._connected) return Promise.resolve();
    this._avatars[this.uid] = obj;
    this._post({ t: 'av', uid: this.uid, pkt: obj });
    if (this._avatarCbs.size > 0) {
      const uid = this.uid;
      queueMicrotask(() => {
        if (this.code && this._connected) this._emitSingleAvatar(uid, obj);
      });
    }
    return Promise.resolve();
  }

  onAvatars(cb) {
    if (!this.code || typeof cb !== 'function') return () => {};
    this._avatarCbs.add(cb);
    const copy = { ...this._avatars };
    if (Object.keys(copy).length > 0) {
      queueMicrotask(() => {
        if (this._avatarCbs.has(cb) && this.code) {
          try { cb(copy); } catch (_) {}
        }
      });
    }
    return () => this._avatarCbs.delete(cb);
  }

  sendAction(obj) {
    if (!this.code || !this.uid || !this._connected) return Promise.resolve();
    const uid = this.uid;
    this._post({ t: 'act', uid, obj });
    if (this._actionCbs.size > 0) {
      queueMicrotask(() => {
        if (this.code && this._connected) this._emitAction(uid, obj);
      });
    }
    return Promise.resolve();
  }

  onAction(cb) {
    if (!this.code || typeof cb !== 'function') return () => {};
    this._actionCbs.add(cb);
    return () => this._actionCbs.delete(cb);
  }

  // Test/QA helper to simulate an unexpected network drop (analogous to Firebase onDisconnect)
  // without calling explicit leave().
  simulateDisconnect() {
    if (!this.code || !this._connected) return;
    const code = this.code;
    const uid = this.uid;
    const wasHost = this.isHost;
    if (uid) removeKey(playerKey(code, uid));
    if (wasHost) {
      const cur = this._readMeta(code);
      if (cur && cur.phase !== 'closed') {
        const closed = { ...cur, phase: 'closed', closedReason: null };
        writeJson(metaKey(code), closed);
        this._post({ t: 'meta', meta: closed });
      }
    }
    this._post({ t: 'disconnect', uid, isHost: wasHost });
    this._connected = false;
    this._emitConnection(false);
  }

  // Test/QA helper to simulate reconnecting after a transient network drop (analogous to .info/connected -> true).
  simulateReconnect() {
    if (!this.code || this._connected) return;
    this._connected = true;
    const now = Date.now();
    if (this.uid && this._playerName) {
      writeJson(playerKey(this.code, this.uid), {
        name: this._playerName,
        marshal: this._playerMarshal,
        connId: this._connId,
        joinedAt: this._joinedAt ?? now,
        lastSeen: now,
      });
    }
    if (this.isHost && this._lastPhase && this._lastPhase !== 'closed') {
      const cur = this._readMeta(this.code);
      if (cur) {
        const reopened = { ...cur, phase: this._lastPhase, closedReason: null };
        writeJson(metaKey(this.code), reopened);
        this._post({ t: 'meta', meta: reopened });
      }
    }
    this._post({ t: 'players' });
    this._emitConnection(true);
    this._emitPlayersIfChanged(true);
    this._emitMetaIfChanged(true);
  }

  _leaveSync(explicit = true) {
    const code = this.code;
    const uid = this.uid;
    const wasHost = this.isHost;
    const wasConnected = this._connected;

    this.code = null;
    this.isHost = false;
    this._connected = true;
    this._joinedAt = null;
    this._playerName = null;
    this._lastSnap = null;
    this._avatars = Object.create(null);

    if (this._heartbeatTimer) { clearInterval(this._heartbeatTimer); this._heartbeatTimer = null; }
    if (this._sweepTimer) { clearInterval(this._sweepTimer); this._sweepTimer = null; }

    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', this._onPageHide);
      window.removeEventListener('beforeunload', this._onPageHide);
      window.removeEventListener('storage', this._onStorage);
    }

    if (code) {
      if (uid) {
        const existing = readJson(playerKey(code, uid));
        if (!existing || !existing.connId || existing.connId === this._connId) {
          removeKey(playerKey(code, uid));
        }
      }
      if (wasHost) {
        const cur = this._readMeta(code);
        if (cur && cur.phase !== 'closed') {
          const closed = {
            ...cur,
            phase: 'closed',
            closedReason: explicit ? 'host_left' : null,
          };
          writeJson(metaKey(code), closed);
          if (this._channel && wasConnected) {
            try { this._channel.postMessage({ t: 'meta', meta: closed }); } catch (_) {}
          }
        }
      }
      if (this._channel && wasConnected) {
        try { this._channel.postMessage({ t: 'leave', uid, isHost: wasHost, explicit }); } catch (_) {}
      }
    }

    if (this._channel) {
      try { this._channel.close(); } catch (_) {}
      this._channel = null;
    }

    this._metaCbs.clear();
    this._playerCbs.clear();
    this._snapCbs.clear();
    this._avatarCbs.clear();
    this._actionCbs.clear();
    this._explicitLeaveCbs.clear();
  }

  async leave() {
    this._leaveSync(true);
  }
}

/**
 * Create a multiplayer transport ('firebase' | 'local').
 */
export async function createTransport(kind = 'firebase') {
  if (kind === 'local') {
    return new LocalTransport();
  }
  const { FirebaseTransport } = await import('./firebase.js');
  return new FirebaseTransport();
}

export default { createTransport, LocalTransport };
