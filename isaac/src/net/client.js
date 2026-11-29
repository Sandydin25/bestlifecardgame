// MEDHAJ — Multiplayer client: owner-only avatar simulation, 12 Hz avatar publisher,
// discrete action sender with local FX/audio prediction & echo dedupe, 120 ms buffered
// delta-snapshot interpolation, stale-host detection (>1.5 s), and Berserker/stun sync.

import CONFIG from '../config.js';
import { createWorld, createBall, createFlag, angleDiff } from '../sim/world.js';
import * as golf from '../sim/golf.js';
import * as medhaj from '../sim/medhaj.js';
import * as marshal from '../sim/marshal.js';
import {
  MEDHAJ_POSES,
  MARSHAL_POSES,
  BALL_STATES,
  dqPos,
  dqYaw,
  dqParam,
  round2,
} from './transport.js';

const AVATAR_INTERVAL = 1 / 12; // 12 Hz
const INTERP_DELAY = 0.12;      // ~120 ms interpolation buffer
const MAX_BUFFER_SLOTS = 14;
const TELEPORT_SNAP_DIST2 = 14 * 14;
const BALL_SNAP_DIST2 = 24 * 24;
const HOST_STALL_MS = 1500;     // FIXES_R1 §A.3: "Waiting for host…" after >1.5 s without snapshot
const MAX_PREDICTED_AIDS = 64;

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function quantPosFloat(v) {
  return Number.isFinite(v) ? Math.round(v * 20) / 20 : 0;
}

function quantYawFloat(v) {
  return Number.isFinite(v) ? Math.round(v * 50) / 50 : 0;
}

function createSnapSlot() {
  return {
    t: 0,
    seq: 0,
    medhajs: new Map(), // id -> { x, z, y, yaw, poseIdx, poseParam, bits }
    balls: new Map(),   // id -> { stateIdx, x, y, z, trail }
    carts: new Map(),   // id -> { x, z, yaw, speed, driverId }
    mr: { x: 0, z: 0, yaw: 0, pitch: 0, poseIdx: 0, poseParam: 0, inCartId: 0 },
    _mRecs: [],
    _bRecs: [],
    _cRecs: [],
  };
}

export class NetClient {
  constructor({ transport, session = null, round, myUid, localHost = null, playerNames = null } = {}) {
    if (!transport) throw new Error('NetClient requires a transport');
    if (!round) throw new Error('NetClient requires round metadata');

    this.transport = transport;
    this.session = session;
    this.round = round;
    this.myUid = myUid ?? transport.uid ?? null;
    this._localHost = localHost || null;

    this._playerNames = new Map();
    if (playerNames) {
      for (const [uid, name] of Object.entries(playerNames)) {
        if (name) this._playerNames.set(uid, name);
      }
    }

    const medhajUids = Array.isArray(round.medhajUids) ? round.medhajUids : [];
    const roundSeconds =
      round.settings?.roundSeconds ??
      (round.settings?.roundMinutes ? round.settings.roundMinutes * 60 : CONFIG.round.seconds);
    const parPerReal = round.settings?.parPerReal ?? CONFIG.round.parPerRealDefault ?? 3;

    this.world = createWorld({
      seed: round.seed,
      reals: medhajUids.length,
      roundSeconds,
      parPerReal,
      settings: round.settings || null,
      net: {
        myUid: this.myUid,
        marshalUid: round.marshalUid,
        medhajUids,
        parPerReal,
        authoritative: false,
      },
    });
    golf.initBalls(this.world);

    this.role = this.world.humanRole; // 'marshal' | 'medhaj' | 'spectate'

    // Fast entity lookup maps
    this._medhajById = new Map();
    this._knownMedhajs = new Map();
    for (const m of this.world.medhajs) {
      this._medhajById.set(m.id, m);
      this._knownMedhajs.set(m.id, {
        x: m.x, z: m.z, y: m.y || 0, yaw: m.yaw || 0,
        poseIdx: 0, poseParam: 0, bits: 0,
      });
    }
    this._ballById = new Map();
    this._knownBalls = new Map();
    for (const b of this.world.balls) {
      this._ballById.set(b.id, b);
      this._knownBalls.set(b.id, {
        stateIdx: 0, x: b.x, y: b.y || 0, z: b.z, trail: 0,
      });
    }
    this._cartById = new Map();
    this._knownCarts = new Map();
    for (const c of this.world.carts) {
      this._cartById.set(c.id, c);
      this._knownCarts.set(c.id, {
        x: c.x, z: c.z, yaw: c.yaw || 0, speed: 0, driverId: 0,
      });
    }
    this._flagById = new Map();

    // Hook owner-only sim actions -> network actions
    this.world.netHooks = {
      onAction: (act) => this.sendAction(act),
      onShot: (proj) => this._onLocalShot(proj),
    };

    // Remember swing-start position if a swing action omits x/z
    this._swingStartPos = null;
    this.world.events.on('swingStart', ({ entity }) => {
      if (entity && entity === this.world.human) {
        this._swingStartPos = { x: entity.x, z: entity.z };
      }
    });

    if (this._localHost && typeof this._localHost.attachLocalClient === 'function') {
      this._localHost.attachLocalClient(this);
    }

    // Sequence tracking, action prediction & reconciliation state
    this._running = false;
    this._unsubs = [];
    this._actSeq = 0;
    this._avSeq = 0;
    this._aidPrefix = String(this.myUid || 'cli').slice(-6);
    this._predictedAids = new Set();
    this._lastSnapSeq = 0;
    this._lastEvSeq = 0;
    this._endedEmitted = false;
    this._ownerTaggedHandled = false;

    // Stale-host detection (FIXES_R1 §A.3)
    this._lastSnapRecvMs = performance.now();
    this._hostStalled = false;

    // Shot prediction / reconciliation (Marshal)
    this._localShotsFired = 0;
    this._lastLocalShotAt = 0;

    // Interpolation buffer & slot pool
    this._buffer = [];
    this._freeSlots = [];
    this._hasSnap = false;
    this._interpT = 0;

    // Reusable avatar packet & timers
    this._avAccum = 0;
    this._lastAvSendMs = 0;
    this._bgTimer = null;
    this._avCart = { id: 0, x: 0, z: 0, yaw: 0, speed: 0 };
    this._avPkt = {
      rn: round.n ?? 1,
      seq: 0,
      id: this.world.human ? this.world.human.id : 0,
      x: 0,
      z: 0,
      y: 0,
      yaw: 0,
      pitch: 0,
      pose: 'idle',
      po: 0,
      mounted: false,
      cart: null,
      itch: 100,
      stamina: 100,
    };
    this._seenBallIds = new Set();
    this._seenFlagIds = new Set();
  }

