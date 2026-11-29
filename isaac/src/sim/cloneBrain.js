// MEDHAJ — Realistic clone AI: steering-based locomotion, look-ahead obstacle & hazard
// avoidance, per-clone personality, dynamic social groups (leader/follower, chat, split/merge),
// personal space, believable idles (head-look glances, shade sitting, ball watching, green-facing
// practice swings), and staggered human-like reactions with gradual return to calm.
// Pure JS (no DOM, no three.js, no window). Deterministic (world.rng only).

import CONFIG from '../config.js';
import {
  BOUNDS, CLUBHOUSE, BUNKERS, PONDS, CREEK, BRIDGE, BALL_SITES, HOLES, TREES, COLLIDERS,
  surfaceAt, speedFactor, isWalkable, randomPoint, nearestHole, inWater, distToSeg, lineOfSight,
} from '../assets/courseData.js';
import { hitBall } from './golf.js';
import { yawTo, angleDiff, rand, isHoleActive } from './world.js';

const CLONE_R = CONFIG.medhaj.radius; // 0.35
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (e0, e1, x) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

// ------------------------------------------------------------------ static course spatial index
// Read-only, built once at module load from courseData.js for O(1) look-ahead avoidance.
const OBS_CELL = 10;
const OBS_GRID = new Map();
const obsKey = (i, j) => (i + 500) * 1000 + (j + 500);

const STATIC_CIRCLES = [];
const STATIC_SEGS = [];
const STATIC_BUNKERS = [];
const SHADE_TREES = [];
const CREEK_SEGS = [];

(function buildStaticIndex() {
  const addCell = (minX, maxX, minZ, maxZ, kind, item) => {
    const i0 = Math.floor(minX / OBS_CELL);
    const i1 = Math.floor(maxX / OBS_CELL);
    const j0 = Math.floor(minZ / OBS_CELL);
    const j1 = Math.floor(maxZ / OBS_CELL);
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const k = obsKey(i, j);
        let cell = OBS_GRID.get(k);
        if (!cell) {
          cell = { circles: [], segs: [], bunkers: [], trees: [] };
          OBS_GRID.set(k, cell);
        }
        cell[kind].push(item);
      }
    }
  };

  for (const c of COLLIDERS.circles) {
    if (c.sightOnly || c.pin) continue;
    const item = { x: c.x, z: c.z, r: c.r, _s: 0 };
    STATIC_CIRCLES.push(item);
    addCell(c.x - c.r, c.x + c.r, c.z - c.r, c.z + c.r, 'circles', item);
  }

  for (const s of COLLIDERS.segs) {
    const dx = s.bx - s.ax;
    const dz = s.bz - s.az;
    const l2 = dx * dx + dz * dz || 1e-9;
    const len = Math.sqrt(l2);
    const item = {
      ax: s.ax, az: s.az, bx: s.bx, bz: s.bz,
      dx, dz, l2, len,
      ux: dx / len, uz: dz / len,
      r: s.r, _s: 0,
    };
    STATIC_SEGS.push(item);
    addCell(
      Math.min(s.ax, s.bx) - s.r, Math.max(s.ax, s.bx) + s.r,
      Math.min(s.az, s.bz) - s.r, Math.max(s.az, s.bz) + s.r,
      'segs', item
    );
  }

  for (const b of BUNKERS) {
    const item = { x: b.x, z: b.z, r: b.r, _s: 0 };
    STATIC_BUNKERS.push(item);
    addCell(b.x - b.r, b.x + b.r, b.z - b.r, b.z + b.r, 'bunkers', item);
  }

  for (const t of TREES) {
    if (!t.inside) continue;
    const item = { x: t.x, z: t.z, r: 0.45 * t.s, s: t.s, kind: t.kind, _s: 0 };
    SHADE_TREES.push(item);
    addCell(t.x - 1, t.x + 1, t.z - 1, t.z + 1, 'trees', item);
  }

  for (let i = 0; i < CREEK.pts.length - 1; i++) {
    const a = CREEK.pts[i];
    const b = CREEK.pts[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const l2 = dx * dx + dz * dz || 1e-9;
    CREEK_SEGS.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, dx, dz, l2 });
  }
})();

let _obsStamp = 1;
const _qCircles = [];
const _qSegs = [];
const _qBunkers = [];

function queryObstacles(x, z, r) {
  _obsStamp = (_obsStamp + 1) | 0;
  if (_obsStamp === 0) _obsStamp = 1;
  const st = _obsStamp;
  _qCircles.length = 0;
  _qSegs.length = 0;
  _qBunkers.length = 0;

  const i0 = Math.floor((x - r) / OBS_CELL);
  const i1 = Math.floor((x + r) / OBS_CELL);
  const j0 = Math.floor((z - r) / OBS_CELL);
  const j1 = Math.floor((z + r) / OBS_CELL);

  for (let i = i0; i <= i1; i++) {
    for (let j = j0; j <= j1; j++) {
      const cell = OBS_GRID.get(obsKey(i, j));
      if (!cell) continue;
      const cs = cell.circles;
      for (let k = 0; k < cs.length; k++) {
        const c = cs[k];
        if (c._s !== st) { c._s = st; _qCircles.push(c); }
      }
      const ss = cell.segs;
      for (let k = 0; k < ss.length; k++) {
        const s = ss[k];
        if (s._s !== st) { s._s = st; _qSegs.push(s); }
      }
      const bs = cell.bunkers;
      for (let k = 0; k < bs.length; k++) {
        const b = bs[k];
        if (b._s !== st) { b._s = st; _qBunkers.push(b); }
      }
    }
  }
}

// ------------------------------------------------------------------ dynamic Medhaj spatial hash
const MED_CELL = 6;
const medKey = (i, j) => (i + 500) * 1000 + (j + 500);

function rebuildMedhajGrid(world) {
  let grid = world._cloneGrid;
  if (!grid) {
    grid = new Map();
    world._cloneGrid = grid;
  } else {
    for (const arr of grid.values()) arr.length = 0;
  }

  const list = world.medhajs;
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (m.tagged || m.airborne) continue;
    const k = medKey(Math.floor(m.x / MED_CELL), Math.floor(m.z / MED_CELL));
    let cell = grid.get(k);
    if (!cell) {
      cell = [];
      grid.set(k, cell);
    }
    cell.push(m);
  }
}

function scanInterestingBalls(world) {
  let arr = world._cloneInterestingBalls;
  if (!arr) {
    arr = [];
    world._cloneInterestingBalls = arr;
  }
  arr.length = 0;
  const balls = world.balls;
  for (let i = 0; i < balls.length; i++) {
    const b = balls[i];
    if (b.state === 'flight' || b.state === 'roll' || (b.state === 'rest' && b.restT < 1.8)) {
      arr.push(b);
    }
  }
}

// ------------------------------------------------------------------ geometry & routing helpers
function onBridgeZone(x, z, padL = 1.6) {
  return Math.abs(x - BRIDGE.x) <= BRIDGE.halfW + 0.5 && Math.abs(z - BRIDGE.z) <= BRIDGE.halfL + padL;
}

function activeSitesFor(world) {
  if (!world?.activeHoles || world.activeHoles.length === 0) return BALL_SITES;
  const filtered = BALL_SITES.filter((s) => isHoleActive(world, s.hole));
  return filtered.length > 0 ? filtered : BALL_SITES;
}

function nearestActiveHole(world, x, z) {
  let best = null;
  let bd = Infinity;
  for (let i = 0; i < HOLES.length; i++) {
    const h = HOLES[i];
    if (!isHoleActive(world, h.n)) continue;
    const d = Math.hypot(x - h.green.x, z - h.green.z);
    if (d < bd) { bd = d; best = h; }
  }
  return best || nearestHole(x, z).hole;
}

function isNearBallSite(world, x, z, maxDist = 9) {
  const sites = activeSitesFor(world);
  for (let i = 0; i < sites.length; i++) {
    const s = sites[i];
    if (Math.hypot(x - s.x, z - s.z) <= maxDist) return s;
  }
  return null;
}

function isCleanPoint(x, z, r = CLONE_R + 0.55) {
  if (x < BOUNDS.minX + 4.5 || x > BOUNDS.maxX - 4.5 || z < BOUNDS.minZ + 4.5 || z > BOUNDS.maxZ - 4.5) {
    return false;
  }
  if (inWater(x, z, 1.2)) return false;
  const surf = surfaceAt(x, z);
  if (surf === 'bunker' || surf === 'oob' || surf === 'water') return false;
  if (!isWalkable(x, z, r)) return false;
  return true;
}

function pickCleanPoint(rng, near, radius, filter) {
  for (let tries = 0; tries < 40; tries++) {
    let x, z;
    if (near) {
      const a = rng() * Math.PI * 2;
      const d = Math.sqrt(rng()) * radius;
      x = near.x + Math.cos(a) * d;
      z = near.z + Math.sin(a) * d;
    } else {
      x = BOUNDS.minX + 6 + rng() * (BOUNDS.maxX - BOUNDS.minX - 12);
      z = BOUNDS.minZ + 6 + rng() * (BOUNDS.maxZ - BOUNDS.minZ - 12);
    }
    if (!isCleanPoint(x, z)) continue;
    if (filter && !filter(x, z)) continue;
    return { x, z };
  }
  return randomPoint(rng, filter, near, radius);
}

function segIntersectsBox(ax, az, bx, bz, minX, maxX, minZ, maxZ) {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dz = bz - az;
  const p0 = -dx, p1 = dx, p2 = -dz, p3 = dz;
  const q0 = ax - minX, q1 = maxX - ax, q2 = az - minZ, q3 = maxZ - az;
  const ps = [p0, p1, p2, p3];
  const qs = [q0, q1, q2, q3];
  for (let i = 0; i < 4; i++) {
    if (ps[i] === 0) {
      if (qs[i] < 0) return false;
    } else {
      const t = qs[i] / ps[i];
      if (ps[i] < 0) {
        if (t > t1) return false;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return false;
        if (t < t1) t1 = t;
      }
    }
  }
  return t0 <= t1;
}

function segIntersectsSeg(ax, az, bx, bz, cx, cz, dx, dz) {
  const o = (px, pz, qx, qz, rx, rz) => {
    const v = (qx - px) * (rz - pz) - (qz - pz) * (rx - px);
    return v > 1e-6 ? 1 : v < -1e-6 ? -1 : 0;
  };
  return (
    o(ax, az, bx, bz, cx, cz) !== o(ax, az, bx, bz, dx, dz) &&
    o(cx, cz, dx, dz, ax, az) !== o(cx, cz, dx, dz, bx, bz)
  );
}

/**
 * Compute an optional single intermediate detour waypoint if the straight path
 * crosses the clubhouse, pond, creek, or a hedge segment.
 */
