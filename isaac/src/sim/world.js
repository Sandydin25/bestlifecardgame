// MEDHAJ — shared simulation state, entity factories and event bus.
// Pure JS (no DOM, no three.js) so the whole sim can run headless in Node (tools/sim.mjs).
// OWNERSHIP: Claude (contract file). Builders may ADD fields to entities in their own modules,
// but must not rename/remove fields defined here without updating SPEC.md §12.

import CONFIG from '../config.js';
import COURSE, { mulberry32 } from '../assets/courseData.js';

export class Emitter {
  constructor() { this.map = new Map(); }
  on(name, fn) { if (!this.map.has(name)) this.map.set(name, new Set()); this.map.get(name).add(fn); return () => this.off(name, fn); }
  off(name, fn) { this.map.get(name)?.delete(fn); }
  emit(name, payload) {
    const s = this.map.get(name); if (s) for (const fn of [...s]) fn(payload);
    const any = this.map.get('*'); if (any) for (const fn of [...any]) fn(name, payload);
  }
}

/**
 * Medhaj entity (clone or real). Positions on the ground plane (x, z); y = height above ground (jumps).
 * yaw: facing; forward vector = (sin(yaw), cos(yaw)).
 */
export function createMedhaj(world, { kind = 'clone', controller = 'clone', x = 0, z = 0, yaw = 0 } = {}) {
  const rng = world.rng;
  const cw = CONFIG.clone.walk;
  const isReal = kind === 'real';
  const [r0, r1] = CONFIG.medhaj.itch.startReserve;
  return {
    id: world.nextId(), type: 'medhaj', kind, controller,
    x, z, y: 0, vx: 0, vz: 0, vy: 0, yaw, speed: 0,
    walkSpeed: isReal ? CONFIG.medhaj.walk : cw[0] + rng() * (cw[1] - cw[0]),
    // render hints (set by sim every tick; game.js copies them onto the rig)
    pose: 'idle', poseOpts: {},
    // movement abilities
    mounted: false, mountT: 0, stamina: CONFIG.medhaj.horse.staminaMax, staminaIdle: 0,
    airborne: false, fartCd: 0, foreCd: 0,
    // golf
    swing: null,          // { ball, hold } while charging; null otherwise
    swingCd: 0,           // per-player swing cooldown (6 s)
    swingCdUntil: -1,     // world.time timestamp for host-authoritative swing cooldown
    followT: 0,           // follow-through timer after a swing (pose 'follow')
    itch: isReal ? 100 * (r0 + rng() * (r1 - r0)) / CONFIG.medhaj.itch.drainSeconds : 100, // staggered start reserve
    itchWarned: false, yipsT: 0,
    // Viking Berserker (FIXES_R1 §C)
    holesScored: 0,       // bitmask of holes personally scored on: bit (hole.n - 1)
    berserk: false,       // true during roar + active chase
    berserkUsed: false,   // once per player per round
    berserkArmor: 0,      // remaining armor hits (1 on start)
    berserkRoarUntil: -1, // rooted roar end time
    berserkUntil: -1,     // active berserk end time
    berserkStaggerUntil: -1, // armor-hit stagger end time
    berserkRootUntil: -1, // air-horn root end time
    berserkTackleUntil: -1, // brief lunge pose after tackle
    exhausted: false,     // post-berserk exhausted state
    exhaustedUntil: -1,
    // reactions
    frozenUntil: -1, hornAt: -1, spookedUntil: -1, duckUntil: -1, stareUntil: -1, stareYaw: 0,
    emote: null,          // 'practice' | 'clap' | 'phone' | 'sit' | 'crouch' | null
    // state
    tagged: false, taggedAt: -1,
    points: 0,            // points scored by this real
    brain: {},            // owned by medhaj.js / aiMedhaj.js
  };
}

export function createMarshal(world, { controller = 'ai', x = COURSE.MARSHAL_START.x, z = COURSE.MARSHAL_START.z, yaw = COURSE.MARSHAL_START.yaw } = {}) {
  const shots = CONFIG.shots(world.reals);
  return {
    id: world.nextId(), type: 'marshal', controller,
    x, z, y: 0, vx: 0, vz: 0, yaw, pitch: 0, speed: 0,
    shots, startShots: shots, reload: 0,
    sprintLeft: CONFIG.marshal.sprintSeconds, sprinting: false,
    inCart: null, cartT: 0,
    hornCd: 0, flagsLeft: CONFIG.flagCount(world.reals), flagT: 0,
    zoom: false, aiming: false,
    stunnedUntil: -1,     // Berserker tackle stun (rooted, no shooting, 0.3x look)
    tackleImmuneUntil: -1,// 1.5 s immunity after tackle stun
    revealedUntil: -1,    // Medhaj-side reveal (after a real hit) — HUD/outline shows Marshal through cover
    pose: 'idle', poseOpts: {},
    brain: {},            // owned by aiMarshal.js
  };
}

