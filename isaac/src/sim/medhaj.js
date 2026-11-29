// MEDHAJ — Medhaj simulation: movement, collisions, soft separation, clone brains,
// reactions (spook, air horn, FORE!, fart stare), human/AI real controller (horse, fart,
// FORE!, swing charging, Golf Itch & yips), and pose selection.
// Pure JS (no DOM, no three.js, no window). All randomness from world.rng.

import CONFIG from '../config.js';
import {
  BALL_SITES,
  surfaceAt, speedFactor, collide, isWalkable, inWater, randomPoint, nearestHole,
} from '../assets/courseData.js';
import { hitBall, nearestLyingBall } from './golf.js';
import { think as aiThink } from './aiMedhaj.js';
import { yawTo, angleDiff, rand, requiredHolesMask } from './world.js';
import {
  beginCloneTick,
  stepClone as brainStepClone,
  spookClones,
  foreClones,
  fartStareClones,
  dismountClone,
} from './cloneBrain.js';

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const VALID_EMOTES = new Set(['practice', 'clap', 'phone', 'sit']);
const EMPTY_CONTROLS = Object.freeze({
  moveX: 0, moveZ: 0, faceYaw: null,
  sprint: false, crouch: false, emote: null,
  swingHeld: false, fart: false, fore: false, berserk: false,
});

function slewYaw(current, target, maxStep) {
  if (!Number.isFinite(target)) return current;
  const d = angleDiff(current, target);
  if (Math.abs(d) <= maxStep) return current + d;
  return current + Math.sign(d) * maxStep;
}

function normalizeAngle(a) {
  let x = a % (Math.PI * 2);
  if (x > Math.PI) x -= Math.PI * 2;
  if (x < -Math.PI) x += Math.PI * 2;
  return x;
}

function dismountEntity(world, m, bucked = false) {
  if (!m.mounted && m.mountT <= 0) return;
  const wasMounted = m.mounted;
  m.mounted = false;
  m.mountT = 0;
  if (wasMounted) {
    world.events.emit('dismount', { entity: m, bucked: !!bucked });
  }
}

function mountEntity(world, m) {
  if (m.mounted) return;
  m.mounted = true;
  m.mountT = 0;
  m.emote = null;
  world.events.emit('mount', { entity: m });
}

/**
 * Spook clones within radius of (x, z): after a short delay they mount horses and ride away.
 * Called by marshal.js on shots/poofs, and internally for scatters.
 */
export function spook(world, x, z, radius = CONFIG.clone.spookRadius, opts = null) {
  spookClones(world, x, z, radius, opts);
}

/**
 * Buck all riders (real and clone) off horses within radius of (x, z).
 * Called by marshal.js when blowing the Air Horn.
 */
export function dismountNear(world, x, z, radius = CONFIG.marshal.horn.dismountRadius) {
  for (const m of world.medhajs) {
    if (m.tagged) continue;
    if (Math.hypot(m.x - x, m.z - z) > radius) continue;
    if (!m.brain) m.brain = {};
    if (m.mounted || m.mountT > 0) {
      dismountEntity(world, m, true);
      m.brain.buckUntil = world.time + 0.6;
    }
    // Cancel active clone rideFun or spook ride so bucked clones stay dismounted.
    if (m.controller === 'clone') {
      dismountClone(world, m);
    }
  }
}

/**
 * Apply FORE! reaction on clones and nearby reals within radius of (x, z) and emit 'fore'.
 * Exported so host.js can execute remote 'fore' actions authoritatively.
 */
export function reactFore(world, actor, x, z) {
  const cfg = CONFIG.medhaj.fore;
  const ax = Number.isFinite(x) ? x : (actor?.x ?? 0);
  const az = Number.isFinite(z) ? z : (actor?.z ?? 0);
  if (actor) actor.foreCd = cfg.cooldown;
  world.events.emit('fore', { entity: actor || null, x: ax, z: az });
  foreClones(world, actor, ax, az, CLONE_HELPERS);
  // FIXES_R1 §B.4: Reals inside a FORE! radius auto-play duck for 0.6 s (movement still allowed).
  for (const m of world.medhajs) {
    if (m.tagged || m.kind !== 'real' || m.berserk || m.exhausted) continue;
    if (Math.hypot(m.x - ax, m.z - az) <= cfg.radius) {
      m.duckUntil = Math.max(m.duckUntil ?? -1, world.time + cfg.duckSeconds);
    }
  }
}

/**
 * Apply fart noise/event and nearby clone stare reaction at (x, z).
 * Exported so host.js can execute remote 'fart' actions authoritatively.
 */
export function reactFart(world, actor, x, z) {
  const fx = Number.isFinite(x) ? x : (actor?.x ?? 0);
  const fz = Number.isFinite(z) ? z : (actor?.z ?? 0);
  world.events.emit('fart', { entity: actor || null, x: fx, z: fz });
  world.events.emit('noise', { kind: 'fart', x: fx, z: fz });
  fartStareClones(world, actor, fx, fz, CLONE_HELPERS);
}

// ---------------------------------------------------------------- Viking Berserker (FIXES_R1 §C)

function findSafeCartExitPos(world, cart, r) {
  const fx = Math.sin(cart.yaw);
  const fz = Math.cos(cart.yaw);
  const lx = Math.cos(cart.yaw);
  const lz = -Math.sin(cart.yaw);
  const offsets = [
    { x: cart.x + lx * 1.65, z: cart.z + lz * 1.65 },
    { x: cart.x - lx * 1.65, z: cart.z - lz * 1.65 },
    { x: cart.x - fx * 2.1, z: cart.z - fz * 2.1 },
    { x: cart.x + fx * 2.1, z: cart.z + fz * 2.1 },
  ];
  for (const cand of offsets) {
    if (isWalkable(cand.x, cand.z, r) && !inWater(cand.x, cand.z)) {
      const p = { x: cand.x, z: cand.z };
      collide(p, { r, y: 0, carts: world.carts });
      return p;
    }
  }
  const p = { x: cart.x + lx * 1.65, z: cart.z + lz * 1.65 };
  collide(p, { r, y: 0, carts: world.carts });
  return p;
}

/**
 * Check whether a real Medhaj can currently activate Viking Berserker:
 * personally scored on every active hole, unused by this player, no active berserker, and under team cap.
 */