function computeDetour(rng, ax, az, bx, bz) {
  // 1) Clubhouse detour
  const padC = 1.9;
  if (segIntersectsBox(ax, az, bx, bz, CLUBHOUSE.minX - padC, CLUBHOUSE.maxX + padC, CLUBHOUSE.minZ - padC, CLUBHOUSE.maxZ + padC)) {
    const corners = [
      { x: CLUBHOUSE.minX - 3.2, z: CLUBHOUSE.minZ - 3.2 },
      { x: CLUBHOUSE.maxX + 3.2, z: CLUBHOUSE.minZ - 3.2 },
      { x: CLUBHOUSE.minX - 3.2, z: CLUBHOUSE.maxZ + 3.2 },
      { x: CLUBHOUSE.maxX + 3.2, z: CLUBHOUSE.maxZ + 3.2 },
    ];
    let best = null;
    let bestD = Infinity;
    for (let i = 0; i < corners.length; i++) {
      const c = corners[i];
      const d = Math.hypot(c.x - ax, c.z - az) + Math.hypot(bx - c.x, bz - c.z);
      if (d < bestD) { bestD = d; best = c; }
    }
    if (best) return { x: best.x + (rng() - 0.5) * 1.4, z: best.z + (rng() - 0.5) * 1.4 };
  }

  // 2) Creek crossing -> route over the footbridge
  for (let i = 0; i < CREEK_SEGS.length; i++) {
    const s = CREEK_SEGS[i];
    if (segIntersectsSeg(ax, az, bx, bz, s.ax, s.az, s.bx, s.bz)) {
      if (!onBridgeZone(ax, az, 0.5) && !onBridgeZone(bx, bz, 0.5)) {
        return {
          x: BRIDGE.x + (rng() - 0.5) * 1.8,
          z: BRIDGE.z + (az < BRIDGE.z ? -0.8 : 0.8),
        };
      }
    }
  }

  // 3) Pond detour
  for (let i = 0; i < PONDS.length; i++) {
    const p = PONDS[i];
    const d = distToSeg(p.x, p.z, ax, az, bx, bz);
    if (d < Math.max(p.rx, p.rz) + 1.2) {
      const north = { x: p.x + (rng() - 0.5) * 3, z: p.z - p.rz - 3.0 };
      const south = { x: p.x + (rng() - 0.5) * 3, z: p.z + p.rz + 3.0 };
      const dn = Math.hypot(north.x - ax, north.z - az) + Math.hypot(bx - north.x, bz - north.z);
      const ds = Math.hypot(south.x - ax, south.z - az) + Math.hypot(bx - south.x, bz - south.z);
      return dn <= ds ? north : south;
    }
  }

  // 4) Hedge segment detour (check hedges in bounding box of segment)
  let bestHedge = null;
  let bestT = Infinity;
  for (let i = 0; i < STATIC_SEGS.length; i++) {
    const s = STATIC_SEGS[i];
    const ex = s.ux * (s.r + 0.9);
    const ez = s.uz * (s.r + 0.9);
    if (segIntersectsSeg(ax, az, bx, bz, s.ax - ex, s.az - ez, s.bx + ex, s.bz + ez)) {
      const mx = (s.ax + s.bx) * 0.5;
      const mz = (s.az + s.bz) * 0.5;
      const d = Math.hypot(mx - ax, mz - az);
      if (d < bestT) { bestT = d; bestHedge = s; }
    }
  }
  if (bestHedge) {
    const s = bestHedge;
    const endA = { x: s.ax - s.ux * 2.4, z: s.az - s.uz * 2.4 };
    const endB = { x: s.bx + s.ux * 2.4, z: s.bz + s.uz * 2.4 };
    const aOk = isCleanPoint(endA.x, endA.z, CLONE_R + 0.35);
    const bOk = isCleanPoint(endB.x, endB.z, CLONE_R + 0.35);
    const dA = aOk ? Math.hypot(endA.x - ax, endA.z - az) + Math.hypot(bx - endA.x, bz - endA.z) : Infinity;
    const dB = bOk ? Math.hypot(endB.x - ax, endB.z - az) + Math.hypot(bx - endB.x, bz - endB.z) : Infinity;
    if (dA < Infinity || dB < Infinity) {
      return dA <= dB ? endA : endB;
    }
  }

  return null;
}

function findShadeSpot(rng, x, z, maxDist = 20) {
  let best = null;
  let bestScore = Infinity;
  for (let i = 0; i < SHADE_TREES.length; i++) {
    const t = SHADE_TREES[i];
    const d = Math.hypot(t.x - x, t.z - z);
    if (d > maxDist || d < 0.5) continue;
    const sc = d + rng() * 6;
    if (sc < bestScore) {
      bestScore = sc;
      best = t;
    }
  }
  if (!best) return null;
  for (let tries = 0; tries < 10; tries++) {
    const ang = rng() * Math.PI * 2;
    const dist = Math.max(best.r + 1.25, 1.7 + rng() * 1.1);
    const sx = best.x + Math.cos(ang) * dist;
    const sz = best.z + Math.sin(ang) * dist;
    if (isCleanPoint(sx, sz, CLONE_R + 0.45)) {
      return { x: sx, z: sz, faceYaw: Math.atan2(sx - best.x, sz - best.z) };
    }
  }
  return null;
}

// ------------------------------------------------------------------ personality & state selection
const ARCHETYPES = [
  { name: 'golfNut',    mult: { wander: 0.9, idle: 0.85, practice: 1.75, crouch: 1.4, phone: 0.6, sit: 0.6, clap: 1.1, rideFun: 0.8 } },
  { name: 'stroller',   mult: { wander: 1.35, idle: 1.0, practice: 0.85, crouch: 0.8, phone: 0.9, sit: 0.7, clap: 0.8, rideFun: 1.1 } },
  { name: 'phoneGuy',   mult: { wander: 0.9, idle: 1.1, practice: 0.8, crouch: 0.7, phone: 2.1, sit: 1.1, clap: 0.7, rideFun: 0.6 } },
  { name: 'lounger',    mult: { wander: 0.8, idle: 1.15, practice: 0.8, crouch: 1.0, phone: 1.0, sit: 2.0, clap: 0.7, rideFun: 0.5 } },
  { name: 'hypeFan',    mult: { wander: 1.0, idle: 0.9, practice: 1.1, crouch: 0.8, phone: 0.7, sit: 0.6, clap: 2.2, rideFun: 1.5 } },
  { name: 'observer',   mult: { wander: 0.95, idle: 1.55, practice: 1.0, crouch: 1.2, phone: 0.9, sit: 0.9, clap: 0.8, rideFun: 0.7 } },
];

export function initCloneBrain(world, m) {
  const rng = world.rng;
  if (!m.brain) m.brain = {};
  const b = m.brain;
  if (b.init) return;

  b.init = true;
  b.steerSign = rng() < 0.5 ? 1 : -1;
  b.stuckT = 0;
  b.lastX = m.x;
  b.lastZ = m.z;
  b.moveTime = 0;
  b.wanderAng = 0;
  b.legCurve = 0;
  b.legPace = 1.0;
  b.pacePhase = rng() * Math.PI * 2;
  b.viaX = null;
  b.viaZ = null;

  // Personality traits (deterministic from world.rng)
  const arch = ARCHETYPES[Math.floor(rng() * ARCHETYPES.length)];
  b.personality = {
    archetype: arch.name,
    mult: arch.mult,
    pace: 0.92 + rng() * 0.18,         // personal pace factor around m.walkSpeed (keeps clones near human 2.7 m/s)
    sociability: 0.18 + rng() * 0.82,  // likelihood of joining/staying in groups
    alertness: 0.7 + rng() * 0.6,      // glance frequency & reaction sharpness
  };

  // Social group membership
  b.groupId = 0;
  b.slotSide = 0;
  b.slotBack = 0;
  b.hangX = m.x;
  b.hangZ = m.z;
  b.hangYaw = m.yaw;

  // Glance / idle micro-behavior state
  b.curLookYaw = 0;
  b.glance = null; // { targetYaw, until, mode, entityId? }
  b.nextGlanceAt = world.time + 0.8 + rng() * 2.5;
  b.marshalGlanceCd = 1.5 + rng() * 4;
  b.shiftYawAt = world.time + 2.5 + rng() * 4;
  b.shadeTarget = null;

  // Calm-down state after spook/FORE!
  b.calmDown = null;
  b.spookLook = null;
  b.foreDuckAt = -1;
  b.stareStartAt = -1;

  const startState = pickWeightedState(rng, b, true);
  enterCloneState(world, m, startState === 'rideFun' ? 'idle' : startState, true, null);
}

function pickWeightedState(rng, b, allowWander = true, nearSite = false) {
  const base = CONFIG.clone.weights;
  const mult = b.personality?.mult || ARCHETYPES[0].mult;
  let total = 0;
  const entries = [];
  for (const k in base) {
    if (!allowWander && (k === 'wander' || k === 'rideFun')) continue;
    let w = base[k] * (mult[k] ?? 1);
    if (nearSite && (k === 'practice' || k === 'crouch')) w *= 1.55;
    if (w > 0) {
      total += w;
      entries.push([k, w]);
    }
  }
  let r = rng() * total;
  for (let i = 0; i < entries.length; i++) {
    r -= entries[i][1];
    if (r <= 0) return entries[i][0];
  }
  return 'idle';
}

function pickWanderDestination(world, m) {
  const rng = world.rng;
  const r = rng();

  if (r < CONFIG.clone.herdToNeighbor) {
    let other = null;
    let count = 0;
    const list = world.medhajs;
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (o.id === m.id || o.kind !== 'clone' || o.tagged) continue;
      if (Math.hypot(o.x - m.x, o.z - m.z) < 28) {
        count++;
        if (rng() * count < 1) other = o;
      }
    }
    if (other) {
      return { pt: pickCleanPoint(rng, other, 5.5), toSite: false };
    }
  }

  if (r < CONFIG.clone.herdToNeighbor + CONFIG.clone.herdToBallSite) {
    const sites = activeSitesFor(world);
    let site;
    if (rng() < 0.85) {
      // Pick randomly among the 3 closest active ball sites
      const sorted = [];
      for (let i = 0; i < sites.length; i++) {
        const s = sites[i];
        sorted.push({ s, d: Math.hypot(s.x - m.x, s.z - m.z) });
      }
      sorted.sort((a, b) => a.d - b.d);
      const poolN = Math.min(3, sorted.length);
      site = sorted[Math.floor(rng() * poolN)].s;
    } else {
      site = sites[Math.floor(rng() * sites.length)];
    }
    return { pt: pickCleanPoint(rng, site, 7.0), toSite: true };
  }

  const [dMin, dMax] = CONFIG.clone.wanderDist;
  const pt = pickCleanPoint(
    rng,
    m,
    dMax,
    (x, z) => Math.hypot(x - m.x, z - m.z) >= dMin
  );
  return { pt, toSite: false };
}

function setLegTarget(world, m, tx, tz, toSite, partial = false) {
  const rng = world.rng;
  const b = m.brain;
  b.targetX = tx;
  b.targetZ = tz;
  b.toSite = toSite;
  b.moveTime = partial ? 0.4 : 0;
  b.legCurve = (rng() - 0.5) * 0.38;
  // Per-leg stroll vs purposeful speed variation (stays authentic to human walk 2.7 m/s)
  b.legPace = 0.84 + rng() * 0.28;

  const detour = computeDetour(rng, m.x, m.z, tx, tz);
  if (detour) {
    b.viaX = detour.x;
    b.viaZ = detour.z;
  } else {
    b.viaX = null;
    b.viaZ = null;
  }

  const dist = Math.hypot(tx - m.x, tz - m.z);
  const effSpd = Math.max(2.0, m.walkSpeed * b.legPace);
  const fullT = clamp(dist / effSpd + 3.0, 3.0, 12.0);
  b.stateT = partial ? fullT * (0.25 + rng() * 0.75) : fullT;
  b.faceYaw = yawTo(m.x, m.z, tx, tz);
}

function enterCloneState(world, m, stateName, partial = false, helpers = null) {
  const rng = world.rng;
  const b = m.brain;

  if (b.state === 'rideFun' && stateName !== 'rideFun' && m.mounted && helpers) {
    helpers.dismountEntity(world, m, false);
  }

  b.state = stateName;
  b.stuckT = 0;
  b.lastX = m.x;
  b.lastZ = m.z;
  b.toSite = false;
  b.shadeTarget = null;
  b.viaX = null;
  b.viaZ = null;

  if (stateName === 'wander') {
    const { pt, toSite } = pickWanderDestination(world, m);
    setLegTarget(world, m, pt.x, pt.z, toSite, partial);
    return;
  }

  const range = CONFIG.clone.durations[stateName] || [2, 4];
  const dur = rand(rng, range);
  b.stateT = partial ? dur * (0.2 + rng() * 0.8) : dur;

  if (stateName === 'rideFun') {
    if (world.phase === 'teeoff') {
      b.state = 'idle';
      b.faceYaw = m.yaw;
      return;
    }
    b.rideYaw = m.yaw + (rng() - 0.5) * 1.4;
    if (!partial && helpers) helpers.mountEntity(world, m);
    else m.mounted = true;
    return;
  }

  // Sit in shade under a nearby tree when choosing 'sit'
  if (stateName === 'sit' && !partial && rng() < 0.68) {
    const shade = findShadeSpot(rng, m.x, m.z, 18);
    if (shade && Math.hypot(shade.x - m.x, shade.z - m.z) > 1.8) {
      b.shadeTarget = shade;
      b.state = 'goShade';
      setLegTarget(world, m, shade.x, shade.z, false, false);
      return;
    } else if (shade) {
      b.faceYaw = shade.faceYaw;
      return;
    }
  }

  // Near a ball site, face the nearest active green
  if (CONFIG.clone.faceGreenAtSite && isNearBallSite(world, m.x, m.z, 9)) {
    const nh = nearestActiveHole(world, m.x, m.z);
    b.faceYaw = yawTo(m.x, m.z, nh.green.x, nh.green.z) + (rng() - 0.5) * 0.25;
  } else {
    b.faceYaw = m.yaw + (rng() - 0.5) * 1.25;
  }
}

