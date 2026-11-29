// MEDHAJ — Host-authoritative multiplayer simulation & 10 Hz snapshot publisher.
// Runs sim.step for clones, golf balls, rules/clock/Golden Pin, horn, flags, carts, Berserker, and tags.
// Implements FIXES_R1 §A.1–14:
//   - Shot/tag integrity via shotId ledger (pendingShots) + host cooldown/cart/stun enforcement
//   - Phase & clock=0 gating for all player actions
//   - Shared wall-clock deadline + Worker-driven pump with 0.5 s bounded catch-up
//   - Monotonic avatar seq filtering
//   - Swing-start {x,z} validation (2.5 m ball, 4 m host pos) + private swingRejected
//   - Authoritative results publishing (including Marshal-left & all-Medhajs-left)
//   - Bandwidth: 0.05 m / 0.02 rad quantization, delta entities, 2 s full keyframes, 1-in-flight back-pressure
//   - Par shrinks on real disconnect (never below score + 1)
//   - Action id (aid) echo for client local-prediction dedupe
//   - Berserker networking (berserk action, bits, mar.stunnedUntil, holesScored, armor/tackle/end events)

import CONFIG from '../config.js';
import { createSim } from '../sim/sim.js';
import { aliveReals } from '../sim/world.js';
import * as golf from '../sim/golf.js';
import * as medhaj from '../sim/medhaj.js';
import * as marshal from '../sim/marshal.js';
import {
  MEDHAJ_POSE_INDEX,
  MARSHAL_POSE_INDEX,
  BALL_STATE_INDEX,
  qPos,
  qYaw,
  qParam,
  round2,
} from './transport.js';

const FIXED_DT = 1 / 60;
const MAX_CATCHUP_SEC = 0.5;
const MAX_PUMP_STEPS = Math.ceil(MAX_CATCHUP_SEC / FIXED_DT); // 30 steps = 0.5 s
const SNAP_INTERVAL = 0.1;         // 10 Hz
const KEYFRAME_INTERVAL = 2.0;     // full keyframe every 2 s (FIXES_R1 §A.9)
const EVENT_WINDOW_SEC = 3.5;
const SWING_BALL_RANGE = 2.5;      // FIXES_R1 §A.6: ball within 2.5 m of swing-start
const SWING_POS_RANGE = 4.0;       // FIXES_R1 §A.6: swing-start within 4 m of host last known pos
const SWING_CD_SLACK = 0.15;

function poseParamForMedhaj(m) {
  const po = m.poseOpts;
  if (!po) return 0;
  if (m.pose === 'walk' || m.pose === 'ride' || m.pose === 'berserk') return po.speed ?? m.speed ?? 0;
  if (m.pose === 'swing') return po.charge ?? 0;
  if (m.pose === 'stare') return po.lookYaw ?? 0;
  return 0;
}

function poseParamForMarshal(m) {
  const po = m.poseOpts;
  if (!po) return 0;
  if (m.pose === 'walk' || m.pose === 'run') return po.speed ?? m.speed ?? 0;
  return 0;
}