  get hostStalled() {
    return this._hostStalled;
  }

  get snapshotAgeMs() {
    return Math.max(0, Math.round(performance.now() - this._lastSnapRecvMs));
  }

  getPlayerName(uid) {
    if (!uid) return 'Player';
    const fromSess = this.session?.getPlayerName?.(uid);
    if (fromSess && fromSess !== 'Player') {
      this._playerNames.set(uid, fromSess);
      return fromSess;
    }
    return this._playerNames.get(uid) || 'Player';
  }

  _checkHostStall(nowMs = performance.now()) {
    const stalled = Boolean(
      this._running &&
      !this._localHost &&
      this.world.phase !== 'ended' &&
      (nowMs - this._lastSnapRecvMs) > HOST_STALL_MS
    );
    if (stalled !== this._hostStalled) {
      this._hostStalled = stalled;
      this.world.events.emit('hostStalled', {
        stalled,
        ageMs: Math.max(0, Math.round(nowMs - this._lastSnapRecvMs)),
      });
    }
  }

  start() {
    if (this._running) return;
    this._running = true;
    const now = performance.now();
    this._lastAvSendMs = now;
    this._lastSnapRecvMs = now;
    this._hostStalled = false;

    this._unsubs.push(
      this.transport.onSnapshot((snap) => {
        this.receiveSnapshot(snap);
      })
    );

    if (this.session && typeof this.session.on === 'function') {
      this._unsubs.push(
        this.session.on('players', (players) => {
          if (!players) return;
          for (const [uid, info] of Object.entries(players)) {
            if (info?.name) this._playerNames.set(uid, info.name);
          }
        })
      );
    }

    // Send initial avatar position immediately
    this.publishAvatar();

    // Backup timer keeps 12 Hz avatar publishing + host-stall check running even if RAF pauses
    this._bgTimer = setInterval(() => {
      if (!this._running || this.world.phase === 'ended') return;
      const tNow = performance.now();
      this._checkHostStall(tNow);
      if (tNow - this._lastAvSendMs >= AVATAR_INTERVAL * 1000) {
        this.publishAvatar();
      }
    }, 80);
  }

  stop() {
    this._running = false;
    if (this._hostStalled) {
      this._hostStalled = false;
      this.world.events.emit('hostStalled', { stalled: false, ageMs: 0 });
    }
    if (this._bgTimer !== null) {
      clearInterval(this._bgTimer);
      this._bgTimer = null;
    }
    const list = this._unsubs;
    this._unsubs = [];
    for (const fn of list) {
      try { if (typeof fn === 'function') fn(); } catch (_) {}
    }
    if (this._localHost && typeof this._localHost.attachLocalClient === 'function') {
      this._localHost.attachLocalClient(null);
    }
    this._localHost = null;
    this.world.netHooks = null;
  }

  _rememberPredictedAid(aid) {
    this._predictedAids.add(aid);
    if (this._predictedAids.size > MAX_PREDICTED_AIDS) {
      const oldest = this._predictedAids.values().next().value;
      this._predictedAids.delete(oldest);
    }
  }

  // FIXES_R1 §A.11: local prediction of my own fart/FORE/horn/flag/thwack FX + audio.
  _predictLocalAction(msg) {
    const w = this.world;
    if (!w || w.phase !== 'play') return;
    const h = w.human;
    const aid = msg.aid;

    switch (msg.a) {
      case 'fart': {
        this._rememberPredictedAid(aid);
        const fx = Number.isFinite(msg.x) ? msg.x : (h?.x ?? 0);
        const fz = Number.isFinite(msg.z) ? msg.z : (h?.z ?? 0);
        w.events.emit('fart', { entity: h || { y: 0 }, uid: this.myUid, x: fx, z: fz, predicted: true });
        w.events.emit('noise', { kind: 'fart', x: fx, z: fz, predicted: true });
        break;
      }

      case 'fore': {
        this._rememberPredictedAid(aid);
        const fx = Number.isFinite(msg.x) ? msg.x : (h?.x ?? 0);
        const fz = Number.isFinite(msg.z) ? msg.z : (h?.z ?? 0);
        w.events.emit('fore', { entity: h || null, x: fx, z: fz, predicted: true });
        break;
      }

      case 'horn': {
        this._rememberPredictedAid(aid);
        const hx = Number.isFinite(msg.x) ? msg.x : (w.marshal?.x ?? 0);
        const hz = Number.isFinite(msg.z) ? msg.z : (w.marshal?.z ?? 0);
        const radius = CONFIG.marshal.horn.radius;
        w.horn = {
          x: hx,
          z: hz,
          at: w.time,
          until: w.time + CONFIG.marshal.horn.freeze,
          radius,
        };
        w.events.emit('horn', { x: hx, z: hz, radius, predicted: true });
        w.events.emit('noise', { kind: 'horn', x: hx, z: hz, predicted: true });
        break;
      }

      case 'flag': {
        this._rememberPredictedAid(aid);
        const fx = Number.isFinite(msg.x) ? msg.x : (w.marshal?.x ?? 0);
        const fz = Number.isFinite(msg.z) ? msg.z : (w.marshal?.z ?? 0);
        w.events.emit('flagPlaced', { flag: { id: -1, x: fx, z: fz }, predicted: true });
        break;
      }

      case 'swing': {
        if (w.clock <= 0) return;
        this._rememberPredictedAid(aid);
        const ball = msg.ballId != null ? this._ballById.get(msg.ballId) : null;
        const bx = ball ? ball.x : (Number.isFinite(msg.x) ? msg.x : (h?.x ?? 0));
        const bz = ball ? ball.z : (Number.isFinite(msg.z) ? msg.z : (h?.z ?? 0));
        w.events.emit('ballHit', {
          ball,
          entity: h || null,
          x: bx,
          z: bz,
          power: msg.power01 ?? 0.5,
          real: true,
          aimed: true,
          predicted: true,
        });
        w.events.emit('noise', { kind: 'thwack', x: bx, z: bz, predicted: true });
        break;
      }

      default:
        break;
    }
  }