// ------------------------------------------------------------------ social groups (2–5 clones)
function isCalmForGroup(world, m) {
  if (!m || m.tagged || m.kind !== 'clone' || m.controller !== 'clone') return false;
  const b = m.brain;
  if (!b || !b.init) return false;
  if (m.mounted || m.airborne) return false;
  if (world.time < m.frozenUntil || world.time < m.spookedUntil || world.time < m.duckUntil || world.time < m.stareUntil) return false;
  if (b.shank || b.spookPending || b.hornPending || b.foreScatter || b.calmDown) return false;
  return true;
}

function assignFollowerSlots(rng, group) {
  // Staggered loose cluster beside and slightly behind the leader (never a conga line!)
  group.slots = Object.create(null);
  let idx = 0;
  for (let i = 0; i < group.memberIds.length; i++) {
    const id = group.memberIds[i];
    if (id === group.leaderId) continue;
    const sideSign = idx % 2 === 0 ? 1 : -1;
    const tier = Math.floor(idx / 2);
    group.slots[id] = {
      side: sideSign * (1.85 + tier * 1.05 + rng() * 0.85),
      back: -(0.45 + tier * 1.45 + rng() * 0.95),
    };
    idx++;
  }
}

function assignHangoutSpots(world, group, byId) {
  const rng = world.rng;
  const leader = byId.get(group.leaderId);
  if (!leader) return;

  // Use average centroid of members so nobody has to cross through the group to sit/stand
  let cx = 0;
  let cz = 0;
  let cnt = 0;
  const members = [];
  for (let i = 0; i < group.memberIds.length; i++) {
    const m = byId.get(group.memberIds[i]);
    if (m && m.brain) {
      cx += m.x;
      cz += m.z;
      cnt++;
      members.push(m);
    }
  }
  if (cnt === 0) return;
  cx /= cnt;
  cz /= cnt;
  group.centerX = cx;
  group.centerZ = cz;
  const nearSite = !!isNearBallSite(world, cx, cz, 9.5);
  const greenHole = nearSite ? nearestActiveHole(world, cx, cz) : null;

  // Sort members by current angle around centroid so each claims their nearest arc slot cleanly
  members.sort((a, b) => Math.atan2(a.z - cz, a.x - cx) - Math.atan2(b.z - cz, b.x - cx));
  const n = members.length;
  const ringR = clamp(1.6 + n * 0.28, 1.85, 2.9);
  const baseAng = (n > 0 ? Math.atan2(members[0].z - cz, members[0].x - cx) : rng() * Math.PI * 2) + (rng() - 0.5) * 0.35;

  const placed = [];
  for (let i = 0; i < n; i++) {
    const m = members[i];
    const b = m.brain;
    // FIXES_R1 §B.4: radial + angular jitter breaks geometric group circles
    const ang = baseAng + (i / n) * Math.PI * 2 + (rng() - 0.5) * 0.68;
    const rad = clamp(ringR * (0.72 + rng() * 0.58) + (rng() - 0.5) * 0.45, 1.35, 3.85);
    let sx = cx + Math.cos(ang) * rad;
    let sz = cz + Math.sin(ang) * rad;
    const tooClose = () => placed.some((p) => Math.hypot(p.x - sx, p.z - sz) < 1.55);
    if (!isCleanPoint(sx, sz, CLONE_R + 0.45) || tooClose()) {
      const alt = pickCleanPoint(rng, leader, 4.4, (x, z) => placed.every((p) => Math.hypot(p.x - x, p.z - z) >= 1.55));
      sx = alt.x;
      sz = alt.z;
    }
    placed.push({ x: sx, z: sz });
    b.hangX = sx;
    b.hangZ = sz;
    // Face group center to chat, or face green if near a ball site and practicing
    const chatYaw = yawTo(sx, sz, cx, cz);
    const chosenPose = pickWeightedState(rng, b, false, nearSite);
    b.hangPose = chosenPose;
    if (greenHole && (chosenPose === 'practice' || chosenPose === 'crouch')) {
      b.hangYaw = yawTo(sx, sz, greenHole.green.x, greenHole.green.z) + (rng() - 0.5) * 0.2;
    } else {
      b.hangYaw = chatYaw + (rng() - 0.5) * 0.35;
    }
  }
}

function startGroupMove(world, group, byId) {
  const rng = world.rng;
  const leader = byId.get(group.leaderId);
  if (!leader) return;

  const { pt, toSite } = pickWanderDestination(world, leader);
  group.state = 'move';
  group.targetX = pt.x;
  group.targetZ = pt.z;
  group.toSite = toSite;
  group.pace = 2.25 + rng() * 0.65;
  const dist = Math.hypot(pt.x - leader.x, pt.z - leader.z);
  group.stateT = clamp(dist / group.pace + 3.5, 4.0, 12.5);
  assignFollowerSlots(rng, group);

  // Give leader the route (with detour)
  setLegTarget(world, leader, pt.x, pt.z, toSite, false);
  leader.brain.state = 'groupLead';
  leader.brain.stateT = group.stateT;

  for (let i = 0; i < group.memberIds.length; i++) {
    const mid = group.memberIds[i];
    if (mid === group.leaderId) continue;
    const mem = byId.get(mid);
    if (mem && mem.brain) {
      mem.brain.state = 'groupFollow';
      mem.brain.moveTime = 0;
      mem.brain.viaX = null;
      mem.brain.viaZ = null;
    }
  }
}

function initGroups(world, byId) {
  const rng = world.rng;
  const sys = {
    nextId: 1,
    list: [],
    byId: new Map(),
    mergeTimer: 2.0,
    stats: { splits: 0, merges: 0 },
  };
  world._cloneGroups = sys;

  const clones = [];
  for (const m of world.medhajs) {
    if (m.kind === 'clone' && m.controller === 'clone' && !m.tagged) {
      initCloneBrain(world, m);
      clones.push(m);
    }
  }

  // Greedily cluster nearby sociable clones into initial groups of 2–5 (~65% in groups)
  const assigned = new Set();
  for (let i = 0; i < clones.length; i++) {
    const seed = clones[i];
    if (assigned.has(seed.id)) continue;
    if (seed.brain.personality.sociability < 0.30 && rng() < 0.7) continue;

    const targetSize = 2 + Math.floor(rng() * 4); // 2..5
    const members = [seed];
    for (let j = i + 1; j < clones.length && members.length < targetSize; j++) {
      const cand = clones[j];
      if (assigned.has(cand.id)) continue;
      if (cand.brain.personality.sociability < 0.25 && rng() < 0.6) continue;
      if (Math.hypot(cand.x - seed.x, cand.z - seed.z) <= 12.0) {
        members.push(cand);
      }
    }
    if (members.length >= 2) {
      const gid = sys.nextId++;
      const g = {
        id: gid,
        leaderId: seed.id,
        memberIds: members.map((c) => c.id),
        state: 'hangout',
        targetX: seed.x,
        targetZ: seed.z,
        toSite: false,
        centerX: seed.x,
        centerZ: seed.z,
        pace: 2.4,
        stateT: 2.0 + rng() * 5.0,
        slots: Object.create(null),
      };
      for (const c of members) {
        assigned.add(c.id);
        c.brain.groupId = gid;
      }
      sys.list.push(g);
      sys.byId.set(gid, g);

      if (rng() < 0.55) {
        startGroupMove(world, g, byId);
        g.stateT *= 0.35 + rng() * 0.65;
      } else {
        assignHangoutSpots(world, g, byId);
      }
    }
  }
}

function updateGroups(world, dt) {
  let byId = world._cloneById;
  if (!byId) {
    byId = new Map();
    world._cloneById = byId;
  } else {
    byId.clear();
  }
  const list = world.medhajs;
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (!m.tagged && m.kind === 'clone' && m.controller === 'clone') {
      if (!m.brain || !m.brain.init) initCloneBrain(world, m);
      byId.set(m.id, m);
    }
  }

  if (!world._cloneGroups) {
    initGroups(world, byId);
    return;
  }

  const sys = world._cloneGroups;
  sys._accum = (sys._accum || 0) + dt;
  if (sys._accum < 0.1) return; // Run group coordinator at 10 Hz for crisp perf
  const gdt = sys._accum;
  sys._accum = 0;

  const rng = world.rng;

  // Update each group
  for (let gi = sys.list.length - 1; gi >= 0; gi--) {
    const g = sys.list[gi];
    const prevLeader = byId.get(g.leaderId);

    // Prune ineligible or far-drifted members
    for (let mi = g.memberIds.length - 1; mi >= 0; mi--) {
      const id = g.memberIds[mi];
      const m = byId.get(id);
      let drop = !m || !isCalmForGroup(world, m);
      if (!drop && prevLeader && id !== g.leaderId) {
        const dist = Math.hypot(m.x - prevLeader.x, m.z - prevLeader.z);
        if (dist > 18) drop = true;
      }
      if (drop) {
        g.memberIds.splice(mi, 1);
        if (m && m.brain) m.brain.groupId = 0;
      }
    }

    // Dissolve if fewer than 2 members remain
    if (g.memberIds.length < 2) {
      for (let mi = 0; mi < g.memberIds.length; mi++) {
        const rem = byId.get(g.memberIds[mi]);
        if (rem && rem.brain) {
          rem.brain.groupId = 0;
          if (rem.brain.state === 'groupLead' || rem.brain.state === 'groupFollow') {
            enterCloneState(world, rem, pickWeightedState(rng, rem.brain, true), false, null);
          }
        }
      }
      sys.byId.delete(g.id);
      sys.list.splice(gi, 1);
      continue;
    }

    // Re-elect leader if previous leader left
    if (!g.memberIds.includes(g.leaderId)) {
      g.leaderId = g.memberIds[0];
      assignFollowerSlots(rng, g);
      const nl = byId.get(g.leaderId);
      if (nl && g.state === 'move') {
        setLegTarget(world, nl, g.targetX, g.targetZ, g.toSite, false);
        nl.brain.state = 'groupLead';
      }
    }

    g.stateT -= gdt;
    const leader = byId.get(g.leaderId);

    if (g.state === 'move') {
      const dTarget = Math.hypot(g.targetX - leader.x, g.targetZ - leader.z);
      if (dTarget < 1.9 || g.stateT <= 0 || leader.brain.stuckT > 2.0) {
        g.state = 'hangout';
        g.stateT = 6.0 + rng() * 6.5;
        assignHangoutSpots(world, g, byId);
      }
    } else {
      // hangout finished -> possible splits, or switch chat poses, or start next walk
      if (g.stateT <= 0) {
        // Check for natural member splits
        for (let mi = g.memberIds.length - 1; mi >= 0; mi--) {
          if (g.memberIds.length <= 2) break;
          const m = byId.get(g.memberIds[mi]);
          if (!m) continue;
          const splitChance = (1 - m.brain.personality.sociability) * 0.20 + 0.05;
          if (rng() < splitChance) {
            g.memberIds.splice(mi, 1);
            m.brain.groupId = 0;
            enterCloneState(world, m, 'wander', false, null);
            sys.stats.splits++;
          }
        }
        // Occasional 2-person group split
        if (g.memberIds.length === 2 && rng() < 0.14) {
          for (const id of g.memberIds) {
            const m = byId.get(id);
            if (m) {
              m.brain.groupId = 0;
              enterCloneState(world, m, 'wander', false, null);
            }
          }
          sys.stats.splits++;
          sys.byId.delete(g.id);
          sys.list.splice(gi, 1);
          continue;
        }
        if (!g.memberIds.includes(g.leaderId)) {
          g.leaderId = g.memberIds[0];
        }
        // 30% chance to linger and switch idle/chat/practice poses before moving on
        if (rng() < 0.30) {
          g.stateT = 4.0 + rng() * 4.5;
          const nearSite = !!isNearBallSite(world, g.centerX, g.centerZ, 9.5);
          for (let mi = 0; mi < g.memberIds.length; mi++) {
            const m = byId.get(g.memberIds[mi]);
            if (m && m.brain) {
              m.brain.hangPose = pickWeightedState(rng, m.brain, false, nearSite);
            }
          }
        } else {
          startGroupMove(world, g, byId);
        }
      }
    }
  }

  // Periodic merge / group-formation check (every 1.8 s)
  sys.mergeTimer -= gdt;
  if (sys.mergeTimer <= 0) {
    sys.mergeTimer = 1.8;
    for (const m of byId.values()) {
      if (m.brain.groupId !== 0 || !isCalmForGroup(world, m)) continue;
      if (rng() > m.brain.personality.sociability * 0.45) continue;

      // Try joining a nearby group of size < 5
      let joined = false;
      for (let gi = 0; gi < sys.list.length; gi++) {
        const g = sys.list[gi];
        if (g.memberIds.length >= 5) continue;
        const leader = byId.get(g.leaderId);
        if (!leader) continue;
        if (Math.hypot(m.x - leader.x, m.z - leader.z) <= 7.0) {
          g.memberIds.push(m.id);
          m.brain.groupId = g.id;
          assignFollowerSlots(rng, g);
          if (g.state === 'hangout') {
            const alt = pickCleanPoint(rng, leader, 3.2);
            m.brain.hangX = alt.x;
            m.brain.hangZ = alt.z;
            m.brain.hangYaw = yawTo(alt.x, alt.z, g.centerX, g.centerZ);
            m.brain.hangPose = pickWeightedState(rng, m.brain, false, !!isNearBallSite(world, g.centerX, g.centerZ, 9));
          } else {
            m.brain.state = 'groupFollow';
          }
          sys.stats.merges++;
          joined = true;
          break;
        }
      }
      if (joined) continue;

      // Or pair up with another nearby solo clone to start a new 2-person group
      for (const other of byId.values()) {
        if (other.id <= m.id || other.brain.groupId !== 0 || !isCalmForGroup(world, other)) continue;
        if (Math.hypot(m.x - other.x, m.z - other.z) <= 5.8) {
          const gid = sys.nextId++;
          const g = {
            id: gid,
            leaderId: m.id,
            memberIds: [m.id, other.id],
            state: 'hangout',
            targetX: m.x,
            targetZ: m.z,
            toSite: false,
            centerX: (m.x + other.x) * 0.5,
            centerZ: (m.z + other.z) * 0.5,
            pace: 2.3,
            stateT: 3.5 + rng() * 4.0,
            slots: Object.create(null),
          };
          m.brain.groupId = gid;
          other.brain.groupId = gid;
          sys.list.push(g);
          sys.byId.set(gid, g);
          assignHangoutSpots(world, g, byId);
          sys.stats.merges++;
          break;
        }
      }
    }
  }
}