function createWorkerTicker(intervalMs, onTick) {
  if (
    typeof Worker === 'function' &&
    typeof Blob === 'function' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
  ) {
    try {
      const code = `const id = setInterval(() => postMessage(0), ${Math.max(16, Math.round(intervalMs))}); onmessage = (e) => { if (e.data === 'stop') { clearInterval(id); close(); } };`;
      const blob = new Blob([code], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      const worker = new Worker(url);
      worker.onmessage = () => onTick();
      worker.onerror = () => {};
      return {
        isWorker: true,
        stop() {
          try { worker.postMessage('stop'); } catch (_) {}
          try { worker.terminate(); } catch (_) {}
          try { URL.revokeObjectURL(url); } catch (_) {}
        },
      };
    } catch (_) {
      // Fall back to setInterval when Worker creation is restricted (e.g., strict CSP or Node).
    }
  }
  const id = setInterval(() => onTick(), intervalMs);
  return {
    isWorker: false,
    stop() {
      clearInterval(id);
    },
  };
}

function trimMedhajTuple(id, qx, qz, qyAngle, poseIdx, qp, bits, qy) {
  if (qy !== 0) return [id, qx, qz, qyAngle, poseIdx, qp, bits, qy];
  if (bits !== 0) return [id, qx, qz, qyAngle, poseIdx, qp, bits];
  if (qp !== 0) return [id, qx, qz, qyAngle, poseIdx, qp];
  return [id, qx, qz, qyAngle, poseIdx];
}

function tupleEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export class NetHost {
  constructor({ transport, session = null, round, playerNames = null } = {}) {
    if (!transport) throw new Error('NetHost requires a transport');
    if (!round) throw new Error('NetHost requires round metadata');

    this.transport = transport;
    this.session = session;
    this.round = round;
    this._localClient = null;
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

    this.sim = createSim({
      seed: round.seed,
      reals: medhajUids.length,
      roundSeconds,
      parPerReal,
      settings: round.settings || null,
      net: {
        myUid: null,
        marshalUid: round.marshalUid,
        medhajUids,
        parPerReal,
        authoritative: true,
      },
    });
    this.world = this.sim.world;

    // Shared wall-clock anchor (FIXES_R1 §A.3)
    this._startedAtMs = Number.isFinite(round.startedAt) ? round.startedAt : Date.now();
    this._pumpPaused = false;

    // Authoritative per-player stats keyed by uid
    this._statsByUid = {};
    this._initPlayerStats();

    this._shotsFired = 0;
    this._clonesBonked = 0;
    this._realsTagged = 0;
    this._fartsRipped = 0;
    this._playStartTime = CONFIG.round.teeOffSeconds;
    this._removedIds = [];
    this._removedSet = new Set();
    this._disconnectedRealUids = new Set();

    // Rolling event log & sequence dedup maps
    this._evSeq = 0;
    this._eventLog = [];
    this._snapSeq = 0;
    this._lastActSeq = new Map(); // uid -> last processed action seq
    this._lastAvSeq = new Map();  // uid -> last processed avatar seq
    this._currentActionAid = null;

    // Delta-compression & keyframe tracking (FIXES_R1 §A.9)
    this._lastKeyframeAt = -Infinity;
    this._forceKeyframe = true;
    this._lastSentMedhajs = new Map(); // id -> quantized tuple
    this._lastSentBalls = new Map();   // id -> quantized tuple
    this._lastSentCarts = new Map();   // id -> quantized tuple
    this._lastSentFlagsCount = 0;
    this._snapInFlight = false;
    this._snapDirty = false;
    this._pendingFinalStats = null;
    this._lastSnapshotBytes = 0;

    // Fixed-step & publish timers
    this._running = false;
    this._lastPumpMs = 0;
    this._accum = 0;
    this._snapAccum = 0;
    this._ticker = null;
    this._cartNoiseT = 0;
    this._endedSent = false;

    this._unsubs = [];
    this._bindWorldEvents();
  }

  _resolveName(uid) {
    if (!uid) return 'Player';
    const fromSess = this.session?.getPlayerName?.(uid);
    if (fromSess && fromSess !== 'Player') {
      this._playerNames.set(uid, fromSess);
      return fromSess;
    }
    return this._playerNames.get(uid) || 'Player';
  }

  _initPlayerStats() {
    const marshalUid = this.round.marshalUid;
    if (marshalUid) {
      this._statsByUid[marshalUid] = {
        uid: marshalUid,
        name: this._resolveName(marshalUid),
        points: 0,
        farts: 0,
        tags: 0,
        bonks: 0,
        cloneBonks: 0,
        clonesBonked: 0,
        wasMarshal: true,
        tagged: false,
      };
    }
    for (const uid of this.round.medhajUids || []) {
      this._statsByUid[uid] = {
        uid,
        name: this._resolveName(uid),
        points: 0,
        farts: 0,
        tags: 0,
        bonks: 0,
        cloneBonks: 0,
        clonesBonked: 0,
        wasMarshal: false,
        tagged: false,
      };
    }
  }

  attachLocalClient(client) {
    this._localClient = client || null;
  }

  setPumpPaused(paused) {
    this._pumpPaused = Boolean(paused);
    if (!this._pumpPaused) {
      // Keep _lastPumpMs from before pause so bounded catch-up & wall-clock sync run immediately.
    }
  }

  _pushEvent(name, p) {
    this._evSeq += 1;
    const payload = p ? { ...p } : {};
    if (this._currentActionAid && payload.aid === undefined) {
      payload.aid = this._currentActionAid;
    }
    this._eventLog.push({
      seq: this._evSeq,
      t: this.world.time,
      name,
      p: payload,
    });
  }

  _buildFinalStats() {
    const players = {};
    for (const [uid, st] of Object.entries(this._statsByUid)) {
      const ent = this.world.net.entityByUid.get(uid);
      const pts = ent && ent.type === 'medhaj' ? (ent.points || 0) : st.points;
      const tagged = ent && ent.type === 'medhaj' ? Boolean(ent.tagged) : st.tagged;
      players[uid] = {
        uid,
        name: this._resolveName(uid),
        points: pts,
        farts: st.farts,
        tags: st.tags,
        bonks: st.tags,
        cloneBonks: st.cloneBonks,
        clonesBonked: st.cloneBonks,
        wasMarshal: st.wasMarshal,
        tagged,
      };
    }
    return {
      result: this.world.result,
      roundN: this.round.n ?? 1,
      marshalVariant: this.round.marshalVariant || 'isaac',
      teamScore: this.world.team.score,
      par: this.world.team.par,
      shotsFired: this._shotsFired,
      shotsLeft: this.world.marshal ? this.world.marshal.shots : 0,
      clonesBonked: this._clonesBonked,
      realsTagged: this._realsTagged,
      totalReals: this.world.reals,
      fartsRipped: this._fartsRipped,
      elapsedPlay: Math.max(0, round2(this.world.time - this._playStartTime)),
      players,
    };
  }

  _bindWorldEvents() {
    const ev = this.world.events;
    const on = (name, fn) => this._unsubs.push(ev.on(name, fn));

    on('phase', ({ phase }) => {
      if (phase === 'play') this._playStartTime = this.world.time;
      this._pushEvent('phase', { phase });
    });

    on('goldenPin', ({ hole }) => {
      this._pushEvent('goldenPin', { hole });
    });

    on('ballHit', ({ ball, entity, x, z, power, real, aimed }) => {
      this._pushEvent('ballHit', {
        ballId: ball?.id ?? null,
        entityId: entity?.id ?? null,
        x: round2(x),
        z: round2(z),
        power: round2(power ?? 0.5),
        real: Boolean(real),
        aimed: Boolean(aimed),
      });
    });

    on('ballLand', ({ ball, surface, x, z }) => {
      this._pushEvent('ballLand', {
        ballId: ball?.id ?? null,
        surface,
        x: round2(x),
        z: round2(z),
      });
    });

    on('score', ({ points, hole, ball, entity, kind, golden, capped, holesScored }) => {
      const uid = entity?.uid ?? (entity ? this.world.net.uidByEntityId.get(entity.id) : null);
      if (uid && this._statsByUid[uid]) {
        this._statsByUid[uid].points = entity?.points ?? (this._statsByUid[uid].points + (points || 0));
      }
      this._pushEvent('score', {
        points: points || 0,
        hole,
        ballId: ball?.id ?? null,
        x: round2(ball?.x ?? 0),
        z: round2(ball?.z ?? 0),
        entityId: entity?.id ?? null,
        uid: uid || null,
        kind,
        golden: Boolean(golden),
        capped: Boolean(capped),
        holesScored: holesScored ?? (entity ? (entity.holesScored || 0) : 0),
      });
    });

    on('ballSunk', ({ ball, hole }) => {
      this._pushEvent('ballSunk', {
        ballId: ball?.id ?? null,
        hole,
        x: round2(ball?.x ?? 0),
        z: round2(ball?.z ?? 0),
      });
    });

    on('fart', ({ entity, x, z }) => {
      this._fartsRipped += 1;
      const uid = entity?.uid ?? (entity ? this.world.net.uidByEntityId.get(entity.id) : null);
      if (uid && this._statsByUid[uid]) {
        this._statsByUid[uid].farts += 1;
      }
      this._pushEvent('fart', {
        entityId: entity?.id ?? null,
        uid: uid || null,
        x: round2(x),
        z: round2(z),
        y: round2(entity?.y ?? 0),
      });
    });

    on('yips', ({ entity, x, z }) => {
      const uid = entity?.uid ?? (entity ? this.world.net.uidByEntityId.get(entity.id) : null);
      this._pushEvent('yips', {
        entityId: entity?.id ?? null,
        uid: uid || null,
        x: round2(x),
        z: round2(z),
      });
    });

    on('fore', ({ entity, x, z }) => {
      this._pushEvent('fore', {
        entityId: entity?.id ?? null,
        x: round2(x),
        z: round2(z),
      });
    });

    on('dismount', ({ entity, bucked }) => {
      if (!bucked || !entity) return;
      this._pushEvent('dismount', {
        entityId: entity.id,
        bucked: true,
      });
    });

    on('horn', ({ x, z, radius, at, until }) => {
      this._pushEvent('horn', {
        x: round2(x),
        z: round2(z),
        radius: round2(radius ?? CONFIG.marshal.horn.radius),
        at: round2(at ?? this.world.time),
        until: round2(until ?? (this.world.time + CONFIG.marshal.horn.freeze)),
      });
    });

    on('shot', ({ projectile }) => {
      this._shotsFired += 1;
      this._pushEvent('shot', {
        shotId: projectile.shotId ?? null,
        x: round2(projectile.x),
        y: round2(projectile.y),
        z: round2(projectile.z),
        vx: round2(projectile.vx),
        vy: round2(projectile.vy),
        vz: round2(projectile.vz),
        ownerId: projectile.ownerId ?? null,
      });
    });

    on('tag', ({ target, real, x, z, disconnected }) => {
      const mUid = this.round.marshalUid;
      if (real) {
        if (!disconnected) {
          this._realsTagged += 1;
          if (mUid && this._statsByUid[mUid]) {
            this._statsByUid[mUid].tags += 1;
            this._statsByUid[mUid].bonks += 1;
          }
        }
        const uid = target?.uid ?? (target ? this.world.net.uidByEntityId.get(target.id) : null);
        if (uid && this._statsByUid[uid]) {
          this._statsByUid[uid].tagged = true;
        }
        const name = this._resolveName(uid);
        this._pushEvent('tag', {
          targetId: target?.id ?? null,
          uid: uid || null,
          name,
          real: true,
          x: round2(x),
          z: round2(z),
          disconnected: Boolean(disconnected),
        });
      } else {
        this._clonesBonked += 1;
        if (mUid && this._statsByUid[mUid]) {
          this._statsByUid[mUid].cloneBonks += 1;
          this._statsByUid[mUid].clonesBonked += 1;
        }
        if (target && !this._removedSet.has(target.id)) {
          this._removedSet.add(target.id);
          this._removedIds.push(target.id);
        }
        this._pushEvent('tag', {
          targetId: target?.id ?? null,
          real: false,
          x: round2(x),
          z: round2(z),
        });
      }
    });

    on('flagPlaced', ({ flag }) => {
      this._pushEvent('flagPlaced', {
        flagId: flag?.id ?? null,
        x: round2(flag?.x ?? 0),
        z: round2(flag?.z ?? 0),
      });
    });

    on('flagPing', ({ flag }) => {
      this._pushEvent('flagPing', {
        flagId: flag?.id ?? null,
        x: round2(flag?.x ?? 0),
        z: round2(flag?.z ?? 0),
      });
    });

    on('cartEnter', ({ cart }) => {
      this._pushEvent('cartEnter', { cartId: cart?.id ?? null });
    });

    on('cartExit', ({ cart }) => {
      this._pushEvent('cartExit', { cartId: cart?.id ?? null });
    });

    on('reveal', ({ entity, entityId, until }) => {
      this._pushEvent('reveal', {
        entityId: entityId ?? entity?.id ?? null,
        until: round2(until ?? (this.world.time + CONFIG.medhaj.swing.revealMarshalSeconds)),
      });
    });

    // Viking Berserker events (FIXES_R1 §A.14 / §C)
    on('berserkStart', ({ entity, entityId, x, z, roarUntil, until }) => {
      this._pushEvent('berserkStart', {
        entityId: entityId ?? entity?.id ?? null,
        x: round2(x ?? entity?.x ?? 0),
        z: round2(z ?? entity?.z ?? 0),
        roarUntil: round2(roarUntil ?? entity?.berserkRoarUntil ?? this.world.time),
        until: round2(until ?? entity?.berserkUntil ?? this.world.time),
      });
    });

    on('berserkArmor', ({ entity, entityId, x, z, kx, kz, knockDist, staggerUntil, berserkUntil, armorLeft }) => {
      this._pushEvent('berserkArmor', {
        entityId: entityId ?? entity?.id ?? null,
        x: round2(x ?? entity?.x ?? 0),
        z: round2(z ?? entity?.z ?? 0),
        kx: round2(kx ?? 0),
        kz: round2(kz ?? 0),
        knockDist: round2(knockDist ?? CONFIG.berserk.armorKnockback),
        staggerUntil: round2(staggerUntil ?? entity?.berserkStaggerUntil ?? this.world.time),
        berserkUntil: round2(berserkUntil ?? entity?.berserkUntil ?? this.world.time),
        armorLeft: armorLeft ?? 0,
      });
    });

    on('berserkTackle', ({ entity, entityId, x, z, stunnedUntil, tackleImmuneUntil, shotsLeft, shotLost, ejectedCart }) => {
      this._pushEvent('berserkTackle', {
        entityId: entityId ?? entity?.id ?? null,
        x: round2(x ?? entity?.x ?? 0),
        z: round2(z ?? entity?.z ?? 0),
        stunnedUntil: round2(stunnedUntil ?? this.world.marshal?.stunnedUntil ?? this.world.time),
        tackleImmuneUntil: round2(tackleImmuneUntil ?? this.world.marshal?.tackleImmuneUntil ?? this.world.time),
        shotsLeft: shotsLeft ?? this.world.marshal?.shots ?? 0,
        shotLost: shotLost ?? 0,
        ejectedCart: Boolean(ejectedCart),
      });
    });

    on('berserkEnd', ({ entity, entityId, reason, exhausted, exhaustedUntil }) => {
      this._pushEvent('berserkEnd', {
        entityId: entityId ?? entity?.id ?? null,
        reason: reason || 'expired',
        exhausted: Boolean(exhausted),
        exhaustedUntil: round2(exhaustedUntil ?? -1),
      });
    });

    on('noise', ({ kind, x, z }) => {
      this._pushEvent('noise', {
        kind,
        x: round2(x),
        z: round2(z),
      });
    });

    on('end', ({ result }) => {
      const stats = this._buildFinalStats();
      this._pushEvent('end', { result, stats });
      this._endedSent = true;
      this._forceKeyframe = true;
      this.publishSnapshot(stats);
      // Authoritative results publishing (FIXES_R1 §A.8): NetHost is the sole results builder.
      // When Game isn't delaying for its 2.5 s slow-mo beat (e.g., headless tests or immediate leaves),
      // callers like Game/main also receive 'end' with stats; if no local client is attached, publish now.
      if (!this._localClient && this.session?.endRound && this.session.phase === 'playing') {
        this.session.endRound(stats).catch(() => {});
      }
    });
  }

  start() {
    if (this._running) return;
    this._running = true;
    this._lastPumpMs = performance.now();
    this._accum = 0;
    this._snapAccum = 0;
    this._forceKeyframe = true;

    this._unsubs.push(
      this.transport.onAvatars((avMap) => {
        if (!avMap || typeof avMap !== 'object') return;
        for (const [uid, pkt] of Object.entries(avMap)) {
          this.receiveAvatar(uid, pkt);
        }
      })
    );

    this._unsubs.push(
      this.transport.onAction((uid, act) => {
        this.receiveAction(uid, act);
      })
    );

    if (this.session && typeof this.session.on === 'function') {
      let prevPlayerCount = Object.keys(this.session.players || {}).length;
      this._unsubs.push(
        this.session.on('playerLeft', ({ uid }) => {
          this.handlePlayerLeft(uid);
        })
      );
      this._unsubs.push(
        this.session.on('players', (players) => {
          if (!players) return;
          for (const [uid, info] of Object.entries(players)) {
            if (info?.name) this._playerNames.set(uid, info.name);
          }
          const count = Object.keys(players).length;
          if (count > prevPlayerCount) {
            // New mid-round spectator or reconnected player -> trigger full keyframe soon.
            this._forceKeyframe = true;
          }
          prevPlayerCount = count;
        })
      );
      this._unsubs.push(
        this.session.on('playerReconnected', () => {
          this._forceKeyframe = true;
        })
      );
    } else if (typeof this.transport.onPlayers === 'function') {
      let seen = new Set([this.round.marshalUid, ...(this.round.medhajUids || [])].filter(Boolean));
      this._unsubs.push(
        this.transport.onPlayers((players) => {
          if (!players) return;
          for (const [uid, info] of Object.entries(players)) {
            if (info?.name) this._playerNames.set(uid, info.name);
          }
          if (Object.keys(players).length > 0) {
            for (const uid of [...seen]) {
              if (!players[uid]) {
                seen.delete(uid);
                this.handlePlayerLeft(uid);
              }
            }
          }
        })
      );
    }

    // Publish initial full keyframe immediately so clients sync right away.
    this.publishSnapshot();

    // Worker-based timer keeps authoritative sim + 10 Hz snapshots running in background tabs (FIXES_R1 §A.3).
    this._ticker = createWorkerTicker(50, () => {
      if (this._running) this.pump(performance.now());
    });
  }

  stop() {
    this._running = false;
    if (this._ticker) {
      this._ticker.stop();
      this._ticker = null;
    }
    const list = this._unsubs;
    this._unsubs = [];
    for (const fn of list) {
      try { if (typeof fn === 'function') fn(); } catch (_) {}
    }
    this._localClient = null;
  }

  receiveAvatar(uid, pkt) {
    if (!this._running || !uid || !pkt || typeof pkt !== 'object') return;
    if (pkt.rn != null && pkt.rn !== (this.round.n ?? 1)) return;

    // Monotonic avatar seq check (FIXES_R1 §A.5): ignore stale/replayed avatar packets.
    if (typeof pkt.seq === 'number') {
      const prevSeq = this._lastAvSeq.get(uid) ?? 0;
      if (pkt.seq <= prevSeq) return;
      this._lastAvSeq.set(uid, pkt.seq);
    }

    const ent = this.world.net.entityByUid.get(uid);
    if (!ent) return;

    const B = this.world.course.BOUNDS;
    const clampX = (v) => Math.max(B.minX - 2, Math.min(B.maxX + 2, v));
    const clampZ = (v) => Math.max(B.minZ - 2, Math.min(B.maxZ + 2, v));

    if (ent.type === 'marshal') {
      if (this.world.phase === 'teeoff') return;
      if (marshal.isMarshalStunned(this.world, ent)) {
        // Stunned Marshal cannot move or re-enter a cart; allow slow look orientation updates.
        if (Number.isFinite(pkt.yaw)) ent.yaw = pkt.yaw;
        if (Number.isFinite(pkt.pitch)) ent.pitch = Math.max(-1.25, Math.min(1.25, pkt.pitch));
        ent.pose = 'stunned';
        return;
      }
      if (Number.isFinite(pkt.x)) ent.x = clampX(pkt.x);
      if (Number.isFinite(pkt.z)) ent.z = clampZ(pkt.z);
      if (Number.isFinite(pkt.y)) ent.y = Math.max(0, Math.min(10, pkt.y));
      if (Number.isFinite(pkt.yaw)) ent.yaw = pkt.yaw;
      if (Number.isFinite(pkt.pitch)) ent.pitch = Math.max(-1.25, Math.min(1.25, pkt.pitch));

      if (typeof pkt.pose === 'string' && pkt.pose in MARSHAL_POSE_INDEX) {
        ent.pose = pkt.pose;
      }
      if (!ent.poseOpts) ent.poseOpts = {};
      if (pkt.po && typeof pkt.po === 'object') {
        if (Number.isFinite(pkt.po.speed)) {
          ent.poseOpts.speed = pkt.po.speed;
          ent.speed = pkt.po.speed;
        }
      } else if (Number.isFinite(pkt.po)) {
        ent.poseOpts.speed = pkt.po;
        ent.speed = pkt.po;
      }

      if (pkt.cart && typeof pkt.cart === 'object' && pkt.cart.id != null) {
        const cart = this.world.carts.find((c) => c.id === pkt.cart.id);
        if (cart) {
          if (cart.driver === null || cart.driver === ent.id) {
            cart.driver = ent.id;
            ent.inCart = cart;
            if (Number.isFinite(pkt.cart.x)) cart.x = clampX(pkt.cart.x);
            if (Number.isFinite(pkt.cart.z)) cart.z = clampZ(pkt.cart.z);
            if (Number.isFinite(pkt.cart.yaw)) cart.yaw = pkt.cart.yaw;
            if (Number.isFinite(pkt.cart.speed)) cart.speed = pkt.cart.speed;
          }
        }
      } else if (ent.inCart && pkt.cart === null) {
        if (ent.inCart.driver === ent.id) ent.inCart.driver = null;
        ent.inCart = null;
      }
      return;
    }

    // Medhaj remote entity
    if (ent.tagged) return;

    // During brief Berserker armor-hit knockback stagger, ignore stale pre-knockback packets.
    if (
      this.world.time < (ent.berserkStaggerUntil ?? -1) &&
      Number.isFinite(pkt.x) &&
      Number.isFinite(pkt.z) &&
      Math.hypot(pkt.x - ent.x, pkt.z - ent.z) > 1.5
    ) {
      return;
    }

    if (Number.isFinite(pkt.x)) ent.x = clampX(pkt.x);
    if (Number.isFinite(pkt.z)) ent.z = clampZ(pkt.z);
    if (Number.isFinite(pkt.y)) ent.y = Math.max(0, Math.min(15, pkt.y));
    if (Number.isFinite(pkt.yaw)) ent.yaw = pkt.yaw;

    ent.mounted = ent.berserk || ent.exhausted ? false : Boolean(pkt.mounted);
    ent.airborne = ent.berserk || ent.exhausted ? false : (pkt.pose === 'air' || ent.y > 0.05);

    if (typeof pkt.pose === 'string' && pkt.pose in MEDHAJ_POSE_INDEX) {
      ent.pose = pkt.pose;
    }
    if (!ent.poseOpts) ent.poseOpts = {};
    if (pkt.po && typeof pkt.po === 'object') {
      if (Number.isFinite(pkt.po.speed)) {
        ent.poseOpts.speed = pkt.po.speed;
        ent.speed = pkt.po.speed;
      }
      if (Number.isFinite(pkt.po.charge)) ent.poseOpts.charge = pkt.po.charge;
      if (Number.isFinite(pkt.po.lookYaw)) ent.poseOpts.lookYaw = pkt.po.lookYaw;
    } else if (Number.isFinite(pkt.po)) {
      if (ent.pose === 'walk' || ent.pose === 'ride' || ent.pose === 'berserk') {
        ent.poseOpts.speed = pkt.po;
        ent.speed = pkt.po;
      } else if (ent.pose === 'swing') {
        ent.poseOpts.charge = pkt.po;
      } else if (ent.pose === 'stare') {
        ent.poseOpts.lookYaw = pkt.po;
      }
    }
    if (Number.isFinite(pkt.itch)) ent.itch = pkt.itch;
    if (Number.isFinite(pkt.stamina)) ent.stamina = pkt.stamina;
  }

  receiveAction(uid, act) {
    if (!this._running || !uid || !act || typeof act !== 'object') return;
    if (this.world.phase === 'ended') return;
    if (act.rn != null && act.rn !== (this.round.n ?? 1)) return;

    // Deduplicate actions per sender if seq is provided
    if (typeof act.seq === 'number') {
      const prev = this._lastActSeq.get(uid) ?? 0;
      if (act.seq <= prev) return;
      this._lastActSeq.set(uid, act.seq);
    }

    const w = this.world;
    const ent = w.net.entityByUid.get(uid);
    const isMarshal = uid === this.round.marshalUid;

    const rejectSwing = (reason) => {
      if (!ent || ent.type !== 'medhaj') return;
      this._pushEvent('swingRejected', {
        entityId: ent.id,
        uid,
        ballId: act.ballId ?? null,
        reason,
      });
    };

    this._currentActionAid = act.aid || null;
    try {
      switch (act.a) {
        case 'swing': {
          if (!ent || ent.type !== 'medhaj' || ent.tagged) return;
          // FIXES_R1 §A.2: reject swings outside 'play' or after clock hits 0.
          if (w.phase !== 'play') { rejectSwing('phase'); return; }
          if (w.clock <= 0) { rejectSwing('clock'); return; }
          if (ent.berserk || ent.exhausted) { rejectSwing('state'); return; }
          if (w.time + SWING_CD_SLACK < (ent.swingCdUntil ?? -1)) { rejectSwing('cooldown'); return; }

          const ball = w.balls.find((b) => b.id === act.ballId && b.state === 'lie');
          if (!ball) { rejectSwing('no_ball'); return; }

          // FIXES_R1 §A.6: validate swing-start {x, z}: ball <= 2.5 m AND start <= 4 m of host last known pos.
          const sx = Number.isFinite(act.x) ? act.x : ent.x;
          const sz = Number.isFinite(act.z) ? act.z : ent.z;
          if (Math.hypot(ball.x - sx, ball.z - sz) > SWING_BALL_RANGE) {
            rejectSwing('ball_far');
            return;
          }
          if (Math.hypot(sx - ent.x, sz - ent.z) > SWING_POS_RANGE) {
            rejectSwing('pos_far');
            return;
          }

          const power01 = Number.isFinite(act.power01) ? Math.max(0, Math.min(1, act.power01)) : 0.5;
          const yaw = Number.isFinite(act.yaw) ? act.yaw : ent.yaw;
          const ok = golf.hitBall(w, ent, ball, power01, yaw, { real: true, aimed: true });
          if (!ok) { rejectSwing('failed'); return; }

          ent.swingCdUntil = w.time + (w.config.medhaj.swing.cooldown ?? 6);
          const until = w.time + CONFIG.medhaj.swing.revealMarshalSeconds;
          w.events.emit('reveal', { entity: ent, entityId: ent.id, until });
          break;
        }

        case 'fart': {
          // FIXES_R1 §A.2: phase gating
          if (w.phase !== 'play') return;
          if (!ent || ent.type !== 'medhaj' || ent.tagged || ent.berserk || ent.exhausted) return;
          const fx = Number.isFinite(act.x) && Math.hypot(act.x - ent.x, (act.z ?? ent.z) - ent.z) <= 5 ? act.x : ent.x;
          const fz = Number.isFinite(act.z) && Math.hypot((act.x ?? ent.x) - ent.x, act.z - ent.z) <= 5 ? act.z : ent.z;
          medhaj.reactFart(w, ent, fx, fz);
          break;
        }

        case 'yips': {
          // FIXES_R1 §A.2: phase gating
          if (w.phase !== 'play') return;
          if (!ent || ent.type !== 'medhaj' || ent.tagged || ent.berserk) return;
          const yx = Number.isFinite(act.x) ? act.x : ent.x;
          const yz = Number.isFinite(act.z) ? act.z : ent.z;
          w.events.emit('yips', { entity: ent, x: yx, z: yz });
          w.events.emit('noise', { kind: 'yips', x: yx, z: yz });
          break;
        }

        case 'fore': {
          // FIXES_R1 §A.2: phase gating
          if (w.phase !== 'play') return;
          if (!ent || ent.type !== 'medhaj' || ent.tagged || ent.berserk || ent.exhausted) return;
          const fx = Number.isFinite(act.x) ? act.x : ent.x;
          const fz = Number.isFinite(act.z) ? act.z : ent.z;
          medhaj.reactFore(w, ent, fx, fz);
          break;
        }

        case 'berserk': {
          // FIXES_R1 §A.14 / §C: Viking Berserker activation
          if (w.phase !== 'play') return;
          if (!ent || ent.type !== 'medhaj' || ent.tagged) return;
          if (typeof medhaj.startBerserk === 'function') {
            medhaj.startBerserk(w, ent);
          }
          break;
        }

        case 'horn': {
          if (!isMarshal || w.phase !== 'play') return;
          marshal.applyHorn(w, act.x, act.z, { enforce: true });
          break;
        }

        case 'flag': {
          if (!isMarshal || w.phase !== 'play') return;
          marshal.applyFlag(w, act.x, act.z, { enforce: true });
          break;
        }

        case 'shot': {
          // FIXES_R1 §A.1: shotId + reload + no-shooting-from-cart + stun enforced on host
          if (!isMarshal || w.phase !== 'play') return;
          marshal.applyShot(w, act, { enforce: true });
          break;
        }

        case 'tag': {
          // FIXES_R1 §A.1 / §A.14: resolves shotId once, rejects unknown/duplicate, supports Berserker armor
          if (!isMarshal || w.phase !== 'play') return;
          marshal.applyTag(w, act.targetId, act.x, act.z, act.shotId ?? null);
          break;
        }

        case 'miss': {
          // FIXES_R1 §A.1: resolves shotId once in pendingShots ledger
          if (!isMarshal || w.phase !== 'play') return;
          marshal.applyMiss(w, act.x, act.z, act.shotId ?? null);
          break;
        }

        case 'cart': {
          if (!isMarshal || w.phase !== 'play') return;
          marshal.applyCart(w, act.cartId, Boolean(act.enter), act);
          break;
        }

        default:
          break;
      }
    } finally {
      this._currentActionAid = null;
    }
  }

  handlePlayerLeft(uid) {
    if (!uid || this.world.phase === 'ended') return;
    const w = this.world;

    if (uid === this.round.marshalUid) {
      w.result = { winner: 'medhajs', reason: 'The Marshal left the game!' };
      this.sim.step(FIXED_DT, null);
      return;
    }

    const ent = w.net.entityByUid.get(uid);
    if (ent && ent.type === 'medhaj') {
      const wasUntagged = !ent.tagged;
      this._disconnectedRealUids.add(uid);
      if (wasUntagged) {
        if (ent.berserk && typeof medhaj.endBerserk === 'function') {
          medhaj.endBerserk(w, ent, 'tagged');
        }
        ent.tagged = true;
        ent.taggedAt = w.time;
        ent.disconnected = true;
        ent.vx = 0;
        ent.vz = 0;
        ent.speed = 0;
        ent.mounted = false;
        ent.airborne = false;
        ent.pose = 'tagged';
        ent.poseOpts = {};
        w.events.emit('tag', { target: ent, real: true, x: ent.x, z: ent.z, disconnected: true });
      }

      const aliveLeft = aliveReals(w).length;
      if (aliveLeft <= 0) {
        // FIXES_R1 §A.8: authoritative "all Medhajs left" result from NetHost
        w.result = { winner: 'marshal', reason: 'All Medhajs left the game!' };
        this.sim.step(FIXED_DT, null);
        return;
      }

      // FIXES_R1 §A.10: Par shrinks when a real disconnects, never below current score + 1.
      const totalInitialReals = this.round.medhajUids?.length || w.reals || 1;
      const remainingConnectedReals = Math.max(1, totalInitialReals - this._disconnectedRealUids.size);
      const recomputed = CONFIG.par(remainingConnectedReals, w.parPerReal);
      const nextPar = Math.max(w.team.score + 1, Math.min(w.team.par, recomputed));
      if (nextPar < w.team.par) {
        w.team.par = nextPar;
      }
      this._forceKeyframe = true;
    }
  }

  pump(nowMs = performance.now()) {
    if (!this._running || this._pumpPaused) return;
    // Bounded catch-up up to 0.5 s per pump (FIXES_R1 §A.3).
    const dtRaw = Math.min(MAX_CATCHUP_SEC, Math.max(0, (nowMs - this._lastPumpMs) / 1000));
    this._lastPumpMs = nowMs;

    if (this.world.phase === 'ended') return;

    // Shared wall-clock deadline (FIXES_R1 §A.3): keeps clock & Golden Pin on time even across tab throttling.
    this.world.wallElapsed = Math.max(0, (Date.now() - this._startedAtMs) / 1000);

    this._accum += dtRaw;
    let steps = 0;
    while (this._accum >= FIXED_DT && steps < MAX_PUMP_STEPS) {
      this.sim.step(FIXED_DT, null);
      this._accum -= FIXED_DT;
      steps++;

      // Periodic cart noise for driven remote carts
      const mc = this.world.marshal?.inCart;
      if (mc && Math.abs(mc.speed || 0) > 0.5) {
        this._cartNoiseT -= FIXED_DT;
        if (this._cartNoiseT <= 0) {
          this._cartNoiseT = 1.0;
          this.world.events.emit('noise', { kind: 'cart', x: mc.x, z: mc.z });
        }
      }

      if (this.world.phase === 'ended') break;
    }
    if (this._accum > FIXED_DT * 2) {
      this._accum = 0;
    }

    if (this.world.phase === 'ended') {
      if (!this._endedSent) {
        this._endedSent = true;
        this._forceKeyframe = true;
        this.publishSnapshot(this._buildFinalStats());
      }
      return;
    }

    this._snapAccum += dtRaw;
    if (this._snapAccum >= SNAP_INTERVAL) {
      this._snapAccum = this._snapAccum % SNAP_INTERVAL;
      this.publishSnapshot();
    }
  }

  buildSnapshot(finalStats = null) {
    const w = this.world;
    this._snapSeq += 1;

    const isKeyframe = Boolean(
      this._forceKeyframe ||
      finalStats ||
      (w.time - this._lastKeyframeAt >= KEYFRAME_INTERVAL - 1e-4)
    );
    if (isKeyframe) {
      this._forceKeyframe = false;
      this._lastKeyframeAt = w.time;
    }

    // 1. Medhajs: quantized [id, qx, qz, qyaw, poseIdx, qparam?, bits?, qy?]
    //    Delta-encoded between 2 s keyframes (FIXES_R1 §A.9).
    const mOut = [];
    const taggedArr = [];
    const hsMap = {};
    let hasHolesScored = false;
    const seenM = isKeyframe ? new Set() : null;

    for (let i = 0; i < w.medhajs.length; i++) {
      const m = w.medhajs[i];
      if (m.tagged) taggedArr.push(m.id);
      if (m.kind === 'real' && (m.holesScored || 0) > 0) {
        hsMap[m.id] = m.holesScored;
        hasHolesScored = true;
      }

      const poseIdx = MEDHAJ_POSE_INDEX[m.pose] ?? 0;
      const bits =
        (m.mounted ? 1 : 0) |
        (m.airborne ? 2 : 0) |
        ((w.time < m.frozenUntil || m.pose === 'freeze') ? 4 : 0) |
        (m.tagged ? 8 : 0) |
        (m.berserk ? 16 : 0) |
        (m.exhausted ? 32 : 0);

      const tup = trimMedhajTuple(
        m.id,
        qPos(m.x),
        qPos(m.z),
        qYaw(m.yaw),
        poseIdx,
        qParam(poseParamForMedhaj(m)),
        bits,
        qPos(m.y || 0)
      );

      if (seenM) seenM.add(m.id);
      const prev = this._lastSentMedhajs.get(m.id);
      if (isKeyframe || !tupleEqual(prev, tup)) {
        mOut.push(tup);
        this._lastSentMedhajs.set(m.id, tup);
      }
    }
    if (seenM) {
      for (const id of this._lastSentMedhajs.keys()) {
        if (!seenM.has(id)) this._lastSentMedhajs.delete(id);
      }
    }

    // 2. Balls: quantized [id, stateIdx, qx, qy, qz, trail?] (delta-encoded)
    const bOut = [];
    const bDel = [];
    const curBallIds = new Set();
    for (let i = 0; i < w.balls.length; i++) {
      const b = w.balls[i];
      curBallIds.add(b.id);
      const stateIdx = BALL_STATE_INDEX[b.state] ?? 0;
      const qx = qPos(b.x);
      const qy = qPos(b.y || 0);
      const qz = qPos(b.z);
      const tup = b.trailVisible
        ? [b.id, stateIdx, qx, qy, qz, 1]
        : [b.id, stateIdx, qx, qy, qz];
      const prev = this._lastSentBalls.get(b.id);
      if (isKeyframe || !tupleEqual(prev, tup)) {
        bOut.push(tup);
        this._lastSentBalls.set(b.id, tup);
      }
    }
    for (const id of [...this._lastSentBalls.keys()]) {
      if (!curBallIds.has(id)) {
        this._lastSentBalls.delete(id);
        if (!isKeyframe) bDel.push(id);
      }
    }

    // 3. Carts: quantized [id, qx, qz, qyaw, qspd?, driverId?] (delta-encoded)
    const cartsOut = [];
    for (let i = 0; i < w.carts.length; i++) {
      const c = w.carts[i];
      const qspd = qParam(c.speed || 0);
      const drv = c.driver || 0;
      const tup = drv
        ? [c.id, qPos(c.x), qPos(c.z), qYaw(c.yaw), qspd, drv]
        : qspd !== 0
          ? [c.id, qPos(c.x), qPos(c.z), qYaw(c.yaw), qspd]
          : [c.id, qPos(c.x), qPos(c.z), qYaw(c.yaw)];
      const prev = this._lastSentCarts.get(c.id);
      if (isKeyframe || !tupleEqual(prev, tup)) {
        cartsOut.push(tup);
        this._lastSentCarts.set(c.id, tup);
      }
    }

    // 4. Flags: quantized [id, qx, qz, pingedUntil?]
    const flagsOut = [];
    for (let i = 0; i < w.flags.length; i++) {
      const f = w.flags[i];
      const pinged = f.pingedUntil > w.time;
      flagsOut.push(
        pinged
          ? [f.id, qPos(f.x), qPos(f.z), round2(f.pingedUntil)]
          : [f.id, qPos(f.x), qPos(f.z)]
      );
    }

    // 5. Marshal transform tuple: [qx, qz, qyaw, qpitch, poseIdx, qparam, inCartId]
    const mr = w.marshal
      ? [
          qPos(w.marshal.x),
          qPos(w.marshal.z),
          qYaw(w.marshal.yaw),
          qYaw(w.marshal.pitch || 0),
          MARSHAL_POSE_INDEX[w.marshal.pose] ?? 0,
          qParam(poseParamForMarshal(w.marshal)),
          w.marshal.inCart ? w.marshal.inCart.id : 0,
        ]
      : [0, 0, 0, 0, 0, 0, 0];

    const stunnedUntil = w.marshal && w.marshal.stunnedUntil > w.time
      ? round2(w.marshal.stunnedUntil)
      : -1;

    // 6. Prune rolling event log to last ~3.5 s (keep 'end' permanently)
    const cutoff = w.time - EVENT_WINDOW_SEC;
    while (this._eventLog.length > 0 && this._eventLog[0].t < cutoff && this._eventLog[0].name !== 'end') {
      this._eventLog.shift();
    }
    const evOut = [];
    for (let i = 0; i < this._eventLog.length; i++) {
      const e = this._eventLog[i];
      evOut.push([e.seq, e.name, e.p]);
    }

    const snap = {
      v: 2,
      seq: this._snapSeq,
      rn: this.round.n ?? 1,
      t: round2(w.time),
      pt: round2(w.phaseTime),
      phase: w.phase,
      clock: round2(w.clock),
      score: w.team.score,
      par: w.team.par,
      shots: w.marshal ? w.marshal.shots : 0,
      shotsFired: this._shotsFired,
      mr,
      mar: { stunnedUntil },
    };

    if (isKeyframe) snap.kf = 1;
    if (w.goldenPin !== null && w.goldenPin !== undefined) snap.golden = w.goldenPin;
    if (w.result) snap.result = w.result;
    if (w.horn) {
      snap.horn = {
        x: round2(w.horn.x),
        z: round2(w.horn.z),
        at: round2(w.horn.at),
        until: round2(w.horn.until),
        radius: round2(w.horn.radius),
      };
    }
    if (taggedArr.length > 0) snap.tagged = taggedArr;
    if (this._removedIds.length > 0) snap.removed = [...this._removedIds];
    if (mOut.length > 0) snap.m = mOut;
    if (bOut.length > 0) snap.b = bOut;
    if (bDel.length > 0) snap.bd = bDel;
    if (cartsOut.length > 0) snap.carts = cartsOut;
    if (flagsOut.length > 0 || (isKeyframe && this._lastSentFlagsCount > 0)) {
      snap.flags = flagsOut;
    }
    this._lastSentFlagsCount = flagsOut.length;

    if (hasHolesScored) snap.hs = hsMap;
    if (w.activeBerserkerId != null) snap.ab = w.activeBerserkerId;
    if ((w.berserkUsedCount || 0) > 0) snap.bu = w.berserkUsedCount;
    if (evOut.length > 0) snap.ev = evOut;
    if (finalStats) snap.stats = finalStats;

    return snap;
  }

  publishSnapshot(finalStats = null) {
    // Back-pressure (FIXES_R1 §A.9): never have > 1 snapshot write outstanding; coalesce cleanly
    // BEFORE advancing delta state so no entity change is ever dropped between writes.
    if (this._snapInFlight) {
      this._snapDirty = true;
      if (finalStats) this._pendingFinalStats = finalStats;
      return;
    }

    const snap = this.buildSnapshot(finalStats);
    this._snapInFlight = true;

    const sendPromise = this.transport.sendSnapshot(snap);
    if (this._localClient) {
      this._localClient.receiveSnapshot(snap);
    }

    Promise.resolve(sendPromise).finally(() => {
      this._snapInFlight = false;
      if (this._running && (this._snapDirty || this._pendingFinalStats)) {
        const nextStats = this._pendingFinalStats;
        this._pendingFinalStats = null;
        this._snapDirty = false;
        this.publishSnapshot(nextStats);
      }
    });
  }
}

export function createHost(opts) {
  return new NetHost(opts);
}

export default { NetHost, createHost };
