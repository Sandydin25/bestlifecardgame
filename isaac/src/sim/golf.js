// MEDHAJ — golf ball simulation: lies, flight, bounce, roll, scoring, respawns, clone shanks.
// Pure JS (no DOM, no three.js, no window). All randomness from world.rng.

import CONFIG from '../config.js';
import COURSE, {
  BALL_SITES, SITE_SPOTS, HOLES, CLUBHOUSE,
  surfaceAt, greenAt, nearestHole, distToSeg, heightAt,
} from '../assets/courseData.js';
import { createBall, yawTo, rand, isHoleActive } from './world.js';

const DEG2RAD = Math.PI / 180;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

function activeBallSites(world) {
  if (!world?.activeHoles || world.activeHoles.length === 0) return BALL_SITES;
  const filtered = BALL_SITES.filter((s) => world.activeHoles.includes(s.hole));
  return filtered.length > 0 ? filtered : BALL_SITES;
}

function targetBallsForWorld(world) {
  const sites = activeBallSites(world);
  if (sites.length >= BALL_SITES.length) return CONFIG.ball.targetBalls;
  const minPerSite = CONFIG.ball.ballsPerSite[0];
  const scaled = Math.round(CONFIG.ball.targetBalls * (sites.length / BALL_SITES.length));
  return Math.min(CONFIG.ball.targetBalls, Math.max(sites.length * minPerSite, scaled));
}

function nearestActiveHole(world, x, z) {
  let best = null;
  let bd = Infinity;
  for (const h of HOLES) {
    if (!isHoleActive(world, h.n)) continue;
    const d = Math.hypot(x - h.green.x, z - h.green.z);
    if (d < bd) { bd = d; best = h; }
  }
  return best || nearestHole(x, z).hole;
}

function solveTerrainTouchdownFrac(prevX, prevY, prevZ, vx, prevVy, vz, g, dt) {
  const nextX = prevX + vx * dt;
  const nextZ = prevZ + vz * dt;
  const groundPrev = heightAt(prevX, prevZ);
  const groundNext = heightAt(nextX, nextZ);

  if (Math.abs(groundNext - groundPrev) < 1e-4) {
    const disc = prevVy * prevVy + 2 * g * Math.max(0, prevY - groundNext);
    if (disc >= 0 && g > 0) {
      const tHit = (prevVy + Math.sqrt(disc)) / g;
      if (tHit >= 0 && tHit <= dt) return tHit / dt;
    }
    return 1;
  }

  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 7; i++) {
    const mid = (lo + hi) * 0.5;
    const tm = dt * mid;
    const my = prevY + prevVy * tm - 0.5 * g * tm * tm;
    const mg = heightAt(prevX + vx * tm, prevZ + vz * tm);
    if (my > mg) lo = mid;
    else hi = mid;
  }
  return hi;
}

function ensureState(world) {
  if (!world._golf) {
    world._golf = {
      respawns: [],
      shankTimer: rand(world.rng, CONFIG.clone.shankEvery),
    };
  }
  return world._golf;
}

/**
 * Deterministic terrain-aware landing point for a golf swing (flight only, no jitter or roll).
 * Matches launch velocity & terrain heightAt() touchdown math in hitBall()/stepBalls().
 */