export function beginCloneTick(world, dt) {
  rebuildMedhajGrid(world);
  scanInterestingBalls(world);
  updateGroups(world, dt);
}

// ------------------------------------------------------------------ steering & obstacle avoidance
const _steerOut = { vx: 0, vz: 0, yaw: 0 };

/**
 * Proactive look-ahead steering: combines goal direction, gentle wander curve,
 * analytical obstacle/hedge/clubhouse/cart/water/bunker/bounds avoidance,
 * and personal-space separation BEFORE collisions happen.
 */
function computeSteeredVelocity(world, m, b, dirX, dirZ, desiredSpeed, opts = {}) {
  const mounted = !!m.mounted;
  const avoidHazards = opts.avoidHazards !== false;
  const addWander = !!opts.wander;
  const goalX = opts.goalX;
  const goalZ = opts.goalZ;

  // Apply gentle curved-path wander noise when casually walking
  let sDirX = dirX;
  let sDirZ = dirZ;
  if (addWander && desiredSpeed > 0.4) {
    const rng = world.rng;
    const dt = opts.dt || (1 / 60);
    b.wanderAng += (-b.wanderAng * 1.45 + (rng() - 0.5) * 2.4) * dt;
    b.wanderAng = clamp(b.wanderAng, -0.38, 0.38);
    const curveFade = opts.distToGoal != null ? clamp01((opts.distToGoal - 2.0) / 7.0) : 1;
    const totalAng = (b.wanderAng + b.legCurve * 0.65) * curveFade;
    if (Math.abs(totalAng) > 1e-4) {
      const ca = Math.cos(totalAng);
      const sa = Math.sin(totalAng);
      sDirX = dirX * ca + dirZ * sa;
      sDirZ = -dirX * sa + dirZ * ca;
    }
  }

  // Look-ahead direction blends current motion and desired seek direction
  const curSpd = Math.hypot(m.vx, m.vz);
  let lookDirX = sDirX;
  let lookDirZ = sDirZ;
  if (curSpd > 0.6) {
    lookDirX = sDirX * 0.65 + (m.vx / curSpd) * 0.35;
    lookDirZ = sDirZ * 0.65 + (m.vz / curSpd) * 0.35;
    const ll = Math.hypot(lookDirX, lookDirZ);
    if (ll > 1e-4) { lookDirX /= ll; lookDirZ /= ll; }
  }

  const lookAhead = mounted
    ? clamp(desiredSpeed * 0.80, 4.2, 7.2)
    : clamp(desiredSpeed * 1.45, 2.2, 4.5);

  let ax = 0;
  let az = 0;

  queryObstacles(m.x + lookDirX * (lookAhead * 0.45), m.z + lookDirZ * (lookAhead * 0.45), lookAhead * 0.65 + 3.0);

  // 1) Solid circles (trees, bushes, benches, washers, flagpoles)
  const circleMargin = mounted ? 1.25 : 0.92;
  for (let i = 0; i < _qCircles.length; i++) {
    const c = _qCircles[i];
    const rHard = c.r + CLONE_R;
    const rSafe = rHard + circleMargin;
    const ox = m.x - c.x;
    const oz = m.z - c.z;
    const d2 = ox * ox + oz * oz;

    // Proximity clearance buffer
    if (d2 < rSafe * rSafe) {
      const d = Math.sqrt(d2) || 1e-4;
      const pen = (rSafe - d) / (circleMargin + 0.05);
      const w = pen * pen * (d < rHard + 0.35 ? 10.0 : 4.2);
      ax += (ox / d) * w;
      az += (oz / d) * w;
    }

    // Look-ahead ray avoidance
    const ocx = c.x - m.x;
    const ocz = c.z - m.z;
    const proj = ocx * lookDirX + ocz * lookDirZ;
    if (proj > -0.2 && proj < lookAhead + rSafe) {
      // Signed lateral distance of obstacle center from look ray
      const cross = lookDirX * ocz - lookDirZ * ocx;
      const absCross = Math.abs(cross);
      if (absCross < rSafe) {
        // Right normal of lookDir = (-lookDirZ, lookDirX); if cross > 0 obstacle is to left, steer right
        const side = absCross > 0.22 ? (cross > 0 ? -1 : 1) : b.steerSign;
        const latX = -lookDirZ * side;
        const latZ = lookDirX * side;
        const urgency = (1 - clamp01(proj / (lookAhead + rSafe))) * (1 - absCross / rSafe);
        const w = urgency * (mounted ? 7.5 : 4.8);
        ax += latX * w;
        az += latZ * w;
      }
    }
  }

  // 2) Dynamic golf carts (3 carts, each approximated by two 0.75 m circles matching courseData.collide)
  const carts = world.carts;
  for (let i = 0; i < carts.length; i++) {
    const cart = carts[i];
    const cfx = Math.sin(cart.yaw);
    const cfz = Math.cos(cart.yaw);
    for (let k = -1; k <= 1; k += 2) {
      const cx = cart.x + cfx * (0.65 * k);
      const cz = cart.z + cfz * (0.65 * k);
      const rHard = 0.75 + CLONE_R;
      const rSafe = rHard + (mounted ? 1.35 : 0.95);
      const ox = m.x - cx;
      const oz = m.z - cz;
      const d2 = ox * ox + oz * oz;
      if (d2 < rSafe * rSafe) {
        const d = Math.sqrt(d2) || 1e-4;
        const pen = (rSafe - d) / (rSafe - rHard + 0.05);
        const w = pen * pen * 8.0;
        ax += (ox / d) * w;
        az += (oz / d) * w;
      }
      const ocx = cx - m.x;
      const ocz = cz - m.z;
      const proj = ocx * lookDirX + ocz * lookDirZ;
      if (proj > -0.2 && proj < lookAhead + rSafe) {
        const cross = lookDirX * ocz - lookDirZ * ocx;
        const absCross = Math.abs(cross);
        if (absCross < rSafe) {
          const side = absCross > 0.2 ? (cross > 0 ? -1 : 1) : b.steerSign;
          const urgency = (1 - clamp01(proj / (lookAhead + rSafe))) * (1 - absCross / rSafe);
          ax += (-lookDirZ * side) * urgency * 6.0;
          az += (lookDirX * side) * urgency * 6.0;
        }
      }
    }
  }

  // 3) Hedges (line segments with thickness)
  const hedgeMargin = mounted ? 1.55 : 1.15;
  const aheadX = m.x + lookDirX * lookAhead;
  const aheadZ = m.z + lookDirZ * lookAhead;
  for (let i = 0; i < _qSegs.length; i++) {
    const s = _qSegs[i];
    const hHard = s.r + CLONE_R;
    const hSafe = hHard + hedgeMargin;

    let t = ((m.x - s.ax) * s.dx + (m.z - s.az) * s.dz) / s.l2;
    t = clamp01(t);
    const cx = s.ax + s.dx * t;
    const cz = s.az + s.dz * t;
    const ex = m.x - cx;
    const ez = m.z - cz;
    const d = Math.hypot(ex, ez) || 1e-4;

    let ta = ((aheadX - s.ax) * s.dx + (aheadZ - s.az) * s.dz) / s.l2;
    ta = clamp01(ta);
    const dAhead = Math.hypot(aheadX - (s.ax + s.dx * ta), aheadZ - (s.az + s.dz * ta));

    const crosses = segIntersectsSeg(m.x, m.z, aheadX, aheadZ, s.ax - s.ux * 0.6, s.az - s.uz * 0.6, s.bx + s.ux * 0.6, s.bz + s.uz * 0.6);

    if (d < hSafe || dAhead < hSafe || crosses) {
      const nx = ex / d;
      const nz = ez / d;
      if (d < hSafe) {
        const pen = (hSafe - d) / (hedgeMargin + 0.05);
        const w = pen * pen * (d < hHard + 0.35 ? 12.0 : 5.5);
        ax += nx * w;
        az += nz * w;
      }
      if (dAhead < hSafe || crosses) {
        // Choose tangent direction along hedge toward whichever endpoint is better for goal (or aligned with motion)
        let tangSign;
        if (goalX != null && goalZ != null) {
          const dEndA = Math.hypot(goalX - s.ax, goalZ - s.az) + Math.hypot(s.ax - m.x, s.az - m.z);
          const dEndB = Math.hypot(goalX - s.bx, goalZ - s.bz) + Math.hypot(s.bx - m.x, s.bz - m.z);
          tangSign = dEndB <= dEndA ? 1 : -1;
        } else {
          const dot = lookDirX * s.ux + lookDirZ * s.uz;
          tangSign = dot >= 0 ? 1 : -1;
        }
        const urgency = crosses ? 1.0 : (1 - dAhead / hSafe);
        const w = urgency * (mounted ? 7.0 : 4.5);
        ax += (s.ux * tangSign + nx * 0.75) * w;
        az += (s.uz * tangSign + nz * 0.75) * w;
      }
    }
  }

  // 4) Clubhouse AABB
  const chMargin = mounted ? 1.85 : 1.35;
  const chMinX = CLUBHOUSE.minX - CLONE_R - chMargin;
  const chMaxX = CLUBHOUSE.maxX + CLONE_R + chMargin;
  const chMinZ = CLUBHOUSE.minZ - CLONE_R - chMargin;
  const chMaxZ = CLUBHOUSE.maxZ + CLONE_R + chMargin;
  const inChNow = m.x > chMinX && m.x < chMaxX && m.z > chMinZ && m.z < chMaxZ;
  const hitChAhead = segIntersectsBox(m.x, m.z, aheadX, aheadZ, chMinX, chMaxX, chMinZ, chMaxZ);
  if (inChNow || hitChAhead) {
    // Nearest point on clubhouse core box
    const clx = clamp(m.x, CLUBHOUSE.minX, CLUBHOUSE.maxX);
    const clz = clamp(m.z, CLUBHOUSE.minZ, CLUBHOUSE.maxZ);
    const ex = m.x - clx;
    const ez = m.z - clz;
    const d = Math.hypot(ex, ez) || 1e-4;
    const nx = ex / d;
    const nz = ez / d;
    if (inChNow) {
      const pen = clamp01((CLONE_R + chMargin - d) / chMargin);
      const w = pen * pen * 11.0 + 2.5;
      ax += nx * w;
      az += nz * w;
    }
    // Slide along tangent around the wall
    const tx = -nz;
    const tz = nx;
    const dot = tx * sDirX + tz * sDirZ;
    const sign = dot >= 0 ? 1 : -1;
    ax += tx * sign * 4.5;
    az += tz * sign * 4.5;
  }

  // 5) Water (ponds + creek, excluding footbridge) and Bunkers
  if (avoidHazards) {
    const onBr = onBridgeZone(m.x, m.z, 1.8) || onBridgeZone(aheadX, aheadZ, 1.2);
    if (!onBr) {
      // Ponds
      for (let i = 0; i < PONDS.length; i++) {
        const p = PONDS[i];
        const prx = p.rx + 1.8;
        const prz = p.rz + 1.8;
        const probeX = m.x + lookDirX * Math.min(lookAhead, 3.0);
        const probeZ = m.z + lookDirZ * Math.min(lookAhead, 3.0);
        const eNow = Math.hypot((m.x - p.x) / prx, (m.z - p.z) / prz);
        const eFwd = Math.hypot((probeX - p.x) / prx, (probeZ - p.z) / prz);
        if (eNow < 1.05 || eFwd < 1.0) {
          const ox = m.x - p.x;
          const oz = m.z - p.z;
          const od = Math.hypot(ox, oz) || 1e-4;
          const nx = ox / od;
          const nz = oz / od;
          const pen = Math.max(1.05 - eNow, 1.0 - eFwd);
          const w = (2.8 + pen * 10.0);
          // Outward + smooth tangent around shore
          const tx = -nz;
          const tz = nx;
          const sign = (tx * sDirX + tz * sDirZ) >= 0 ? 1 : -1;
          ax += (nx + tx * sign * 0.7) * w;
          az += (nz + tz * sign * 0.7) * w;
        }
      }

      // Creek
      const creekSafe = CREEK.w * 0.5 + 1.9;
      const probeX = m.x + lookDirX * Math.min(lookAhead, 2.8);
      const probeZ = m.z + lookDirZ * Math.min(lookAhead, 2.8);
      for (let i = 0; i < CREEK_SEGS.length; i++) {
        const s = CREEK_SEGS[i];
        let t = ((m.x - s.ax) * s.dx + (m.z - s.az) * s.dz) / s.l2;
        t = clamp01(t);
        const cx = s.ax + s.dx * t;
        const cz = s.az + s.dz * t;
        const ex = m.x - cx;
        const ez = m.z - cz;
        const d = Math.hypot(ex, ez) || 1e-4;

        let tf = ((probeX - s.ax) * s.dx + (probeZ - s.az) * s.dz) / s.l2;
        tf = clamp01(tf);
        const df = Math.hypot(probeX - (s.ax + s.dx * tf), probeZ - (s.az + s.dz * tf));

        if (d < creekSafe || df < creekSafe) {
          const nx = ex / d;
          const nz = ez / d;
          const pen = Math.max(0, (creekSafe - Math.min(d, df)) / creekSafe);
          const w = 3.2 + pen * 9.0;
          ax += nx * w;
          az += nz * w;
        }
      }
    }

    // Bunkers (soft skirt-around unless target is inside)
    for (let i = 0; i < _qBunkers.length; i++) {
      const bk = _qBunkers[i];
      const bSafe = bk.r + 1.3;
      const ox = m.x - bk.x;
      const oz = m.z - bk.z;
      const d = Math.hypot(ox, oz) || 1e-4;
      const probeX = m.x + lookDirX * Math.min(lookAhead, 2.6);
      const probeZ = m.z + lookDirZ * Math.min(lookAhead, 2.6);
      const df = Math.hypot(probeX - bk.x, probeZ - bk.z);
      if (d < bSafe || df < bSafe) {
        const nx = ox / d;
        const nz = oz / d;
        const pen = Math.max(0, (bSafe - Math.min(d, df)) / bSafe);
        const tx = -nz;
        const tz = nx;
        const sign = (tx * sDirX + tz * sDirZ) >= 0 ? 1 : -1;
        const w = 1.6 + pen * 4.5;
        ax += (nx + tx * sign * 0.65) * w;
        az += (nz + tz * sign * 0.65) * w;
      }
    }
  }

  // 6) Perimeter fence soft turn-in
  const bMargin = mounted ? 6.5 : 4.2;
  const minX = BOUNDS.minX + 1.5 + CLONE_R;
  const maxX = BOUNDS.maxX - 1.5 - CLONE_R;
  const minZ = BOUNDS.minZ + 1.5 + CLONE_R;
  const maxZ = BOUNDS.maxZ - 1.5 - CLONE_R;
  if (m.x < minX + bMargin) { const p = (minX + bMargin - m.x) / bMargin; ax += p * p * 12.0; }
  else if (m.x > maxX - bMargin) { const p = (m.x - (maxX - bMargin)) / bMargin; ax -= p * p * 12.0; }
  if (m.z < minZ + bMargin) { const p = (minZ + bMargin - m.z) / bMargin; az += p * p * 12.0; }
  else if (m.z > maxZ - bMargin) { const p = (m.z - (maxZ - bMargin)) / bMargin; az -= p * p * 12.0; }

  // 7) Personal space separation (no stacking, polite shoulder-to-shoulder passing)
  const grid = world._cloneGrid;
  if (grid) {
    const ci = Math.floor(m.x / MED_CELL);
    const cj = Math.floor(m.z / MED_CELL);
    const pSoft = mounted ? 2.2 : 1.9;
    const pSoft2 = pSoft * pSoft;
    for (let di = -1; di <= 1; di++) {
      for (let dj = -1; dj <= 1; dj++) {
        const cell = grid.get(medKey(ci + di, cj + dj));
        if (!cell) continue;
        for (let k = 0; k < cell.length; k++) {
          const o = cell[k];
          if (o.id === m.id) continue;
          const dx = m.x - o.x;
          const dz = m.z - o.z;
          const d2 = dx * dx + dz * dz;
          if (d2 >= pSoft2) continue;
          const d = Math.sqrt(d2) || 1e-4;
          const nx = dx / d;
          const nz = dz / d;
          const pen = (pSoft - d) / pSoft;
          const w = d < 1.12 ? (pen * pen * 12.0 + 3.5) : (pen * pen * 3.6);
          // Slight right-hand pass bias so head-on clones glide past each other
          ax += (nx - nz * 0.35) * w;
          az += (nz + nx * 0.35) * w;
        }
      }
    }
  }

  // Combine seek + avoidance
  let combX = sDirX * 2.2 + ax;
  let combZ = sDirZ * 2.2 + az;
  const clen = Math.hypot(combX, combZ);
  if (clen < 1e-4) {
    combX = sDirX;
    combZ = sDirZ;
  } else {
    combX /= clen;
    combZ /= clen;
  }

  // Gently slow down during sharp turns or tight avoidance maneuvers
  const align = clamp(combX * Math.sin(m.yaw) + combZ * Math.cos(m.yaw), -1, 1);
  const turnSlow = mounted ? (0.76 + 0.24 * clamp01((align + 1) * 0.5)) : (0.78 + 0.22 * clamp01((align + 1) * 0.5));
  let vx = combX * desiredSpeed * turnSlow;
  let vz = combZ * desiredSpeed * turnSlow;

  // 8) Final short-step clearance guard (prevents visible bumping/sliding into static colliders)
  const guardDt = mounted ? 0.14 : 0.16;
  const gx = m.x + vx * guardDt;
  const gz = m.z + vz * guardDt;
  const guardPad = CLONE_R + 0.22;

  for (let i = 0; i < _qCircles.length; i++) {
    const c = _qCircles[i];
    const minD = c.r + guardPad;
    const dx = gx - c.x;
    const dz = gz - c.z;
    const d = Math.hypot(dx, dz);
    if (d < minD && d > 1e-4) {
      const nx = dx / d;
      const nz = dz / d;
      const into = vx * nx + vz * nz;
      if (into < 0) {
        vx -= nx * into;
        vz -= nz * into;
      }
      vx += nx * 0.6;
      vz += nz * 0.6;
    }
  }

  for (let i = 0; i < _qSegs.length; i++) {
    const s = _qSegs[i];
    const minD = s.r + guardPad;
    let t = ((gx - s.ax) * s.dx + (gz - s.az) * s.dz) / s.l2;
    t = clamp01(t);
    const dx = gx - (s.ax + s.dx * t);
    const dz = gz - (s.az + s.dz * t);
    const d = Math.hypot(dx, dz);
    if (d < minD && d > 1e-4) {
      const nx = dx / d;
      const nz = dz / d;
      const into = vx * nx + vz * nz;
      if (into < 0) {
        vx -= nx * into;
        vz -= nz * into;
      }
      vx += nx * 0.65;
      vz += nz * 0.65;
    }
  }

  // Guard against clubhouse box
  if (gx > CLUBHOUSE.minX - guardPad && gx < CLUBHOUSE.maxX + guardPad &&
      gz > CLUBHOUSE.minZ - guardPad && gz < CLUBHOUSE.maxZ + guardPad) {
    const clx = clamp(m.x, CLUBHOUSE.minX, CLUBHOUSE.maxX);
    const clz = clamp(m.z, CLUBHOUSE.minZ, CLUBHOUSE.maxZ);
    const dx = m.x - clx;
    const dz = m.z - clz;
    const d = Math.hypot(dx, dz) || 1e-4;
    const nx = dx / d;
    const nz = dz / d;
    const into = vx * nx + vz * nz;
    if (into < 0) {
      vx -= nx * into;
      vz -= nz * into;
    }
    vx += nx * 0.7;
    vz += nz * 0.7;
  }

  // Guard against perimeter fence
  if (gx < minX + 0.25 && vx < 0) vx = Math.max(0.4, -vx * 0.3);
  if (gx > maxX - 0.25 && vx > 0) vx = Math.min(-0.4, -vx * 0.3);
  if (gz < minZ + 0.25 && vz < 0) vz = Math.max(0.4, -vz * 0.3);
  if (gz > maxZ - 0.25 && vz > 0) vz = Math.min(-0.4, -vz * 0.3);

  // Clamp final velocity to human-legal max speed
  const maxAllowed = desiredSpeed * 1.05;
  const fSpd = Math.hypot(vx, vz);
  if (fSpd > maxAllowed && fSpd > 1e-4) {
    const sc = maxAllowed / fSpd;
    vx *= sc;
    vz *= sc;
  }

  _steerOut.vx = vx;
  _steerOut.vz = vz;
  _steerOut.yaw = fSpd > 0.25 ? Math.atan2(vx, vz) : Math.atan2(combX, combZ);
  return _steerOut;
}

