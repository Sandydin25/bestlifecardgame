// MEDHAJ — Fair AI Marshal brain: 5 Hz FOV+LOS perception, observable suspicion scoring,
// heard-but-unseen noise investigation, tracking with 1 s LOS break, ballistic lead/pitch
// aiming with settle & error, air horn, spotter flags, golf carts, and cloverleaf navigation.
// Pure JS (no DOM, no three.js, no window). All randomness from world.rng.
// FAIRNESS GUARANTEE: Never reads entity.kind, entity.controller, or ball/event .real flags.

import { yawTo, angleDiff } from './world.js';

const DEG2RAD = Math.PI / 180;
const NAV_CACHE = new WeakMap();

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function wrapAngle(a) {
  let r = a % (Math.PI * 2);
  if (r > Math.PI) r -= Math.PI * 2;
  if (r < -Math.PI) r += Math.PI * 2;
  return r;
}

function turnToward(current, target, maxDelta) {
  const d = angleDiff(current, target);
  if (Math.abs(d) <= maxDelta) return wrapAngle(target);
  return wrapAngle(current + Math.sign(d) * maxDelta);
}

function dist2D(ax, az, bx, bz) {
  return Math.hypot(bx - ax, bz - az);
}

// ---------------------------------------------------------------- fair perception helpers

function groundY(course, x, z) {
  return course && typeof course.heightAt === 'function' ? course.heightAt(x, z) : 0;
}

function targetEye(ent) {
  if (!ent) return 1.5;
  if (ent.berserk) return 2.4;
  if (ent.pose === 'crouch' || ent.pose === 'sit' || ent.pose === 'duck') return 0.9;
  return 1.5;
}

function losClear(world, ax, az, bx, bz, bEye = 1.5) {
  const c = world.course;
  if (!c.lineOfSight(ax, az, bx, bz)) return false;
  if (typeof c.terrainBlocks === 'function' && c.terrainBlocks(ax, az, world.config.marshal.eyeHeight, bx, bz, bEye)) {
    return false;
  }
  return true;
}

function canSee(world, mx, mz, myaw, tx, tz, bEye = 1.5) {
  const aiCfg = world.config.ai.marshal;
  const d = Math.hypot(tx - mx, tz - mz);
  if (d > aiCfg.range) return false;
  if (d > 0.6) {
    const halfFov = (aiCfg.fovDeg * 0.5) * DEG2RAD;
    const bearing = yawTo(mx, mz, tx, tz);
    if (Math.abs(angleDiff(myaw, bearing)) > halfFov) return false;
  }
  return losClear(world, mx, mz, tx, tz, bEye);
}

function headsTowardGreen(world, ball, x, z, aimed) {
  if (!(aimed || (ball && ball.aimed))) return false;
  if (!ball) return true;
  const spd = Math.hypot(ball.vx || 0, ball.vz || 0);
  if (spd < 0.5) return true;
  const ux = ball.vx / spd;
  const uz = ball.vz / spd;
  const cosMax = Math.cos(30 * DEG2RAD);
  for (const h of world.course.HOLES) {
    const gx = h.green.x - x;
    const gz = h.green.z - z;
    const d = Math.hypot(gx, gz);
    if (d < 1 || d > 95) continue;
    if ((gx * ux + gz * uz) / d >= cosMax) return true;
  }
  return false;
}

function nearestSiteIndex(course, x, z) {
  let best = 0;
  let bd = Infinity;
  for (let i = 0; i < course.BALL_SITES.length; i++) {
    const s = course.BALL_SITES[i];
    const d = Math.hypot(s.x - x, s.z - z);
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  return { idx: best, dist: bd };
}

function hasSpookNearby(brain, x, z, now) {
  for (const sp of brain.recentSpooks) {
    if (now - sp.at <= 4.0 && Math.hypot(x - sp.x, z - sp.z) <= 25) return true;
  }
  for (const f of brain.recentFores) {
    if (now - f.at <= 4.5 && Math.hypot(x - f.x, z - f.z) <= 25) return true;
  }
  return false;
}

function hasSpookSince(brain, x, z, sinceTime) {
  for (const sp of brain.recentSpooks) {
    if (sp.at >= sinceTime - 0.05 && Math.hypot(x - sp.x, z - sp.z) <= 26) return true;
  }
  for (const f of brain.recentFores) {
    if (f.at >= sinceTime - 0.05 && Math.hypot(x - f.x, z - f.z) <= 26) return true;
  }
  return false;
}

// ---------------------------------------------------------------- ballistic solver

function solveBallisticAim(world, mx, mz, target, errOffset) {
  const cfg = world.config.marshal;
  const eyeY = groundY(world.course, mx, mz) + cfg.eyeHeight;
  const v = cfg.launcher.speed;
  const g = cfg.launcher.gravity;

  const tvx = target.vx || 0;
  const tvz = target.vz || 0;
  const ty0 = groundY(world.course, target.x, target.z) + (target.y || 0) + 0.9;

  // Iterative time-of-flight lead (2 refinements)
  let px = target.x;
  let pz = target.z;
  let tof = Math.hypot(px - mx, pz - mz) / v;
  for (let i = 0; i < 2; i++) {
    px = target.x + tvx * tof;
    pz = target.z + tvz * tof;
    tof = Math.hypot(px - mx, pz - mz) / v;
  }

  let py = groundY(world.course, px, pz) + (target.y || 0) + 0.9;
  if (target.airborne) {
    // Fart jumps use a sharp ~1.1 s parabolic arc (effective downward accel ~33 m/s^2);
    // avoid over-leading into the sky by predicting descent toward ground.
    const vy = typeof target.vy === 'number' ? target.vy : 0;
    const estY = (target.y || 0) + vy * tof - 0.5 * 33.0 * tof * tof;
    py = groundY(world.course, px, pz) + clamp(estY, 0, Math.max(1.2, target.y || 0)) + 0.9;
  }

  if (errOffset) {
    px += errOffset.x;
    py = Math.max(groundY(world.course, px, pz) + 0.25, py + errOffset.y);
    pz += errOffset.z;
  }

  const dx = px - mx;
  const dz = pz - mz;
  const D = Math.hypot(dx, dz);
  const H = py - eyeY;
  const yaw = Math.atan2(dx, dz);

  let pitch;
  if (D < 0.5) {
    pitch = Math.atan2(H, Math.max(0.5, D));
  } else {
    const v2 = v * v;
    const v4 = v2 * v2;
    const disc = v4 - g * (g * D * D + 2 * H * v2);
    if (disc >= 0) {
      pitch = Math.atan2(v2 - Math.sqrt(disc), g * D);
    } else {
      pitch = Math.PI * 0.25;
    }
  }

  return { yaw: wrapAngle(yaw), pitch: clamp(pitch, -1.2, 1.2), dist: D, tof, leadX: px, leadZ: pz };
}

// Check if the straight-ish ballistic arc from Marshal eye to lead point clears solid trunks, hedges & clubhouse.
function isShotPathClear(world, m, sol) {
  const course = world.course;
  const lcfg = world.config.marshal.launcher;
  const cp = Math.cos(sol.pitch);
  const vx = Math.sin(sol.yaw) * cp * lcfg.speed;
  const vy0 = Math.sin(sol.pitch) * lcfg.speed;
  const vz = Math.cos(sol.yaw) * cp * lcfg.speed;
  const eyeY = groundY(course, m.x, m.z) + world.config.marshal.eyeHeight;
  const steps = Math.max(4, Math.ceil(sol.dist / 2.2));
  for (let i = 1; i < steps; i++) {
    const t = (i / steps) * sol.tof;
    const x = m.x + vx * t;
    const z = m.z + vz * t;
    const y = eyeY + vy0 * t - 0.5 * lcfg.gravity * t * t;
    if (y <= groundY(course, x, z) + 0.08) return false;
    for (const b of course.COLLIDERS.boxes) {
      if (y <= b.height && x >= b.minX - 0.2 && x <= b.maxX + 0.2 && z >= b.minZ - 0.2 && z <= b.maxZ + 0.2) {
        return false;
      }
    }
    for (const c of course.COLLIDERS.circles) {
      if (c.sightOnly || c.pin || c.sight) continue;
      const hMax = c.r > 0.65 ? 1.1 : 6.0;
      if (y <= hMax && Math.hypot(x - c.x, z - c.z) <= c.r + 0.15) return false;
    }
    for (const s of course.COLLIDERS.segs) {
      if (y <= s.h && course.distToSeg(x, z, s.ax, s.az, s.bx, s.bz) <= s.r + 0.15) return false;
    }
  }
  return true;
}

// Fair visual check: is a visible non-target bystander standing directly in the line of fire?
function isBystanderBlocking(world, m, brain, targetId, sol) {
  const segLen = sol.dist;
  if (segLen < 2) return false;
  const dx = sol.leadX - m.x;
  const dz = sol.leadZ - m.z;
  const l2 = dx * dx + dz * dz || 1;
  for (const [id, info] of brain.visibleEntities.entries()) {
    if (id === targetId) continue;
    const t = ((info.x - m.x) * dx + (info.z - m.z) * dz) / l2;
    if (t <= 0.06 || t >= 0.95) continue;
    const cx = m.x + dx * t;
    const cz = m.z + dz * t;
    if (Math.hypot(info.x - cx, info.z - cz) <= 0.54) return true;
  }
  return false;
}

// ---------------------------------------------------------------- coarse cloverleaf navgraph

function segClear(course, ax, az, bx, bz, r, checkDry) {
  const dist = Math.hypot(bx - ax, bz - az);
  const steps = Math.max(2, Math.ceil(dist / 1.5));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const x = ax + (bx - ax) * t;
    const z = az + (bz - az) * t;
    if (!course.isWalkable(x, z, r)) return false;
    if (checkDry && course.inWater(x, z, r)) return false;
  }
  return true;
}