export function predictLanding(power01, yaw, x, z) {
  const p = clamp01(Number.isFinite(power01) ? power01 : 0);
  const { minDist, maxDist } = CONFIG.medhaj.swing;
  const carry = minDist + (maxDist - minDist) * p;
  const launchRad = CONFIG.ball.launchAngleDeg * DEG2RAD;
  const g = CONFIG.ball.gravity;
  const v0 = Math.sqrt((carry * g) / Math.sin(2 * launchRad));
  const vH = v0 * Math.cos(launchRad);
  const vx = Math.sin(yaw) * vH;
  const vz = Math.cos(yaw) * vH;
  let vy = v0 * Math.sin(launchRad);
  let px = x;
  let pz = z;
  let py = heightAt(x, z);
  const dt = 1 / 60;

  for (let step = 0; step < 300; step++) {
    const nx = px + vx * dt;
    const nz = pz + vz * dt;
    const ny = py + vy * dt - 0.5 * g * dt * dt;
    const nvy = vy - g * dt;
    const gNext = heightAt(nx, nz);
    const dist = Math.hypot(nx - x, nz - z);
    if (ny <= gNext && (nvy < 0 || dist > 0.5)) {
      const frac = solveTerrainTouchdownFrac(px, py, pz, vx, vy, vz, g, dt);
      return {
        x: px + vx * dt * frac,
        z: pz + vz * dt * frac,
      };
    }
    px = nx;
    pz = nz;
    py = ny;
    vy = nvy;
  }

  return {
    x: x + Math.sin(yaw) * carry,
    z: z + Math.cos(yaw) * carry,
  };
}

/** Find the closest lying ball within maxDist of (x, z), or null. */
export function nearestLyingBall(world, x, z, maxDist = CONFIG.medhaj.swing.range) {
  let best = null;
  let bestD = maxDist;
  for (const b of world.balls) {
    if (b.state !== 'lie') continue;
    const d = Math.hypot(b.x - x, b.z - z);
    if (d <= bestD) {
      bestD = d;
      best = b;
    }
  }
  return best;
}

/** Count balls currently moving in flight or rolling (used at round buzzer). */
export function ballsInFlight(world) {
  let count = 0;
  for (const b of world.balls) {
    if (b.state === 'flight' || b.state === 'roll') count++;
  }
  return count;
}

function freeSpotsAtSite(world, siteId) {
  const spots = SITE_SPOTS[siteId] || [];
  const free = [];
  for (let i = 0; i < spots.length; i++) {
    const occupied = world.balls.some(
      (b) => b.state === 'lie' && b.siteId === siteId && b.spot === i
    );
    if (!occupied) free.push(i);
  }
  return free;
}

function lyingCountAtSite(world, siteId) {
  let n = 0;
  for (const b of world.balls) {
    if (b.state === 'lie' && b.siteId === siteId) n++;
  }
  return n;
}

/**
 * Populate initial lying balls across active BALL_SITES / SITE_SPOTS.
 * With all 3 holes active, targets CONFIG.ball.targetBalls (17); with 2 active holes, scales proportionally.
 */
export function initBalls(world) {
  const rng = world.rng;
  world.balls = [];
  world._golf = {
    respawns: [],
    shankTimer: rand(rng, CONFIG.clone.shankEvery),
  };

  const sites = activeBallSites(world);
  const [minPerSite, maxPerSite] = CONFIG.ball.ballsPerSite;
  const target = targetBallsForWorld(world);
  let placed = 0;

  // Phase 1: place minPerSite balls at every active site on randomly chosen distinct spots.
  for (const site of sites) {
    const spots = SITE_SPOTS[site.id] || [];
    const order = spots.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    const want = Math.min(minPerSite, order.length);
    for (let k = 0; k < want && placed < target; k++) {
      const spotIdx = order[k];
      const pt = spots[spotIdx];
      world.balls.push(createBall(world, { x: pt.x, z: pt.z, siteId: site.id, spot: spotIdx }));
      placed++;
    }
  }

  // Phase 2: fill remaining balls up to target across active sites that still have room.
  let guard = 0;
  while (placed < target && guard++ < 100) {
    const candidates = [];
    for (const site of sites) {
      const cur = lyingCountAtSite(world, site.id);
      if (cur >= maxPerSite) continue;
      const free = freeSpotsAtSite(world, site.id);
      if (free.length > 0) candidates.push({ site, free });
    }
    if (candidates.length === 0) break;
    const pick = candidates[Math.floor(rng() * candidates.length)];
    const spotIdx = pick.free[Math.floor(rng() * pick.free.length)];
    const pt = SITE_SPOTS[pick.site.id][spotIdx];
    world.balls.push(createBall(world, { x: pt.x, z: pt.z, siteId: pick.site.id, spot: spotIdx }));
    placed++;
  }

  return world.balls;
}

