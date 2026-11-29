// MEDHAJ — Firebase Realtime Database transport (modular SDK v11.10.0 from gstatic CDN).
// Implements the SPEC_MULTIPLAYER §4 transport interface + FIXES_R1 §A.4/5/7/9 hardening:
//   - Paths: medhaj/rooms/{CODE}/{meta,players,seats,snap,av/{uid},act/{uid}/{pushId}}
//   - .info/connected watch: re-arm onDisconnect, re-set player node, host re-opens phase
//   - Atomic seat reservation via transaction on seats + one active connection per uid (connId)
//   - onChildAdded + onChildChanged for av (fixes avatar replay bug)
//   - Back-pressure write coalescing for snap and av (max 1 write outstanding each)

const FB_VER = '11.10.0';
const FB_BASE = `https://www.gstatic.com/firebasejs/${FB_VER}`;

export const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // A-Z without I, O
export const MAX_ROOM_PLAYERS = 10;
const CODE_RE = /^[A-Z]{4}$/;

let sdkPromise = null;

async function loadFirebaseSdk() {
  if (!sdkPromise) {
    sdkPromise = Promise.all([
      import(`${FB_BASE}/firebase-app.js`),
      import(`${FB_BASE}/firebase-auth.js`),
      import(`${FB_BASE}/firebase-database.js`),
    ])
      .then(([app, auth, db]) => ({ app, auth, db }))
      .catch((err) => {
        sdkPromise = null;
        throw makeTransportError(
          'NETWORK',
          'Could not load Firebase SDK. Check your internet connection and try again.',
          err
        );
      });
  }
  return sdkPromise;
}

function randomConnId() {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const b = new Uint8Array(6);
    crypto.getRandomValues(b);
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  }
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

export function makeTransportError(code, friendly, cause) {
  const err = new Error(code);
  err.code = code;
  if (friendly) err.friendly = friendly;
  if (cause) err.cause = cause;
  return err;
}

export function isPermissionDenied(err) {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || err || '');
  return (
    code === 'PERMISSION_DENIED' ||
    code === 'PERMISSION-DENIED' ||
    /permission[_\s-]?denied/i.test(msg)
  );
}

export function mapDbError(err) {
  if (!err) return makeTransportError('NETWORK', 'Database request failed.');
  if (err.code === 'RULES' || err.message === 'RULES') return err;
  if (isPermissionDenied(err)) {
    return makeTransportError(
      'RULES',
      "Online play isn't switched on yet. The site owner needs to add the MEDHAJ database rule (see FIREBASE_RULES.md).",
      err
    );
  }
  return err;
}

export function generateRoomCode() {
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

// Strip undefined fields recursively (Firebase RTDB rejects undefined). Preserve explicit null.
function sanitizeForRtdb(value) {
  if (value === undefined) return null;
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map((v) => (v === undefined ? null : sanitizeForRtdb(v)));
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (v !== undefined) out[k] = sanitizeForRtdb(v);
  }
  return out;
}

export class FirebaseTransport {
  constructor() {
    this.kind = 'firebase';
    this.uid = null;
    this.code = null;
    this.isHost = false;
    this._connId = randomConnId();

    this._sdk = null;
    this._app = null;
    this._auth = null;
    this._db = null;
    this._initPromise = null;

    this._unsubs = [];
    this._disconnects = [];
    this._errorListeners = new Set();
    this._connectionListeners = new Set();

    this._connected = true;
    this._sawConnectedOnce = false;
    this._joinedAt = null;
    this._lastPlayerPayload = null;
    this._lastPhase = 'lobby';
    this._seatReserved = false;
    this._superseded = false;

    // Back-pressure write queues (FIXES_R1 §A.9): at most 1 snap and 1 av write in flight.
    this._snapInFlight = false;
    this._pendingSnap = null;
    this._snapWaiters = [];
    this._avInFlight = false;
    this._pendingAv = null;
    this._avWaiters = [];
  }

  onError(cb) {
    if (typeof cb !== 'function') return () => {};
    this._errorListeners.add(cb);
    return () => this._errorListeners.delete(cb);
  }

  onConnectionChange(cb) {
    if (typeof cb !== 'function') return () => {};
    this._connectionListeners.add(cb);
    return () => this._connectionListeners.delete(cb);
  }