function getNavGraph(course) {
  const cached = NAV_CACHE.get(course);
  if (cached) return cached;

  const raw = [
    // Clubhouse patio corners
    { x: -17, z: -12 }, { x: 17, z: -12 }, { x: -17, z: 13 }, { x: 17, z: 13 },
    { x: 0, z: 14 }, { x: 0, z: -13 },
    // Tees & fairways
    { x: -24, z: -12 }, { x: -50, z: -20 }, { x: -75, z: -34 },
    { x: 24, z: -12 }, { x: 50, z: -17 }, { x: 74, z: -36 },
    { x: -8, z: 26 }, { x: -12, z: 36 }, { x: 12, z: 24 },
    // Creek bridge north / center / south
    { x: -8, z: 41.5 }, { x: -8, z: 47.2 }, { x: -8, z: 53.0 },
    { x: 6, z: 57 }, { x: -24, z: 56 }, { x: 24, z: 56 },
    // Separator ridge gaps (North, SW, SE)
    { x: 0, z: -40 }, { x: 0, z: -62 },
    { x: -45, z: 22.5 }, { x: -80, z: 39.6 },
    { x: 45, z: 22.5 }, { x: 80, z: 39.6 },
    // Pond bypasses on H2
    { x: 26, z: -26 }, { x: 52, z: -36 }, { x: 38, z: -16 },
  ];

  // Add ball sites & cart spawns
  for (const s of course.BALL_SITES) raw.push({ x: s.x, z: s.z });
  for (const c of course.CARTS) raw.push({ x: c.x, z: c.z });

  const nodes = [];
  for (const pt of raw) {
    const p = { x: pt.x, z: pt.z };
    course.collide(p, { r: 0.9 });
    // Skip duplicate close nodes
    if (nodes.some((n) => Math.hypot(n.x - p.x, n.z - p.z) < 3.0)) continue;
    const dry = !course.inWater(p.x, p.z, 0.9);
    nodes.push({ x: p.x, z: p.z, dry, footEdges: [], cartEdges: [] });
  }

  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];
      const d = Math.hypot(b.x - a.x, b.z - a.z);
      if (d > 54) continue;
      if (segClear(course, a.x, a.z, b.x, b.z, 0.55, false)) {
        const w = d;
        a.footEdges.push({ to: j, w });
        b.footEdges.push({ to: i, w });
      }
      if (a.dry && b.dry && segClear(course, a.x, a.z, b.x, b.z, 0.95, true)) {
        const w = d;
        a.cartEdges.push({ to: j, w });
        b.cartEdges.push({ to: i, w });
      }
    }
  }

  const graph = { nodes };
  NAV_CACHE.set(course, graph);
  return graph;
}

function findNavPath(course, sx, sz, tx, tz, isCart) {
  const r = isCart ? 0.95 : 0.55;
  if (Math.hypot(tx - sx, tz - sz) < 42 && segClear(course, sx, sz, tx, tz, r, isCart)) {
    return [{ x: tx, z: tz }];
  }

  const graph = getNavGraph(course);
  const nodes = graph.nodes;
  const n = nodes.length;

  // Pick nearest accessible start and goal nodes
  let startIdx = -1;
  let startBest = Infinity;
  let goalIdx = -1;
  let goalBest = Infinity;

  for (let i = 0; i < n; i++) {
    const nd = nodes[i];
    if (isCart && !nd.dry) continue;
    const ds = Math.hypot(nd.x - sx, nd.z - sz);
    const dg = Math.hypot(nd.x - tx, nd.z - tz);
    if (ds < startBest) {
      startBest = ds;
      startIdx = i;
    }
    if (dg < goalBest) {
      goalBest = dg;
      goalIdx = i;
    }
  }

  if (startIdx < 0 || goalIdx < 0) return [{ x: tx, z: tz }];
  if (startIdx === goalIdx) return [{ x: tx, z: tz }];

  // Dijkstra on small graph (~38 nodes)
  const dist = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const visited = new Uint8Array(n);
  dist[startIdx] = 0;

  for (let iter = 0; iter < n; iter++) {
    let u = -1;
    let best = Infinity;
    for (let i = 0; i < n; i++) {
      if (!visited[i] && dist[i] < best) {
        best = dist[i];
        u = i;
      }
    }
    if (u === -1 || u === goalIdx) break;
    visited[u] = 1;
    const edges = isCart ? nodes[u].cartEdges : nodes[u].footEdges;
    for (const e of edges) {
      const nd = dist[u] + e.w;
      if (nd < dist[e.to]) {
        dist[e.to] = nd;
        prev[e.to] = u;
      }
    }
  }

  if (prev[goalIdx] === -1) return [{ x: tx, z: tz }];

  const path = [];
  let cur = goalIdx;
  while (cur !== -1) {
    path.push({ x: nodes[cur].x, z: nodes[cur].z });
    cur = prev[cur];
  }
  path.reverse();
  // Drop first node if it's behind us / very close
  if (path.length > 1 && Math.hypot(path[0].x - sx, path[0].z - sz) < 5) {
    path.shift();
  }
  path.push({ x: tx, z: tz });
  return path;
}

// Local steering to dodge nearby trees, hedges, clubhouse, and water (for carts).
function steerAroundObstacles(world, x, z, desiredYaw, isCart, ignoreCart) {
  const course = world.course;
  const r = isCart ? 1.05 : 0.5;
  const probeDist = isCart ? 4.2 : 2.6;
  const offsets = [0, 0.35, -0.35, 0.72, -0.72, 1.15, -1.15, 1.6, -1.6];

  let bestYaw = desiredYaw;
  let bestScore = -Infinity;

  for (const off of offsets) {
    const yaw = wrapAngle(desiredYaw + off);
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    let clearFrac = 1.0;

    for (const frac of [0.45, 1.0]) {
      const px = x + fx * probeDist * frac;
      const pz = z + fz * probeDist * frac;
      const test = { x: px, z: pz };
      course.collide(test, {
        r,
        y: 0,
        cart: isCart,
        carts: world.carts,
        ignoreCarts: ignoreCart ? [ignoreCart] : undefined,
      });
      const push = Math.hypot(test.x - px, test.z - pz);
      if (push > 0.12) {
        clearFrac = Math.min(clearFrac, frac * 0.4);
      }
      if (isCart && course.inWater(px, pz, r)) {
        clearFrac = 0;
      } else if (!isCart && course.inWater(px, pz)) {
        clearFrac *= 0.75; // avoid wading through water when a dry route exists
      }
    }

    const score = clearFrac * 2.0 - Math.abs(off) * 0.45;
    if (score > bestScore) {
      bestScore = score;
      bestYaw = yaw;
    }
    if (off === 0 && clearFrac >= 0.99) return desiredYaw;
  }

  return bestYaw;
}

// ---------------------------------------------------------------- brain initialization & subscriptions