/**
 * Launch a lying ball.
 * opts: { real?: boolean, aimed?: boolean, ignoreCooldown?: boolean, networkSlack?: boolean }
 */
export function hitBall(world, entity, ball, power01, yaw, opts = {}) {
  if (!ball || ball.state !== 'lie') return false;
  const state = ensureState(world);
  const rng = world.rng;

  const real = opts.real ?? (entity?.kind === 'real');
  const aimed = opts.aimed ?? true;
  const p = clamp01(Number.isFinite(power01) ? power01 : 0);

  // Enforce per-player swing cooldown (FIXES_R1 §B.1) and Berserker/exhausted restrictions (§C).
  if (real && entity) {
    if (entity.tagged || entity.berserk || entity.exhausted) return false;
    if (!opts.ignoreCooldown) {
      const slack = opts.networkSlack || world.net?.authoritative ? 0.15 : 0;
      const cdUntil = entity.swingCdUntil ?? -1;
      if (cdUntil > 0 && world.time < cdUntil - slack) return false;
      if (cdUntil < 0 && (entity.swingCd ?? 0) > slack) return false;
    }
  }

  // Schedule replacement at a different active site >= respawnMinDist away.
  state.respawns.push({
    at: world.time + CONFIG.ball.respawnDelay,
    oldSiteId: ball.siteId,
    oldX: ball.x,
    oldZ: ball.z,
  });

  if (real && entity) {
    const cd = CONFIG.medhaj.swing.cooldown;
    entity.swingCdUntil = world.time + cd;
    entity.swingCd = cd;
  }

  const { minDist, maxDist, dirJitterDeg } = CONFIG.medhaj.swing;
  const carry = minDist + (maxDist - minDist) * p;
  const launchRad = CONFIG.ball.launchAngleDeg * DEG2RAD;
  const g = CONFIG.ball.gravity;
  const sin2 = Math.sin(2 * launchRad);
  const v0 = Math.sqrt((carry * g) / sin2);
  const vH = v0 * Math.cos(launchRad);
  const vY = v0 * Math.sin(launchRad);

  const jitter = real ? (rng() * 2 - 1) * (dirJitterDeg * DEG2RAD) : 0;
  const launchYaw = (Number.isFinite(yaw) ? yaw : 0) + jitter;

  ball.launchX = ball.x;
  ball.launchZ = ball.z;
  ball.siteId = -1;
  ball.spot = -1;
  ball.state = 'flight';
  ball.y = heightAt(ball.x, ball.z);
  ball.vx = Math.sin(launchYaw) * vH;
  ball.vz = Math.cos(launchYaw) * vH;
  ball.vy = vY;
  ball.hitBy = entity ? entity.id : null;
  ball.real = !!real;
  ball.aimed = !!aimed;
  ball.flightDist = 0;
  ball.trailVisible = false;
  ball.scored = false;
  ball.restT = 0;
  ball._bounced = false;
  ball._landed = false;

  world.events.emit('ballHit', {
    ball,
    entity: entity || null,
    x: ball.launchX,
    z: ball.launchZ,
    power: p,
    real: ball.real,
    aimed: ball.aimed,
  });
  world.events.emit('noise', {
    kind: 'thwack',
    x: ball.launchX,
    z: ball.launchZ,
  });

  return true;
}

function findEntity(world, id) {
  if (id == null) return null;
  for (const m of world.medhajs) if (m.id === id) return m;
  return null;
}