function isLocallyClear(x, z, pad = CLONE_R + 0.18) {
  if (x < BOUNDS.minX + 1.8 || x > BOUNDS.maxX - 1.8 || z < BOUNDS.minZ + 1.8 || z > BOUNDS.maxZ - 1.8) return false;
  if (x > CLUBHOUSE.minX - pad && x < CLUBHOUSE.maxX + pad && z > CLUBHOUSE.minZ - pad && z < CLUBHOUSE.maxZ + pad) return false;
  queryObstacles(x, z, 2.5);
  for (let i = 0; i < _qCircles.length; i++) {
    const c = _qCircles[i];
    const minD = c.r + pad;
    const dx = x - c.x;
    const dz = z - c.z;
    if (dx * dx + dz * dz < minD * minD) return false;
  }
  for (let i = 0; i < _qSegs.length; i++) {
    const s = _qSegs[i];
    let t = ((x - s.ax) * s.dx + (z - s.az) * s.dz) / s.l2;
    t = clamp01(t);
    const dx = x - (s.ax + s.dx * t);
    const dz = z - (s.az + s.dz * t);
    const minD = s.r + pad;
    if (dx * dx + dz * dz < minD * minD) return false;
  }
  return true;
}

/**
 * Check if a stationary clone has another Medhaj uncomfortably inside personal space (< 1.05 m).
 * Returns a tiny polite sidestep vector (avoiding solid obstacles) or null.
 */