  sendAction(act) {
    if (!this._running || !act || typeof act !== 'object') return;
    this._actSeq += 1;
    const aid = act.aid || `${this._aidPrefix}:${this._actSeq}`;
    const msg = {
      ...act,
      rn: this.round.n ?? 1,
      seq: this._actSeq,
      aid,
    };

    // Ensure swing carries swing-start {x, z} (FIXES_R1 §A.6)
    if (msg.a === 'swing') {
      if (!Number.isFinite(msg.x)) {
        msg.x = round2(this._swingStartPos?.x ?? this.world.human?.x ?? 0);
      } else {
        msg.x = round2(msg.x);
      }
      if (!Number.isFinite(msg.z)) {
        msg.z = round2(this._swingStartPos?.z ?? this.world.human?.z ?? 0);
      } else {
        msg.z = round2(msg.z);
      }
    }

    // Play immediate local FX + audio before host echo arrives (FIXES_R1 §A.11)
    this._predictLocalAction(msg);

    if (this._localHost) {
      this._localHost.receiveAction(this.myUid, msg);
    } else {
      this.transport.sendAction(msg);
    }
  }

  _onLocalShot(proj) {
    this._localShotsFired += 1;
    this._lastLocalShotAt = performance.now();
    this.sendAction({
      a: 'shot',
      shotId: proj.shotId,
      x: round2(proj.x),
      y: round2(proj.y),
      z: round2(proj.z),
      vx: round2(proj.vx),
      vy: round2(proj.vy),
      vz: round2(proj.vz),
    });
  }

  /**
   * Step ONLY the local player's entity (plus visual-only projectiles for non-Marshals).
   * Called at fixed 60 Hz from Game._loop.
   */
  stepOwner(dt, controls) {
    if (!this._running || this.world.phase === 'ended' || dt <= 0) return;

    const w = this.world;
    w.time += dt;
    w.phaseTime += dt;
    if (w.phase === 'play') {
      w.clock = Math.max(0, w.clock - dt);
    }

    if (w.humanRole === 'medhaj') {
      medhaj.update(w, dt, controls?.medhaj || null);
      marshal.update(w, dt, null); // remote marshal -> steps visual projectiles only
    } else if (w.humanRole === 'marshal') {
      marshal.update(w, dt, controls?.marshal || null);
    } else {
      marshal.update(w, dt, null); // spectate -> visual projectiles only
    }

    this._checkHostStall(performance.now());

    this._avAccum += dt;
    if (this._avAccum >= AVATAR_INTERVAL) {
      this._avAccum = this._avAccum % AVATAR_INTERVAL;
      this.publishAvatar();
    }
  }

  publishAvatar() {
    if (!this._running || !this.myUid) return;
    const h = this.world.human;
    if (!h) return;
    if (h.type === 'medhaj' && h.tagged) return;

    this._lastAvSendMs = performance.now();
    this._avSeq += 1;

    const pkt = this._avPkt;
    pkt.rn = this.round.n ?? 1;
    pkt.seq = this._avSeq;
    pkt.id = h.id;
    pkt.x = quantPosFloat(h.x);
    pkt.z = quantPosFloat(h.z);
    pkt.y = quantPosFloat(h.y || 0);
    pkt.yaw = quantYawFloat(h.yaw);
    pkt.pose = h.pose || 'idle';

    if (h.type === 'marshal') {
      pkt.pitch = quantYawFloat(h.pitch || 0);
      pkt.mounted = false;
      pkt.po = (h.pose === 'walk' || h.pose === 'run') ? round2(h.poseOpts?.speed ?? h.speed ?? 0) : 0;
      if (h.inCart) {
        const ac = this._avCart;
        ac.id = h.inCart.id;
        ac.x = quantPosFloat(h.inCart.x);
        ac.z = quantPosFloat(h.inCart.z);
        ac.yaw = quantYawFloat(h.inCart.yaw);
        ac.speed = round2(h.inCart.speed || 0);
        pkt.cart = ac;
      } else {
        pkt.cart = null;
      }
      pkt.itch = undefined;
      pkt.stamina = undefined;
    } else {
      pkt.pitch = undefined;
      pkt.mounted = Boolean(h.mounted);
      pkt.cart = null;
      if (h.pose === 'walk' || h.pose === 'ride' || h.pose === 'berserk') {
        pkt.po = round2(h.poseOpts?.speed ?? h.speed ?? 0);
      } else if (h.pose === 'swing') {
        pkt.po = round2(h.poseOpts?.charge ?? 0);
      } else if (h.pose === 'stare') {
        pkt.po = quantYawFloat(h.poseOpts?.lookYaw ?? 0);
      } else {
        pkt.po = 0;
      }
      pkt.itch = round2(h.itch ?? 100);
      pkt.stamina = round2(h.stamina ?? 100);
    }

    const out = h.type === 'marshal'
      ? {
          rn: pkt.rn, seq: pkt.seq, id: pkt.id, x: pkt.x, z: pkt.z, y: pkt.y, yaw: pkt.yaw, pitch: pkt.pitch,
          pose: pkt.pose, po: pkt.po, mounted: false,
          cart: pkt.cart ? { id: pkt.cart.id, x: pkt.cart.x, z: pkt.cart.z, yaw: pkt.cart.yaw, speed: pkt.cart.speed } : null,
        }
      : {
          rn: pkt.rn, seq: pkt.seq, id: pkt.id, x: pkt.x, z: pkt.z, y: pkt.y, yaw: pkt.yaw,
          pose: pkt.pose, po: pkt.po, mounted: pkt.mounted, cart: null,
          itch: pkt.itch, stamina: pkt.stamina,
        };

    if (this._localHost) {
      this._localHost.receiveAvatar(this.myUid, out);
    } else {
      this.transport.sendAvatar(out);
    }
  }

  _allocSlot() {
    return this._freeSlots.length > 0 ? this._freeSlots.pop() : createSnapSlot();
  }