function awardScore(world, ball, hole, kind) {
  if (!ball.real || ball.scored) return;
  if (!hole || !isHoleActive(world, hole.n)) return;

  const entity = findEntity(world, ball.hitBy);
  // FIXES_R1 §C: A berserker can't score.
  if (entity && entity.berserk) return;

  ball.scored = true;

  const basePts = CONFIG.ball.points[kind] || 0;
  if (basePts <= 0) return;

  const golden = world.goldenPin === hole.n;
  const rawPts = golden ? basePts * CONFIG.round.goldenMultiplier : basePts;

  let added = rawPts;
  let capped = false;
  const isAiInMedhajMode = world.humanRole === 'medhaj' && entity && entity.controller === 'ai';
  if (isAiInMedhajMode) {
    const cap = CONFIG.aiTeammatePointCap(world.team.par);
    const room = Math.max(0, cap - world.team.aiPoints);
    if (rawPts > room) {
      added = room;
      capped = true;
    }
  }

  if (added > 0) {
    if (entity && entity.controller === 'human') {
      world.team.humanPoints += added;
    } else {
      world.team.aiPoints += added;
    }
    world.team.score += added;
    if (entity) entity.points = (entity.points || 0) + added;
  }

  // FIXES_R1 §C: Track personal holes scored bitmask (golden scores count toward unlock).
  if (entity && entity.kind === 'real' && hole.n >= 1 && (added > 0 || rawPts > 0)) {
    entity.holesScored = (entity.holesScored || 0) | (1 << (hole.n - 1));
  }

  world.events.emit('score', {
    points: added,
    hole: hole.n,
    ball,
    entity,
    kind,
    golden,
    capped,
    holesScored: entity ? (entity.holesScored || 0) : 0,
  });

  // FIXES_R1 §B.2: Golden ace awards +6 points, NOT an instant win (unless goldenInstantWin is enabled).
  if (CONFIG.round.goldenInstantWin && golden && kind === 'ace' && !world.practice && !world.result) {
    world.result = {
      winner: 'medhajs',
      reason: 'Hole in one on the Golden Pin!',
    };
  }
}

function sinkBall(world, ball, hole) {
  ball.x = hole.cup.x;
  ball.z = hole.cup.z;
  ball.y = heightAt(hole.cup.x, hole.cup.z);
  ball.vx = 0;
  ball.vy = 0;
  ball.vz = 0;
  ball.state = 'sunk';
  ball.trailVisible = false;
  ball.restT = 0;
  world.events.emit('ballSunk', { ball, hole: hole.n });
  awardScore(world, ball, hole, 'ace');
}

function settleBall(world, ball) {
  ball.vx = 0;
  ball.vy = 0;
  ball.vz = 0;
  ball.y = heightAt(ball.x, ball.z);
  ball.trailVisible = false;
  ball.restT = 0;

  // Check if resting inside any active cup first.
  const cupR = CONFIG.ball.cupRadius;
  for (const h of HOLES) {
    if (!isHoleActive(world, h.n)) continue;
    if (Math.hypot(ball.x - h.cup.x, ball.z - h.cup.z) <= cupR) {
      sinkBall(world, ball, h);
      return;
    }
  }

  ball.state = 'rest';
  const hole = greenAt(ball.x, ball.z);
  if (hole && isHoleActive(world, hole.n)) {
    const dCup = Math.hypot(ball.x - hole.cup.x, ball.z - hole.cup.z);
    if (dCup <= CONFIG.ball.birdieRadius) {
      awardScore(world, ball, hole, 'birdie');
    } else {
      awardScore(world, ball, hole, 'green');
    }
  }
}

function deflectClubhouse(ball, prevX, prevZ) {
  if (ball.y >= CLUBHOUSE.height) return;
  const r = 0.08;
  if (
    ball.x > CLUBHOUSE.minX - r && ball.x < CLUBHOUSE.maxX + r &&
    ball.z > CLUBHOUSE.minZ - r && ball.z < CLUBHOUSE.maxZ + r
  ) {
    const insidePrevX = prevX > CLUBHOUSE.minX - r && prevX < CLUBHOUSE.maxX + r;
    if (insidePrevX) {
      ball.vz = -ball.vz * 0.45;
      ball.vx *= 0.65;
      ball.z = prevZ <= CLUBHOUSE.minZ ? CLUBHOUSE.minZ - r : CLUBHOUSE.maxZ + r;
    } else {
      ball.vx = -ball.vx * 0.45;
      ball.vz *= 0.65;
      ball.x = prevX <= CLUBHOUSE.minX ? CLUBHOUSE.minX - r : CLUBHOUSE.maxX + r;
    }
  }
}