  isSnapshotBusy() {
    return this._snapInFlight;
  }

  _emitError(err) {
    const mapped = mapDbError(err);
    for (const cb of [...this._errorListeners]) {
      try {
        cb(mapped);
      } catch (_) {}
    }
  }

  _emitConnection(connected) {
    for (const cb of [...this._connectionListeners]) {
      try {
        cb(connected);
      } catch (_) {}
    }
  }

  _roomPath(sub = '') {
    if (!this.code) throw makeTransportError('NO_ROOM', 'Not currently in a room.');
    return sub ? `medhaj/rooms/${this.code}/${sub}` : `medhaj/rooms/${this.code}`;
  }

  _ref(sub = '') {
    return this._sdk.db.ref(this._db, this._roomPath(sub));
  }

  async init() {
    if (this.uid && this._db) return this.uid;
    if (this._initPromise) return this._initPromise;

    this._initPromise = (async () => {
      const cfg = typeof window !== 'undefined' ? window.BL_FIREBASE : null;
      if (!cfg || !cfg.apiKey || !cfg.databaseURL) {
        throw makeTransportError(
          'NO_CONFIG',
          'Online config failed to load (../js/config.js). Please refresh or check that js/config.js is available.'
        );
      }

      const sdk = await loadFirebaseSdk();
      this._sdk = sdk;

      const { getApps, getApp, initializeApp } = sdk.app;
      this._app = getApps().length ? getApp() : initializeApp(cfg);
      this._auth = sdk.auth.getAuth(this._app);
      this._db = sdk.db.getDatabase(this._app);

      try {
        let user = this._auth.currentUser;
        if (!user) {
          const cred = await sdk.auth.signInAnonymously(this._auth);
          user = cred.user;
        }
        this.uid = user.uid;
        return this.uid;
      } catch (err) {
        const code = String(err?.code || '');
        if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
          throw makeTransportError(
            'AUTH_DISABLED',
            "Anonymous sign-in isn't enabled yet. The site owner needs to enable Anonymous Auth in Firebase (see FIREBASE_RULES.md).",
            err
          );
        }
        if (/requests-from-referer/i.test(code) || /requests-from-referer/i.test(String(err?.message || ''))) {
          throw makeTransportError(
            'AUTH_REFERER_BLOCKED',
            'Firebase sign-in is restricted to the live site domain (bestlifecards.com). Open with ?net=local for local testing.',
            err
          );
        }
        throw makeTransportError(
          'AUTH_FAILED',
          'Could not sign in for online play. Check your connection and try again.',
          err
        );
      }
    })();