export function canStartBerserk(world, ent) {
  if (!world || !ent || ent.type !== 'medhaj' || ent.kind !== 'real') return false;
  if (ent.tagged || ent.berserk || ent.exhausted || ent.berserkUsed) return false;
  if (world.phase !== 'play') return false;
  if (!world.practice && world.clock <= 0) return false;

  const reqMask = requiredHolesMask(world);
  if (reqMask <= 0 || ((ent.holesScored || 0) & reqMask) !== reqMask) return false;

  // One berserker active at a time
  if (world.activeBerserkerId !== null && world.activeBerserkerId !== undefined) return false;
  for (const other of world.medhajs) {
    if (other && !other.tagged && other.berserk) return false;
  }

  // Team cap: 1 + floor(reals / 4) per round
  const cap = CONFIG.berserk.teamCap(world.reals);
  if ((world.berserkUsedCount || 0) >= cap) return false;

  return true;
}

/**
 * Activate Viking Berserker on a real Medhaj (host-authoritative; validates unlock, one-at-a-time, team cap).
 * Triggers 1.0 s rooted roar + 10 s active chase, 25 m clone scatter on horses (3 s), and 'berserkStart'.
 */
export function startBerserk(world, ent) {
  if (!canStartBerserk(world, ent)) return false;
  const cfg = CONFIG.berserk;

  if (ent.mounted || ent.mountT > 0) {
    dismountEntity(world, ent, false);
  }
  ent.swing = null;
  ent.emote = null;
  ent.airborne = false;
  ent.y = 0;
  ent.vy = 0;
  ent.vx = 0;
  ent.vz = 0;
  ent.speed = 0;
  if (ent.brain) ent.brain.fartArc = null;
  ent.yipsT = 0;
  ent.duckUntil = -1;
  ent.frozenUntil = -1;
  ent.stareUntil = -1;

  ent.berserk = true;
  ent.berserkUsed = true;
  ent.berserkArmor = cfg.armorHits;
  ent.berserkRoarUntil = world.time + cfg.roarSeconds;
  ent.berserkUntil = world.time + cfg.roarSeconds + cfg.duration;
  ent.berserkStaggerUntil = -1;
  ent.berserkRootUntil = -1;
  ent.berserkTackleUntil = -1;
  ent.exhausted = false;
  ent.exhaustedUntil = -1;
  ent.pose = 'berserk';
  ent.poseOpts = { speed: 0 };

  world.activeBerserkerId = ent.id;
  world.berserkUsedCount = (world.berserkUsedCount || 0) + 1;

  if (!world.ownerOnly) {
    spookClones(world, ent.x, ent.z, cfg.roarScatterRadius, { duration: cfg.roarScatterSeconds });
  }

  world.events.emit('berserkStart', {
    entity: ent,
    entityId: ent.id,
    x: ent.x,
    z: ent.z,
    roarUntil: ent.berserkRoarUntil,
    until: ent.berserkUntil,
  });
  return true;
}

/**
 * End Viking Berserker state, transitioning into exhausted (unless tagged out) and emitting 'berserkEnd'.
 */
export function endBerserk(world, ent, reason = 'expired') {
  if (!ent) return;
  const wasBerserk = Boolean(ent.berserk);
  ent.berserk = false;
  ent.berserkArmor = 0;
  ent.berserkRoarUntil = -1;
  ent.berserkUntil = -1;
  ent.berserkStaggerUntil = -1;
  ent.berserkRootUntil = -1;
  if (world && world.activeBerserkerId === ent.id) {
    world.activeBerserkerId = null;
  }
  if (!wasBerserk) return;

  const enterExhausted = reason !== 'tagged' && !ent.tagged;
  if (enterExhausted) {
    ent.exhausted = true;
    ent.exhaustedUntil = world.time + CONFIG.berserk.exhaustedSeconds;
    ent.pose = world.time < (ent.berserkTackleUntil ?? -1) ? 'tackle' : 'exhausted';
    ent.poseOpts = {};
  } else {
    ent.exhausted = false;
    ent.exhaustedUntil = -1;
  }

  world.events.emit('berserkEnd', {
    entity: ent,
    entityId: ent.id,
    reason,
    exhausted: enterExhausted,
    exhaustedUntil: ent.exhaustedUntil,
  });
}

/**
 * Resolve a Marshal launcher hit against a Medhaj.
 * Returns 'armor' on a Berserker's first hit (4 m knockback, 0.6 s stagger, -3 s duration, shot refunded by caller)
 * or 'tag' on a second hit / non-berserk / exhausted target.
 */
export function onBerserkHit(world, ent, hitInfo = null) {
  if (!world || !ent || ent.tagged || !ent.berserk) return 'tag';
  const cfg = CONFIG.berserk;

  if ((ent.berserkArmor || 0) > 0) {
    ent.berserkArmor -= 1;

    let fromX = hitInfo?.fromX;
    let fromZ = hitInfo?.fromZ;
    if (!Number.isFinite(fromX) || !Number.isFinite(fromZ)) {
      if (world.marshal) {
        fromX = world.marshal.x;
        fromZ = world.marshal.z;
      } else {
        fromX = ent.x + Math.sin(ent.yaw);
        fromZ = ent.z + Math.cos(ent.yaw);
      }
    }

    let kx = ent.x - fromX;
    let kz = ent.z - fromZ;
    const kd = Math.hypot(kx, kz);
    if (kd < 1e-4) {
      kx = -Math.sin(ent.yaw);
      kz = -Math.cos(ent.yaw);
    } else {
      kx /= kd;
      kz /= kd;
    }

    const knockDist = cfg.armorKnockback;
    const colR = CONFIG.medhaj.radius * cfg.scale;
    const pos = { x: ent.x, z: ent.z };
    const steps = 8;
    const stepDist = knockDist / steps;
    for (let s = 0; s < steps; s++) {
      pos.x += kx * stepDist;
      pos.z += kz * stepDist;
      collide(pos, { r: colR, y: 0, carts: world.carts });
    }
    ent.x = pos.x;
    ent.z = pos.z;
    ent.vx = 0;
    ent.vz = 0;
    ent.speed = 0;

    ent.berserkStaggerUntil = Math.max(ent.berserkStaggerUntil ?? -1, world.time + cfg.armorStagger);
    ent.berserkUntil = Math.max(world.time, (ent.berserkUntil ?? world.time) - cfg.armorDurationPenalty);

    world.events.emit('berserkArmor', {
      entity: ent,
      entityId: ent.id,
      x: ent.x,
      z: ent.z,
      kx,
      kz,
      knockDist,
      staggerUntil: ent.berserkStaggerUntil,
      berserkUntil: ent.berserkUntil,
      armorLeft: ent.berserkArmor,
    });
    return 'armor';
  }

  // Second hit (armor depleted) -> end berserk and allow tag
  endBerserk(world, ent, 'tagged');
  return 'tag';
}