function stepBalls(world, dt) {
  const g = CONFIG.ball.gravity;
  const bounce = CONFIG.ball.bounce;
  const frictions = CONFIG.ball.rollFriction;
  const cupR = CONFIG.ball.cupRadius;
  const trailMin = CONFIG.ball.trailHiddenFirst;

  for (let i = world.balls.length - 1; i >= 0; i--) {
    const b = world.balls[i];
    if (b.state === 'lie') continue;

    if (b.state === 'rest' || b.state === 'sunk' || b.state === 'gone') {
      b.restT += dt;
      const maxKeep = b.state === 'gone' ? 0.5 : b.state === 'sunk' ? 2.5 : 6.0;
      if (b.restT >= maxKeep) world.balls.splice(i, 1);
      continue;
    }

    const prevX = b.x;
    const prevZ = b.z;

    if (b.state === 'flight') {
      const prevY = b.y;
      const prevVy = b.vy;
      const nextX = prevX + b.vx * dt;
      const nextZ = prevZ + b.vz * dt;
      const nextY = prevY + prevVy * dt - 0.5 * g * dt * dt;
      const nextVy = prevVy - g * dt;
      const groundNext = heightAt(nextX, nextZ);
      const nextDist = Math.hypot(nextX - b.launchX, nextZ - b.launchZ);

      if (nextY <= groundNext && (nextVy < 0 || nextDist > 0.5)) {
        // Solve terrain-aware touchdown fraction within this dt step so landing matches predictLanding().
        const frac = solveTerrainTouchdownFrac(prevX, prevY, prevZ, b.vx, prevVy, b.vz, g, dt);
        b.x = prevX + b.vx * dt * frac;
        b.z = prevZ + b.vz * dt * frac;
        const gHit = heightAt(b.x, b.z);
        b.y = gHit;
        const impactVy = prevVy - g * dt * frac;
        b.flightDist = Math.hypot(b.x - b.launchX, b.z - b.launchZ);

        const surf = surfaceAt(b.x, b.z);
        if (!b._landed) {
          b._landed = true;
          world.events.emit('ballLand', { ball: b, surface: surf, x: b.x, z: b.z });
        }

        if (surf === 'water' || surf === 'oob') {
          if (b._bounced) {
            world.events.emit('ballLand', { ball: b, surface: surf, x: b.x, z: b.z });
          }
          b.vx = 0;
          b.vy = 0;
          b.vz = 0;
          b.state = 'gone';
          b.trailVisible = false;
          b.restT = 0;
          continue;
        }

        if (surf === 'bunker') {
          settleBall(world, b);
          continue;
        }

        // First touchdown: crisp bounce with golf backspin checking horizontal speed so roll feels natural.
        if (!b._bounced && Math.abs(impactVy) > 1.5) {
          b._bounced = true;
          b.vy = Math.abs(impactVy) * bounce;
          const hDamp = surf === 'rough' ? 0.13 : 0.16;
          b.vx *= hDamp;
          b.vz *= hDamp;
          const rem = dt * (1 - frac);
          if (rem > 0) {
            b.x += b.vx * rem;
            b.z += b.vz * rem;
            const gRem = heightAt(b.x, b.z);
            b.y = Math.max(gRem, gHit + b.vy * rem - 0.5 * g * rem * rem);
            b.vy -= g * rem;
          }
          b.flightDist = Math.hypot(b.x - b.launchX, b.z - b.launchZ);
          b.trailVisible = b.flightDist >= trailMin;
        } else {
          // Second touchdown: transition to roll on terrain height.
          b.vy = 0;
          b.y = gHit;
          b.state = 'roll';
          b.trailVisible = b.flightDist >= trailMin;
        }
      } else {
        b.x = nextX;
        b.z = nextZ;
        b.y = nextY;
        b.vy = nextVy;
        deflectClubhouse(b, prevX, prevZ);
        b.flightDist = Math.hypot(b.x - b.launchX, b.z - b.launchZ);
        b.trailVisible = b.flightDist >= trailMin;
      }
      continue;
    }

    if (b.state === 'roll') {
      b.x += b.vx * dt;
      b.z += b.vz * dt;
      deflectClubhouse(b, prevX, prevZ);
      b.y = heightAt(b.x, b.z);

      const surf = surfaceAt(b.x, b.z);
      if (surf === 'water' || surf === 'oob') {
        world.events.emit('ballLand', { ball: b, surface: surf, x: b.x, z: b.z });
        b.vx = 0;
        b.vz = 0;
        b.state = 'gone';
        b.trailVisible = false;
        b.restT = 0;
        continue;
      }

      const speed = Math.hypot(b.vx, b.vz);

      // Cup lip-in while rolling slowly (< 4 m/s) on active holes only.
      let sunk = false;
      if (speed < 4) {
        for (const h of HOLES) {
          if (!isHoleActive(world, h.n)) continue;
          if (distToSeg(h.cup.x, h.cup.z, prevX, prevZ, b.x, b.z) <= cupR) {
            sinkBall(world, b, h);
            sunk = true;
            break;
          }
        }
      }
      if (sunk) continue;

      if (surf === 'bunker') {
        settleBall(world, b);
        continue;
      }

      // Exponential roll drag + slight linear floor so rolling stops cleanly without dragging on forever.
      const f = frictions[surf] ?? frictions.rough;
      const damp = Math.exp(-f * dt);
      let newSpeed = speed * damp - 0.12 * dt;
      if (newSpeed <= 0.08) {
        settleBall(world, b);
      } else {
        const scale = newSpeed / (speed || 1);
        b.vx *= scale;
        b.vz *= scale;
        b.flightDist = Math.hypot(b.x - b.launchX, b.z - b.launchZ);
        b.trailVisible = b.flightDist >= trailMin;
      }
    }
  }
}