  _releaseSlot(slot) {
    slot.medhajs.clear();
    slot.balls.clear();
    slot.carts.clear();
    if (this._freeSlots.length < MAX_BUFFER_SLOTS + 2) {
      this._freeSlots.push(slot);
    }
  }

  receiveSnapshot(snap) {
    if (!this._running || !snap || typeof snap !== 'object') return;
    if (snap.rn != null && snap.rn !== (this.round.n ?? 1)) return;
    const seq = Number(snap.seq) || 0;
    if (seq <= this._lastSnapSeq) return;
    this._lastSnapSeq = seq;

    const nowMs = performance.now();
    this._lastSnapRecvMs = nowMs;
    if (this._hostStalled) {
      this._hostStalled = false;
      this.world.events.emit('hostStalled', { stalled: false, ageMs: 0 });
    }

    const w = this.world;
    const quantized = snap.v === 2;
    const isKeyframe = Boolean(snap.kf || !quantized);
    const decPos = quantized ? dqPos : (v) => v || 0;
    const decYaw = quantized ? dqYaw : (v) => v || 0;
    const decParam = quantized ? dqParam : (v) => v || 0;

    // 1. Apply delta/keyframe updates into persistent known-entity maps, then copy into pooled slot.
    const removed = snap.removed || [];
    for (let i = 0; i < removed.length; i++) {
      this._knownMedhajs.delete(removed[i]);
    }

    const mList = snap.m || [];
    for (let i = 0; i < mList.length; i++) {
      const tup = mList[i];
      if (!tup) continue;
      const id = tup[0];
      let known = this._knownMedhajs.get(id);
      if (!known) {
        known = { x: 0, z: 0, y: 0, yaw: 0, poseIdx: 0, poseParam: 0, bits: 0 };
        this._knownMedhajs.set(id, known);
      }
      known.x = decPos(tup[1] || 0);
      known.z = decPos(tup[2] || 0);
      known.yaw = decYaw(tup[3] || 0);
      known.poseIdx = tup[4] || 0;
      known.poseParam = decParam(tup[5] || 0);
      known.bits = tup[6] || 0;
      known.y = decPos(tup[7] || 0);
    }

    const slot = this._allocSlot();
    slot.seq = seq;
    slot.t = Number(snap.t) || 0;

    let mi = 0;
    for (const [id, src] of this._knownMedhajs) {
      let rec = slot._mRecs[mi];
      if (!rec) {
        rec = { x: 0, z: 0, y: 0, yaw: 0, poseIdx: 0, poseParam: 0, bits: 0 };
        slot._mRecs[mi] = rec;
      }
      rec.x = src.x;
      rec.z = src.z;
      rec.y = src.y;
      rec.yaw = src.yaw;
      rec.poseIdx = src.poseIdx;
      rec.poseParam = src.poseParam;
      rec.bits = src.bits;
      slot.medhajs.set(id, rec);
      mi++;
    }

    // Balls: apply updates + removals (full reconcile on keyframe, incremental on delta)
    const bList = snap.b || [];
    const seenBalls = this._seenBallIds;
    if (isKeyframe) seenBalls.clear();

    for (let i = 0; i < bList.length; i++) {
      const tup = bList[i];
      if (!tup) continue;
      const id = tup[0];
      if (isKeyframe) seenBalls.add(id);
      let known = this._knownBalls.get(id);
      if (!known) {
        known = { stateIdx: 0, x: 0, y: 0, z: 0, trail: 0 };
        this._knownBalls.set(id, known);
      }
      known.stateIdx = tup[1] || 0;
      known.x = decPos(tup[2] || 0);
      known.y = decPos(tup[3] || 0);
      known.z = decPos(tup[4] || 0);
      known.trail = tup[5] || 0;

      let ball = this._ballById.get(id);
      if (!ball) {
        ball = createBall(w, { x: known.x, z: known.z });
        ball.id = id;
        ball.y = known.y;
        ball.state = BALL_STATES[known.stateIdx] || 'lie';
        ball.trailVisible = Boolean(known.trail);
        w.balls.push(ball);
        this._ballById.set(id, ball);
      }
    }

    if (isKeyframe) {
      for (let i = w.balls.length - 1; i >= 0; i--) {
        const b = w.balls[i];
        if (!seenBalls.has(b.id)) {
          w.balls.splice(i, 1);
          this._ballById.delete(b.id);
          this._knownBalls.delete(b.id);
        }
      }
    } else if (Array.isArray(snap.bd) && snap.bd.length > 0) {
      for (let i = 0; i < snap.bd.length; i++) {
        const delId = snap.bd[i];
        this._knownBalls.delete(delId);
        const b = this._ballById.get(delId);
        if (b) {
          this._ballById.delete(delId);
          const idx = w.balls.indexOf(b);
          if (idx !== -1) w.balls.splice(idx, 1);
        }
      }
    }

    let bi = 0;
    for (const [id, src] of this._knownBalls) {
      let rec = slot._bRecs[bi];
      if (!rec) {
        rec = { stateIdx: 0, x: 0, y: 0, z: 0, trail: 0 };
        slot._bRecs[bi] = rec;
      }
      rec.stateIdx = src.stateIdx;
      rec.x = src.x;
      rec.y = src.y;
      rec.z = src.z;
      rec.trail = src.trail;
      slot.balls.set(id, rec);
      bi++;
    }

    // Carts
    const cList = snap.carts || [];
    for (let i = 0; i < cList.length; i++) {
      const tup = cList[i];
      if (!tup) continue;
      const id = tup[0];
      let known = this._knownCarts.get(id);
      if (!known) {
        known = { x: 0, z: 0, yaw: 0, speed: 0, driverId: 0 };
        this._knownCarts.set(id, known);
      }
      known.x = decPos(tup[1] || 0);
      known.z = decPos(tup[2] || 0);
      known.yaw = decYaw(tup[3] || 0);
      known.speed = decParam(tup[4] || 0);
      known.driverId = tup[5] || 0;
    }

    let ci = 0;
    for (const [id, src] of this._knownCarts) {
      let rec = slot._cRecs[ci];
      if (!rec) {
        rec = { x: 0, z: 0, yaw: 0, speed: 0, driverId: 0 };
        slot._cRecs[ci] = rec;
      }
      rec.x = src.x;
      rec.z = src.z;
      rec.yaw = src.yaw;
      rec.speed = src.speed;
      rec.driverId = src.driverId;
      slot.carts.set(id, rec);
      ci++;
    }

    if (snap.mr && snap.mr.length >= 7) {
      slot.mr.x = decPos(snap.mr[0] || 0);
      slot.mr.z = decPos(snap.mr[1] || 0);
      slot.mr.yaw = decYaw(snap.mr[2] || 0);
      slot.mr.pitch = decYaw(snap.mr[3] || 0);
      slot.mr.poseIdx = snap.mr[4] || 0;
      slot.mr.poseParam = decParam(snap.mr[5] || 0);
      slot.mr.inCartId = snap.mr[6] || 0;
    }

    // Push into sorted snapshot buffer
    this._buffer.push(slot);
    if (this._buffer.length > MAX_BUFFER_SLOTS) {
      this._releaseSlot(this._buffer.shift());
    }
    if (!this._hasSnap) {
      this._hasSnap = true;
      this._interpT = slot.t;
    }

    // 2. Sync authoritative world scalars
    if (Math.abs(slot.t - w.time) > 0.35 || this._buffer.length === 1) {
      w.time = slot.t;
    } else {
      w.time += (slot.t - w.time) * 0.35;
    }
    if (snap.pt != null) w.phaseTime = snap.pt;
    if (snap.phase && w.phase !== 'ended') w.phase = snap.phase;
    if (snap.clock != null) w.clock = snap.clock;
    if (snap.score != null) w.team.score = snap.score;
    if (snap.par != null) w.team.par = snap.par;
    w.goldenPin = snap.golden ?? null;
    w.activeBerserkerId = snap.ab ?? null;
    w.berserkUsedCount = snap.bu ?? 0;

    if (snap.horn) {
      w.horn = {
        x: snap.horn.x,
        z: snap.horn.z,
        at: snap.horn.at,
        until: snap.horn.until,
        radius: snap.horn.radius ?? CONFIG.marshal.horn.radius,
      };
    } else {
      w.horn = null;
    }

    // 3. Reconcile Marshal shots & stunnedUntil (FIXES_R1 §A.14)
    if (w.marshal) {
      if (snap.mar && Number.isFinite(snap.mar.stunnedUntil)) {
        w.marshal.stunnedUntil = snap.mar.stunnedUntil;
      } else {
        w.marshal.stunnedUntil = -1;
      }
      if (snap.shots != null) {
        if (w.humanRole === 'marshal') {
          const hostFired = snap.shotsFired ?? 0;
          const inFlightWindow = performance.now() - this._lastLocalShotAt < 1500;
          if (this._localShotsFired > hostFired && inFlightWindow) {
            w.marshal.shots = Math.max(0, snap.shots - (this._localShotsFired - hostFired));
          } else {
            this._localShotsFired = hostFired;
            w.marshal.shots = snap.shots;
          }
        } else {
          w.marshal.shots = snap.shots;
        }
      }
    }

    // Owner learns own holesScored & Berserker/exhausted safety reconciliation (FIXES_R1 §A.14)
    if (w.human && w.human.type === 'medhaj') {
      if (snap.hs && typeof snap.hs[w.human.id] === 'number') {
        w.human.holesScored = snap.hs[w.human.id];
      }
      const myKnown = this._knownMedhajs.get(w.human.id);
      if (myKnown) {
        const hostBerserk = (myKnown.bits & 16) !== 0;
        const hostExhausted = (myKnown.bits & 32) !== 0;
        if (hostBerserk && !w.human.berserk) {
          w.human.berserk = true;
          w.human.berserkUsed = true;
        } else if (!hostBerserk && w.human.berserk && w.time > (w.human.berserkRoarUntil ?? -1)) {
          w.human.berserk = false;
        }
        if (hostExhausted && !w.human.exhausted) {
          w.human.exhausted = true;
        } else if (!hostExhausted && w.human.exhausted && w.time >= (w.human.exhaustedUntil ?? -1)) {
          w.human.exhausted = false;
        }
      }
    }

    // 4. Sync Spotter Flags directly
    const fList = snap.flags || [];
    const seenFlags = this._seenFlagIds;
    seenFlags.clear();
    for (let i = 0; i < fList.length; i++) {
      const tup = fList[i];
      if (!tup) continue;
      const id = tup[0];
      const fx = decPos(tup[1] || 0);
      const fz = decPos(tup[2] || 0);
      seenFlags.add(id);
      let flag = this._flagById.get(id);
      if (!flag) {
        flag = createFlag(w, { x: fx, z: fz });
        flag.id = id;
        w.flags.push(flag);
        this._flagById.set(id, flag);
      }
      flag.x = fx;
      flag.z = fz;
      flag.pingedUntil = tup[3] ?? -1;
    }
    for (let i = w.flags.length - 1; i >= 0; i--) {
      if (!seenFlags.has(w.flags[i].id)) {
        this._flagById.delete(w.flags[i].id);
        w.flags.splice(i, 1);
      }
    }
    if (w.marshal) {
      w.marshal.flagsLeft = Math.max(0, marshal.getFlagLimit(w) - w.flags.length);
    }

    // 5. Reconcile removed clones & tagged entities
    for (let i = 0; i < removed.length; i++) {
      this._removeMedhajById(removed[i]);
    }

    const tagged = snap.tagged || [];
    for (let i = 0; i < tagged.length; i++) {
      const m = this._medhajById.get(tagged[i]);
      if (m && !m.tagged) {
        this._markMedhajTagged(m);
      }
    }

    // 6. Dedupe & emit host event log into world.events
    const evList = snap.ev || [];
    for (let i = 0; i < evList.length; i++) {
      const entry = evList[i];
      if (!entry) continue;
      const evSeq = entry[0];
      if (evSeq <= this._lastEvSeq) continue;
      this._lastEvSeq = evSeq;
      this._replayEvent(entry[1], entry[2] || {});
    }

    // 7. Fallback if owner was marked tagged via snapshot header without receiving tag event
    if (
      w.human &&
      w.human.type === 'medhaj' &&
      w.human.tagged &&
      !this._ownerTaggedHandled &&
      w.phase !== 'ended'
    ) {
      this._ownerTaggedHandled = true;
      w.events.emit('tag', {
        target: w.human,
        uid: this.myUid,
        name: this.getPlayerName(this.myUid),
        real: true,
        x: w.human.x,
        z: w.human.z,
      });
    }

    // 8. Fallback end-of-round emission if snapshot carries result after ev aged out
    if (snap.result && !this._endedEmitted) {
      this._endedEmitted = true;
      w.result = snap.result;
      w.phase = 'ended';
      w.events.emit('end', { result: snap.result, stats: snap.stats || null });
    }
  }