/**
 * Air-horn counterplay against an active Berserker: within 18 m roots him for 1.5 s.
 * Called by marshal.js on applyHorn (and also checked on world.horn updates).
 */
export function onHornBerserk(world, x, z, radius = CONFIG.berserk.hornRootRadius) {
  if (!world) return;
  const r = Number.isFinite(radius) ? radius : CONFIG.berserk.hornRootRadius;
  const rootUntil = world.time + CONFIG.berserk.hornRootSeconds;
  const hornAt = world.horn?.at ?? world.time;
  for (const m of world.medhajs) {
    if (m.tagged || !m.berserk) continue;
    if (Math.hypot(m.x - x, m.z - z) <= r) {
      m.berserkRootUntil = Math.max(m.berserkRootUntil ?? -1, rootUntil);
      m.hornAt = hornAt;
      m.vx = 0;
      m.vz = 0;
      m.speed = 0;
    }
  }
}

/**
 * Host-side Berserker tackle check (contact <= 1.5 m):
 * Stuns Marshal 2.5 s (+ 1.5 s post-stun immunity), removes 1 shot (never below 1),
 * kicks Marshal out of a cart, emits 'berserkTackle', and ends the berserk into exhausted.
 */
export function checkBerserkTackle(world, ent) {
  if (!world || world.ownerOnly || world.phase !== 'play') return false;
  if (!ent || ent.tagged || !ent.berserk) return false;
  const ms = world.marshal;
  if (!ms) return false;
  const cfg = CONFIG.berserk;

  if (world.time < (ent.berserkRoarUntil ?? -1)) return false;
  if (world.time < (ent.berserkStaggerUntil ?? -1)) return false;
  if (world.time < (ent.berserkRootUntil ?? -1)) return false;

  if (world.time < (ms.stunnedUntil ?? -1)) return false;
  if (world.time < (ms.tackleImmuneUntil ?? -1)) return false;

  if (Math.hypot(ent.x - ms.x, ent.z - ms.z) > cfg.tackleRange) return false;

  ms.stunnedUntil = world.time + cfg.marshalStunSeconds;
  ms.tackleImmuneUntil = ms.stunnedUntil + cfg.tackleImmunitySeconds;
  const prevShots = ms.shots;
  if (ms.shots > cfg.marshalShotFloor) {
    ms.shots = Math.max(cfg.marshalShotFloor, ms.shots - 1);
  }
  const shotLost = Math.max(0, prevShots - ms.shots);

  let ejectedCart = false;
  if (ms.inCart !== null) {
    const cart = ms.inCart;
    const exitPos = findSafeCartExitPos(world, cart, CONFIG.marshal.radius);
    cart.driver = null;
    ms.inCart = null;
    ms.cartT = 0;
    ms.x = exitPos.x;
    ms.z = exitPos.z;
    ejectedCart = true;
    world.events.emit('cartExit', { cart });
  }
  ms.vx = 0;
  ms.vz = 0;
  ms.speed = 0;
  ms.sprinting = false;
  ms.zoom = false;
  ms.aiming = false;
  ms.pose = 'stunned';
  ms.poseOpts = {};

  ent.berserkTackleUntil = world.time + cfg.tacklePoseSeconds;
  ent.vx = 0;
  ent.vz = 0;
  ent.speed = 0;

  world.events.emit('berserkTackle', {
    entity: ent,
    entityId: ent.id,
    marshal: ms,
    x: ent.x,
    z: ent.z,
    stunnedUntil: ms.stunnedUntil,
    tackleImmuneUntil: ms.tackleImmuneUntil,
    shotsLeft: ms.shots,
    shotLost,
    ejectedCart,
  });

  endBerserk(world, ent, 'tackle');
  return true;
}