    try {
      return await this._initPromise;
    } catch (err) {
      this._initPromise = null;
      throw err;
    }
  }

  _trackUnsub(rawUnsub) {
    let active = true;
    const unsub = () => {
      if (!active) return;
      active = false;
      const idx = this._unsubs.indexOf(unsub);
      if (idx >= 0) this._unsubs.splice(idx, 1);
      try {
        if (typeof rawUnsub === 'function') rawUnsub();
      } catch (_) {}
    };
    this._unsubs.push(unsub);
    return unsub;
  }

  async _armDisconnects() {
    if (!this.code || !this.uid || !this._db || !this._sdk) return;
    const { ref, onDisconnect, increment } = this._sdk.db;
    const code = this.code;
    const uid = this.uid;

    // Cancel stale handles before re-arming on reconnect.
    const old = this._disconnects;
    this._disconnects = [];
    for (const od of old) {
      try { await od.cancel?.(); } catch (_) {}
    }
    if (this.code !== code) return;

    const ops = [];
    const register = (targetRef, fn) => {
      const od = onDisconnect(targetRef);
      this._disconnects.push(od);
      ops.push(fn(od));
    };

    register(ref(this._db, `medhaj/rooms/${code}/players/${uid}`), (od) => od.remove());
    register(ref(this._db, `medhaj/rooms/${code}/av/${uid}`), (od) => od.remove());
    register(ref(this._db, `medhaj/rooms/${code}/act/${uid}`), (od) => od.remove());

    if (this._seatReserved && typeof increment === 'function') {
      register(ref(this._db, `medhaj/rooms/${code}/seats`), (od) => od.set(increment(-1)));
    }

    if (this.isHost) {
      // Transient disconnect sets phase='closed' WITHOUT closedReason='host_left',
      // so guests give a 12 s reconnect grace window before closing.
      register(ref(this._db, `medhaj/rooms/${code}/meta/phase`), (od) => od.set('closed'));
    }

    const settled = await Promise.allSettled(ops);
    for (const r of settled) {
      if (r.status === 'rejected' && isPermissionDenied(r.reason)) {
        throw mapDbError(r.reason);
      }
    }
  }

  _startConnectionWatch() {
    if (!this.code || !this._db || !this._sdk) return;
    const { ref, onValue, set } = this._sdk.db;
    const code = this.code;

    // Watch .info/connected: re-arm onDisconnect, re-set player node, and host re-opens phase (FIXES_R1 §A.4).
    const connRef = ref(this._db, '.info/connected');
    const unsubConn = onValue(connRef, async (snap) => {
      if (this.code !== code || this._superseded) return;
      const isConnected = Boolean(snap.val());

      if (!isConnected) {
        if (this._sawConnectedOnce && this._connected) {
          this._connected = false;
          this._emitConnection(false);
        }
        return;
      }

      const wasDisconnected = this._sawConnectedOnce && !this._connected;
      this._sawConnectedOnce = true;
      this._connected = true;

      if (wasDisconnected) {
        try {
          await this._armDisconnects();
          if (this.code !== code || this._superseded) return;

          if (this._lastPlayerPayload) {
            await set(this._ref(`players/${this.uid}`), this._lastPlayerPayload);
          }
          if (this.isHost && this._lastPhase && this._lastPhase !== 'closed') {
            await set(this._ref('meta/phase'), this._lastPhase);
          }
        } catch (err) {
          if (this.code === code) this._emitError(mapDbError(err));
        }
        this._emitConnection(true);
      }
    });
    this._trackUnsub(unsubConn);

    // Watch our own players/{uid}/connId to enforce one active connection per uid.
    const myConnRef = this._ref(`players/${this.uid}/connId`);
    const unsubSelf = onValue(myConnRef, (snap) => {
      if (this.code !== code || this._superseded) return;
      const val = snap.val();
      if (val && val !== this._connId) {
        this._handleSuperseded();
      }
    });
    this._trackUnsub(unsubSelf);
  }

  async _handleSuperseded() {
    if (this._superseded) return;
    this._superseded = true;
    this.code = null;
    this.isHost = false;
    this._seatReserved = false;
    this._lastPlayerPayload = null;
    this._pendingSnap = null;
    this._pendingAv = null;

    const unsubs = this._unsubs;
    this._unsubs = [];
    for (const fn of unsubs) {
      try { if (typeof fn === 'function') fn(); } catch (_) {}
    }

    const disconnects = this._disconnects;
    this._disconnects = [];
    for (const od of disconnects) {
      try { await od.cancel?.(); } catch (_) {}
    }

    this._emitError(makeTransportError('DUPLICATE_SESSION', 'Connected from another tab.'));
  }

  async createRoom(meta = {}) {
    await this.init();
    if (this.code) await this.leave();

    const { ref, runTransaction, set } = this._sdk.db;
    const baseMeta = sanitizeForRtdb({
      ...meta,
      hostUid: this.uid,
      phase: 'lobby',
      closedReason: null,
      createdAt: Date.now(),
    });

    const maxAttempts = 12;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const code = generateRoomCode();
      const metaRef = ref(this._db, `medhaj/rooms/${code}/meta`);
      let res;
      try {
        res = await runTransaction(metaRef, (current) => {
          if (current !== null) return; // abort: code already taken
          return baseMeta;
        });
      } catch (err) {
        throw mapDbError(err);
      }

      if (res && res.committed) {
        this.code = code;
        this.isHost = true;
        this._superseded = false;
        this._connected = true;
        this._sawConnectedOnce = false;
        this._joinedAt = Date.now();
        this._lastPhase = 'lobby';
        this._seatReserved = true;

        try {
          await set(ref(this._db, `medhaj/rooms/${code}/seats`), 1);
          await this._armDisconnects();
        } catch (err) {
          if (isPermissionDenied(err)) throw mapDbError(err);
        }
        this._startConnectionWatch();
        return code;
      }
    }

    throw makeTransportError('CREATE_FAILED', 'Could not allocate a unique room code. Please try again.');
  }

  async joinRoom(rawCode) {
    await this.init();
    if (this.code) await this.leave();

    const code = String(rawCode || '').trim().toUpperCase();
    if (!CODE_RE.test(code)) {
      throw makeTransportError('NO_ROOM', 'Room not found. Enter a 4-letter room code.');
    }

    const { ref, get, runTransaction } = this._sdk.db;
    let metaSnap;
    try {
      metaSnap = await get(ref(this._db, `medhaj/rooms/${code}/meta`));
    } catch (err) {
      throw mapDbError(err);
    }

    if (!metaSnap.exists()) {
      throw makeTransportError('NO_ROOM', `Room "${code}" does not exist.`);
    }

    const meta = metaSnap.val();
    if (!meta || meta.phase === 'closed' || !['lobby', 'playing', 'results'].includes(meta.phase)) {
      throw makeTransportError('CLOSED', 'That room has already closed.');
    }

    let playersSnap;
    try {
      playersSnap = await get(ref(this._db, `medhaj/rooms/${code}/players`));
    } catch (err) {
      throw mapDbError(err);
    }

    const existingPlayers = playersSnap.exists() ? playersSnap.val() || {} : {};
    const alreadyInRoom = Object.prototype.hasOwnProperty.call(existingPlayers, this.uid);
    const otherCount = Object.keys(existingPlayers).filter((u) => u !== this.uid).length;
    if (otherCount >= MAX_ROOM_PLAYERS) {
      throw makeTransportError('FULL', `Room "${code}" is full (max ${MAX_ROOM_PLAYERS} players).`);
    }

    // Reserve seat atomically with a transaction on seats counter (FIXES_R1 §A.4).
    let seatReserved = false;
    if (!alreadyInRoom) {
      const seatsRef = ref(this._db, `medhaj/rooms/${code}/seats`);
      let txRes;
      try {
        txRes = await runTransaction(seatsRef, (cur) => {
          const n = typeof cur === 'number' && Number.isFinite(cur) ? cur : otherCount;
          if (n >= MAX_ROOM_PLAYERS) return; // abort: room full
          return n + 1;
        });
      } catch (err) {
        throw mapDbError(err);
      }
      if (!txRes || !txRes.committed) {
        throw makeTransportError('FULL', `Room "${code}" is full (max ${MAX_ROOM_PLAYERS} players).`);
      }
      seatReserved = true;
    }

    this.code = code;
    this.isHost = meta.hostUid === this.uid;
    this._superseded = false;
    this._connected = true;
    this._sawConnectedOnce = false;
    this._joinedAt = Date.now();
    this._lastPhase = meta.phase || 'lobby';
    this._seatReserved = seatReserved || alreadyInRoom;

    try {
      await this._armDisconnects();
    } catch (err) {
      if (isPermissionDenied(err)) throw mapDbError(err);
    }
    this._startConnectionWatch();

    return meta;
  }

  async syncSeats(count) {
    if (!this.code || !this.isHost || !this._db || !this._sdk) return;
    const clamped = Math.max(0, Math.min(MAX_ROOM_PLAYERS, Math.round(Number(count) || 0)));
    const { set } = this._sdk.db;
    try {
      await set(this._ref('seats'), clamped);
    } catch (_) {}
  }

  async setPlayer(info = {}) {
    if (!this.code || !this.uid) return;
    const { set } = this._sdk.db;
    const playerRef = this._ref(`players/${this.uid}`);

    const marshal = info.marshal === 'coltin' ? 'coltin' : 'isaac';
    const payload = sanitizeForRtdb({
      name: String(info.name || this._lastPlayerPayload?.name || 'Player').trim().slice(0, 20) || 'Player',
      marshal: info.marshal ? marshal : (this._lastPlayerPayload?.marshal || 'isaac'),
      connId: this._connId,
      joinedAt: info.joinedAt ?? this._joinedAt ?? Date.now(),
    });
    this._joinedAt = payload.joinedAt;
    this._lastPlayerPayload = payload;

    try {
      await set(playerRef, payload);
    } catch (err) {
      const mapped = mapDbError(err);
      this._emitError(mapped);
      throw mapped;
    }
  }

  onPlayers(cb) {
    if (!this.code) return () => {};
    const { onValue } = this._sdk.db;
    const unsub = onValue(
      this._ref('players'),
      (snap) => {
        cb(snap.val() || {});
      },
      (err) => {
        this._emitError(mapDbError(err));
      }
    );
    return this._trackUnsub(unsub);
  }

  async setMeta(patch = {}) {
    if (!this.code) return;
    if (patch.phase && patch.phase !== 'closed') {
      this._lastPhase = patch.phase;
    }
    const { update } = this._sdk.db;
    const clean = sanitizeForRtdb(patch);
    try {
      await update(this._ref('meta'), clean);
    } catch (err) {
      const mapped = mapDbError(err);
      this._emitError(mapped);
      throw mapped;
    }
  }

  onMeta(cb) {
    if (!this.code) return () => {};
    const { onValue } = this._sdk.db;
    const unsub = onValue(
      this._ref('meta'),
      (snap) => {
        cb(snap.val());
      },
      (err) => {
        this._emitError(mapDbError(err));
      }
    );
    return this._trackUnsub(unsub);
  }

  // Coalescing back-pressure snapshot writer: at most 1 write in flight (FIXES_R1 §A.9).
  sendSnapshot(obj) {
    if (!this.code) return Promise.resolve();
    const clean = sanitizeForRtdb(obj);
    if (this._snapInFlight) {
      this._pendingSnap = clean;
      return new Promise((resolve) => this._snapWaiters.push(resolve));
    }
    return this._flushSnapshot(clean);
  }

  async _flushSnapshot(payload) {
    this._snapInFlight = true;
    let cur = payload;
    try {
      const { set } = this._sdk.db;
      while (cur && this.code) {
        this._pendingSnap = null;
        try {
          await set(this._ref('snap'), cur);
        } catch (err) {
          if (this.code) this._emitError(mapDbError(err));
        }
        cur = this._pendingSnap;
      }
    } finally {
      this._snapInFlight = false;
      this._pendingSnap = null;
      const waiters = this._snapWaiters;
      this._snapWaiters = [];
      for (const resolve of waiters) resolve();
    }
  }

  onSnapshot(cb) {
    if (!this.code) return () => {};
    const { onValue } = this._sdk.db;
    const unsub = onValue(
      this._ref('snap'),
      (snap) => {
        const val = snap.val();
        if (val !== null && val !== undefined) cb(val);
      },
      (err) => {
        this._emitError(mapDbError(err));
      }
    );
    return this._trackUnsub(unsub);
  }

  // Coalescing back-pressure avatar writer: at most 1 write in flight (FIXES_R1 §A.9).
  sendAvatar(obj) {
    if (!this.code || !this.uid) return Promise.resolve();
    const clean = sanitizeForRtdb(obj);
    if (this._avInFlight) {
      this._pendingAv = clean;
      return new Promise((resolve) => this._avWaiters.push(resolve));
    }
    return this._flushAvatar(clean);
  }

  async _flushAvatar(payload) {
    this._avInFlight = true;
    let cur = payload;
    try {
      const { set } = this._sdk.db;
      while (cur && this.code && this.uid) {
        this._pendingAv = null;
        try {
          await set(this._ref(`av/${this.uid}`), cur);
        } catch (err) {
          if (this.code) this._emitError(mapDbError(err));
        }
        cur = this._pendingAv;
      }
    } finally {
      this._avInFlight = false;
      this._pendingAv = null;
      const waiters = this._avWaiters;
      this._avWaiters = [];
      for (const resolve of waiters) resolve();
    }
  }

  // Subscribe per uid with onChildAdded + onChildChanged (fixes avatar replay bug, FIXES_R1 §A.5).
  onAvatars(cb) {
    if (!this.code) return () => {};
    const { onChildAdded, onChildChanged } = this._sdk.db;
    const avRef = this._ref('av');
    const handle = (snap) => {
      const uid = snap.key;
      const val = snap.val();
      if (uid && val && typeof val === 'object') {
        cb({ [uid]: val });
      }
    };
    const onErr = (err) => this._emitError(mapDbError(err));
    const uAdd = onChildAdded(avRef, handle, onErr);
    const uChg = onChildChanged(avRef, handle, onErr);
    return this._trackUnsub(() => {
      try { uAdd(); } catch (_) {}
      try { uChg(); } catch (_) {}
    });
  }

  // Actions live under act/{uid}/{pushId} (FIXES_R1 §A.7).
  sendAction(obj) {
    if (!this.code || !this.uid) return Promise.resolve();
    const { push } = this._sdk.db;
    const entry = sanitizeForRtdb({
      payload: obj,
      t: Date.now(),
    });
    return push(this._ref(`act/${this.uid}`), entry).catch((err) => {
      if (this.code) this._emitError(mapDbError(err));
    });
  }

  onAction(cb) {
    if (!this.code) return () => {};
    const { onChildAdded, onChildRemoved, remove } = this._sdk.db;
    const actRoot = this._ref('act');
    const bucketUnsubs = new Map(); // uid -> unsub fn
    const seenKeys = new Set();
    const onErr = (err) => this._emitError(mapDbError(err));

    const attachBucket = (fromUid, bucketRef) => {
      if (!fromUid || bucketUnsubs.has(fromUid)) return;
      const uBucket = onChildAdded(
        bucketRef,
        (actSnap) => {
          const compositeKey = `${fromUid}/${actSnap.key}`;
          if (seenKeys.has(compositeKey)) return;
          seenKeys.add(compositeKey);
          if (seenKeys.size > 512) {
            const first = seenKeys.values().next().value;
            seenKeys.delete(first);
          }
          const val = actSnap.val();
          remove(actSnap.ref).catch(() => {});
          if (val && typeof val === 'object') {
            const payload = val.payload !== undefined ? val.payload : val;
            cb(fromUid, payload);
          }
        },
        onErr
      );
      bucketUnsubs.set(fromUid, uBucket);
    };

    const uRootAdd = onChildAdded(
      actRoot,
      (userSnap) => {
        attachBucket(userSnap.key, userSnap.ref);
      },
      onErr
    );

    const uRootRem = onChildRemoved(
      actRoot,
      (userSnap) => {
        const uid = userSnap.key;
        const u = bucketUnsubs.get(uid);
        if (u) {
          bucketUnsubs.delete(uid);
          try { u(); } catch (_) {}
        }
      },
      onErr
    );

    return this._trackUnsub(() => {
      try { uRootAdd(); } catch (_) {}
      try { uRootRem(); } catch (_) {}
      for (const u of bucketUnsubs.values()) {
        try { u(); } catch (_) {}
      }
      bucketUnsubs.clear();
    });
  }

  async leave() {
    const code = this.code;
    const uid = this.uid;
    const wasHost = this.isHost;
    const hadSeat = this._seatReserved && !this._superseded;

    // Clear local state first so outgoing callbacks/writes stop immediately.
    this.code = null;
    this.isHost = false;
    this._joinedAt = null;
    this._lastPlayerPayload = null;
    this._seatReserved = false;
    this._pendingSnap = null;
    this._pendingAv = null;

    const unsubs = this._unsubs;
    this._unsubs = [];
    for (const fn of unsubs) {
      try {
        if (typeof fn === 'function') fn();
      } catch (_) {}
    }

    const disconnects = this._disconnects;
    this._disconnects = [];

    if (!code || !this._db || !this._sdk || this._superseded) return;

    const { ref, remove, update, runTransaction } = this._sdk.db;
    const ops = [];

    for (const od of disconnects) {
      ops.push(Promise.resolve(od.cancel?.()).catch(() => {}));
    }

    if (uid) {
      ops.push(remove(ref(this._db, `medhaj/rooms/${code}/players/${uid}`)).catch(() => {}));
      ops.push(remove(ref(this._db, `medhaj/rooms/${code}/av/${uid}`)).catch(() => {}));
    }

    if (hadSeat) {
      ops.push(
        runTransaction(ref(this._db, `medhaj/rooms/${code}/seats`), (cur) => {
          const n = typeof cur === 'number' && Number.isFinite(cur) ? cur : 1;
          return Math.max(0, n - 1);
        }).catch(() => {})
      );
    }

    if (wasHost) {
      ops.push(
        update(ref(this._db, `medhaj/rooms/${code}/meta`), {
          phase: 'closed',
          closedReason: 'host_left',
        }).catch(() => {})
      );
    }

    await Promise.allSettled(ops);
  }
}

export default FirebaseTransport;