function initBrain(world, m) {
  const b = m.brain;
  if (b.initialized) return b;

  b.initialized = true;
  b.suspicion = new Map();
  b.targetId = null;
  b.aimProgress = 0;

  b.visibleIds = new Set();
  b.visibleEntities = new Map();
  b.recentSwingAt = new Map();
  b.recentSpooks = [];
  b.recentFores = [];
  b.trackedProjectiles = new Map();
  b.eventQueue = [];

  b.investigate = null;
  b.targetLastSeenAt = -999;
  b.targetLastPos = null;
  b.targetLastVel = { vx: 0, vz: 0 };
  b.targetPeakAt = -999;
  b.suspLastGainAt = new Map();
  b.droppedTargets = new Map();

  b.aimT = 0;
  b.aimError = { x: 0, y: 0, z: 0 };
  b.aimTargetId = null;
  b.perceptionT = 0;

  const siteCount = world.course.BALL_SITES.length;
  b.siteActivity = new Array(siteCount).fill(0);
  b.siteLastVisited = new Array(siteCount).fill(-999);
  b.holeActivity = { 1: 0, 2: 0, 3: 0 };

  b.patrolSiteIdx = Math.floor(world.rng() * siteCount);
  b.patrolDwellT = 0;
  b.scanPhase = world.rng() * Math.PI * 2;
  b.desiredYaw = m.yaw;

  b.navPath = [];
  b.navDest = null;
  b.navCartMode = false;

  b.stuckTimer = 0;
  b.stuckRef = { x: m.x, z: m.z };
  b.sidestepUntil = -1;
  b.sidestepYaw = 0;

  b.cartGoalId = null;
  b.cartBlacklist = new Map();
  b.cartStuckTimer = 0;
  b.cartRef = null;
  b.cartCooldownUntil = -1;

  b.hornHerdT = 0;
  b.hornFocusYaw = m.yaw;
  b.state = 'patrol';

  subscribeEvents(world, m, b);
  return b;
}

function getDifficultyParams(world) {
  const aiCfg = world.config.ai.marshal;
  const diff = world.difficulty && aiCfg.threshold[world.difficulty] !== undefined ? world.difficulty : 'normal';
  return {
    threshold: aiCfg.threshold[diff],
    aimSettle: aiCfg.aimSettle[diff],
    aimErrorM: aiCfg.aimErrorM[diff],
    reaction: aiCfg.reaction[diff],
  };
}

function subscribeEvents(world, m, brain) {
  if (brain._subscribed) return;
  brain._subscribed = true;

  const aiCfg = world.config.ai.marshal;
  const course = world.course;

  const recordSiteActivity = (x, z, weight) => {
    const { idx } = nearestSiteIndex(course, x, z);
    brain.siteActivity[idx] = (brain.siteActivity[idx] || 0) + weight;
    const hole = course.BALL_SITES[idx]?.hole;
    if (hole) brain.holeActivity[hole] = (brain.holeActivity[hole] || 0) + weight;
  };

  // Witnessed ballHit — scored identically for clones and reals
  world.events.on('ballHit', (payload) => {
    if (world.phase !== 'play' || !payload) return;
    const { ball, entity, x, z, aimed } = payload;
    if (!entity || entity.tagged) return;
    if (!canSee(world, m.x, m.z, m.yaw, entity.x, entity.z)) return;

    const { reaction } = getDifficultyParams(world);
    let total = aiCfg.witnessedContact;
    if (headsTowardGreen(world, ball, x ?? entity.x, z ?? entity.z, aimed)) {
      total += aiCfg.greenBoundFlight;
    }

    // Check cluster split: other visible Medhajs within 4 m who swung or were in practice/follow in last 1.5 s
    const others = [];
    for (const o of world.medhajs) {
      if (o.id === entity.id || o.tagged) continue;
      if (Math.hypot(o.x - entity.x, o.z - entity.z) > aiCfg.clusterSplitRadius) continue;
      if (!canSee(world, m.x, m.z, m.yaw, o.x, o.z)) continue;
      const recentlySwung = (world.time - (brain.recentSwingAt.get(o.id) ?? -999)) <= 1.5;
      const inSwingPose = o.pose === 'practice' || o.pose === 'follow' || o.pose === 'swing';
      if (recentlySwung || inSwingPose) others.push(o);
    }

    brain.recentSwingAt.set(entity.id, world.time);

    const entries = [];
    if (others.length > 0) {
      const group = [entity, ...others];
      const share = Math.min(aiCfg.clusterSplitCap, total / group.length);
      for (const g of group) entries.push({ id: g.id, amount: share });
    } else {
      entries.push({ id: entity.id, amount: total });
    }

    brain.eventQueue.push({
      kind: 'suspicion',
      readyAt: world.time + reaction,
      entries,
      x: entity.x,
      z: entity.z,
      activityWeight: 3.0,
    });
  });

  // Witnessed fart
  world.events.on('fart', (payload) => {
    if (world.phase !== 'play' || !payload || !payload.entity) return;
    const e = payload.entity;
    if (e.tagged) return;
    if (!canSee(world, m.x, m.z, m.yaw, e.x, e.z)) return;
    const { reaction } = getDifficultyParams(world);
    brain.eventQueue.push({
      kind: 'suspicion',
      readyAt: world.time + reaction,
      entries: [{ id: e.id, amount: aiCfg.fartSeen }],
      x: e.x,
      z: e.z,
      activityWeight: 2.0,
    });
  });

  // Witnessed yips
  world.events.on('yips', (payload) => {
    if (world.phase !== 'play' || !payload || !payload.entity) return;
    const e = payload.entity;
    if (e.tagged) return;
    if (!canSee(world, m.x, m.z, m.yaw, e.x, e.z)) return;
    const { reaction } = getDifficultyParams(world);
    brain.eventQueue.push({
      kind: 'suspicion',
      readyAt: world.time + reaction,
      entries: [{ id: e.id, amount: aiCfg.yipsSeen }],
      x: e.x,
      z: e.z,
      activityWeight: 2.5,
    });
  });

  // Heard-but-unseen noise ('thwack', 'fart', 'yips') -> fuzzy investigation point, NO individual suspicion
  world.events.on('noise', (payload) => {
    if (world.phase !== 'play' || !payload) return;
    const { kind, x, z } = payload;
    if (kind !== 'thwack' && kind !== 'fart' && kind !== 'yips') return;
    if (typeof x !== 'number' || typeof z !== 'number') return;

    // If we directly see the source location, visual handlers above handle it
    if (canSee(world, m.x, m.z, m.yaw, x, z)) {
      recordSiteActivity(x, z, 1.5);
      return;
    }

    const { reaction } = getDifficultyParams(world);
    const rng = world.rng;
    const d = Math.hypot(x - m.x, z - m.z);
    const bearing = yawTo(m.x, m.z, x, z);
    const angErr = (rng() * 2 - 1) * (aiCfg.hearAngleErrDeg * DEG2RAD);
    const distErr = (rng() * 2 - 1) * aiCfg.hearDistErr;
    const estD = Math.max(4, d + distErr);
    const estAng = bearing + angErr;

    const bounds = course.BOUNDS;
    const estX = clamp(m.x + Math.sin(estAng) * estD, bounds.minX + 5, bounds.maxX - 5);
    const estZ = clamp(m.z + Math.cos(estAng) * estD, bounds.minZ + 5, bounds.maxZ - 5);

    const priority = kind === 'yips' ? 3.0 : kind === 'fart' ? 2.5 : 1.5;
    brain.eventQueue.push({
      kind: 'investigate',
      readyAt: world.time + reaction,
      x: estX,
      z: estZ,
      priority,
      sourceKind: kind,
      activityWeight: kind === 'thwack' ? 2.0 : 1.5,
    });
  });

  // Spotter flag pings -> legitimate minimap intel
  world.events.on('flagPing', (payload) => {
    if (world.phase !== 'play' || !payload || !payload.flag) return;
    const { flag } = payload;
    const { reaction } = getDifficultyParams(world);
    brain.eventQueue.push({
      kind: 'investigate',
      readyAt: world.time + reaction,
      x: flag.x,
      z: flag.z,
      priority: 1.65,
      sourceKind: 'flagPing',
      activityWeight: 2.2,
    });
  });

  // Tag & FORE events update spook memory (so scattering clones aren't flagged as unspooked riders)
  world.events.on('tag', (payload) => {
    if (!payload) return;
    if (typeof payload.x === 'number' && typeof payload.z === 'number') {
      brain.recentSpooks.push({ x: payload.x, z: payload.z, at: world.time });
    }
    if (payload.target) {
      brain.suspicion.delete(payload.target.id);
      if (brain.targetId === payload.target.id) {
        brain.targetId = null;
        brain.aimT = 0;
        brain.aimProgress = 0;
        brain.aimTargetId = null;
      }
    }
  });

  world.events.on('fore', (payload) => {
    if (!payload) return;
    if (typeof payload.x === 'number' && typeof payload.z === 'number') {
      brain.recentFores.push({ x: payload.x, z: payload.z, at: world.time });
    }
  });
}