function processRespawns(world) {
  const state = ensureState(world);
  const rng = world.rng;
  const sites = activeBallSites(world);
  const target = targetBallsForWorld(world);
  const maxPerSite = CONFIG.ball.ballsPerSite[1];
  const minDist = CONFIG.ball.respawnMinDist;

  for (let i = state.respawns.length - 1; i >= 0; i--) {
    const r = state.respawns[i];
    if (world.time < r.at) continue;
    state.respawns.splice(i, 1);

    // Count lying balls; don't exceed target if somehow already full.
    let lyingTotal = 0;
    for (const b of world.balls) if (b.state === 'lie') lyingTotal++;
    if (lyingTotal >= target) continue;

    const pickCandidates = (requireDiffSite, requireDist) => {
      const list = [];
      for (const site of sites) {
        if (requireDiffSite && site.id === r.oldSiteId) continue;
        if (requireDist && Math.hypot(site.x - r.oldX, site.z - r.oldZ) < minDist) continue;
        const cur = lyingCountAtSite(world, site.id);
        if (cur >= maxPerSite) continue;
        const free = freeSpotsAtSite(world, site.id);
        if (free.length > 0) list.push({ site, free, cur });
      }
      return list;
    };

    let candidates = pickCandidates(true, true);
    if (candidates.length === 0) candidates = pickCandidates(true, false);
    if (candidates.length === 0) candidates = pickCandidates(false, false);
    if (candidates.length === 0) continue;

    // Prefer sites with fewer current balls so no site starves.
    let minCur = Infinity;
    for (const c of candidates) if (c.cur < minCur) minCur = c.cur;
    const lowest = candidates.filter((c) => c.cur <= minCur);
    const chosen = lowest[Math.floor(rng() * lowest.length)];
    const spotIdx = chosen.free[Math.floor(rng() * chosen.free.length)];
    const pt = SITE_SPOTS[chosen.site.id][spotIdx];

    world.balls.push(
      createBall(world, { x: pt.x, z: pt.z, siteId: chosen.site.id, spot: spotIdx })
    );
  }
}