function ensureOwnerEventSync(world) {
  if (!world.ownerOnly || world._medhajOwnerEventsBound) return;
  world._medhajOwnerEventsBound = true;

  world.events.on('fore', (ev) => {
    const h = world.human;
    if (!h || h.type !== 'medhaj' || h.tagged || h.berserk || h.exhausted) return;
    const ax = Number.isFinite(ev?.x) ? ev.x : 0;
    const az = Number.isFinite(ev?.z) ? ev.z : 0;
    if (Math.hypot(h.x - ax, h.z - az) <= CONFIG.medhaj.fore.radius) {
      h.duckUntil = Math.max(h.duckUntil ?? -1, world.time + CONFIG.medhaj.fore.duckSeconds);
    }
  });

  world.events.on('berserkStart', (ev) => {
    const h = world.human;
    if (!h || h.type !== 'medhaj') return;
    if (ev?.entity !== h && ev?.entityId !== h.id) return;
    const cfg = CONFIG.berserk;
    h.berserk = true;
    h.berserkUsed = true;
    h.berserkArmor = cfg.armorHits;
    h.berserkRoarUntil = Number.isFinite(ev.roarUntil) ? ev.roarUntil : world.time + cfg.roarSeconds;
    h.berserkUntil = Number.isFinite(ev.until) ? ev.until : world.time + cfg.roarSeconds + cfg.duration;
    h.berserkStaggerUntil = -1;
    h.berserkRootUntil = -1;
    h.exhausted = false;
    h.exhaustedUntil = -1;
    h.mounted = false;
    h.mountT = 0;
    h.swing = null;
    h.emote = null;
    h.airborne = false;
    h.y = 0;
    h.vy = 0;
    if (h.brain) h.brain.fartArc = null;
  });

  world.events.on('berserkArmor', (ev) => {
    const h = world.human;
    if (!h || h.type !== 'medhaj') return;
    if (ev?.entity !== h && ev?.entityId !== h.id) return;
    const cfg = CONFIG.berserk;
    h.berserkArmor = Number.isFinite(ev.armorLeft) ? ev.armorLeft : 0;
    h.berserkStaggerUntil = Number.isFinite(ev.staggerUntil) ? ev.staggerUntil : world.time + cfg.armorStagger;
    if (Number.isFinite(ev.berserkUntil)) {
      h.berserkUntil = ev.berserkUntil;
    } else {
      h.berserkUntil = Math.max(world.time, (h.berserkUntil ?? world.time) - cfg.armorDurationPenalty);
    }
    if (Number.isFinite(ev.x) && Number.isFinite(ev.z)) {
      const pos = { x: ev.x, z: ev.z };
      collide(pos, { r: CONFIG.medhaj.radius * cfg.scale, y: 0, carts: world.carts });
      h.x = pos.x;
      h.z = pos.z;
    } else if (Number.isFinite(ev.kx) && Number.isFinite(ev.kz)) {
      const dist = Number.isFinite(ev.knockDist) ? ev.knockDist : cfg.armorKnockback;
      const colR = CONFIG.medhaj.radius * cfg.scale;
      const pos = { x: h.x, z: h.z };
      const steps = 8;
      for (let s = 0; s < steps; s++) {
        pos.x += (ev.kx * dist) / steps;
        pos.z += (ev.kz * dist) / steps;
        collide(pos, { r: colR, y: 0, carts: world.carts });
      }
      h.x = pos.x;
      h.z = pos.z;
    }
    h.vx = 0;
    h.vz = 0;
    h.speed = 0;
  });

  world.events.on('berserkTackle', (ev) => {
    const h = world.human;
    if (!h || h.type !== 'medhaj') return;
    if (ev?.entity !== h && ev?.entityId !== h.id) return;
    h.berserkTackleUntil = world.time + CONFIG.berserk.tacklePoseSeconds;
  });

  world.events.on('berserkEnd', (ev) => {
    const h = world.human;
    if (!h || h.type !== 'medhaj') return;
    if (ev?.entity !== h && ev?.entityId !== h.id) return;
    h.berserk = false;
    h.berserkArmor = 0;
    h.berserkRoarUntil = -1;
    h.berserkUntil = -1;
    h.berserkStaggerUntil = -1;
    h.berserkRootUntil = -1;
    const enterExh = ev?.exhausted !== undefined ? Boolean(ev.exhausted) : (ev?.reason !== 'tagged' && !h.tagged);
    h.exhausted = enterExh;
    h.exhaustedUntil = enterExh
      ? (Number.isFinite(ev?.exhaustedUntil) ? ev.exhaustedUntil : world.time + CONFIG.berserk.exhaustedSeconds)
      : -1;
  });

  world.events.on('swingRejected', (ev) => {
    const h = world.human;
    if (!h || h.type !== 'medhaj') return;
    if (ev?.entityId != null && ev.entityId !== h.id) return;
    h.swingCdUntil = -1;
    h.swingCd = 0;
  });
}

function triggerFore(world, actor) {
  if (world.ownerOnly) {
    actor.foreCd = CONFIG.medhaj.fore.cooldown;
    if (!actor.berserk && !actor.exhausted) {
      actor.duckUntil = Math.max(actor.duckUntil ?? -1, world.time + CONFIG.medhaj.fore.duckSeconds);
    }
    world.netHooks?.onAction?.({ a: 'fore', x: actor.x, z: actor.z });
    return;
  }
  reactFore(world, actor, actor.x, actor.z);
}

function triggerFart(world, m, moveX, moveZ) {
  const cfg = CONFIG.medhaj.fart;
  const rng = world.rng;

  m.fartCd = cfg.cooldown;
  m.airborne = true;
  m.swing = null;
  m.emote = null;
  m.mountT = 0;

  const moveLen = Math.hypot(moveX, moveZ);
  const jumpYaw = moveLen > 0.1 ? Math.atan2(moveX, moveZ) : m.yaw;
  m.yaw = jumpYaw;

  const upJit = 1 + (rng() * 2 - 1) * cfg.jitter;
  const fwdJit = 1 + (rng() * 2 - 1) * cfg.jitter;
  const H = cfg.up * upJit;
  const D = cfg.forward * (m.mounted ? cfg.mountedForwardMul : 1) * fwdJit;
  const T = cfg.airtime;

  if (!m.brain) m.brain = {};
  m.brain.fartArc = {
    t: 0,
    T,
    H,
    vx: (Math.sin(jumpYaw) * D) / T,
    vz: (Math.cos(jumpYaw) * D) / T,
    yaw: jumpYaw,
  };
  m.vx = m.brain.fartArc.vx;
  m.vz = m.brain.fartArc.vz;
  m.vy = (4 * H) / T;

  if (world.ownerOnly) {
    world.netHooks?.onAction?.({ a: 'fart', x: m.x, z: m.z });
    return;
  }
  reactFart(world, m, m.x, m.z);
}

function abortCloneShank(world, m) {
  if (!m.brain || !m.brain.shank) return;
  m.brain.shank = null;
  m.swing = null;
  if (world._golf) {
    world._golf.shankTimer = Math.min(world._golf.shankTimer, 3 + world.rng() * 3);
  }
}

const CLONE_HELPERS = { mountEntity, dismountEntity, abortCloneShank };

// ---------------------------------------------------------------- clone steering & brain (delegated to cloneBrain.js)
function stepClone(world, m, dt) {
  return brainStepClone(world, m, dt, CLONE_HELPERS);
}

// ---------------------------------------------------------------- real Medhaj (human + AI)
function updateItch(world, m, dt) {
  // FIXES_R1 §C: Itch is paused while berserk.
  if (world.phase !== 'play' || m.berserk) return;
  const cfg = CONFIG.medhaj.itch;
  const drainPerSec = 100 / cfg.drainSeconds;
  m.itch = Math.max(0, m.itch - drainPerSec * dt);

  const warnThreshold = (100 * cfg.warnSeconds) / cfg.drainSeconds;
  if (m.controller === 'human' && !m.itchWarned && m.itch <= warnThreshold) {
    m.itchWarned = true;
    world.events.emit('itchWarning', { entity: m });
  }

  if (!m.brain) m.brain = {};
  if (m.itch <= 0) {
    m.brain.yipsCooldown = (m.brain.yipsCooldown ?? 0) - dt;
    if (m.brain.yipsCooldown <= 0) {
      m.brain.yipsCooldown = cfg.yipsEvery;
      m.yipsT = 0.8;
      m.swing = null;
      m.emote = null;
      if (world.ownerOnly) {
        world.netHooks?.onAction?.({ a: 'yips', x: m.x, z: m.z });
      } else {
        world.events.emit('yips', { entity: m, x: m.x, z: m.z });
        world.events.emit('noise', { kind: 'yips', x: m.x, z: m.z });
      }
    }
  } else {
    m.brain.yipsCooldown = 0;
  }

  if (m.yipsT > 0) {
    m.yipsT = Math.max(0, m.yipsT - dt);
  }
}