// ---------------------------------------------------------------- event queue & perception updates

function processEventQueue(world, m, brain) {
  const course = world.course;
  const activeIds = new Set();
  for (const e of world.medhajs) {
    if (!e.tagged) activeIds.add(e.id);
  }

  let i = 0;
  while (i < brain.eventQueue.length) {
    const ev = brain.eventQueue[i];
    if (world.time < ev.readyAt) {
      i++;
      continue;
    }
    brain.eventQueue.splice(i, 1);

    if (typeof ev.x === 'number' && typeof ev.z === 'number' && ev.activityWeight) {
      const { idx } = nearestSiteIndex(course, ev.x, ev.z);
      brain.siteActivity[idx] = (brain.siteActivity[idx] || 0) + ev.activityWeight;
      const hole = course.BALL_SITES[idx]?.hole;
      if (hole) brain.holeActivity[hole] = (brain.holeActivity[hole] || 0) + ev.activityWeight;
    }

    if (ev.kind === 'suspicion') {
      for (const ent of ev.entries) {
        if (!activeIds.has(ent.id)) continue;
        const cur = brain.suspicion.get(ent.id) || 0;
        const next = Math.min(250, cur + ent.amount);
        brain.suspicion.set(ent.id, next);
        brain.suspLastGainAt.set(ent.id, world.time);
        brain.droppedTargets.delete(ent.id);

        // Immediately adopt a newly suspicious visible target without waiting for the next 5 Hz tick
        if (brain.visibleEntities.has(ent.id) && next >= 15) {
          const curTargetSusp = brain.targetId !== null ? (brain.suspicion.get(brain.targetId) || 0) : 0;
          if (brain.targetId === null || (brain.targetId !== ent.id && next > curTargetSusp + 10)) {
            adoptTarget(world, brain, ent.id);
          } else if (brain.targetId === ent.id) {
            brain.targetPeakAt = world.time;
          }
        }
      }
    } else if (ev.kind === 'investigate') {
      const cur = brain.investigate;
      const evHole = course.nearestHole(ev.x, ev.z).hole?.n ?? 1;
      const myHole = course.nearestHole(m.x, m.z).hole?.n ?? 1;
      const newDist = Math.hypot(ev.x - m.x, ev.z - m.z);
      const curDist = cur ? Math.hypot(cur.x - m.x, cur.z - m.z) : Infinity;
      const evHoleAct = brain.holeActivity[evHole] || 0;
      const curHoleAct = cur ? (brain.holeActivity[cur.hole] || 0) : 0;
      const myHoleAct = brain.holeActivity[myHole] || 0;

      // Ignore a lone distant thwack/ping when we're already busy in a hotter hole
      const ignoreDistant =
        !cur &&
        newDist > 72 &&
        ev.priority < 2.2 &&
        myHole !== evHole &&
        myHoleAct > evHoleAct + 1.5;

      const curAlmostThere = cur && curDist < 34 && world.time - cur.at < 8;
      const curHotterHole = cur && cur.hole !== evHole && curHoleAct > evHoleAct + 2.5 && newDist > 35;
      const replace =
        !ignoreDistant &&
        (!cur ||
          ev.priority > cur.priority + 0.4 ||
          (!curHotterHole && newDist + 14 < curDist) ||
          (!curAlmostThere && !curHotterHole && ev.priority >= cur.priority && world.time - cur.at > 2.5) ||
          (world.time - cur.at > 9.0));
      if (replace) {
        const p = { x: ev.x, z: ev.z };
        course.collide(p, { r: 0.6 });
        const hole = course.nearestHole(p.x, p.z).hole?.n ?? 1;
        brain.investigate = {
          x: p.x,
          z: p.z,
          at: world.time,
          priority: ev.priority,
          sourceKind: ev.sourceKind,
          hole,
          dwellT: 0,
        };
      }
    }
  }
}

function updateTrackedProjectiles(world, brain) {
  const currentIds = new Set();
  for (const p of world.projectiles) {
    if (!p.dead) {
      currentIds.add(p.id);
      brain.trackedProjectiles.set(p.id, { x: p.x, z: p.z });
    }
  }
  for (const [id, lastPos] of brain.trackedProjectiles.entries()) {
    if (!currentIds.has(id)) {
      brain.recentSpooks.push({ x: lastPos.x, z: lastPos.z, at: world.time });
      brain.trackedProjectiles.delete(id);
    }
  }
  // Prune stale spooks & FOREs
  while (brain.recentSpooks.length > 0 && world.time - brain.recentSpooks[0].at > 5.0) {
    brain.recentSpooks.shift();
  }
  while (brain.recentFores.length > 0 && world.time - brain.recentFores[0].at > 5.5) {
    brain.recentFores.shift();
  }
}

function decayMemories(world, brain, dt) {
  const aiCfg = world.config.ai.marshal;
  const suspDecay = Math.pow(0.5, dt / aiCfg.suspicionHalfLife);

  const aliveSet = new Set();
  for (const e of world.medhajs) {
    if (!e.tagged) aliveSet.add(e.id);
  }

  for (const [id, val] of brain.suspicion.entries()) {
    if (!aliveSet.has(id)) {
      brain.suspicion.delete(id);
      continue;
    }
    const next = val * suspDecay;
    if (next < 0.1) brain.suspicion.delete(id);
    else brain.suspicion.set(id, next);
  }

  // Slowly decay site and hole activity so patrol adapts to shifting action
  const siteDecay = Math.pow(0.5, dt / 60);
  for (let i = 0; i < brain.siteActivity.length; i++) {
    brain.siteActivity[i] *= siteDecay;
  }
  const holeDecay = Math.pow(0.5, dt / 45);
  for (const h of [1, 2, 3]) {
    brain.holeActivity[h] = (brain.holeActivity[h] || 0) * holeDecay;
  }

  // Prune old swing memory
  for (const [id, t] of brain.recentSwingAt.entries()) {
    if (world.time - t > 3.0 || !aliveSet.has(id)) brain.recentSwingAt.delete(id);
  }
}