function updateCloneShanks(world, dt) {
  if (world.phase === 'ended') return;
  if (!world.practice && (world.phase === 'teeoff' || world.clock <= 0)) return;

  const state = ensureState(world);
  const rng = world.rng;

  // Don't double-schedule while a clone is already mid-shank.
  for (const m of world.medhajs) {
    if (m.kind === 'clone' && !m.tagged && m.brain && m.brain.shank) return;
  }

  state.shankTimer -= dt;
  if (state.shankTimer > 0) return;

  const lying = world.balls.filter((b) => b.state === 'lie');
  const eligible = world.medhajs.filter(
    (m) =>
      m.kind === 'clone' &&
      m.controller === 'clone' &&
      !m.tagged &&
      !m.airborne &&
      world.time >= m.frozenUntil &&
      world.time >= m.spookedUntil &&
      world.time >= m.duckUntil &&
      world.time >= m.stareUntil &&
      !(m.brain && (m.brain.hornPending || m.brain.spookPending || m.brain.foreScatter))
  );

  if (lying.length === 0 || eligible.length === 0) {
    state.shankTimer = 2 + rng() * 2;
    return;
  }

  const swingRange = CONFIG.medhaj.swing.range;
  const closePairs = [];
  const allPairs = [];
  for (const c of eligible) {
    for (const b of lying) {
      const d = Math.hypot(c.x - b.x, c.z - b.z);
      if (d <= swingRange) closePairs.push({ clone: c, ball: b, d });
      if (d <= 28) allPairs.push({ clone: c, ball: b, d });
    }
  }

  let pick = null;
  if (closePairs.length > 0) {
    pick = closePairs[Math.floor(rng() * closePairs.length)];
  } else if (allPairs.length > 0) {
    allPairs.sort((a, b) => a.d - b.d);
    const pool = allPairs.slice(0, Math.min(4, allPairs.length));
    pick = pool[Math.floor(rng() * pool.length)];
  } else {
    // Fallback: closest pair on the course.
    let bestD = Infinity;
    for (const c of eligible) {
      for (const b of lying) {
        const d = Math.hypot(c.x - b.x, c.z - b.z);
        if (d < bestD) { bestD = d; pick = { clone: c, ball: b, d }; }
      }
    }
  }

  if (!pick) {
    state.shankTimer = 2 + rng() * 2;
    return;
  }

  const { clone, ball, d } = pick;
  const { minDist, maxDist, minHold, maxHold } = CONFIG.medhaj.swing;
  const aimed = rng() < CONFIG.clone.fakeAimedShotChance;

  let yaw;
  let power01;
  if (aimed) {
    const nh = nearestActiveHole(world, ball.x, ball.z);
    const tx = nh.green.x + (rng() - 0.5) * 9;
    const tz = nh.green.z + (rng() - 0.5) * 9;
    yaw = yawTo(ball.x, ball.z, tx, tz);
    const targetDist = Math.hypot(tx - ball.x, tz - ball.z) - 2.5;
    power01 = clamp01((targetDist - minDist) / (maxDist - minDist));
  } else {
    yaw = rng() * Math.PI * 2;
    const dist = 8 + rng() * 12; // 8–20 m weak random shank
    power01 = clamp01((dist - minDist) / (maxDist - minDist));
  }

  const chargeDur = minHold + power01 * (maxHold - minHold);
  if (!clone.brain) clone.brain = {};
  clone.brain.shank = {
    ballId: ball.id,
    aimed,
    yaw,
    power01,
    chargeDur,
    phase: d <= swingRange - 0.1 ? 'charge' : 'approach',
    started: false,
    timeout: 12,
  };

  state.shankTimer = rand(rng, CONFIG.clone.shankEvery);
}

/** Step all golf balls, respawns, and herd-wide clone shanks. */
export function update(world, dt) {
  if (!dt || dt <= 0) return;
  ensureState(world);
  stepBalls(world, dt);
  processRespawns(world);
  updateCloneShanks(world, dt);
}

export default { initBalls, update, hitBall, nearestLyingBall, predictLanding, ballsInFlight };