function politeSidestep(world, m) {
  const grid = world._cloneGrid;
  if (!grid) return null;
  const ci = Math.floor(m.x / MED_CELL);
  const cj = Math.floor(m.z / MED_CELL);
  let px = 0;
  let pz = 0;
  let pushed = false;
  for (let di = -1; di <= 1; di++) {
    for (let dj = -1; dj <= 1; dj++) {
      const cell = grid.get(medKey(ci + di, cj + dj));
      if (!cell) continue;
      for (let k = 0; k < cell.length; k++) {
        const o = cell[k];
        if (o.id === m.id) continue;
        const dx = m.x - o.x;
        const dz = m.z - o.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < 1.05 * 1.05) {
          const d = Math.sqrt(d2) || 1e-4;
          const w = (1.05 - d) / 1.05;
          px += (dx / d) * w;
          pz += (dz / d) * w;
          pushed = true;
        }
      }
    }
  }
  if (!pushed) return null;
  const len = Math.hypot(px, pz);
  if (len < 1e-4) return null;
  const nx = px / len;
  const nz = pz / len;
  if (!isLocallyClear(m.x + nx * 0.45, m.z + nz * 0.45) || inWater(m.x + nx * 0.45, m.z + nz * 0.45, 0.3)) {
    return null;
  }
  return { vx: nx * 1.25, vz: nz * 1.25 };
}

// ------------------------------------------------------------------ idle head-look glances & ball watching
function computeIdleGlance(world, m, b, dt, baseYaw) {
  const rng = world.rng;
  const now = world.time;

  // 1) Watch flying/landing golf balls within 28 m!
  const balls = world._cloneInterestingBalls;
  if (balls && balls.length > 0) {
    let bestBall = null;
    let bestD = 28;
    for (let i = 0; i < balls.length; i++) {
      const bl = balls[i];
      if (bl.state === 'flight' && bl.flightDist < 2.0) continue;
      const d = Math.hypot(bl.x - m.x, bl.z - m.z);
      if (d < bestD) { bestD = d; bestBall = bl; }
    }
    if (bestBall) {
      const toBallYaw = yawTo(m.x, m.z, bestBall.x, bestBall.z);
      const rel = angleDiff(m.yaw, toBallYaw);
      const wantLook = clamp(rel, -1.15, 1.15);
      b.curLookYaw += (wantLook - b.curLookYaw) * (1 - Math.exp(-7 * dt));
      // If ball is far behind, gently turn torso/body toward it
      const bodyYaw = Math.abs(rel) > 1.05 ? toBallYaw : baseYaw;
      return {
        pose: 'stare',
        poseOpts: { lookYaw: b.curLookYaw },
        yaw: bodyYaw,
        turnRate: 2.2,
      };
    }
  }

  // 2) Active timed glance
  if (b.glance && now < b.glance.until) {
    let targetYaw = b.glance.targetYaw;
    if (b.glance.mode === 'marshal' && world.marshal) {
      targetYaw = yawTo(m.x, m.z, world.marshal.x, world.marshal.z);
    }
    const rel = clamp(angleDiff(m.yaw, targetYaw), -1.1, 1.1);
    b.curLookYaw += (rel - b.curLookYaw) * (1 - Math.exp(-6.5 * dt));
    return {
      pose: 'stare',
      poseOpts: { lookYaw: b.curLookYaw },
      yaw: baseYaw,
      turnRate: 2.0,
    };
  }
  b.glance = null;
  b.marshalGlanceCd = Math.max(0, (b.marshalGlanceCd || 0) - dt);

  // 3) Start a new glance periodically
  if (now >= (b.nextGlanceAt || 0)) {
    const alert = b.personality?.alertness ?? 1.0;
    b.nextGlanceAt = now + (2.0 + rng() * 3.2) / alert;

    // 3a) Glance at Marshal if nearby and visible
    if (world.phase === 'play' && world.marshal && b.marshalGlanceCd <= 0) {
      const dm = Math.hypot(world.marshal.x - m.x, world.marshal.z - m.z);
      if (dm < 26 && dm > 1.5) {
        const yToM = yawTo(m.x, m.z, world.marshal.x, world.marshal.z);
        if (Math.abs(angleDiff(m.yaw, yToM)) < 1.8 && rng() < 0.55 * alert && lineOfSight(m.x, m.z, world.marshal.x, world.marshal.z)) {
          b.glance = { mode: 'marshal', targetYaw: yToM, until: now + 0.9 + rng() * 1.1 };
          b.marshalGlanceCd = 8 + rng() * 8;
          return {
            pose: 'stare',
            poseOpts: { lookYaw: b.curLookYaw },
            yaw: baseYaw,
            turnRate: 2.0,
          };
        }
      }
    }

    // 3b) Glance at a nearby passing horse rider, moving cart, or groupmate
    const grid = world._cloneGrid;
    let interestYaw = null;
    if (grid && rng() < 0.55) {
      const ci = Math.floor(m.x / MED_CELL);
      const cj = Math.floor(m.z / MED_CELL);
      for (let di = -1; di <= 1 && interestYaw === null; di++) {
        for (let dj = -1; dj <= 1 && interestYaw === null; dj++) {
          const cell = grid.get(medKey(ci + di, cj + dj));
          if (!cell) continue;
          for (let k = 0; k < cell.length; k++) {
            const o = cell[k];
            if (o.id === m.id) continue;
            const d = Math.hypot(o.x - m.x, o.z - m.z);
            if (d > 1.2 && d < 10 && (o.mounted || o.pose === 'clap' || o.pose === 'practice' || o.brain?.groupId === b.groupId)) {
              interestYaw = yawTo(m.x, m.z, o.x, o.z);
              break;
            }
          }
        }
      }
    }
    if (interestYaw === null) {
      // Casual look left or right
      const off = (rng() < 0.5 ? 1 : -1) * (0.45 + rng() * 0.6);
      interestYaw = m.yaw + off;
    }
    b.glance = { mode: 'casual', targetYaw: interestYaw, until: now + 0.9 + rng() * 1.3 };
    return {
      pose: 'stare',
      poseOpts: { lookYaw: b.curLookYaw },
      yaw: baseYaw,
      turnRate: 2.0,
    };
  }

  // Smoothly return head yaw to 0 while idle
  b.curLookYaw *= Math.exp(-6 * dt);
  return null;
}

// ------------------------------------------------------------------ reaction triggers (called by medhaj.js)
export function spookClones(world, x, z, radius = CONFIG.clone.spookRadius, opts = null) {
  const rng = world.rng;
  world._lastSpook = { x, z, radius, at: world.time };
  const customDur = opts && Number.isFinite(opts.duration) ? opts.duration : null;

  for (const m of world.medhajs) {
    if (m.tagged || m.kind !== 'clone' || m.controller !== 'clone') continue;
    const d = Math.hypot(m.x - x, m.z - z);
    if (d > radius) continue;
    if (!m.brain || !m.brain.init) initCloneBrain(world, m);
    const b = m.brain;

    const alert = b.personality?.alertness ?? 1.0;
    // Human-like staggered delay 0.10..0.60 s (scaled gently by distance + alertness)
    const baseDelay = 0.10 + (d / Math.max(1, radius)) * 0.22 + rng() * 0.28 * clamp(1.3 - 0.35 * alert, 0.7, 1.2);
    const delay = clamp(baseDelay, 0.10, 0.60);
    const dur = customDur !== null ? Math.max(0.5, customDur + (rng() - 0.5) * 0.4) : rand(rng, CONFIG.clone.spookRide);
    const triggerAt = world.time + delay;

    b.spookPending = {
      at: triggerAt,
      until: triggerAt + dur,
      fromX: x,
      fromZ: z,
      causedAt: world.time,
    };
    // ~50% glance toward the sound before bolting
    if (rng() < 0.55) {
      b.spookLook = { x, z, until: triggerAt };
    } else {
      b.spookLook = null;
    }
  }
}

export function foreClones(world, actor, x, z, helpers) {
  const cfg = CONFIG.medhaj.fore;
  const rng = world.rng;
  const ax = Number.isFinite(x) ? x : (actor?.x ?? 0);
  const az = Number.isFinite(z) ? z : (actor?.z ?? 0);

  for (const c of world.medhajs) {
    if (c.tagged || (actor && c.id === actor.id) || c.kind !== 'clone' || c.controller !== 'clone') continue;
    const d = Math.hypot(c.x - ax, c.z - az);
    if (d > cfg.radius) continue;
    if (!c.brain || !c.brain.init) initCloneBrain(world, c);
    const b = c.brain;

    // Stagger duck entry 0.05..0.22 s while keeping duckUntil > world.time immediately (contract)
    const duckDelay = 0.05 + (d / Math.max(1, cfg.radius)) * 0.08 + rng() * 0.10;
    const jitter = rng() * 0.12;
    const duckEnd = world.time + duckDelay + cfg.duckSeconds + jitter;
    c.duckUntil = Math.max(c.duckUntil, duckEnd);
    b.foreDuckAt = world.time + duckDelay;
    b.spookLook = { x: ax, z: az, until: b.foreDuckAt };
    c.frozenUntil = -1;
    b.hornPending = null;
    c.stareUntil = -1;
    c.emote = null;
    if (b.shank && helpers) helpers.abortCloneShank(world, c);
    if (c.mounted && helpers) helpers.dismountEntity(world, c, false);

    b.foreScatter = {
      at: duckEnd,
      dur: cfg.scatterSeconds + (rng() - 0.5) * 0.7,
      fromX: ax,
      fromZ: az,
    };
  }
}

export function fartStareClones(world, actor, x, z, helpers) {
  const rng = world.rng;
  const fx = Number.isFinite(x) ? x : (actor?.x ?? 0);
  const fz = Number.isFinite(z) ? z : (actor?.z ?? 0);
  const stareR = CONFIG.clone.fartStareRadius;
  const stareS = CONFIG.clone.fartStareSeconds;

  for (const c of world.medhajs) {
    if (c.tagged || (actor && c.id === actor.id) || c.kind !== 'clone' || c.controller !== 'clone') continue;
    if (Math.hypot(c.x - fx, c.z - fz) > stareR) continue;
    if (world.time < c.frozenUntil || world.time < c.duckUntil || world.time < c.spookedUntil) continue;
    if (!c.brain || !c.brain.init) initCloneBrain(world, c);

    const delay = 0.06 + rng() * 0.18;
    const extra = rng() * 0.45;
    c.stareUntil = Math.max(c.stareUntil, world.time + delay + stareS + extra);
    c.stareYaw = yawTo(c.x, c.z, fx, fz);
    c.brain.stareStartAt = world.time + delay;
    c.emote = null;
    if (c.brain.shank && helpers) helpers.abortCloneShank(world, c);
  }
}

export function dismountClone(world, m) {
  if (!m.brain) return;
  if (m.brain.state === 'rideFun') m.brain.stateT = 0;
  m.spookedUntil = -1;
  m.brain.spookPending = null;
  m.brain.spookLook = null;
  m.brain.calmDown = null;
}