function runPerceptionTick(world, m, brain, pdt) {
  const aiCfg = world.config.ai.marshal;
  const freezeGrace = world.config.medhaj.freezeGrace;
  const horn = world.horn;
  const hornCheckActive = horn !== null && world.time > horn.at + freezeGrace;

  brain.visibleIds.clear();
  brain.visibleEntities.clear();

  for (const e of world.medhajs) {
    if (e.tagged) continue;
    if (!canSee(world, m.x, m.z, m.yaw, e.x, e.z, targetEye(e))) continue;

    const dist = Math.hypot(e.x - m.x, e.z - m.z);
    brain.visibleIds.add(e.id);
    brain.visibleEntities.set(e.id, {
      entity: e,
      x: e.x,
      z: e.z,
      vx: e.vx || 0,
      vz: e.vz || 0,
      dist,
      seenAt: world.time,
    });

    // Track visible swing-like poses for cluster suspicion split
    if (e.pose === 'practice' || e.pose === 'follow' || e.pose === 'swing') {
      brain.recentSwingAt.set(e.id, world.time);
    }

    // Continuous tell 1: moving > 0.3 m/s while horn active (> 0.6 s after horn.at) within 30 m
    // (Skip if a gunshot/tag/FORE spooked this area after horn.at, since spook breaks clone freeze!)
    if (
      hornCheckActive &&
      Math.hypot(e.x - horn.x, e.z - horn.z) <= horn.radius &&
      !hasSpookSince(brain, e.x, e.z, horn.at)
    ) {
      const spd = Math.hypot(e.vx || 0, e.vz || 0);
      if (spd > 0.3) {
        const cur = brain.suspicion.get(e.id) || 0;
        brain.suspicion.set(e.id, Math.min(250, cur + aiCfg.movingDuringHorn * pdt));
        brain.suspLastGainAt.set(e.id, world.time);
        brain.droppedTargets.delete(e.id);
      }
    }

    // Continuous tell 2: mounted with no spook nearby (and not mid-FORE)
    if (e.mounted && !hasSpookNearby(brain, e.x, e.z, world.time)) {
      const cur = brain.suspicion.get(e.id) || 0;
      brain.suspicion.set(e.id, Math.min(250, cur + aiCfg.ridingUnspooked * pdt));
      brain.suspLastGainAt.set(e.id, world.time);
      brain.droppedTargets.delete(e.id);
    }
  }

  const diff = getDifficultyParams(world);

  // Update target tracking (strictly visible entities; break after 1 s out of sight)
  const curId = brain.targetId;
  if (curId !== null) {
    const vis = brain.visibleEntities.get(curId);
    if (vis) {
      brain.targetLastSeenAt = world.time;
      brain.targetLastPos = { x: vis.x, z: vis.z };
      brain.targetLastVel = { vx: vis.vx, vz: vis.vz };

      // Release stale sub-threshold suspect so we don't stare at a harmless decaying clone forever
      // (Give moderately suspicious targets >= 25 a longer watch window to catch a follow-up tell!)
      const curSusp = brain.suspicion.get(curId) || 0;
      const lastGain = brain.suspLastGainAt.get(curId) ?? brain.targetPeakAt;
      const staleSecs = world.time - lastGain;
      const maxStale = curSusp >= 25 ? 10.0 : 5.5;
      const hasFreshInvestigate = brain.investigate && (world.time - brain.investigate.at) < 6;
      if (
        curSusp < diff.threshold &&
        brain.aimProgress <= 0 &&
        ((hasFreshInvestigate && staleSecs > maxStale * 0.6) || staleSecs > maxStale)
      ) {
        brain.droppedTargets.set(curId, world.time + 7.0);
        brain.targetId = null;
        brain.aimT = 0;
        brain.aimProgress = 0;
        brain.aimTargetId = null;
      }
    } else {
      // Check if entity was removed/tagged or LOS timeout exceeded
      const stillAlive = world.medhajs.some((e) => e.id === curId && !e.tagged);
      if (!stillAlive || world.time - brain.targetLastSeenAt >= aiCfg.losBreakSeconds) {
        // If escaped out of sight, investigate last seen spot without cheating
        if (stillAlive && brain.targetLastPos) {
          const p = {
            x: clamp(brain.targetLastPos.x + brain.targetLastVel.vx * 0.8, world.course.BOUNDS.minX + 5, world.course.BOUNDS.maxX - 5),
            z: clamp(brain.targetLastPos.z + brain.targetLastVel.vz * 0.8, world.course.BOUNDS.minZ + 5, world.course.BOUNDS.maxZ - 5),
          };
          world.course.collide(p, { r: 0.6 });
          brain.investigate = {
            x: p.x,
            z: p.z,
            at: world.time,
            priority: 2.0,
            sourceKind: 'lostSight',
            hole: world.course.nearestHole(p.x, p.z).hole?.n ?? 1,
            dwellT: 0,
          };
        }
        brain.targetId = null;
        brain.aimT = 0;
        brain.aimProgress = 0;
        brain.aimTargetId = null;
      }
    }
  }

  // Pick highest-suspicion VISIBLE entity (never hidden entities!)
  let bestVisId = null;
  let bestVisSusp = 0;
  for (const id of brain.visibleIds) {
    const s = brain.suspicion.get(id) || 0;
    const dropUntil = brain.droppedTargets.get(id) ?? -1;
    if (s < diff.threshold && world.time < dropUntil) continue;
    if (s > bestVisSusp) {
      bestVisSusp = s;
      bestVisId = id;
    }
  }

  const MIN_TRACK_SUSPICION = 15;
  if (bestVisId !== null && bestVisSusp >= MIN_TRACK_SUSPICION) {
    if (brain.targetId === null) {
      adoptTarget(world, brain, bestVisId);
    } else if (brain.targetId !== bestVisId) {
      const curSusp = brain.suspicion.get(brain.targetId) || 0;
      const curVisible = brain.visibleIds.has(brain.targetId);
      if ((!curVisible && bestVisSusp > curSusp * 0.8) || bestVisSusp > curSusp + 12) {
        adoptTarget(world, brain, bestVisId);
      }
    }
  } else if (brain.targetId !== null) {
    const curSusp = brain.suspicion.get(brain.targetId) || 0;
    if (curSusp < 8) {
      brain.targetId = null;
      brain.aimT = 0;
      brain.aimProgress = 0;
      brain.aimTargetId = null;
    }
  }
}

function adoptTarget(world, brain, id) {
  const vis = brain.visibleEntities.get(id);
  brain.targetId = id;
  brain.targetPeakAt = world.time;
  if (vis) {
    brain.targetLastSeenAt = world.time;
    brain.targetLastPos = { x: vis.x, z: vis.z };
    brain.targetLastVel = { vx: vis.vx, vz: vis.vz };
  }
  if (brain.aimTargetId !== id) {
    brain.aimT = 0;
    brain.aimProgress = 0;
    brain.aimTargetId = null;
  }
}

// ---------------------------------------------------------------- tactical decisions (horn, flags, cart, patrol)

function shouldBlowHorn(world, m, brain, dt) {
  const hcfg = world.config.marshal.horn;
  const aiCfg = world.config.ai.marshal;
  if (m.hornCd > 0 || world.horn !== null || m.inCart !== null) {
    brain.hornHerdT = 0;
    return false;
  }

  let visInHorn = 0;
  let sumX = 0;
  let sumZ = 0;
  for (const info of brain.visibleEntities.values()) {
    if (info.dist <= hcfg.radius) {
      visInHorn++;
      sumX += info.x;
      sumZ += info.z;
    }
  }

  // Primary condition: >= 6 Medhajs visible within 30 m
  if (visInHorn >= aiCfg.hornWhenVisibleAtLeast) {
    brain.hornFocusYaw = yawTo(m.x, m.z, sumX / visInHorn, sumZ / visInHorn);
    return true;
  }

  // Secondary condition A: buck a mounted suspect off their horse within 18 m (horse counterplay!)
  if (brain.targetId !== null && brain.visibleEntities.has(brain.targetId)) {
    const tInfo = brain.visibleEntities.get(brain.targetId);
    const susp = brain.suspicion.get(brain.targetId) || 0;
    const { threshold } = getDifficultyParams(world);
    if (tInfo.entity.mounted && tInfo.dist <= hcfg.dismountRadius && susp >= threshold * 0.6) {
      brain.hornFocusYaw = yawTo(m.x, m.z, tInfo.x, tInfo.z);
      return true;
    }
    // Secondary condition B: occasionally when a tracked suspect is inside a herd
    if (tInfo.dist <= hcfg.radius - 4 && susp >= 22 && susp < threshold + 15) {
      let neighbors = 0;
      for (const info of brain.visibleEntities.values()) {
        if (info.entity.id !== brain.targetId && Math.hypot(info.x - tInfo.x, info.z - tInfo.z) <= 10) {
          neighbors++;
        }
      }
      if (neighbors >= 3) {
        brain.hornHerdT += dt;
        if (brain.hornHerdT >= 2.2) {
          brain.hornHerdT = 0;
          if (world.rng() < 0.65) {
            brain.hornFocusYaw = yawTo(m.x, m.z, tInfo.x, tInfo.z);
            return true;
          }
        }
        return false;
      }
    }
  }
  brain.hornHerdT = Math.max(0, brain.hornHerdT - dt);
  return false;
}