  _removeMedhajById(id) {
    const m = this._medhajById.get(id);
    if (!m) return;
    this._medhajById.delete(id);
    this._knownMedhajs.delete(id);
    const idx = this.world.medhajs.indexOf(m);
    if (idx !== -1) this.world.medhajs.splice(idx, 1);
  }

  _markMedhajTagged(m) {
    m.tagged = true;
    m.taggedAt = this.world.time;
    m.berserk = false;
    m.exhausted = false;
    m.vx = 0;
    m.vz = 0;
    m.vy = 0;
    m.y = 0;
    m.speed = 0;
    m.mounted = false;
    m.mountT = 0;
    m.airborne = false;
    m.swing = null;
    m.emote = null;
    m.pose = 'tagged';
    m.poseOpts = {};
  }

  _replayEvent(name, p) {
    const w = this.world;
    const deduped = Boolean(p && p.aid && this._predictedAids.has(p.aid));

    switch (name) {
      case 'phase':
        if (w.phase !== 'ended') w.phase = p.phase;
        w.events.emit('phase', { phase: p.phase });
        break;

      case 'goldenPin':
        w.goldenPin = p.hole;
        w.events.emit('goldenPin', { hole: p.hole });
        break;

      case 'ballHit': {
        if (deduped) break;
        const ball = p.ballId != null ? this._ballById.get(p.ballId) : null;
        const entity = p.entityId != null ? this._medhajById.get(p.entityId) : null;
        w.events.emit('ballHit', {
          ball,
          entity,
          x: p.x,
          z: p.z,
          power: p.power,
          real: p.real,
          aimed: p.aimed,
        });
        break;
      }

      case 'ballLand': {
        const ball = p.ballId != null ? this._ballById.get(p.ballId) : null;
        w.events.emit('ballLand', { ball, surface: p.surface, x: p.x, z: p.z });
        break;
      }

      case 'score': {
        const ball = (p.ballId != null && this._ballById.get(p.ballId)) || { id: p.ballId, x: p.x, z: p.z };
        const entity = p.entityId != null ? this._medhajById.get(p.entityId) : null;
        if (entity && p.points) entity.points = (entity.points || 0) + p.points;
        if (entity && entity === w.human && typeof p.holesScored === 'number') {
          entity.holesScored = p.holesScored;
        }
        w.events.emit('score', {
          points: p.points,
          hole: p.hole,
          ball,
          entity,
          uid: p.uid || null,
          kind: p.kind,
          golden: p.golden,
          capped: p.capped,
          holesScored: p.holesScored ?? 0,
        });
        break;
      }

      case 'ballSunk': {
        const ball = (p.ballId != null && this._ballById.get(p.ballId)) || { id: p.ballId, x: p.x, z: p.z };
        w.events.emit('ballSunk', { ball, hole: p.hole });
        break;
      }

      case 'swingRejected': {
        // FIXES_R1 §A.6: private to the golfer whose swing was rejected.
        const isMe = Boolean(
          (w.human && w.human.type === 'medhaj' && p.entityId === w.human.id) ||
          (this.myUid && p.uid === this.myUid)
        );
        if (isMe) {
          w.events.emit('swingRejected', {
            entityId: p.entityId ?? w.human?.id ?? null,
            ballId: p.ballId ?? null,
            reason: p.reason || 'rejected',
          });
        }
        break;
      }

      case 'fart': {
        if (deduped) break;
        const entity = p.entityId != null ? this._medhajById.get(p.entityId) : null;
        w.events.emit('fart', {
          entity: entity || { y: p.y || 0 },
          uid: p.uid || null,
          x: p.x,
          z: p.z,
        });
        break;
      }

      case 'yips': {
        const entity = p.entityId != null ? this._medhajById.get(p.entityId) : null;
        w.events.emit('yips', { entity, uid: p.uid || null, x: p.x, z: p.z });
        break;
      }

      case 'fore': {
        if (deduped) break;
        const entity = p.entityId != null ? this._medhajById.get(p.entityId) : null;
        w.events.emit('fore', { entity, x: p.x, z: p.z });
        break;
      }

      case 'dismount': {
        const entity = p.entityId != null ? this._medhajById.get(p.entityId) : null;
        if (entity && p.bucked) {
          entity.mounted = false;
          entity.mountT = 0;
          if (!entity.brain) entity.brain = {};
          entity.brain.buckUntil = w.time + 0.6;
        }
        w.events.emit('dismount', { entity, bucked: Boolean(p.bucked) });
        break;
      }

      case 'horn':
        w.horn = {
          x: p.x,
          z: p.z,
          at: p.at ?? w.time,
          until: p.until ?? (w.time + CONFIG.marshal.horn.freeze),
          radius: p.radius ?? CONFIG.marshal.horn.radius,
        };
        if (!deduped) {
          w.events.emit('horn', { x: p.x, z: p.z, radius: p.radius });
        }
        break;

      case 'shot': {
        // Marshal client already spawned its WYSIWYG projectile + recoil locally on trigger.
        if (w.humanRole === 'marshal') break;
        const proj = marshal.spawnVisualProjectile(w, {
          x: p.x,
          y: p.y,
          z: p.z,
          vx: p.vx,
          vy: p.vy,
          vz: p.vz,
          ownerId: p.ownerId,
          shotId: p.shotId ?? null,
        });
        w.events.emit('shot', { projectile: proj });
        break;
      }

      case 'tag': {
        const target = p.targetId != null ? this._medhajById.get(p.targetId) : null;
        if (p.real) {
          if (target) this._markMedhajTagged(target);
          if (target && target === w.human) this._ownerTaggedHandled = true;
          const uid = p.uid || target?.uid || null;
          const name = p.name || this.getPlayerName(uid);
          w.events.emit('tag', {
            target: target || { id: p.targetId, uid, kind: 'real' },
            uid,
            name,
            real: true,
            x: p.x,
            z: p.z,
            disconnected: Boolean(p.disconnected),
          });
        } else {
          if (target) this._removeMedhajById(target.id);
          w.events.emit('tag', {
            target: target || { id: p.targetId, kind: 'clone' },
            real: false,
            x: p.x,
            z: p.z,
          });
        }
        break;
      }

      case 'flagPlaced': {
        if (deduped) break;
        const flag = (p.flagId != null && this._flagById.get(p.flagId)) || { id: p.flagId, x: p.x, z: p.z };
        w.events.emit('flagPlaced', { flag });
        break;
      }

      case 'flagPing': {
        const flag = (p.flagId != null && this._flagById.get(p.flagId)) || { id: p.flagId, x: p.x, z: p.z };
        w.events.emit('flagPing', { flag });
        break;
      }

      case 'cartEnter': {
        const cart = p.cartId != null ? this._cartById.get(p.cartId) : null;
        w.events.emit('cartEnter', { cart });
        break;
      }

      case 'cartExit': {
        const cart = p.cartId != null ? this._cartById.get(p.cartId) : null;
        w.events.emit('cartExit', { cart });
        break;
      }

      case 'reveal': {
        // Only reveal Marshal to the golfer who hit the ball (SPEC_MULTIPLAYER §3).
        if (w.human && w.human.type === 'medhaj' && p.entityId === w.human.id) {
          const h = w.human;
          const hCfg = CONFIG.medhaj.horse;
          const sCfg = CONFIG.medhaj.swing;
          h.itch = 100;
          h.itchWarned = false;
          h.yipsT = 0;
          if (h.brain) h.brain.yipsCooldown = 0;
          h.stamina = Math.min(hCfg.staminaMax, h.stamina + sCfg.staminaRefund);
          const until = w.time + sCfg.revealMarshalSeconds;
          if (w.marshal) {
            w.marshal.revealedUntil = Math.max(w.marshal.revealedUntil, until);
          }
          w.events.emit('reveal', { until });
        }
        break;
      }

      case 'berserkStart': {
        const entity = p.entityId != null ? this._medhajById.get(p.entityId) : null;
        w.events.emit('berserkStart', {
          entity,
          entityId: p.entityId ?? null,
          x: p.x,
          z: p.z,
          roarUntil: p.roarUntil,
          until: p.until,
        });
        break;
      }

      case 'berserkArmor': {
        const entity = p.entityId != null ? this._medhajById.get(p.entityId) : null;
        w.events.emit('berserkArmor', {
          entity,
          entityId: p.entityId ?? null,
          x: p.x,
          z: p.z,
          kx: p.kx,
          kz: p.kz,
          knockDist: p.knockDist,
          staggerUntil: p.staggerUntil,
          berserkUntil: p.berserkUntil,
          armorLeft: p.armorLeft,
        });
        break;
      }

      case 'berserkTackle': {
        const entity = p.entityId != null ? this._medhajById.get(p.entityId) : null;
        if (w.marshal) {
          if (Number.isFinite(p.stunnedUntil)) w.marshal.stunnedUntil = p.stunnedUntil;
          if (Number.isFinite(p.tackleImmuneUntil)) w.marshal.tackleImmuneUntil = p.tackleImmuneUntil;
          if (Number.isFinite(p.shotsLeft)) w.marshal.shots = p.shotsLeft;
        }
        w.events.emit('berserkTackle', {
          entity,
          entityId: p.entityId ?? null,
          marshal: w.marshal,
          x: p.x,
          z: p.z,
          stunnedUntil: p.stunnedUntil,
          tackleImmuneUntil: p.tackleImmuneUntil,
          shotsLeft: p.shotsLeft,
          shotLost: p.shotLost,
          ejectedCart: Boolean(p.ejectedCart),
        });
        break;
      }

      case 'berserkEnd': {
        const entity = p.entityId != null ? this._medhajById.get(p.entityId) : null;
        w.events.emit('berserkEnd', {
          entity,
          entityId: p.entityId ?? null,
          reason: p.reason,
          exhausted: Boolean(p.exhausted),
          exhaustedUntil: p.exhaustedUntil,
        });
        break;
      }

      case 'noise':
        if (deduped) break;
        w.events.emit('noise', { kind: p.kind, x: p.x, z: p.z });
        break;

      case 'end':
        if (!this._endedEmitted) {
          this._endedEmitted = true;
          w.result = p.result;
          w.phase = 'ended';
          w.events.emit('end', { result: p.result, stats: p.stats || null });
        }
        break;

      default:
        break;
    }
  }