/** Golf ball. state: 'lie' (waiting at a site) | 'flight' | 'roll' | 'rest' | 'sunk' | 'gone'. */
export function createBall(world, { x, z, siteId = -1, spot = -1 }) {
  return {
    id: world.nextId(), type: 'ball', state: 'lie',
    x, y: COURSE.heightAt(x, z), z, vx: 0, vy: 0, vz: 0,
    siteId, spot,
    hitBy: null, real: false, aimed: false, launchX: 0, launchZ: 0, flightDist: 0,
    trailVisible: false, scored: false, restT: 0,
  };
}

export function createProjectile(world, { x, y, z, vx, vy, vz, ownerId }) {
  return { id: world.nextId(), type: 'projectile', x, y, z, vx, vy, vz, life: 0, ownerId, dead: false };
}

export function createFlag(world, { x, z }) {
  return { id: world.nextId(), type: 'flag', x, z, radius: CONFIG.marshal.flags.radius, pingedUntil: -1 };
}

export function createCart(world, { id, x, z, yaw }) {
  return { id: world.nextId(), cartIndex: id, type: 'cart', x, z, yaw, speed: 0, driver: null };
}

/**
 * Build a fresh world. humanRole: 'medhaj' | 'marshal' | 'none' (all-AI, used by tools/sim.mjs and Practice).
 * Spawns the herd (clones grouped around ball sites + wanderers), hides reals inside herds,
 * creates the Marshal at the clubhouse, carts, and the initial ball layout is done by golf.js (initBalls).
 */