function shouldPlantFlag(world, m, brain) {
  const fcfg = world.config.marshal.flags;
  if (m.flagT > 0 || m.inCart !== null) return false;
  if (brain.aimProgress > 0.05) return false;

  const sites = world.course.BALL_SITES;
  const { idx, dist } = nearestSiteIndex(world.course, m.x, m.z);
  // Flag ping radius is 18 m; planting within 12 m covers the site & its cover grove reliably
  if (dist > 12.0) return false;

  // Already have a flag covering this site?
  for (const fl of world.flags) {
    if (Math.hypot(fl.x - sites[idx].x, fl.z - sites[idx].z) < 16) return false;
  }

  // Plant the first two flags at the first two ball sites visited (prefer different holes when possible)
  if (world.flags.length < fcfg.count) {
    if (world.flags.length === 1) {
      const firstHole = world.course.BALL_SITES[nearestSiteIndex(world.course, world.flags[0].x, world.flags[0].z).idx]?.hole;
      const thisHole = sites[idx].hole;
      // If we haven't seen huge activity on same hole, prefer covering a second hole first
      if (firstHole === thisHole && (brain.siteActivity[idx] || 0) < 3.5 && world.time < 65) {
        return false;
      }
    }
    return true;
  }

  // Replant oldest/least-active flag only if current site is clearly busier
  const curAct = brain.siteActivity[idx] || 0;
  if (curAct < 3.0) return false;

  let minFlagAct = Infinity;
  for (const fl of world.flags) {
    const fi = nearestSiteIndex(world.course, fl.x, fl.z).idx;
    const act = brain.siteActivity[fi] || 0;
    if (act < minFlagAct) minFlagAct = act;
  }
  return curAct > minFlagAct * 1.6 + 2.5;
}