  /**
   * Apply interpolated host state (~120 ms behind latest snapshot) to all non-owned entities:
   * clones, remote humans, remote Marshal, balls, and un-driven carts.
   */
  interpolate(dt) {
    this._checkHostStall(performance.now());
    if (!this._hasSnap || this._buffer.length === 0) return;

    const buf = this._buffer;
    const oldest = buf[0];
    const latest = buf[buf.length - 1];

    // Advance interpolation clock smoothly toward (latest.t - INTERP_DELAY)
    const targetT = latest.t - INTERP_DELAY;
    this._interpT += dt;
    const err = targetT - this._interpT;
    if (Math.abs(err) > 0.5) {
      this._interpT = targetT;
    } else {
      this._interpT += err * Math.min(1, dt * 4);
    }
    if (this._interpT < oldest.t) this._interpT = oldest.t;
    if (this._interpT > latest.t) this._interpT = latest.t;

    // Find bracketing pair [slotA, slotB]
    let idxA = 0;
    for (let i = 0; i < buf.length - 1; i++) {
      if (buf[i].t <= this._interpT && buf[i + 1].t >= this._interpT) {
        idxA = i;
        break;
      }
      if (buf[i].t <= this._interpT) idxA = i;
    }
    const slotA = buf[idxA];
    const slotB = buf[Math.min(idxA + 1, buf.length - 1)];
    const span = slotB.t - slotA.t;
    const alpha = span > 1e-5 ? clamp01((this._interpT - slotA.t) / span) : 1;

    const w = this.world;

    // 1. Clones + Remote real Medhajs (never overwrite local 'human' entity)
    for (let i = 0; i < w.medhajs.length; i++) {
      const m = w.medhajs[i];
      if (m.controller === 'human') continue;

      const bRec = slotB.medhajs.get(m.id);
      if (!bRec) continue;
      const aRec = slotA.medhajs.get(m.id);

      if (aRec) {
        const dx = bRec.x - aRec.x;
        const dz = bRec.z - aRec.z;
        if (dx * dx + dz * dz < TELEPORT_SNAP_DIST2) {
          m.x = aRec.x + dx * alpha;
          m.z = aRec.z + dz * alpha;
          m.y = aRec.y + (bRec.y - aRec.y) * alpha;
          m.yaw = aRec.yaw + angleDiff(aRec.yaw, bRec.yaw) * alpha;
        } else {
          m.x = bRec.x;
          m.z = bRec.z;
          m.y = bRec.y;
          m.yaw = bRec.yaw;
        }
      } else {
        m.x = bRec.x;
        m.z = bRec.z;
        m.y = bRec.y;
        m.yaw = bRec.yaw;
      }

      const wasMounted = m.mounted;
      const nowMounted = (bRec.bits & 1) !== 0;
      m.mounted = nowMounted;
      m.airborne = (bRec.bits & 2) !== 0;
      if ((bRec.bits & 8) !== 0) m.tagged = true;
      m.berserk = (bRec.bits & 16) !== 0;
      m.exhausted = (bRec.bits & 32) !== 0;

      if (wasMounted !== nowMounted && !m.tagged) {
        if (nowMounted) {
          w.events.emit('mount', { entity: m });
        } else {
          w.events.emit('dismount', { entity: m, bucked: false });
        }
      }

      const poseName = MEDHAJ_POSES[bRec.poseIdx] || 'idle';
      m.pose = m.tagged ? 'tagged' : poseName;
      if (!m.poseOpts) m.poseOpts = {};
      if (m.pose === 'walk' || m.pose === 'ride' || m.pose === 'berserk') {
        m.poseOpts.speed = bRec.poseParam;
        m.speed = bRec.poseParam;
      } else if (m.pose === 'swing') {
        m.poseOpts.charge = bRec.poseParam;
        m.speed = 0;
      } else if (m.pose === 'stare') {
        m.poseOpts.lookYaw = bRec.poseParam;
        m.speed = 0;
      } else {
        m.speed = 0;
      }
    }

    // 2. Remote Marshal (seen by Medhajs & spectators)
    if (w.marshal && w.marshal.controller !== 'human') {
      const m = w.marshal;
      const aMr = slotA.mr;
      const bMr = slotB.mr;
      const dx = bMr.x - aMr.x;
      const dz = bMr.z - aMr.z;
      if (dx * dx + dz * dz < TELEPORT_SNAP_DIST2) {
        m.x = aMr.x + dx * alpha;
        m.z = aMr.z + dz * alpha;
        m.yaw = aMr.yaw + angleDiff(aMr.yaw, bMr.yaw) * alpha;
        m.pitch = aMr.pitch + (bMr.pitch - aMr.pitch) * alpha;
      } else {
        m.x = bMr.x;
        m.z = bMr.z;
        m.yaw = bMr.yaw;
        m.pitch = bMr.pitch;
      }
      m.pose = MARSHAL_POSES[bMr.poseIdx] || 'idle';
      if (!m.poseOpts) m.poseOpts = {};
      if (m.pose === 'walk' || m.pose === 'run') {
        m.poseOpts.speed = bMr.poseParam;
        m.speed = bMr.poseParam;
      } else {
        m.speed = 0;
      }
      m.inCart = bMr.inCartId ? (this._cartById.get(bMr.inCartId) || null) : null;
    }

    // 3. Golf Carts (skip the cart currently driven by local Marshal)
    const drivenCart = w.humanRole === 'marshal' && w.marshal ? w.marshal.inCart : null;
    for (let i = 0; i < w.carts.length; i++) {
      const c = w.carts[i];
      if (c === drivenCart) continue;
      const bRec = slotB.carts.get(c.id);
      if (!bRec) continue;
      const aRec = slotA.carts.get(c.id);
      if (aRec) {
        const dx = bRec.x - aRec.x;
        const dz = bRec.z - aRec.z;
        if (dx * dx + dz * dz < TELEPORT_SNAP_DIST2) {
          c.x = aRec.x + dx * alpha;
          c.z = aRec.z + dz * alpha;
          c.yaw = aRec.yaw + angleDiff(aRec.yaw, bRec.yaw) * alpha;
        } else {
          c.x = bRec.x;
          c.z = bRec.z;
          c.yaw = bRec.yaw;
        }
      } else {
        c.x = bRec.x;
        c.z = bRec.z;
        c.yaw = bRec.yaw;
      }
      c.speed = bRec.speed;
      c.driver = bRec.driverId || null;
    }

    // 4. Golf Balls
    for (let i = 0; i < w.balls.length; i++) {
      const b = w.balls[i];
      const bRec = slotB.balls.get(b.id);
      if (!bRec) continue;
      const aRec = slotA.balls.get(b.id);
      const stateName = BALL_STATES[bRec.stateIdx] || 'lie';
      b.state = stateName;
      b.trailVisible = Boolean(bRec.trail);

      if (aRec && (stateName === 'flight' || stateName === 'roll')) {
        const dx = bRec.x - aRec.x;
        const dz = bRec.z - aRec.z;
        if (dx * dx + dz * dz < BALL_SNAP_DIST2) {
          b.x = aRec.x + dx * alpha;
          b.y = aRec.y + (bRec.y - aRec.y) * alpha;
          b.z = aRec.z + dz * alpha;
        } else {
          b.x = bRec.x;
          b.y = bRec.y;
          b.z = bRec.z;
        }
      } else {
        b.x = bRec.x;
        b.y = bRec.y;
        b.z = bRec.z;
      }
    }

    // Prune consumed snapshots older than slotA
    while (idxA > 0 && buf.length > 2) {
      this._releaseSlot(buf.shift());
      idxA--;
    }
  }
}

export function createClient(opts) {
  return new NetClient(opts);
}

export default { NetClient, createClient };