export function createWorld({ seed = (Math.random() * 2 ** 31) | 0, humanRole = 'medhaj', difficulty = 'normal', reals = CONFIG.round.defaultReals, clones, roundSeconds = CONFIG.round.seconds, parPerReal, settings = null, practice = false, net = null } = {}) {
  const rng = mulberry32(seed);
  let idc = 1;
  const medhajUids = net && Array.isArray(net.medhajUids) ? net.medhajUids : null;
  const realCount = medhajUids && medhajUids.length > 0 ? medhajUids.length : reals;
  const resolvedParPerReal =
    Number.isFinite(parPerReal) ? parPerReal
    : Number.isFinite(settings?.parPerReal) ? settings.parPerReal
    : Number.isFinite(net?.parPerReal) ? net.parPerReal
    : CONFIG.round.parPerRealDefault;

  // FIXES_R1 §B.5: with <= 2 reals, pick 2 active holes deterministically via world.rng.
  const allHoleNums = COURSE.HOLES.map((h) => h.n);
  let activeHoles;
  if (!practice && realCount <= CONFIG.round.smallRoomMaxReals && allHoleNums.length > CONFIG.round.smallRoomActiveHoles) {
    const holePool = [...allHoleNums];
    while (holePool.length > CONFIG.round.smallRoomActiveHoles) {
      holePool.splice(Math.floor(rng() * holePool.length), 1);
    }
    activeHoles = holePool;
  } else {
    activeHoles = [...allHoleNums];
  }

  let resolvedRole = humanRole;
  if (net) {
    if (net.authoritative) resolvedRole = 'none';
    else if (net.myUid && net.myUid === net.marshalUid) resolvedRole = 'marshal';
    else if (net.myUid && medhajUids && medhajUids.includes(net.myUid)) resolvedRole = 'medhaj';
    else resolvedRole = 'spectate';
  }
  const world = {
    config: CONFIG, course: COURSE, rng, seed,
    humanRole: resolvedRole, difficulty, practice,
    reals: realCount, cloneCount: clones ?? CONFIG.clones(realCount),
    parPerReal: resolvedParPerReal,
    activeHoles,
    time: 0, phase: 'teeoff', phaseTime: 0,
    clock: roundSeconds, roundSeconds,
    result: null, // { winner: 'medhajs' | 'marshal', reason: string }
    team: { score: 0, par: CONFIG.par(realCount, resolvedParPerReal), humanPoints: 0, aiPoints: 0 },
    goldenPin: null,
    activeBerserkerId: null,
    berserkUsedCount: 0,
    medhajs: [], marshal: null, balls: [], projectiles: [], flags: [], carts: [],
    human: null,
    horn: null,     // { x, z, at, until } while an air-horn freeze is active
    events: new Emitter(),
    nextId: () => idc++,
    ownerOnly: Boolean(net && !net.authoritative),
    netHooks: null,
    net: net ? {
      myUid: net.myUid ?? null,
      marshalUid: net.marshalUid ?? null,
      medhajUids: medhajUids ? [...medhajUids] : [],
      authoritative: Boolean(net.authoritative),
      entityByUid: new Map(),
      uidByEntityId: new Map(),
    } : null,
  };

  // herd spawn: ~60% of clones in groups of 3–6 around active ball sites / herd anchors, rest scattered
  const activeSites = COURSE.BALL_SITES.filter((s) => activeHoles.includes(s.hole));
  const anchors = (activeSites.length > 0 ? activeSites : COURSE.BALL_SITES).map((s) => ({ x: s.x, z: s.z }));
  for (let i = 0; i < 6; i++) anchors.push(COURSE.randomPoint(rng, (x, z) => COURSE.surfaceAt(x, z) !== 'green'));
  const spots = [];
  for (let i = 0; i < world.cloneCount + realCount; i++) {
    const grouped = rng() < 0.62;
    const p = grouped ? COURSE.randomPoint(rng, null, anchors[Math.floor(rng() * anchors.length)], 10)
                      : COURSE.randomPoint(rng, (x, z) => Math.hypot(x - COURSE.MARSHAL_START.x, z - COURSE.MARSHAL_START.z) > 25);
    spots.push({ ...p, grouped });
  }
  // pick real spawn slots among grouped spots with ≥2 neighbors within 8 m (never isolated)
  const crowded = spots.map((p, i) => i).filter((i) => spots[i].grouped && spots.filter((q) => Math.hypot(q.x - spots[i].x, q.z - spots[i].z) < 8).length >= 3);
  const pool = crowded.length >= realCount ? crowded : spots.map((p, i) => i);
  const realSlots = new Set();
  while (realSlots.size < realCount) realSlots.add(pool[Math.floor(rng() * pool.length)]);
  let realIndex = 0;
  spots.forEach((p, i) => {
    const isReal = realSlots.has(i);
    let controller = 'clone';
    let uid = null;
    if (isReal) {
      if (world.net) {
        uid = world.net.medhajUids[realIndex] ?? null;
        controller = (!world.net.authoritative && uid && uid === world.net.myUid) ? 'human' : 'remote';
      } else {
        controller = resolvedRole === 'medhaj' && realIndex === 0 ? 'human' : 'ai';
      }
    }
    const m = createMedhaj(world, { kind: isReal ? 'real' : 'clone', controller, x: p.x, z: p.z, yaw: rng() * Math.PI * 2 });
    if (isReal) {
      realIndex++;
      if (uid) {
        m.uid = uid;
        world.net.entityByUid.set(uid, m);
        world.net.uidByEntityId.set(m.id, uid);
      }
    }
    world.medhajs.push(m);
    if (controller === 'human') world.human = m;
  });

  const marshalCtrl = world.net
    ? ((!world.net.authoritative && world.net.marshalUid && world.net.marshalUid === world.net.myUid) ? 'human' : 'remote')
    : (resolvedRole === 'marshal' ? 'human' : 'ai');
  world.marshal = createMarshal(world, { controller: marshalCtrl });
  if (world.net && world.net.marshalUid) {
    world.marshal.uid = world.net.marshalUid;
    world.net.entityByUid.set(world.net.marshalUid, world.marshal);
    world.net.uidByEntityId.set(world.marshal.id, world.net.marshalUid);
  }
  if (marshalCtrl === 'human') world.human = world.marshal;
  world.carts = COURSE.CARTS.map((c) => createCart(world, c));
  return world;
}

export const reals = (world) => world.medhajs.filter((m) => m.kind === 'real');
export const aliveReals = (world) => world.medhajs.filter((m) => m.kind === 'real' && !m.tagged);
export const clones = (world) => world.medhajs.filter((m) => m.kind === 'clone' && !m.tagged);
export const isHoleActive = (world, holeN) => !world?.activeHoles || world.activeHoles.length === 0 || world.activeHoles.includes(holeN);
export const requiredHolesMask = (world) => {
  const active = Array.isArray(world?.activeHoles) && world.activeHoles.length > 0
    ? world.activeHoles
    : COURSE.HOLES.map((h) => h.n);
  let mask = 0;
  for (const n of active) mask |= (1 << (n - 1));
  return mask;
};
export const forward = (yaw) => ({ x: Math.sin(yaw), z: Math.cos(yaw) });
export const yawTo = (fx, fz, tx, tz) => Math.atan2(tx - fx, tz - fz);
export const angleDiff = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };
export const rand = (rng, [a, b]) => a + rng() * (b - a);

export default { createWorld, createMedhaj, createMarshal, createBall, createProjectile, createFlag, createCart, Emitter, isHoleActive, requiredHolesMask };