function pickNextPatrolSite(world, m, brain) {
  const sites = world.course.BALL_SITES;
  const now = world.time;

  // Find hole with highest recent activity
  let hotHole = 0;
  let hotVal = 0.5;
  for (const h of [1, 2, 3]) {
    const v = brain.holeActivity[h] || 0;
    if (v > hotVal) {
      hotVal = v;
      hotHole = h;
    }
  }

  let bestIdx = brain.patrolSiteIdx;
  let bestScore = -Infinity;

  for (let i = 0; i < sites.length; i++) {
    if (i === brain.patrolSiteIdx && sites.length > 1) continue;
    const s = sites[i];
    const age = Math.min(90, now - (brain.siteLastVisited[i] ?? -999));
    const act = brain.siteActivity[i] || 0;
    const dist = Math.hypot(s.x - m.x, s.z - m.z);
    const holeBonus = s.hole === hotHole ? 26 : 0;
    // Slight bonus for unflagged sites early so AI deploys flags naturally across holes
    const hasFlag = world.flags.some((fl) => Math.hypot(fl.x - s.x, fl.z - s.z) < 15);
    const flagBonus = world.flags.length < world.config.marshal.flags.count && !hasFlag ? 14 : 0;
    const score = age * 0.8 + act * 5.0 + holeBonus + flagBonus - dist * 0.22 + world.rng() * 12;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  brain.patrolSiteIdx = bestIdx;
  brain.patrolDwellT = 0;
  brain.navPath = [];
}

function findUsefulCart(world, m, brain, destX, destZ) {
  if (world.time < (brain.cartCooldownUntil ?? -1)) return null;
  const destDist = Math.hypot(destX - m.x, destZ - m.z);
  if (destDist <= 60) return null;

  let best = null;
  let bestD = 25;
  for (const c of world.carts) {
    if (c.driver !== null) continue;
    const blUntil = brain.cartBlacklist.get(c.id) ?? -1;
    if (world.time < blUntil) continue;
    const d = Math.hypot(c.x - m.x, c.z - m.z);
    const cartToDest = Math.hypot(c.x - destX, c.z - destZ);
    if (d <= bestD && cartToDest > 40 && cartToDest < destDist + 8) {
      bestD = d;
      best = c;
    }
  }
  return best;
}

// Fair gaze helper: find static BALL_SITES visible via LOS from Marshal's current position
// and smoothly sweep across them instead of staring at empty woods.
function pickVisibleSiteLookYaw(world, m, brain, fallbackYaw, maxAngleFromHeading) {
  const sites = world.course.BALL_SITES;
  const visible = [];
  for (let i = 0; i < sites.length; i++) {
    const s = sites[i];
    const d = Math.hypot(s.x - m.x, s.z - m.z);
    if (d < 5 || d > 78) continue;
    const bearing = yawTo(m.x, m.z, s.x, s.z);
    if (maxAngleFromHeading != null && Math.abs(angleDiff(fallbackYaw, bearing)) > maxAngleFromHeading) {
      continue;
    }
    if (losClear(world, m.x, m.z, s.x, s.z, 1.0)) {
      visible.push({ i, bearing, d, act: brain.siteActivity[i] || 0 });
    }
  }
  if (visible.length === 0) return null;
  // Cycle smoothly across visible ball sites (~2.2 s per site)
  const slot = Math.floor(Math.abs(brain.scanPhase) / 2.2) % visible.length;
  return wrapAngle(visible[slot].bearing + Math.sin(brain.scanPhase * 1.4) * 0.28);
}

// ---------------------------------------------------------------- movement along navpath

function computeMoveTo(world, m, brain, destX, destZ, dt) {
  const isCart = m.inCart !== null;
  const course = world.course;

  // Rebuild nav path when destination moves substantially or path empty
  const needRebuild =
    !brain.navDest ||
    brain.navCartMode !== isCart ||
    brain.navPath.length === 0 ||
    Math.hypot(brain.navDest.x - destX, brain.navDest.z - destZ) > 8;

  if (needRebuild) {
    brain.navDest = { x: destX, z: destZ };
    brain.navCartMode = isCart;
    brain.navPath = findNavPath(course, m.x, m.z, destX, destZ, isCart);
  }

  // Advance waypoints as we reach them
  const arriveR = isCart ? 4.5 : 2.6;
  while (brain.navPath.length > 1 && Math.hypot(brain.navPath[0].x - m.x, brain.navPath[0].z - m.z) < arriveR) {
    brain.navPath.shift();
  }

  const wp = brain.navPath[0] || { x: destX, z: destZ };
  let desiredYaw = yawTo(m.x, m.z, wp.x, wp.z);

  // Stuck detector & recovery
  brain.stuckTimer += dt;
  if (brain.stuckTimer >= 1.1) {
    const moved = Math.hypot(m.x - brain.stuckRef.x, m.z - brain.stuckRef.z);
    if (moved < 0.55) {
      if (isCart) {
        brain.cartStuckTimer += brain.stuckTimer;
      } else {
        const sign = world.rng() < 0.5 ? 1 : -1;
        brain.sidestepYaw = wrapAngle(desiredYaw + sign * 1.45);
        brain.sidestepUntil = world.time + 0.9;
        brain.navPath = [];
      }
    } else {
      brain.cartStuckTimer = 0;
    }
    brain.stuckTimer = 0;
    brain.stuckRef = { x: m.x, z: m.z };
  }

  if (!isCart && world.time < brain.sidestepUntil) {
    desiredYaw = brain.sidestepYaw;
  } else {
    desiredYaw = steerAroundObstacles(world, m.x, m.z, desiredYaw, isCart, m.inCart);
  }

  if (isCart) {
    // Car-like steering output in world space relative to cart.yaw
    const cart = m.inCart;
    const diff = angleDiff(cart.yaw, desiredYaw);
    const fx = Math.sin(cart.yaw);
    const fz = Math.cos(cart.yaw);
    const lx = Math.cos(cart.yaw);
    const lz = -Math.sin(cart.yaw);

    let throttle;
    let steer;
    if (Math.abs(diff) > Math.PI * 0.72) {
      // Target is sharply behind cart -> reverse and turn
      throttle = -0.7;
      steer = -Math.sign(diff || 1) * 0.95;
    } else {
      throttle = Math.abs(diff) > 0.85 ? 0.45 : 1.0;
      steer = clamp(diff / 0.7, -1, 1);
    }

    let mx = fx * throttle + lx * steer;
    let mz = fz * throttle + lz * steer;
    const len = Math.hypot(mx, mz);
    if (len > 1) {
      mx /= len;
      mz /= len;
    }
    return { moveX: mx, moveZ: mz, headingYaw: desiredYaw };
  }

  return { moveX: Math.sin(desiredYaw), moveZ: Math.cos(desiredYaw), headingYaw: desiredYaw };
}

// ---------------------------------------------------------------- main think()

export function think(world, dt) {
  const m = world.marshal;
  const out = {
    moveX: 0,
    moveZ: 0,
    sprint: false,
    yaw: m.yaw,
    pitch: 0,
    fire: false,
    zoom: false,
    horn: false,
    flag: false,
    cart: false,
  };

  if (!m || world.phase !== 'play' || dt <= 0) return out;

  const brain = initBrain(world, m);
  const aiCfg = world.config.ai.marshal;
  const diff = getDifficultyParams(world);

  // 1) Maintain memories, projectile impact spooks, and reaction-delayed events
  updateTrackedProjectiles(world, brain);
  decayMemories(world, brain, dt);
  processEventQueue(world, m, brain);

  // 2) Run 5 Hz perception
  const perceptionPeriod = 1 / aiCfg.perceptionHz;
  brain.perceptionT -= dt;
  if (brain.perceptionT <= 0) {
    const elapsed = perceptionPeriod - brain.perceptionT;
    brain.perceptionT = perceptionPeriod;
    runPerceptionTick(world, m, brain, Math.min(0.4, Math.max(dt, elapsed)));
  }

  // 3) Check tactical air horn & spotter flag actions
  if (shouldBlowHorn(world, m, brain, dt)) {
    out.horn = true;
  }
  if (shouldPlantFlag(world, m, brain)) {
    out.flag = true;
  }

  // 4) If air horn is actively freezing a crowd, watch & sweep the crowd to catch movers!
  const hornWatching =
    world.horn !== null &&
    world.time < world.horn.until &&
    Math.hypot(m.x - world.horn.x, m.z - world.horn.z) <= 22;

  // 5) Check if we have a tracked suspect
  const targetInfo = brain.targetId !== null ? brain.visibleEntities.get(brain.targetId) : null;
  const targetSusp = brain.targetId !== null ? (brain.suspicion.get(brain.targetId) || 0) : 0;

  // Hysteresis while already locked on so 15 s decay during settle/cart-exit doesn't cancel a legitimate lock
  const alreadyLocked = targetInfo && brain.aimTargetId === targetInfo.entity.id;
  const effectiveThreshold = alreadyLocked ? diff.threshold * 0.84 : diff.threshold;

  // Handle AIMING & FIRING when visible suspect meets threshold
  if (
    targetInfo &&
    targetSusp >= effectiveThreshold &&
    m.shots > 0 &&
    world.projectiles.length === 0
  ) {
    const tgt = targetInfo.entity;
    const tgtSpeed = Math.hypot(tgt.vx || 0, tgt.vz || 0);

    // Exit cart immediately if we spotted a shootable suspect (keep aimTargetId for hysteresis!)
    if (m.inCart !== null) {
      if (m.cartT <= 0) {
        out.cart = true;
        brain.cartCooldownUntil = world.time + 18;
      }
      brain.aimTargetId = tgt.id;
      brain.aimT = 0;
      brain.aimProgress = 0;
      out.yaw = turnToward(m.yaw, yawTo(m.x, m.z, targetInfo.x, targetInfo.z), 6.5 * dt);
      return out;
    }

    // Distance discipline: engage grounded suspects cleanly up to 60 m (68 m if stationary);
    // close in closer (<= 34 m) on fast galloping horses so lead shots connect reliably!
    const maxShotRange = tgt.mounted && tgtSpeed > 5.0
      ? 34
      : tgtSpeed < 1.2
        ? 68
        : 58;
    if (targetInfo.dist <= maxShotRange) {
      brain.state = 'aim';
      // Pick one spatial aim error sample for this lock-on
      if (brain.aimTargetId !== tgt.id || !brain._hasAimErr) {
        brain.aimTargetId = tgt.id;
        brain._hasAimErr = true;
        brain.aimT = 0;
        const ea = world.rng() * Math.PI * 2;
        const er = world.rng() * diff.aimErrorM;
        const ey = (world.rng() * 2 - 1) * Math.min(0.22, diff.aimErrorM * 0.22);
        brain.aimError = { x: Math.cos(ea) * er, y: ey, z: Math.sin(ea) * er };
      }

      const sol = solveBallisticAim(world, m.x, m.z, tgt, brain.aimError);
      const pathClear = isShotPathClear(world, m, sol) && !isBystanderBlocking(world, m, brain, tgt.id, sol);
      out.yaw = turnToward(m.yaw, sol.yaw, 7.5 * dt);
      out.pitch = clamp(m.pitch + clamp(sol.pitch - m.pitch, -5.0 * dt, 5.0 * dt), -1.2, 1.2);
      out.zoom = true;

      const yawErr = Math.abs(angleDiff(out.yaw, sol.yaw));
      // Hold fire while target is high mid-fart-jump (wait for them to descend/land!)
      const highAirborne = tgt.airborne && ((tgt.y || 0) > 1.2 || (tgt.vy || 0) > 1.0);

      if (yawErr < 0.35 && m.reload <= 0.15) {
        brain.aimT = Math.min(diff.aimSettle, brain.aimT + dt);
      }
      brain.aimProgress = clamp(brain.aimT / Math.max(0.05, diff.aimSettle), 0, 1);

      // Strafe around a blocking tree trunk/bystander, or chase if target is airborne/fast/far
      if (!pathClear) {
        const sideYaw = wrapAngle(sol.yaw + (brain.scanPhase > 0 ? Math.PI * 0.5 : -Math.PI * 0.5));
        const safeYaw = steerAroundObstacles(world, m.x, m.z, sideYaw, false, null);
        out.moveX = Math.sin(safeYaw);
        out.moveZ = Math.cos(safeYaw);
      } else if (highAirborne || (targetInfo.dist > 26 && tgtSpeed > 2.0)) {
        const mv = computeMoveTo(world, m, brain, tgt.x, tgt.z, dt);
        out.moveX = mv.moveX * (highAirborne ? 1.0 : 0.75);
        out.moveZ = mv.moveZ * (highAirborne ? 1.0 : 0.75);
        out.sprint = (highAirborne || tgtSpeed > 4.0) && m.sprintLeft > 0.6;
      }

      if (!highAirborne && pathClear && brain.aimT >= diff.aimSettle && m.reload <= 0 && yawErr < 0.08) {
        // Final fair LOS check so we don't fire into cover or over a hill hiding a crouched target
        if (losClear(world, m.x, m.z, tgt.x, tgt.z, targetEye(tgt))) {
          out.yaw = sol.yaw;
          out.pitch = sol.pitch;
          out.fire = true;
          brain.aimT = 0;
          brain.aimProgress = 0;
          brain.aimTargetId = null;
          brain._hasAimErr = false;
        }
      }
      return out;
    }
  }

  // Not currently aiming -> reset aimProgress
  brain.aimT = 0;
  brain.aimProgress = 0;
  brain.aimTargetId = null;
  brain._hasAimErr = false;

  // 6) TRACKING a suspect (below threshold, reloading, far away, or briefly out of sight < 1 s)
  if (brain.targetId !== null && brain.targetLastPos) {
    brain.state = 'track';
    const tx = targetInfo ? targetInfo.x : brain.targetLastPos.x;
    const tz = targetInfo ? targetInfo.z : brain.targetLastPos.z;
    const dist = Math.hypot(tx - m.x, tz - m.z);
    const lookYaw = yawTo(m.x, m.z, tx, tz);
    const hotSuspect = targetSusp >= diff.threshold * 0.85;

    // Hop out of cart once within ~38 m of suspect
    if (m.inCart !== null && dist < 38 && m.cartT <= 0) {
      out.cart = true;
      brain.cartCooldownUntil = world.time + 12;
      out.yaw = turnToward(m.yaw, lookYaw, 5.5 * dt);
      return out;
    }

    if (!targetInfo) {
      // Briefly lost sight -> sprint toward last seen position
      const mv = computeMoveTo(world, m, brain, tx, tz, dt);
      out.moveX = mv.moveX;
      out.moveZ = mv.moveZ;
      out.sprint = dist > 10 && m.sprintLeft > 0.4;
      out.yaw = turnToward(m.yaw, lookYaw, 5.5 * dt);
    } else if (dist > (hotSuspect ? 20 : 32)) {
      // Close in tightly on hot suspects so shots & air horn connect; keep 22-32 m on cold suspects
      const mv = computeMoveTo(world, m, brain, tx, tz, dt);
      out.moveX = mv.moveX;
      out.moveZ = mv.moveZ;
      out.sprint = (hotSuspect || dist > 38) && m.sprintLeft > 0.5;
      out.yaw = turnToward(m.yaw, lookYaw, 5.5 * dt);
    } else if (dist < 18 && !hornWatching && !hotSuspect) {
      // Keep comfortable observation distance (~22-30 m)
      const awayYaw = wrapAngle(lookYaw + Math.PI);
      const safeYaw = steerAroundObstacles(world, m.x, m.z, awayYaw, m.inCart !== null, m.inCart);
      out.moveX = Math.sin(safeYaw) * 0.5;
      out.moveZ = Math.cos(safeYaw) * 0.5;
      out.yaw = turnToward(m.yaw, lookYaw, 5.0 * dt);
    } else {
      // Watch closely (keep gentle scan across nearby crowd if still sub-threshold)
      if (!hotSuspect) {
        brain.scanPhase += dt * 1.1;
        out.yaw = turnToward(m.yaw, wrapAngle(lookYaw + Math.sin(brain.scanPhase) * 0.35), 4.0 * dt);
      } else {
        out.yaw = turnToward(m.yaw, lookYaw, 6.0 * dt);
      }
      out.zoom = targetSusp >= diff.threshold * 0.65 && m.inCart === null;
    }
    out.pitch = clamp(m.pitch * Math.max(0, 1 - 6 * dt), -1.2, 1.2);
    return out;
  }

  // 7) Horn watch: hold steady and sweep gaze across the frozen crowd center to spot late-freezers
  if (hornWatching && m.inCart === null) {
    brain.state = 'hornWatch';
    brain.scanPhase += dt * 2.2;
    const focus = Number.isFinite(brain.hornFocusYaw) ? brain.hornFocusYaw : m.yaw;
    const sweepYaw = wrapAngle(focus + Math.sin(brain.scanPhase) * 0.55);
    out.yaw = turnToward(m.yaw, sweepYaw, 4.5 * dt);
    out.pitch = 0;
    return out;
  }

  // 8) Choose macro destination: INVESTIGATE latest noise/ping OR PATROL active ball sites
  let destX, destZ;
  let wantSprint = false;
  let dwelling = false;

  if (brain.investigate) {
    if (world.time - brain.investigate.at > 18) {
      brain.investigate = null;
    }
  }

  if (brain.investigate) {
    brain.state = 'investigate';
    destX = brain.investigate.x;
    destZ = brain.investigate.z;
    const d = Math.hypot(destX - m.x, destZ - m.z);
    if (d <= 14) {
      dwelling = true;
      brain.investigate.dwellT += dt;
      if (brain.investigate.dwellT >= 2.2) {
        const near = nearestSiteIndex(world.course, destX, destZ);
        if (near.dist < 18) brain.siteLastVisited[near.idx] = world.time;
        brain.investigate = null;
      }
    } else {
      wantSprint = d > 18 && m.sprintLeft > 0.6;
    }
  }

  if (!brain.investigate) {
    brain.state = 'patrol';
    const site = world.course.BALL_SITES[brain.patrolSiteIdx];
    destX = site.x;
    destZ = site.z;
    const d = Math.hypot(destX - m.x, destZ - m.z);
    if (d <= 10.0) {
      dwelling = true;
      brain.patrolDwellT += dt;
      brain.siteLastVisited[brain.patrolSiteIdx] = world.time;
      if (brain.patrolDwellT >= 2.0) {
        pickNextPatrolSite(world, m, brain);
        const nextSite = world.course.BALL_SITES[brain.patrolSiteIdx];
        destX = nextSite.x;
        destZ = nextSite.z;
        dwelling = false;
      }
    } else {
      wantSprint = d > 24 && m.sprintLeft > 0.8;
    }
  }

  // 9) Cart decision: use cart when destination > 60 m and a free cart is within 25 m
  if (m.inCart !== null) {
    const distToDest = Math.hypot(destX - m.x, destZ - m.z);
    const shouldExit =
      m.cartT <= 0 &&
      (distToDest <= 22 || brain.cartStuckTimer >= 1.8);
    if (shouldExit) {
      if (brain.cartStuckTimer >= 1.8) {
        brain.cartBlacklist.set(m.inCart.id, world.time + 10);
      }
      brain.cartCooldownUntil = world.time + 18;
      brain.cartStuckTimer = 0;
      brain.cartGoalId = null;
      out.cart = true;
      return out;
    }
  } else {
    let targetCart = null;
    if (brain.cartGoalId !== null) {
      const c = world.carts.find((x) => x.id === brain.cartGoalId && x.driver === null);
      if (c && Math.hypot(destX - m.x, destZ - m.z) > 50 && Math.hypot(c.x - m.x, c.z - m.z) <= 28) {
        targetCart = c;
      } else {
        brain.cartGoalId = null;
      }
    }
    if (!targetCart && !dwelling) {
      targetCart = findUsefulCart(world, m, brain, destX, destZ);
      if (targetCart) brain.cartGoalId = targetCart.id;
    }

    if (targetCart) {
      const cd = Math.hypot(targetCart.x - m.x, targetCart.z - m.z);
      if (cd <= world.config.marshal.cart.interactRange - 0.25) {
        out.cart = true;
        brain.cartGoalId = null;
        brain.cartStuckTimer = 0;
        out.yaw = turnToward(m.yaw, targetCart.yaw, 4.0 * dt);
        return out;
      }
      const mv = computeMoveTo(world, m, brain, targetCart.x, targetCart.z, dt);
      out.moveX = mv.moveX;
      out.moveZ = mv.moveZ;
      out.sprint = cd > 6 && m.sprintLeft > 0.8;
      out.yaw = turnToward(m.yaw, mv.headingYaw, 4.0 * dt);
      out.pitch = clamp(m.pitch * Math.max(0, 1 - 6 * dt), -1.2, 1.2);
      return out;
    }
  }

  // 10) Execute patrol / investigation movement & smart fair gaze across visible ball sites
  brain.scanPhase += dt * (dwelling ? 1.55 : 0.9);

  if (dwelling && m.inCart === null) {
    // Pause at site/investigation point and scan across all visible ball sites from this vantage
    const siteLook = pickVisibleSiteLookYaw(world, m, brain, m.yaw, null);
    let targetYaw;
    if (siteLook !== null) {
      targetYaw = siteLook;
    } else {
      const baseYaw = Math.hypot(destX - m.x, destZ - m.z) > 1.5 ? yawTo(m.x, m.z, destX, destZ) : m.yaw;
      targetYaw = wrapAngle(baseYaw + Math.sin(brain.scanPhase) * 1.45);
    }
    out.yaw = turnToward(m.yaw, targetYaw, 3.4 * dt);
    out.pitch = clamp(m.pitch * Math.max(0, 1 - 6 * dt), -1.2, 1.2);
  } else {
    const mv = computeMoveTo(world, m, brain, destX, destZ, dt);
    out.moveX = mv.moveX;
    out.moveZ = mv.moveZ;
    out.sprint = wantSprint && m.inCart === null;

    const freshInv = brain.investigate && (world.time - brain.investigate.at) < 3.5;
    const distToDest = Math.hypot(destX - m.x, destZ - m.z);
    let desiredLook;
    if (freshInv && m.inCart === null) {
      // Immediately turn toward a freshly heard sound direction (with its fair hearing error)
      desiredLook = yawTo(m.x, m.z, brain.investigate.x, brain.investigate.z);
    } else if (m.inCart === null) {
      // While patrolling on foot, actively glance at visible static ball sites along our fairway
      const siteLook = pickVisibleSiteLookYaw(world, m, brain, mv.headingYaw, 1.75);
      if (siteLook !== null) {
        desiredLook = siteLook;
      } else {
        const baseLook = distToDest < 40 ? yawTo(m.x, m.z, destX, destZ) : mv.headingYaw;
        desiredLook = wrapAngle(baseLook + Math.sin(brain.scanPhase) * 0.65);
      }
    } else {
      // In cart: keep eyes mostly ahead with gentle scan across visible sites within +/-60 deg
      const siteLook = pickVisibleSiteLookYaw(world, m, brain, mv.headingYaw, 1.05);
      desiredLook = siteLook !== null ? siteLook : wrapAngle(mv.headingYaw + Math.sin(brain.scanPhase) * 0.45);
    }
    out.yaw = turnToward(m.yaw, desiredLook, 3.8 * dt);
    out.pitch = clamp(m.pitch * Math.max(0, 1 - 6 * dt), -1.2, 1.2);
  }

  return out;
}

export default { think };