function tickBerserkTimers(world, m) {
  // Keep swingCd synced with authoritative swingCdUntil
  if ((m.swingCdUntil ?? -1) > world.time) {
    m.swingCd = Math.max(0, m.swingCdUntil - world.time);
  } else if (m.swingCd > 0) {
    m.swingCd = 0;
  }

  if (m.tagged) {
    if (m.berserk) endBerserk(world, m, 'tagged');
    m.exhausted = false;
    m.exhaustedUntil = -1;
    return;
  }

  if (m.berserk) {
    // Check air-horn counterplay root (within 18 m -> rooted 1.5 s)
    if (world.horn && m.hornAt !== world.horn.at && world.time <= world.horn.until) {
      if (Math.hypot(m.x - world.horn.x, m.z - world.horn.z) <= CONFIG.berserk.hornRootRadius) {
        m.hornAt = world.horn.at;
        m.berserkRootUntil = Math.max(m.berserkRootUntil ?? -1, world.time + CONFIG.berserk.hornRootSeconds);
      }
    }

    // Check active berserk expiration
    if (!world.ownerOnly && (m.berserkUntil ?? -1) > 0 && world.time >= m.berserkUntil) {
      endBerserk(world, m, 'expired');
    } else if (world.ownerOnly && (m.berserkUntil ?? -1) > 0 && world.time >= m.berserkUntil + 0.35) {
      // Safety fallback on owner client if a berserkEnd packet was missed
      m.berserk = false;
      m.exhausted = true;
      m.exhaustedUntil = world.time + CONFIG.berserk.exhaustedSeconds;
    }
  }

  if (m.exhausted && (m.exhaustedUntil ?? -1) > 0 && world.time >= m.exhaustedUntil) {
    m.exhausted = false;
    m.exhaustedUntil = -1;
  }
}