// ------------------------------------------------------------------ main per-clone step
export function stepClone(world, m, dt, helpers) {
  const rng = world.rng;
  if (!m.brain || !m.brain.init) initCloneBrain(world, m);
  const b = m.brain;

  // Check for new Air Horn blast within 30 m (FIXES_R1 §B.3: fair 0.35-0.9 s delay + ~8% extra step)
  if (world.horn && m.hornAt !== world.horn.at && world.time < world.horn.until) {
    const dHorn = Math.hypot(m.x - world.horn.x, m.z - world.horn.z);
    if (dHorn <= CONFIG.marshal.horn.radius) {
      m.hornAt = world.horn.at;
      const [rMin, rMax] = CONFIG.clone.hornReact;
      const alert = b.personality?.alertness ?? 1.0;
      const rawDelay = rMin + rng() * (rMax - rMin) + ((dHorn / CONFIG.marshal.horn.radius) - 0.5) * 0.06 + (1 - alert) * 0.04;
      const delay = clamp(rawDelay, rMin, rMax);
      const takesExtraStep = rng() < (CONFIG.clone.hornExtraStepChance ?? 0.08);
      const extraStepDur = takesExtraStep ? rand(rng, CONFIG.clone.hornExtraStepDur || [0.22, 0.36]) : 0;
      const triggerAt = world.horn.at + delay;
      const freezeAt = triggerAt + extraStepDur;
      const freezeUntil = Math.max(world.horn.until, freezeAt + 1.35 + rng() * 0.3);
      b.hornPending = {
        at: triggerAt,
        freezeAt,
        extraStep: takesExtraStep,
        extraStepYaw: m.speed > 0.25 ? Math.atan2(m.vx, m.vz) : (m.yaw + (rng() - 0.5) * 0.5),
        until: freezeUntil,
        x: world.horn.x,
        z: world.horn.z,
      };
    }
  }

  // About 8% of clones take one extra step before freezing on the horn
  if (b.hornPending && b.hornPending.extraStep && world.time >= b.hornPending.at && world.time < b.hornPending.freezeAt) {
    if (m.mounted) helpers.dismountEntity(world, m, false);
    if (b.shank) helpers.abortCloneShank(world, m);
    m._hornExtraSteppedAt = world.horn?.at ?? m.hornAt;
    const stepSpd = m.walkSpeed * 0.78 * speedFactor(surfaceAt(m.x, m.z));
    const sv = computeSteeredVelocity(
      world, m, b,
      Math.sin(b.hornPending.extraStepYaw), Math.cos(b.hornPending.extraStepYaw),
      stepSpd,
      { avoidHazards: true, wander: false, dt }
    );
    return {
      vx: sv.vx,
      vz: sv.vz,
      yaw: sv.yaw,
      pose: 'walk',
      poseOpts: { speed: m.speed },
      stationary: false,
      turnRate: 4.0,
      accel: 8.5,
    };
  }

  // Trigger pending Air Horn freeze
  if (b.hornPending && world.time >= b.hornPending.freezeAt) {
    m.frozenUntil = Math.max(m.frozenUntil, b.hornPending.until);
    b.freezeYaw = yawTo(m.x, m.z, b.hornPending.x, b.hornPending.z);
    m.spookedUntil = -1;
    b.spookPending = null;
    b.spookLook = null;
    b.calmDown = null;
    m.stareUntil = -1;
    if (b.shank) helpers.abortCloneShank(world, m);
    if (m.mounted) helpers.dismountEntity(world, m, false);
    b.hornPending = null;
  }

  // Trigger pending spook ride
  if (b.spookPending && world.time >= b.spookPending.at) {
    const sp = b.spookPending;
    b.spookPending = null;
    b.spookLook = null;
    if (sp.causedAt >= m.hornAt) {
      m.frozenUntil = -1;
      m.stareUntil = -1;
      b.calmDown = null;
      if (b.shank) helpers.abortCloneShank(world, m);
      m.spookedUntil = Math.max(m.spookedUntil, sp.until);
      b.spookYaw = yawTo(sp.fromX, sp.fromZ, m.x, m.z) + (rng() - 0.5) * 1.6;
      b.spookFromX = sp.fromX;
      b.spookFromZ = sp.fromZ;
      helpers.mountEntity(world, m);
    }
  }

  // Trigger FORE! scatter once ducking finishes
  if (b.foreScatter && world.time >= b.foreScatter.at) {
    const fs = b.foreScatter;
    b.foreScatter = null;
    if (world.time >= m.frozenUntil) {
      m.spookedUntil = Math.max(m.spookedUntil, world.time + fs.dur);
      b.spookYaw = yawTo(fs.fromX, fs.fromZ, m.x, m.z) + (rng() - 0.5) * 1.7;
      b.spookFromX = fs.fromX;
      b.spookFromZ = fs.fromZ;
      helpers.mountEntity(world, m);
    }
  }

  // Priority 1: Air Horn freeze
  if (world.time < m.frozenUntil) {
    if (m.mounted) helpers.dismountEntity(world, m, false);
    return { vx: 0, vz: 0, yaw: b.freezeYaw, pose: 'freeze', poseOpts: {}, stationary: true, turnRate: 5.5, accel: 16 };
  }

  // Priority 2: FORE! duck (staggered entry via foreDuckAt)
  if (world.time < m.duckUntil) {
    if (world.time >= (b.foreDuckAt || 0)) {
      if (m.mounted) helpers.dismountEntity(world, m, false);
      return { vx: 0, vz: 0, yaw: m.yaw, pose: 'duck', poseOpts: {}, stationary: true, turnRate: 3.0, accel: 14 };
    }
  }

  // Brief look-toward-sound during spook / FORE! reaction delay
  if (b.spookLook && world.time < b.spookLook.until && !m.mounted) {
    const toSound = yawTo(m.x, m.z, b.spookLook.x, b.spookLook.z);
    const rel = clamp(angleDiff(m.yaw, toSound), -1.15, 1.15);
    b.curLookYaw += (rel - b.curLookYaw) * (1 - Math.exp(-10 * dt));
    return {
      vx: m.vx * 0.4,
      vz: m.vz * 0.4,
      yaw: toSound,
      pose: 'stare',
      poseOpts: { lookYaw: b.curLookYaw },
      stationary: true,
      turnRate: 3.5,
      accel: 10,
    };
  }

  // Priority 3: Spooked horse scatter
  if (world.time < m.spookedUntil) {
    if (!m.mounted && world.time >= (b.buckUntil || -1)) helpers.mountEntity(world, m);
    const surfMul = speedFactor(surfaceAt(m.x, m.z));
    // Slight ease-out in the final 0.5 s of the spook ride
    const rem = m.spookedUntil - world.time;
    const endEase = rem < 0.5 ? (0.6 + 0.4 * (rem / 0.5)) : 1.0;
    const spd = (m.mounted ? CONFIG.medhaj.horse.speed : m.walkSpeed) * surfMul * endEase;
    const sv = computeSteeredVelocity(
      world, m, b,
      Math.sin(b.spookYaw), Math.cos(b.spookYaw),
      spd,
      { avoidHazards: true, wander: false, dt }
    );
    // Smoothly align spookYaw with actual avoided trajectory so horse banks around hedges/fences
    const moveYaw = sv.yaw;
    const diff = angleDiff(b.spookYaw, moveYaw);
    if (Math.abs(diff) > 0.35) {
      b.spookYaw += diff * Math.min(1, dt * 3.0);
    }
    return {
      vx: sv.vx,
      vz: sv.vz,
      yaw: moveYaw,
      pose: m.mounted ? 'ride' : 'walk',
      poseOpts: { speed: m.speed },
      stationary: false,
      turnRate: 5.4,
      accel: 7.5,
    };
  } else if (m.mounted && b.state !== 'rideFun') {
    helpers.dismountEntity(world, m, false);
    // Gradual return to calm after a scare!
    b.calmDown = {
      phase: 'jog',
      until: world.time + 1.8 + rng() * 1.4,
      glanceUntil: world.time + 3.2 + rng() * 1.8,
      fromX: b.spookFromX ?? m.x,
      fromZ: b.spookFromZ ?? m.z,
      yaw: m.yaw,
    };
  }

  // Priority 3b: Gradual return to calm after a scare
  if (b.calmDown) {
    const cd = b.calmDown;
    if (world.time < cd.until) {
      // Brisk walk easing down to a stroll away from the scare
      const frac = clamp01((cd.until - world.time) / 2.2);
      const spd = m.walkSpeed * (0.55 + 0.5 * frac) * speedFactor(surfaceAt(m.x, m.z));
      const sv = computeSteeredVelocity(
        world, m, b,
        Math.sin(cd.yaw), Math.cos(cd.yaw),
        spd,
        { avoidHazards: true, wander: true, dt }
      );
      return {
        vx: sv.vx,
        vz: sv.vz,
        yaw: sv.yaw,
        pose: 'walk',
        poseOpts: { speed: m.speed },
        stationary: false,
        turnRate: 3.4,
        accel: 6.5,
      };
    } else if (world.time < cd.glanceUntil) {
      // Pause and glance back over shoulder toward where the scare came from
      const backYaw = yawTo(m.x, m.z, cd.fromX, cd.fromZ);
      const rel = clamp(angleDiff(m.yaw, backYaw), -1.15, 1.15);
      b.curLookYaw += (rel - b.curLookYaw) * (1 - Math.exp(-6 * dt));
      return {
        vx: 0,
        vz: 0,
        yaw: Math.abs(angleDiff(m.yaw, backYaw)) > 1.2 ? backYaw : m.yaw,
        pose: 'stare',
        poseOpts: { lookYaw: b.curLookYaw },
        stationary: true,
        turnRate: 2.2,
        accel: 8.0,
      };
    } else {
      b.calmDown = null;
      enterCloneState(world, m, pickWeightedState(rng, b, true), false, helpers);
    }
  }

  // Priority 4: Staring at a nearby fart (with short natural double-take delay)
  if (world.time < m.stareUntil && world.time >= (b.stareStartAt || 0)) {
    const rel = clamp(angleDiff(m.yaw, m.stareYaw), -1.15, 1.15);
    b.curLookYaw += (rel - b.curLookYaw) * (1 - Math.exp(-9 * dt));
    return {
      vx: 0,
      vz: 0,
      yaw: m.stareYaw,
      pose: 'stare',
      poseOpts: { lookYaw: b.curLookYaw },
      stationary: true,
      turnRate: 3.6,
      accel: 11,
    };
  }

  // Priority 5: Swing follow-through after a clone shank
  if (m.followT > 0) {
    return { vx: 0, vz: 0, yaw: m.yaw, pose: 'follow', poseOpts: {}, stationary: true, turnRate: 3.0, accel: 14 };
  }

  // Priority 6: Herd-wide clone shank (assigned by golf.js)
  if (b.shank) {
    const sh = b.shank;
    sh.timeout -= dt;
    const ball = world.balls.find((bl) => bl.id === sh.ballId && bl.state === 'lie');
    if (!ball || sh.timeout <= 0) {
      helpers.abortCloneShank(world, m);
    } else if (sh.phase === 'approach') {
      const dx = ball.x - m.x;
      const dz = ball.z - m.z;
      const d = Math.hypot(dx, dz);
      if (d <= CONFIG.medhaj.swing.range - 0.15) {
        sh.phase = 'charge';
        sh.started = true;
        m.swing = { ball, hold: 0 };
        world.events.emit('swingStart', { entity: m });
        return { vx: 0, vz: 0, yaw: sh.yaw, pose: 'swing', poseOpts: { charge: 0 }, stationary: true, turnRate: 5.6, accel: 12 };
      }
      const arrive = 0.38 + 0.62 * smoothstep(0.6, 3.2, d);
      const spd = m.walkSpeed * arrive * speedFactor(surfaceAt(m.x, m.z));
      const sv = computeSteeredVelocity(
        world, m, b,
        dx / (d || 1), dz / (d || 1),
        spd,
        { avoidHazards: true, wander: false, goalX: ball.x, goalZ: ball.z, distToGoal: d, dt }
      );
      return {
        vx: sv.vx,
        vz: sv.vz,
        yaw: sv.yaw,
        pose: 'walk',
        poseOpts: { speed: m.speed },
        stationary: false,
        turnRate: 3.8,
        accel: 8.0,
      };
    } else if (sh.phase === 'charge') {
      if (!sh.started || !m.swing) {
        sh.started = true;
        m.swing = { ball, hold: 0 };
        world.events.emit('swingStart', { entity: m });
      }
      m.swing.hold += dt;
      const charge = clamp01(m.swing.hold / CONFIG.medhaj.swing.maxHold);
      if (m.swing.hold >= sh.chargeDur) {
        // Never snap m.yaw directly; smooth slew during charge already aimed us cleanly!
        hitBall(world, m, ball, sh.power01, sh.yaw, { real: false, aimed: sh.aimed });
        m.swing = null;
        m.followT = 0.6;
        b.shank = null;
        return { vx: 0, vz: 0, yaw: sh.yaw, pose: 'follow', poseOpts: {}, stationary: true, turnRate: 5.5, accel: 14 };
      }
      return { vx: 0, vz: 0, yaw: sh.yaw, pose: 'swing', poseOpts: { charge }, stationary: true, turnRate: 5.8, accel: 14 };
    }
  }

  // Priority 7: Social group coordination (leader / follower / group hangout)
  const group = b.groupId && world._cloneGroups ? world._cloneGroups.byId.get(b.groupId) : null;
  if (group) {
    if (group.state === 'move') {
      const surfMul = speedFactor(surfaceAt(m.x, m.z));
      if (group.leaderId === m.id) {
        // Track stuck progress
        if (Math.hypot(m.x - b.lastX, m.z - b.lastZ) > 0.35) {
          b.lastX = m.x; b.lastZ = m.z; b.stuckT = 0;
        } else {
          b.stuckT += dt;
        }
        // Advance past detour waypoint once reached
        let tx = b.viaX != null ? b.viaX : group.targetX;
        let tz = b.viaZ != null ? b.viaZ : group.targetZ;
        if (b.viaX != null && Math.hypot(tx - m.x, tz - m.z) < 2.6) {
          b.viaX = null; b.viaZ = null;
          tx = group.targetX; tz = group.targetZ;
        }
        const dx = tx - m.x;
        const dz = tz - m.z;
        const dist = Math.hypot(dx, dz);
        const distFinal = Math.hypot(group.targetX - m.x, group.targetZ - m.z);
        b.moveTime += dt;
        const startEase = 0.40 + 0.60 * smoothstep(0, 0.55, b.moveTime);
        const arriveEase = b.viaX != null ? 1.0 : (0.32 + 0.68 * smoothstep(0.55, 3.4, distFinal));
        const breath = 1 + 0.05 * Math.sin(world.time * 0.9 + b.pacePhase);
        const spd = clamp(group.pace * startEase * arriveEase * breath, 0.5, 3.0) * surfMul;
        const sv = computeSteeredVelocity(
          world, m, b,
          dx / (dist || 1), dz / (dist || 1),
          spd,
          { avoidHazards: true, wander: true, goalX: tx, goalZ: tz, distToGoal: dist, dt }
        );
        return {
          vx: sv.vx,
          vz: sv.vz,
          yaw: sv.yaw,
          pose: 'walk',
          poseOpts: { speed: m.speed },
          stationary: false,
          turnRate: 3.3,
          accel: 6.5,
        };
      } else {
        // Group follower: track loose offset beside/behind the leader (O(1) lookup)
        const leader = world._cloneById ? world._cloneById.get(group.leaderId) : null;
        if (leader) {
          const slot = (group.slots && group.slots[m.id]) || { side: 1.9, back: -1.0 };
          const lfx = Math.sin(leader.yaw);
          const lfz = Math.cos(leader.yaw);
          const lrx = -lfz;
          const lrz = lfx;
          const tx = leader.x + lfx * slot.back + lrx * slot.side;
          const tz = leader.z + lfz * slot.back + lrz * slot.side;
          const dx = tx - m.x;
          const dz = tz - m.z;
          const dist = Math.hypot(dx, dz);

          if (dist < 0.75 && leader.speed < 0.4) {
            return {
              vx: 0, vz: 0,
              yaw: leader.yaw,
              pose: 'idle', poseOpts: {},
              stationary: true, turnRate: 2.4, accel: 8.0,
            };
          }
          b.moveTime += dt;
          const startEase = 0.40 + 0.60 * smoothstep(0, 0.55, b.moveTime);
          // Catch up slightly if behind, slow down smoothly when in slot
          const catchup = dist > 3.2 ? 1.18 : (0.40 + 0.60 * smoothstep(0.4, 2.5, dist));
          const spd = clamp(group.pace * catchup * startEase, 0.5, 3.0) * surfMul;
          const sv = computeSteeredVelocity(
            world, m, b,
            dx / (dist || 1), dz / (dist || 1),
            spd,
            { avoidHazards: true, wander: true, goalX: tx, goalZ: tz, distToGoal: dist, dt }
          );
          return {
            vx: sv.vx,
            vz: sv.vz,
            yaw: sv.yaw,
            pose: 'walk',
            poseOpts: { speed: m.speed },
            stationary: false,
            turnRate: 3.5,
            accel: 6.5,
          };
        }
      }
    } else {
      // Group hangout: walk smoothly to assigned hangout spot, then chat/emote facing each other
      const dx = b.hangX - m.x;
      const dz = b.hangZ - m.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.75 && dist < 8.5) {
        const arrive = 0.30 + 0.70 * smoothstep(0.4, 3.0, dist);
        const spd = clamp(m.walkSpeed * 0.85 * arrive, 0.4, 2.5) * speedFactor(surfaceAt(m.x, m.z));
        const sv = computeSteeredVelocity(
          world, m, b,
          dx / dist, dz / dist,
          spd,
          { avoidHazards: true, wander: false, goalX: b.hangX, goalZ: b.hangZ, distToGoal: dist, dt }
        );
        return {
          vx: sv.vx,
          vz: sv.vz,
          yaw: sv.yaw,
          pose: 'walk',
          poseOpts: { speed: m.speed },
          stationary: false,
          turnRate: 3.2,
          accel: 6.5,
        };
      }

      // Stationary in group hangout -> polite sidestep if crowded, else idle/glance/emote
      const step = politeSidestep(world, m);
      if (step) {
        return {
          vx: step.vx,
          vz: step.vz,
          yaw: b.hangYaw,
          pose: 'walk',
          poseOpts: { speed: m.speed },
          stationary: false,
          turnRate: 2.5,
          accel: 7.0,
        };
      }

      const hPose = b.hangPose || 'idle';
      if (hPose === 'idle') {
        const glance = computeIdleGlance(world, m, b, dt, b.hangYaw);
        if (glance) {
          return { vx: 0, vz: 0, yaw: glance.yaw, pose: glance.pose, poseOpts: glance.poseOpts, stationary: true, turnRate: glance.turnRate, accel: 9 };
        }
      }
      return {
        vx: 0,
        vz: 0,
        yaw: b.hangYaw,
        pose: hPose,
        poseOpts: {},
        stationary: true,
        turnRate: 2.3,
        accel: 9,
      };
    }
  }

  // Priority 8: Solo clone state machine
  b.stateT -= dt;

  if (b.state === 'wander' || b.state === 'goShade') {
    const moved = Math.hypot(m.x - b.lastX, m.z - b.lastZ);
    if (moved > 0.35) {
      b.lastX = m.x;
      b.lastZ = m.z;
      b.stuckT = 0;
    } else {
      b.stuckT += dt;
    }

    let tx = b.viaX != null ? b.viaX : b.targetX;
    let tz = b.viaZ != null ? b.viaZ : b.targetZ;
    if (b.viaX != null && Math.hypot(tx - m.x, tz - m.z) < 2.5) {
      b.viaX = null;
      b.viaZ = null;
      tx = b.targetX;
      tz = b.targetZ;
    }

    const dFinal = Math.hypot(b.targetX - m.x, b.targetZ - m.z);
    if (dFinal < 0.9 || b.stateT <= 0 || b.stuckT > 1.8) {
      if (b.state === 'goShade' && b.shadeTarget) {
        const faceYaw = b.shadeTarget.faceYaw;
        b.shadeTarget = null;
        b.state = 'sit';
        b.stateT = rand(rng, CONFIG.clone.durations.sit);
        b.faceYaw = faceYaw;
      } else if ((b.toSite || isNearBallSite(world, m.x, m.z, 9)) && rng() < 0.42) {
        enterCloneState(world, m, 'practice', false, helpers);
      } else {
        enterCloneState(world, m, pickWeightedState(rng, b, true, !!isNearBallSite(world, m.x, m.z, 9)), false, helpers);
      }
    } else {
      const dx = tx - m.x;
      const dz = tz - m.z;
      const dist = Math.hypot(dx, dz) || 1;
      b.moveTime += dt;
      const startEase = 0.38 + 0.62 * smoothstep(0, 0.55, b.moveTime);
      const arriveEase = b.viaX != null ? 1.0 : (0.30 + 0.70 * smoothstep(0.55, 3.6, dFinal));
      const breath = 1 + 0.06 * Math.sin(world.time * 0.85 + b.pacePhase);
      const baseWalk = clamp(m.walkSpeed * b.personality.pace * b.legPace, 2.0, 3.0);
      const spd = baseWalk * startEase * arriveEase * breath * speedFactor(surfaceAt(m.x, m.z));
      const sv = computeSteeredVelocity(
        world, m, b,
        dx / dist, dz / dist,
        spd,
        { avoidHazards: true, wander: true, goalX: tx, goalZ: tz, distToGoal: dist, dt }
      );
      return {
        vx: sv.vx,
        vz: sv.vz,
        yaw: sv.yaw,
        pose: 'walk',
        poseOpts: { speed: m.speed },
        stationary: false,
        turnRate: 3.4,
        accel: 6.2,
      };
    }
  }

  if (b.state === 'rideFun') {
    if (b.stateT <= 0) {
      helpers.dismountEntity(world, m, false);
      enterCloneState(world, m, pickWeightedState(rng, b, true), false, helpers);
    } else {
      if (!m.mounted && world.time >= (b.buckUntil || -1)) helpers.mountEntity(world, m);
      b.rideYaw += (rng() - 0.5) * 0.8 * dt;
      const endEase = b.stateT < 0.5 ? (0.55 + 0.45 * (b.stateT / 0.5)) : 1.0;
      const spd = (m.mounted ? CONFIG.medhaj.horse.speed : m.walkSpeed) * speedFactor(surfaceAt(m.x, m.z)) * endEase;
      const sv = computeSteeredVelocity(
        world, m, b,
        Math.sin(b.rideYaw), Math.cos(b.rideYaw),
        spd,
        { avoidHazards: true, wander: false, dt }
      );
      const diff = angleDiff(b.rideYaw, sv.yaw);
      if (Math.abs(diff) > 0.35) b.rideYaw += diff * Math.min(1, dt * 2.5);
      return {
        vx: sv.vx,
        vz: sv.vz,
        yaw: sv.yaw,
        pose: m.mounted ? 'ride' : 'walk',
        poseOpts: { speed: m.speed },
        stationary: false,
        turnRate: 5.0,
        accel: 7.0,
      };
    }
  }

  if (b.stateT <= 0) {
    enterCloneState(world, m, pickWeightedState(rng, b, true, !!isNearBallSite(world, m.x, m.z, 9)), false, helpers);
  }

  // Stationary solo states: idle, practice, crouch, phone, sit, clap
  const step = politeSidestep(world, m);
  if (step) {
    return {
      vx: step.vx,
      vz: step.vz,
      yaw: b.faceYaw ?? m.yaw,
      pose: 'walk',
      poseOpts: { speed: m.speed },
      stationary: false,
      turnRate: 2.5,
      accel: 7.0,
    };
  }

  const pose = (b.state === 'wander' || b.state === 'goShade' || b.state === 'groupLead' || b.state === 'groupFollow')
    ? 'idle'
    : b.state === 'rideFun' ? 'ride' : b.state;

  // Subtle idle weight-shift yaw drift & head-look glances
  if (pose === 'idle') {
    if (world.time >= (b.shiftYawAt || 0)) {
      b.shiftYawAt = world.time + 2.8 + rng() * 3.8;
      if (!isNearBallSite(world, m.x, m.z, 9)) {
        b.faceYaw = (b.faceYaw ?? m.yaw) + (rng() - 0.5) * 0.5;
      }
    }
    const glance = computeIdleGlance(world, m, b, dt, b.faceYaw ?? m.yaw);
    if (glance) {
      return {
        vx: 0,
        vz: 0,
        yaw: glance.yaw,
        pose: glance.pose,
        poseOpts: glance.poseOpts,
        stationary: true,
        turnRate: glance.turnRate,
        accel: 9,
      };
    }
  } else if (pose === 'phone' || pose === 'sit' || pose === 'crouch') {
    // Even while sitting/crouching, briefly look up when a golf ball flies overhead nearby!
    const balls = world._cloneInterestingBalls;
    if (balls && balls.length > 0 && pose !== 'phone') {
      for (let i = 0; i < balls.length; i++) {
        const bl = balls[i];
        if (bl.state === 'flight' && bl.flightDist > 4 && Math.hypot(bl.x - m.x, bl.z - m.z) < 22) {
          const toBall = yawTo(m.x, m.z, bl.x, bl.z);
          const rel = clamp(angleDiff(m.yaw, toBall), -1.15, 1.15);
          b.curLookYaw += (rel - b.curLookYaw) * (1 - Math.exp(-7 * dt));
          return {
            vx: 0, vz: 0,
            yaw: b.faceYaw ?? m.yaw,
            pose: 'stare',
            poseOpts: { lookYaw: b.curLookYaw },
            stationary: true,
            turnRate: 2.2,
            accel: 9,
          };
        }
      }
    }
  }

  return {
    vx: 0,
    vz: 0,
    yaw: b.faceYaw ?? m.yaw,
    pose,
    poseOpts: pose === 'ride' ? { speed: m.speed } : {},
    stationary: true,
    turnRate: 2.3,
    accel: 9,
  };
}

export default {
  initCloneBrain,
  beginCloneTick,
  stepClone,
  spookClones,
  foreClones,
  fartStareClones,
  dismountClone,
};