function stepReal(world, m, dt, ctrl) {
  const c = ctrl || EMPTY_CONTROLS;
  if (!m.brain) m.brain = {};

  const realTurn = CONFIG.medhaj.turnRate;
  const realAccel = CONFIG.medhaj.accel;
  const hCfg = CONFIG.medhaj.horse;

  // Update Golf Itch & Yips (paused while berserk).
  updateItch(world, m, dt);

  // Sanitize movement input (clamp length <= 1).
  let mx = Number.isFinite(c.moveX) ? c.moveX : 0;
  let mz = Number.isFinite(c.moveZ) ? c.moveZ : 0;
  const rawLen = Math.hypot(mx, mz);
  if (rawLen > 1) { mx /= rawLen; mz /= rawLen; }
  const moveLen = Math.min(1, rawLen);

  // Viking Berserker activation (B / touch BERSERK).
  if (c.berserk && !m.berserk && !m.exhausted) {
    if (world.ownerOnly) {
      if (canStartBerserk(world, m) && world.time >= (m.brain.berserkReqUntil ?? -1)) {
        m.brain.berserkReqUntil = world.time + 0.5;
        world.netHooks?.onAction?.({ a: 'berserk' });
      }
    } else {
      startBerserk(world, m);
    }
  }

  // Active Viking Berserker state: 6.0 m/s chase, 1.0 s rooted roar, armor stagger, horn root, no other abilities.
  if (m.berserk) {
    if (m.mounted) dismountEntity(world, m, false);
    m.mountT = 0;
    m.swing = null;
    m.emote = null;

    const rooted =
      world.time < (m.berserkRoarUntil ?? -1) ||
      world.time < (m.berserkStaggerUntil ?? -1) ||
      world.time < (m.berserkRootUntil ?? -1);
    if (rooted) {
      return {
        vx: 0,
        vz: 0,
        yaw: m.yaw,
        pose: 'berserk',
        poseOpts: { speed: 0 },
        stationary: true,
        turnRate: realTurn,
        accel: 14,
      };
    }

    const surfMul = speedFactor(surfaceAt(m.x, m.z));
    const bSpd = CONFIG.berserk.speed * surfMul;
    const moving = moveLen >= 0.05;
    const desiredYaw = moving ? Math.atan2(mx, mz) : m.yaw;
    return {
      vx: moving ? mx * bSpd : 0,
      vz: moving ? mz * bSpd : 0,
      yaw: desiredYaw,
      pose: 'berserk',
      poseOpts: { speed: m.speed },
      stationary: !moving,
      turnRate: realTurn,
      accel: realAccel,
    };
  }

  // Post-Berserker Exhausted state: 8 s, 1.6 m/s slumped walk, no abilities, one hit tags.
  if (m.exhausted) {
    if (m.mounted) dismountEntity(world, m, false);
    m.mountT = 0;
    m.swing = null;
    m.emote = null;
    m.staminaIdle += dt;
    if (m.staminaIdle >= hCfg.regenDelay) {
      m.stamina = Math.min(hCfg.staminaMax, m.stamina + hCfg.regen * dt);
    }

    // Brief tackle lunge pose right after connecting with the Marshal
    if (world.time < (m.berserkTackleUntil ?? -1)) {
      return {
        vx: 0,
        vz: 0,
        yaw: m.yaw,
        pose: 'tackle',
        poseOpts: {},
        stationary: true,
        turnRate: realTurn,
        accel: 14,
      };
    }

    const surfMul = speedFactor(surfaceAt(m.x, m.z));
    const eSpd = CONFIG.berserk.exhaustedSpeed * surfMul;
    const moving = moveLen >= 0.05;
    const desiredYaw = moving ? Math.atan2(mx, mz) : m.yaw;
    return {
      vx: moving ? mx * eSpd : 0,
      vz: moving ? mz * eSpd : 0,
      yaw: desiredYaw,
      pose: 'exhausted',
      poseOpts: {},
      stationary: !moving,
      turnRate: realTurn,
      accel: realAccel,
    };
  }

  const canActPlay = world.phase === 'play';
  const canStartSwingClock = canActPlay && (world.practice || world.clock > 0);

  // FORE! ability (edge-triggered, play phase only).
  if (c.fore && canActPlay && m.foreCd <= 0 && m.yipsT <= 0) {
    triggerFore(world, m);
  }

  // Fart jump ability (edge-triggered, play phase only).
  if (c.fart && canActPlay && !m.airborne && m.fartCd <= 0 && m.yipsT <= 0) {
    triggerFart(world, m, mx, mz);
  }

  // Horse stamina & mounting/dismounting.
  const buckedLocked = world.time < (m.brain.buckUntil || -1);
  const canMount = !m.swing && m.yipsT <= 0 && !c.crouch && !buckedLocked;

  if (m.mounted) {
    m.stamina = Math.max(0, m.stamina - hCfg.drain * dt);
    m.staminaIdle = 0;
    if ((!c.sprint || m.stamina <= 0) && !m.airborne) {
      dismountEntity(world, m, false);
    }
  } else {
    if (c.sprint && canMount && !m.airborne && (m.mountT > 0 || m.stamina >= hCfg.mountMin)) {
      m.mountT += dt;
      if (m.mountT >= hCfg.mountTime) {
        mountEntity(world, m);
      }
    } else {
      m.mountT = 0;
    }

    m.staminaIdle += dt;
    if (m.staminaIdle >= hCfg.regenDelay) {
      m.stamina = Math.min(hCfg.staminaMax, m.stamina + hCfg.regen * dt);
    }
  }

  // Airborne fart-jump arc takes control of position/velocity until landing.
  if (m.airborne && m.brain.fartArc) {
    const arc = m.brain.fartArc;
    arc.t += dt;
    const frac = clamp01(arc.t / arc.T);
    m.y = 4 * arc.H * frac * (1 - frac);
    m.vy = ((4 * arc.H) / arc.T) * (1 - 2 * frac);
    m.vx = arc.vx;
    m.vz = arc.vz;
    if (arc.t >= arc.T) {
      m.y = 0;
      m.vy = 0;
      m.airborne = false;
      m.brain.fartArc = null;
      if (m.mounted && (!c.sprint || m.stamina <= 0)) {
        dismountEntity(world, m, false);
      }
    }
    return {
      vx: m.vx,
      vz: m.vz,
      yaw: arc.yaw,
      pose: 'air',
      poseOpts: {},
      stationary: false,
      airborneOverride: true,
    };
  }

  // Forced Yips spasm.
  if (m.yipsT > 0) {
    return { vx: 0, vz: 0, yaw: m.yaw, pose: 'yips', poseOpts: {}, stationary: true, turnRate: realTurn, accel: 12 };
  }

  // Golf swing charging / release (FIXES_R1 §B.1 6 s cooldown + §A.2 phase/clock gating).
  const sCfg = CONFIG.medhaj.swing;
  if (m.swing) {
    const ball = m.swing.ball;
    if (!ball || ball.state !== 'lie' || !canStartSwingClock) {
      m.swing = null;
    } else if (c.swingHeld) {
      m.swing.hold = Math.min(sCfg.maxHold, m.swing.hold + dt);
      const aimYaw = Number.isFinite(c.faceYaw) ? c.faceYaw : m.yaw;
      const charge = clamp01(m.swing.hold / sCfg.maxHold);
      return {
        vx: 0,
        vz: 0,
        yaw: aimYaw,
        pose: 'swing',
        poseOpts: { charge },
        stationary: true,
        fastTurn: true,
        turnRate: CONFIG.medhaj.chargeTurnRate,
        accel: 12,
      };
    } else {
      // Released swing!
      const hold = m.swing.hold;
      const startX = Number.isFinite(m.swing.startX) ? m.swing.startX : m.x;
      const startZ = Number.isFinite(m.swing.startZ) ? m.swing.startZ : m.z;
      const aimYaw = Number.isFinite(c.faceYaw) ? c.faceYaw : m.yaw;
      m.swing = null;
      if (hold >= sCfg.minHold) {
        const power01 = clamp01((hold - sCfg.minHold) / (sCfg.maxHold - sCfg.minHold));
        m.yaw = aimYaw;
        if (world.ownerOnly) {
          m.followT = 0.6;
          m.swingCdUntil = world.time + sCfg.cooldown;
          m.swingCd = sCfg.cooldown;
          world.netHooks?.onAction?.({
            a: 'swing',
            ballId: ball.id,
            power01,
            yaw: aimYaw,
            x: startX,
            z: startZ,
          });
          return { vx: 0, vz: 0, yaw: aimYaw, pose: 'follow', poseOpts: {}, stationary: true, turnRate: realTurn, accel: 12 };
        }
        const ok = hitBall(world, m, ball, power01, aimYaw, { real: true, aimed: true });
        if (ok) {
          m.followT = 0.6;
          // Real-hit payoffs: refill itch, +25 horse stamina, reveal Marshal for 1.5 s (FIXES_R1 §B.6).
          m.itch = 100;
          m.itchWarned = false;
          m.yipsT = 0;
          m.brain.yipsCooldown = 0;
          m.stamina = Math.min(hCfg.staminaMax, m.stamina + sCfg.staminaRefund);
          const until = world.time + sCfg.revealMarshalSeconds;
          if (world.marshal) {
            world.marshal.revealedUntil = Math.max(world.marshal.revealedUntil, until);
          }
          world.events.emit('reveal', { until });
        }
        return { vx: 0, vz: 0, yaw: aimYaw, pose: 'follow', poseOpts: {}, stationary: true, turnRate: realTurn, accel: 12 };
      }
      // Releasing under minHold cancels cleanly.
    }
  } else if (c.swingHeld && canStartSwingClock && m.followT <= 0 && m.swingCd <= 0 && world.time >= (m.swingCdUntil ?? -1)) {
    const ball = nearestLyingBall(world, m.x, m.z, sCfg.range);
    if (ball) {
      if (m.mounted) dismountEntity(world, m, false);
      m.emote = null;
      m.swing = { ball, hold: 0, startX: m.x, startZ: m.z };
      world.events.emit('swingStart', { entity: m });
      const aimYaw = Number.isFinite(c.faceYaw) ? c.faceYaw : m.yaw;
      return {
        vx: 0,
        vz: 0,
        yaw: aimYaw,
        pose: 'swing',
        poseOpts: { charge: 0 },
        stationary: true,
        fastTurn: true,
        turnRate: CONFIG.medhaj.chargeTurnRate,
        accel: 12,
      };
    }
  }

  // Follow-through timer after hitting a ball.
  if (m.followT > 0 && moveLen < 0.15 && !m.mounted) {
    return { vx: 0, vz: 0, yaw: m.yaw, pose: 'follow', poseOpts: {}, stationary: true, turnRate: realTurn, accel: 12 };
  }

  // Emote toggle (cancelled by movement, sprint, crouch, mount).
  if (c.emote && VALID_EMOTES.has(c.emote) && !m.mounted && !c.crouch && moveLen < 0.08) {
    m.emote = m.emote === c.emote ? null : c.emote;
  }
  if (moveLen >= 0.08 || m.mounted || c.crouch) {
    m.emote = null;
  }

  // Movement velocity (FIXES_R1 §B.4: crouch is stationary — no crouch-sliding).
  const surfMul = speedFactor(surfaceAt(m.x, m.z));
  const crouchHeld = !m.mounted && Boolean(c.crouch);
  const moving = !crouchHeld && moveLen >= 0.05;
  const baseSpeed = m.mounted ? hCfg.speed : m.walkSpeed;
  const vx = moving ? mx * baseSpeed * surfMul : 0;
  const vz = moving ? mz * baseSpeed * surfMul : 0;
  let desiredYaw = moving ? Math.atan2(mx, mz) : m.yaw;

  // Pose selection.
  if (m.mounted) {
    return {
      vx,
      vz,
      yaw: desiredYaw,
      pose: 'ride',
      poseOpts: { speed: m.speed },
      stationary: !moving,
      turnRate: realTurn,
      accel: realAccel,
    };
  }

  // FIXES_R1 §B.3: Stationary Air Horn check runs ABOVE crouch and emote handling!
  if (
    !moving &&
    world.horn &&
    world.time <= world.horn.until &&
    Math.hypot(m.x - world.horn.x, m.z - world.horn.z) <= CONFIG.marshal.horn.radius
  ) {
    desiredYaw = yawTo(m.x, m.z, world.horn.x, world.horn.z);
    return {
      vx: 0,
      vz: 0,
      yaw: desiredYaw,
      pose: 'freeze',
      poseOpts: {},
      stationary: true,
      turnRate: realTurn,
      accel: 14,
    };
  }

  // FIXES_R1 §B.4: Reals inside a FORE! radius auto-play duck for 0.6 s (movement still allowed).
  if (world.time < (m.duckUntil ?? -1)) {
    return {
      vx,
      vz,
      yaw: desiredYaw,
      pose: 'duck',
      poseOpts: {},
      stationary: !moving,
      turnRate: realTurn,
      accel: realAccel,
    };
  }

  // FIXES_R1 §B.4: Crouch is stationary (no crouch-sliding).
  if (crouchHeld) {
    return { vx: 0, vz: 0, yaw: m.yaw, pose: 'crouch', poseOpts: {}, stationary: true, turnRate: realTurn, accel: 12 };
  }

  if (m.emote) {
    return { vx: 0, vz: 0, yaw: m.yaw, pose: m.emote, poseOpts: {}, stationary: true, turnRate: realTurn, accel: 12 };
  }

  if (moving) {
    return {
      vx,
      vz,
      yaw: desiredYaw,
      pose: 'walk',
      poseOpts: { speed: m.speed },
      stationary: false,
      turnRate: realTurn,
      accel: realAccel,
    };
  }

  // FIXES_R1 §B.4: Idle camera orbit drives head yaw (pose 'stare' with lookYaw clamped to ±1.2 rad).
  if (Number.isFinite(c.faceYaw)) {
    const maxLook = CONFIG.medhaj.idleLookMaxRad ?? 1.2;
    const lookYaw = clamp(angleDiff(m.yaw, c.faceYaw), -maxLook, maxLook);
    if (Math.abs(lookYaw) > 0.05) {
      return {
        vx: 0,
        vz: 0,
        yaw: m.yaw,
        pose: 'stare',
        poseOpts: { lookYaw },
        stationary: true,
        turnRate: realTurn,
        accel: realAccel,
      };
    }
  }

  return { vx: 0, vz: 0, yaw: m.yaw, pose: 'idle', poseOpts: {}, stationary: true, turnRate: realTurn, accel: realAccel };
}

// ---------------------------------------------------------------- main tick
/**
 * Update all Medhajs (clones, AI reals, human).
 * Owns movement, collision, soft separation, reactions, abilities, itch/yips, Berserker, and poses.
 */
export function update(world, dt, humanControls) {
  if (!dt || dt <= 0) return;

  if (world.ownerOnly) {
    ensureOwnerEventSync(world);
  }

  const list = world.medhajs;
  const turnRate = CONFIG.medhaj.turnRate;
  const chargeTurnRate = CONFIG.medhaj.chargeTurnRate ?? 8.0;
  const radius = CONFIG.medhaj.radius;
  const berserkScale = CONFIG.berserk.scale;
  const hornActive = !!(world.horn && world.time <= world.horn.until);

  const intents = new Array(list.length);
  if (!world.ownerOnly) {
    beginCloneTick(world, dt);
  }

  // 1. Tick Berserker/cooldown timers and compute intent (desired velocity, yaw, pose) per Medhaj.
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (m.tagged) {
      if (m.berserk) endBerserk(world, m, 'tagged');
      m.exhausted = false;
      m.exhaustedUntil = -1;
      m.vx = 0; m.vz = 0; m.vy = 0; m.y = 0; m.speed = 0;
      m.mounted = false; m.mountT = 0; m.airborne = false;
      m.swing = null; m.emote = null;
      m.pose = 'tagged'; m.poseOpts = {};
      intents[i] = null;
      continue;
    }

    // Authoritative host ticks Berserker / exhausted / swingCd timers for remote reals too.
    if (!world.ownerOnly || m.controller === 'human') {
      tickBerserkTimers(world, m);
    }

    if (m.controller === 'remote' || (world.ownerOnly && m.controller !== 'human')) {
      if (!world.ownerOnly && world.time < (m.berserkTackleUntil ?? -1)) {
        m.pose = 'tackle';
        m.poseOpts = {};
      }
      intents[i] = null;
      continue;
    }

    m.fartCd = Math.max(0, m.fartCd - dt);
    m.foreCd = Math.max(0, m.foreCd - dt);
    m.followT = Math.max(0, m.followT - dt);

    if (m.controller === 'clone') {
      intents[i] = stepClone(world, m, dt);
    } else if (m.controller === 'ai') {
      const ctrl = aiThink(world, m, dt);
      intents[i] = stepReal(world, m, dt, ctrl);
    } else {
      const ctrl = typeof humanControls === 'function' ? humanControls(m) : humanControls;
      intents[i] = stepReal(world, m, dt, ctrl);
    }
  }

  // 2. Integrate velocity, yaw slew, and initial positions.
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    const intent = intents[i];
    if (!intent) continue;

    if (intent.airborneOverride) {
      m.x += m.vx * dt;
      m.z += m.vz * dt;
      m.speed = Math.hypot(m.vx, m.vz);
      m.yaw = normalizeAngle(intent.yaw);
    } else {
      const stopping = intent.vx === 0 && intent.vz === 0;
      const defaultAccel = m.kind === 'real'
        ? CONFIG.medhaj.accel
        : (stopping ? 18 : m.mounted ? 9 : 13);
      const k = intent.accel ?? defaultAccel;
      const alpha = 1 - Math.exp(-k * dt);
      m.vx += (intent.vx - m.vx) * alpha;
      m.vz += (intent.vz - m.vz) * alpha;
      if (stopping && Math.hypot(m.vx, m.vz) < 0.03) {
        m.vx = 0;
        m.vz = 0;
      }

      const prevX = m.x;
      const prevZ = m.z;
      m.x += m.vx * dt;
      m.z += m.vz * dt;

      const rate = intent.turnRate ?? (intent.fastTurn ? chargeTurnRate : turnRate);
      m.yaw = normalizeAngle(slewYaw(m.yaw, intent.yaw, rate * dt));

      // Keep pose speed accurate after velocity update.
      const velSpeed = Math.hypot(m.vx, m.vz);
      m.speed = velSpeed;
      m._prevX = prevX;
      m._prevZ = prevZ;
    }

    m.pose = intent.pose;
    m.poseOpts = intent.poseOpts;
  }

  // 3. Soft separation between Medhajs so crowds don't stack.
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    const ia = intents[i];
    if (a.tagged || a.airborne) continue;
    const rA = a.berserk ? radius * berserkScale : radius;
    for (let j = i + 1; j < list.length; j++) {
      const b = list[j];
      const ib = intents[j];
      if (!ia && !ib) continue;
      if (b.tagged || b.airborne) continue;

      const rB = b.berserk ? radius * berserkScale : radius;
      const sepR = (rA + rB) * 1.1;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const d2 = dx * dx + dz * dz;
      if (d2 >= sepR * sepR) continue;

      const d = Math.sqrt(d2);
      const nx = d > 1e-5 ? dx / d : Math.cos(i + j);
      const nz = d > 1e-5 ? dz / d : Math.sin(i + j);
      const overlap = sepR - d;
      const push = Math.min(overlap, 2.5 * dt);

      const aStill = !ia || (ia.stationary && a.speed < 0.05);
      const bStill = !ib || (ib.stationary && b.speed < 0.05);

      // Never nudge a non-simulated entity, or a stationary entity during an active Air Horn or mid-swing.
      const aPinned = !ia || (aStill && (hornActive || !!a.swing));
      const bPinned = !ib || (bStill && (hornActive || !!b.swing));

      if (aPinned && bPinned) continue;
      if (aPinned) {
        b.x += nx * push;
        b.z += nz * push;
      } else if (bPinned) {
        a.x -= nx * push;
        a.z -= nz * push;
      } else if (aStill && !bStill) {
        b.x += nx * push;
        b.z += nz * push;
      } else if (!aStill && bStill) {
        a.x -= nx * push;
        a.z -= nz * push;
      } else {
        a.x -= nx * push * 0.5;
        a.z -= nz * push * 0.5;
        b.x += nx * push * 0.5;
        b.z += nz * push * 0.5;
      }
    }
  }

  // 4. World collision (trees, bushes, hedges, clubhouse, perimeter, carts) + final speed/pose sync.
  const pos = { x: 0, z: 0 };
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    const intent = intents[i];
    if (!intent) continue;

    pos.x = m.x;
    pos.z = m.z;
    // While mid-airborne on a fart jump, lift y above hedge height (1.6 m) so standing next to a hedge vaults cleanly.
    let colY = m.y;
    if (m.airborne && m.brain && m.brain.fartArc) {
      const f = m.brain.fartArc.t / m.brain.fartArc.T;
      if (f > 0.04 && f < 0.96) colY = Math.max(m.y, 1.8);
    }
    const entR = m.berserk ? radius * berserkScale : radius;
    collide(pos, { r: entR, y: colY, carts: world.carts });
    m.x = pos.x;
    m.z = pos.z;

    if (!intent.airborneOverride) {
      const actualSpeed = Math.hypot(m.x - m._prevX, m.z - m._prevZ) / dt;
      if (intent.stationary && actualSpeed < 0.05) {
        m.speed = 0;
      } else {
        m.speed = Math.min(m.speed, actualSpeed + 0.25);
      }
    }

    if (m.pose === 'walk' || m.pose === 'ride' || m.pose === 'berserk') {
      m.poseOpts = { speed: m.speed };
    }
  }

  // 5. Host-authoritative Berserker tackle check (includes remote Berserkers on host).
  if (!world.ownerOnly && world.phase === 'play' && world.marshal) {
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (!m.tagged && m.berserk) {
        checkBerserkTackle(world, m);
      }
    }
  }
}

export default {
  update,
  spook,
  dismountNear,
  reactFore,
  reactFart,
  canStartBerserk,
  startBerserk,
  endBerserk,
  onBerserkHit,
  onHornBerserk,
  checkBerserkTackle,
};
