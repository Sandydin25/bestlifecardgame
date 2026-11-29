// MEDHAJ — AI controller for real Medhajs (teammates in Medhaj mode, all hiders in Marshal mode).
// Returns a human-shaped controls object so medhaj.js runs identical mechanics/limits.
// Pure JS (no DOM, no three.js, no window). All randomness from world.rng.

import CONFIG from '../config.js';
import {
  BALL_SITES, HOLES,
  isWalkable, lineOfSight, randomPoint, nearestHole, inWater,
} from '../assets/courseData.js';
import { nearestLyingBall, predictLanding } from './golf.js';
import { yawTo, angleDiff, rand, isHoleActive } from './world.js';

const DEG2RAD = Math.PI / 180;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

function emptyControls(faceYaw = 0) {
  return {
    moveX: 0,
    moveZ: 0,
    faceYaw,
    sprint: false,
    crouch: false,
    emote: null,
    swingHeld: false,
    fart: false,
    fore: false,
  };
}

/** Can the Marshal currently see (x, z) based on FOV, range, and line of sight? */
function marshalCanSee(world, x, z, fovMarginDeg = 8) {
  if (world.practice || !world.marshal || world.phase === 'teeoff') return false;
  const ms = world.marshal;
  const d = Math.hypot(x - ms.x, z - ms.z);
  if (d > CONFIG.ai.marshal.range) return false;
  // Very close Marshal is dangerous even if facing slightly away.
  if (d < 14 && lineOfSight(ms.x, ms.z, x, z)) return true;
  const halfFov = ((CONFIG.ai.marshal.fovDeg * 0.5 + fovMarginDeg) * DEG2RAD);
  const diff = Math.abs(angleDiff(ms.yaw, yawTo(ms.x, ms.z, x, z)));
  if (diff > halfFov) return false;
  return lineOfSight(ms.x, ms.z, x, z);
}

/** Count non-tagged clones within radius of (x, z). */
function nearbyClones(world, x, z, radius) {
  let n = 0;
  for (const c of world.medhajs) {
    if (c.kind === 'clone' && !c.tagged && Math.hypot(c.x - x, c.z - z) <= radius) n++;
  }
  return n;
}

/** Steer around local hedges, bushes, trees, and clubhouse toward (tx, tz). */
function steerVector(m, ai, tx, tz) {
  const dx = tx - m.x;
  const dz = tz - m.z;
  const dist = Math.hypot(dx, dz);
  if (dist < 0.05) return { x: 0, z: 0 };

  const baseYaw = Math.atan2(dx, dz);
  const probe = Math.min(2.2, dist);

  const clearAt = (yaw) => {
    const px = m.x + Math.sin(yaw) * probe;
    const pz = m.z + Math.cos(yaw) * probe;
    return isWalkable(px, pz, CONFIG.medhaj.radius + 0.05);
  };

  if (clearAt(baseYaw)) {
    return { x: dx / dist, z: dz / dist };
  }

  const side = ai.steerSign || 1;
  const offsets = [0.45, 0.9, 1.35, 1.8, 2.3];
  for (const off of offsets) {
    if (clearAt(baseYaw + side * off)) {
      const y = baseYaw + side * off;
      return { x: Math.sin(y), z: Math.cos(y) };
    }
    if (clearAt(baseYaw - side * off)) {
      ai.steerSign = -side;
      const y = baseYaw - side * off;
      return { x: Math.sin(y), z: Math.cos(y) };
    }
  }
  return { x: dx / dist, z: dz / dist };
}

/** Pick a clone-like wander target (matches clone behavior: neighbors, ball sites, local random). */
function pickCoverWander(world, m) {
  const rng = world.rng;
  const r = rng();
  if (r < CONFIG.clone.herdToNeighbor) {
    const others = world.medhajs.filter(
      (o) => o.id !== m.id && !o.tagged && Math.hypot(o.x - m.x, o.z - m.z) < 40
    );
    if (others.length > 0) {
      const pick = others[Math.floor(rng() * others.length)];
      return randomPoint(rng, null, pick, 6);
    }
  }
  if (r < CONFIG.clone.herdToNeighbor + CONFIG.clone.herdToBallSite) {
    // Prefer active ball sites reasonably close and out of Marshal view.
    const activeSites = BALL_SITES.filter((s) => isHoleActive(world, s.hole));
    const sitePool = activeSites.length > 0 ? activeSites : BALL_SITES;
    const scored = sitePool.map((s) => ({
      s,
      d: Math.hypot(s.x - m.x, s.z - m.z),
      seen: marshalCanSee(world, s.x, s.z, 4),
    })).sort((a, b) => (a.seen - b.seen) * 40 + (a.d - b.d));
    const pool = scored.slice(0, Math.min(4, scored.length));
    const chosen = pool[Math.floor(rng() * pool.length)].s;
    return randomPoint(rng, null, chosen, 7);
  }
  const [dMin, dMax] = CONFIG.clone.wanderDist;
  return randomPoint(
    rng,
    (x, z) => Math.hypot(x - m.x, z - m.z) >= dMin,
    m,
    dMax
  );
}

/** Pick a clone-like cover action (weighted by CONFIG.clone.weights). */
function pickCoverAction(world, m, ai, urgency) {
  const rng = world.rng;
  const weights = CONFIG.clone.weights;
  // Slightly less idle/sit when urgency is rising.
  const entries = [
    ['wander', weights.wander],
    ['idle', weights.idle],
    ['practice', weights.practice],
    ['crouch', weights.crouch],
    ['phone', weights.phone],
    ['sit', weights.sit * (1 - 0.5 * urgency)],
    ['clap', weights.clap],
  ];
  let total = 0;
  for (const [, w] of entries) total += w;
  let roll = rng() * total;
  let picked = 'wander';
  for (const [name, w] of entries) {
    roll -= w;
    if (roll <= 0) { picked = name; break; }
  }

  ai.coverState = picked;
  if (picked === 'wander') {
    ai.wp = pickCoverWander(world, m);
    const d = Math.hypot(ai.wp.x - m.x, ai.wp.z - m.z);
    ai.coverT = Math.min(12, Math.max(3.5, d / m.walkSpeed + 2.5));
  } else {
    const durRange = CONFIG.clone.durations[picked] || [2, 4];
    const scale = Math.max(0.45, 1 - 0.45 * urgency);
    ai.coverT = rand(rng, durRange) * scale;
  }
}

/** Score and pick the best lying ball to pursue. */
function pickTargetBall(world, m, urgency, mustClearItch) {
  const rng = world.rng;
  const taken = new Set();
  for (const o of world.medhajs) {
    if (o.id !== m.id && o.controller === 'ai' && !o.tagged && o.brain?.ai?.targetBallId) {
      taken.add(o.brain.ai.targetBallId);
    }
  }

  const candidates = [];
  for (const b of world.balls) {
    if (b.state !== 'lie') continue;
    const dSelf = Math.hypot(b.x - m.x, b.z - m.z);
    const seen = marshalCanSee(world, b.x, b.z, urgency > 0.65 ? 0 : 10);
    const msDist = world.marshal && !world.practice
      ? Math.hypot(b.x - world.marshal.x, b.z - world.marshal.z)
      : 999;

    // Unless urgent/desperate, avoid balls actively watched by the Marshal.
    if (seen && urgency < 0.72 && !mustClearItch) continue;
    if (seen && msDist < 24 && !mustClearItch) continue;

    const nh = nearestHole(b.x, b.z).hole;
    const coverCount = nearbyClones(world, b.x, b.z, 12);

    const distWeight = mustClearItch ? 2.4 : 0.9;
    let score = -dSelf * distWeight + Math.min(coverCount, 5) * (mustClearItch ? 2 : 6);
    if (!seen) score += mustClearItch ? 20 : 45;
    if (msDist < 25) score -= (25 - msDist) * (mustClearItch ? 1.0 : 2.2);
    if (world.goldenPin !== null && nh && nh.n === world.goldenPin && !mustClearItch) score += 35;
    if (taken.has(b.id)) score -= 28;
    score += (rng() - 0.5) * (mustClearItch ? 4 : 14);

    candidates.push({ ball: b, score });
  }

  if (candidates.length === 0) {
    // Fallback if Marshal sees all balls: pick the closest/safest lying ball.
    let best = null;
    let bestScore = -Infinity;
    for (const b of world.balls) {
      if (b.state !== 'lie') continue;
      const msDist = world.marshal && !world.practice
        ? Math.hypot(b.x - world.marshal.x, b.z - world.marshal.z)
        : 50;
      const dSelf = Math.hypot(b.x - m.x, b.z - m.z);
      const s = (mustClearItch ? 0.5 : 1.4) * msDist - dSelf * (mustClearItch ? 2.0 : 1.0);
      if (s > bestScore) { bestScore = s; best = b; }
    }
    return best;
  }

  candidates.sort((a, b) => b.score - a.score);
  if (mustClearItch) return candidates[0].ball;
  const top = candidates.slice(0, Math.min(3, candidates.length));
  return top[Math.floor(rng() * top.length)].ball;
}

/** Build a meandering intermediate waypoint toward (gx, gz) so travel looks clone-like. */
function pickMeanderWaypoint(world, m, gx, gz, urgency) {
  const rng = world.rng;
  const dx = gx - m.x;
  const dz = gz - m.z;
  const dist = Math.hypot(dx, dz);
  if (dist <= 11) return { x: gx, z: gz, final: true };

  const legLen = Math.min(dist - 3, 9 + rng() * (9 + urgency * 6));
  const ux = dx / dist;
  const uz = dz / dist;
  const lateral = (rng() - 0.5) * (urgency > 0.7 ? 7 : 13);
  const px = m.x + ux * legLen - uz * lateral;
  const pz = m.z + uz * legLen + ux * lateral;

  // Prefer dry walkable spot near the meandering target.
  const pt = randomPoint(rng, (x, z) => !inWater(x, z), { x: px, z: pz }, 4.5);
  return { x: pt.x, z: pt.z, final: false };
}

/** Search power01 in [0, 1] using golf.predictLanding so the ball lands near the cup (with human error). */
function planSwing(world, m, ball, mustClearItch) {
  const rng = world.rng;
  const nh = nearestHole(ball.x, ball.z).hole;
  const { minHold, maxHold } = CONFIG.medhaj.swing;

  // If Marshal is staring close and we only need to clear itch, still try for the green but faster/shorter.
  const dx = nh.cup.x - ball.x;
  const dz = nh.cup.z - ball.z;
  const distToCup = Math.hypot(dx, dz);

  // Account for bounce + roll (~2.4–3.4 m on green) + triangular human aiming error.
  const rollComp = Math.min(3.5, Math.max(1.8, distToCup * 0.095));
  const distErr = (rng() + rng() - 1) * (mustClearItch ? 11.0 : 8.5);
  const yawErr = (rng() + rng() - 1) * (mustClearItch ? 0.16 : 0.125);

  const aimYaw = Math.atan2(dx, dz) + yawErr;
  const desiredCarry = Math.max(CONFIG.medhaj.swing.minDist, distToCup - rollComp + distErr);
  const targetX = ball.x + Math.sin(aimYaw) * desiredCarry;
  const targetZ = ball.z + Math.cos(aimYaw) * desiredCarry;

  // Binary search power01 via golf.predictLanding().
  let lo = 0;
  let hi = 1;
  const dirX = Math.sin(aimYaw);
  const dirZ = Math.cos(aimYaw);
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) * 0.5;
    const land = predictLanding(mid, aimYaw, ball.x, ball.z);
    const proj = (land.x - ball.x) * dirX + (land.z - ball.z) * dirZ;
    if (proj < desiredCarry) lo = mid;
    else hi = mid;
  }

  // Refine with direct distance check to (targetX, targetZ).
  let bestP = (lo + hi) * 0.5;
  let bestErr = Infinity;
  for (const p of [lo, bestP, hi]) {
    const land = predictLanding(p, aimYaw, ball.x, ball.z);
    const err = Math.hypot(land.x - targetX, land.z - targetZ);
    if (err < bestErr) { bestErr = err; bestP = p; }
  }

  const holdTarget = minHold + clamp01(bestP) * (maxHold - minHold);
  return { aimYaw, power01: bestP, holdTarget };
}

function initAi(world, m) {
  const rng = world.rng;
  const ai = {
    mode: 'cover',          // 'cover' | 'approach' | 'legPause' | 'stance' | 'greenPause' | 'charge' | 'evade'
    coverState: 'idle',
    coverT: 1 + rng() * 3,
    wp: null,
    nextObjAt: world.time + 14 + rng() * 28, // staggered start so AI teammates blend ~80% like clones
    targetBallId: null,
    stancePt: null,
    greenPauseT: 0,
    swingPlan: null,
    // horn reaction
    seenHornAt: -1,
    hornReactAt: -1,
    // threat / evade
    evadeUntil: -1,
    evadeYaw: 0,
    seenSpookAt: -1,
    // stuck & steering
    steerSign: rng() < 0.5 ? 1 : -1,
    stuckT: 0,
    lastCheckX: m.x,
    lastCheckZ: m.z,
  };
  pickCoverAction(world, m, ai, 0);
  if (!m.brain) m.brain = {};
  m.brain.ai = ai;
  return ai;
}

/**
 * Compute AI Medhaj controls for one tick.
 * Returns { moveX, moveZ, faceYaw, sprint, crouch, emote, swingHeld, fart, fore }.
 */
export function think(world, m, dt) {
  if (!m || m.tagged) return emptyControls(m ? m.yaw : 0);
  const ai = (m.brain && m.brain.ai) || initAi(world, m);
  const rng = world.rng;
  const ctrl = emptyControls(m.yaw);

  // Track if stuck while trying to move.
  const movedSince = Math.hypot(m.x - ai.lastCheckX, m.z - ai.lastCheckZ);
  if (movedSince > 0.5) {
    ai.lastCheckX = m.x;
    ai.lastCheckZ = m.z;
    ai.stuckT = 0;
  } else {
    ai.stuckT += dt;
  }

  // 1. Check Marshal threat: targeted with high aimProgress -> ride away or fart-jump!
  const ms = world.marshal;
  const mb = ms && ms.brain;
  const targetedHigh =
    !world.practice &&
    world.phase === 'play' &&
    mb &&
    mb.targetId === m.id &&
    (mb.aimProgress || 0) >= 0.72;

  if (targetedHigh) {
    const awayYaw = yawTo(ms.x, ms.z, m.x, m.z) + (rng() < 0.5 ? 0.5 : -0.5);
    ai.mode = 'evade';
    ai.evadeUntil = Math.max(ai.evadeUntil, world.time + 2.6 + rng() * 1.4);
    ai.evadeYaw = awayYaw;
    ai.targetBallId = null;
    ai.swingPlan = null;

    // Fart jump when aim is very high or stamina is too low to mount.
    if (
      m.fartCd <= 0 &&
      !m.airborne &&
      ((mb.aimProgress || 0) >= 0.85 || m.stamina < CONFIG.medhaj.horse.mountMin)
    ) {
      ctrl.fart = true;
      ctrl.moveX = Math.sin(awayYaw);
      ctrl.moveZ = Math.cos(awayYaw);
      ctrl.faceYaw = awayYaw;
      return ctrl;
    }
  }

  // 2. FORE! when the Marshal is within 15 m (and there's cover/clones to scatter).
  if (
    !world.practice &&
    world.phase === 'play' &&
    ms &&
    m.foreCd <= 0 &&
    !m.swing &&
    m.yipsT <= 0
  ) {
    const dMs = Math.hypot(m.x - ms.x, m.z - ms.z);
    if (dMs <= 15 && nearbyClones(world, m.x, m.z, CONFIG.medhaj.fore.radius) >= 2) {
      const dangerous = targetedHigh || (dMs <= 13 && marshalCanSee(world, m.x, m.z, 10));
      if (dangerous) {
        ctrl.fore = true;
        // Scatter away with the herd once the clones bolt.
        ai.mode = 'evade';
        ai.evadeUntil = Math.max(ai.evadeUntil, world.time + 3.0);
        ai.evadeYaw = yawTo(ms.x, ms.z, m.x, m.z) + (rng() - 0.5) * 1.2;
        ai.targetBallId = null;
        ai.swingPlan = null;
      }
    }
  }

  // 3. Blend in with nearby spooked herd (occasionally ride away when clones around us scatter).
  if (
    !world.practice &&
    world.phase === 'play' &&
    world._lastSpook &&
    ai.seenSpookAt !== world._lastSpook.at &&
    world.time - world._lastSpook.at < 0.5
  ) {
    const sp = world._lastSpook;
    if (Math.hypot(m.x - sp.x, m.z - sp.z) <= sp.radius) {
      ai.seenSpookAt = sp.at;
      if (rng() < 0.75 && m.stamina >= CONFIG.medhaj.horse.mountMin) {
        ai.mode = 'evade';
        ai.evadeUntil = Math.max(ai.evadeUntil, world.time + rand(rng, CONFIG.clone.spookRide));
        ai.evadeYaw = yawTo(sp.x, sp.z, m.x, m.z) + (rng() - 0.5) * 1.2;
        ai.targetBallId = null;
        ai.swingPlan = null;
      }
    }
  }

  // 4. Air Horn freeze reaction (0.3–0.85 s human-ish delay; sometimes past the 0.6 s grace!).
  if (
    !world.practice &&
    world.horn &&
    world.time < world.horn.until &&
    Math.hypot(m.x - world.horn.x, m.z - world.horn.z) <= CONFIG.marshal.horn.radius
  ) {
    if (ai.seenHornAt !== world.horn.at) {
      ai.seenHornAt = world.horn.at;
      ai.hornReactAt = world.horn.at + rand(rng, CONFIG.ai.medhaj.hornReact);
    }
    if (world.time >= ai.hornReactAt && !targetedHigh) {
      // Stop moving and face the horn; cancel any active swing or evade.
      ai.targetBallId = null;
      ai.swingPlan = null;
      if (ai.mode === 'charge' || ai.mode === 'evade') ai.mode = 'cover';
      ctrl.faceYaw = yawTo(m.x, m.z, world.horn.x, world.horn.z);
      if (m.emote) ctrl.emote = m.emote; // clear emote so we stand cleanly in freeze
      return ctrl;
    }
  }

  // 5. Execute active evasion (ride away on horse).
  if (ai.mode === 'evade') {
    if (world.time >= ai.evadeUntil && !targetedHigh) {
      ai.mode = 'cover';
      pickCoverAction(world, m, ai, 0);
    } else {
      const lookX = m.x + Math.sin(ai.evadeYaw) * 14;
      const lookZ = m.z + Math.cos(ai.evadeYaw) * 14;
      const sv = steerVector(m, ai, lookX, lookZ);
      ctrl.moveX = sv.x;
      ctrl.moveZ = sv.z;
      ctrl.faceYaw = Math.atan2(sv.x, sv.z);
      if (m.mounted || m.stamina >= CONFIG.medhaj.horse.mountMin) {
        ctrl.sprint = true;
      }
      if (ai.stuckT > 0.9) {
        ai.evadeYaw += ai.steerSign * 1.1;
        ai.stuckT = 0;
      }
      return ctrl;
    }
  }

  // 6. Compute urgency from itch, round clock, and AI teammate point cap.
  const itchSec = (m.itch * CONFIG.medhaj.itch.drainSeconds) / 100;
  const mustClearItch = itchSec < 25;
  const itchUrgency = clamp01((36 - itchSec) / 28);

  const aiCapped =
    world.humanRole === 'medhaj' &&
    world.team.aiPoints >= CONFIG.aiTeammatePointCap(world.team.par);
  const ptsNeeded = Math.max(0, world.team.par - world.team.score);
  const clockUrgency =
    !world.practice && ptsNeeded > 0 && !aiCapped
      ? clamp01((100 - world.clock) / 85)
      : 0;
  const urgency = Math.max(itchUrgency, clockUrgency);

  // Can we start an objective golf run?
  const canPlayGolf = world.phase === 'play' || world.practice;
  const wantsGolf =
    canPlayGolf &&
    (mustClearItch || (!aiCapped && (ptsNeeded > 0 || world.practice)));

  // 7. Objective state machine: approach -> legPause -> stance -> greenPause -> charge.
  if (ai.mode === 'charge') {
    const ball = world.balls.find((b) => b.id === ai.targetBallId && b.state === 'lie');
    if (!ball || !ai.swingPlan || Math.hypot(ball.x - m.x, ball.z - m.z) > CONFIG.medhaj.swing.range) {
      ai.mode = 'cover';
      ai.targetBallId = null;
      ai.swingPlan = null;
      pickCoverAction(world, m, ai, urgency);
      return ctrl;
    }

    ctrl.faceYaw = ai.swingPlan.aimYaw;
    if (m.swing && m.swing.hold >= ai.swingPlan.holdTarget) {
      // Release the swing!
      ctrl.swingHeld = false;
      ai.mode = 'cover';
      ai.targetBallId = null;
      ai.swingPlan = null;
      // Blend like a clone (~80% clone-like time share) before next objective shot.
      const baseGap = 24 + rng() * 22;
      ai.nextObjAt = world.time + baseGap * Math.max(0.35, 1 - 0.6 * urgency);
      pickCoverAction(world, m, ai, urgency * 0.5);
      return ctrl;
    }

    ctrl.swingHeld = true;
    return ctrl;
  }

  if (ai.mode === 'greenPause') {
    const ball = world.balls.find((b) => b.id === ai.targetBallId && b.state === 'lie');
    if (!ball || Math.hypot(ball.x - m.x, ball.z - m.z) > CONFIG.medhaj.swing.range) {
      ai.mode = 'cover';
      ai.targetBallId = null;
      pickCoverAction(world, m, ai, urgency);
      return ctrl;
    }

    // Abort swing and pretend to emote if Marshal is closely watching and itch isn't critical.
    if (!mustClearItch && urgency < 0.78 && marshalCanSee(world, m.x, m.z, 6)) {
      const msDist = world.marshal ? Math.hypot(m.x - world.marshal.x, m.z - world.marshal.z) : 999;
      if (msDist < 42) {
        ai.mode = 'cover';
        ai.targetBallId = null;
        ai.coverState = 'practice';
        ai.coverT = 2 + rng() * 2;
        ai.nextObjAt = world.time + 6 + rng() * 6;
        if (m.emote !== 'practice') ctrl.emote = 'practice';
        return ctrl;
      }
    }

    ai.greenPauseT -= dt;
    const nh = nearestHole(ball.x, ball.z).hole;
    ctrl.faceYaw = yawTo(ball.x, ball.z, nh.cup.x, nh.cup.z);
    if (m.emote) ctrl.emote = m.emote;

    if (ai.greenPauseT <= 0 && (m.swingCd ?? 0) <= 0 && world.time >= (m.swingCdUntil ?? -1)) {
      ai.swingPlan = planSwing(world, m, ball, mustClearItch);
      ai.mode = 'charge';
      ctrl.faceYaw = ai.swingPlan.aimYaw;
      ctrl.swingHeld = true;
    }
    return ctrl;
  }

  if (ai.mode === 'stance') {
    const ball = world.balls.find((b) => b.id === ai.targetBallId && b.state === 'lie');
    if (!ball) {
      ai.mode = 'cover';
      ai.targetBallId = null;
      pickCoverAction(world, m, ai, urgency);
      return ctrl;
    }
    const nh = nearestHole(ball.x, ball.z).hole;
    const gYaw = yawTo(ball.x, ball.z, nh.cup.x, nh.cup.z);
    // Stand ~0.75 m behind the ball opposite the green so stepping in faces the green naturally.
    const stX = ball.x - Math.sin(gYaw) * 0.75;
    const stZ = ball.z - Math.cos(gYaw) * 0.75;
    const dBall = Math.hypot(ball.x - m.x, ball.z - m.z);
    const dStance = Math.hypot(stX - m.x, stZ - m.z);

    if ((dStance < 0.45 && dBall <= CONFIG.medhaj.swing.range - 0.15) || (dBall <= 1.25 && ai.stuckT > 0.6)) {
      ai.mode = 'greenPause';
      ai.greenPauseT = rand(rng, CONFIG.ai.medhaj.greenFacePause);
      ai.stuckT = 0;
      ctrl.faceYaw = gYaw;
      return ctrl;
    }

    // If very close to stance, step slightly toward ball to align body yaw toward green.
    const tx = dStance < 0.8 ? ball.x : stX;
    const tz = dStance < 0.8 ? ball.z : stZ;
    const sv = steerVector(m, ai, tx, tz);
    ctrl.moveX = sv.x;
    ctrl.moveZ = sv.z;
    ctrl.faceYaw = gYaw;
    if (ai.stuckT > 1.8) {
      ai.mode = 'cover';
      ai.targetBallId = null;
      ai.stuckT = 0;
      pickCoverAction(world, m, ai, urgency);
    }
    return ctrl;
  }

  if (ai.mode === 'legPause') {
    ai.coverT -= dt;
    if (ai.coverT <= 0 || mustClearItch) {
      const ball = world.balls.find((b) => b.id === ai.targetBallId && b.state === 'lie');
      if (!ball) {
        ai.mode = 'cover';
        ai.targetBallId = null;
        pickCoverAction(world, m, ai, urgency);
      } else {
        ai.mode = 'approach';
        ai.wp = pickMeanderWaypoint(world, m, ball.x, ball.z, urgency);
        ai.stuckT = 0;
      }
      return ctrl;
    }
    // Play clone-like emote during leg pause.
    if (ai.coverState === 'crouch') {
      ctrl.crouch = true;
    } else if (
      (ai.coverState === 'practice' || ai.coverState === 'phone' || ai.coverState === 'clap') &&
      m.emote !== ai.coverState
    ) {
      ctrl.emote = ai.coverState;
    }
    return ctrl;
  }

  if (ai.mode === 'approach') {
    let ball = world.balls.find((b) => b.id === ai.targetBallId && b.state === 'lie');
    // If itch is urgent and we pass close to another lying ball, switch to it instead of walking past!
    if (mustClearItch) {
      const closer = nearestLyingBall(world, m.x, m.z, 12);
      if (closer && (!ball || Math.hypot(closer.x - m.x, closer.z - m.z) + 5 < Math.hypot(ball.x - m.x, ball.z - m.z))) {
        ball = closer;
        ai.targetBallId = closer.id;
        ai.wp = { x: closer.x, z: closer.z, final: true };
      }
    }
    if (!ball) {
      ball = nearestLyingBall(world, m.x, m.z, 14) || pickTargetBall(world, m, urgency, mustClearItch);
      if (ball) {
        ai.targetBallId = ball.id;
        ai.wp = pickMeanderWaypoint(world, m, ball.x, ball.z, urgency);
      }
    }
    if (!ball) {
      ai.mode = 'cover';
      ai.targetBallId = null;
      pickCoverAction(world, m, ai, urgency);
      return ctrl;
    }

    const dBall = Math.hypot(ball.x - m.x, ball.z - m.z);
    if (dBall <= 2.4) {
      ai.mode = 'stance';
      ai.stuckT = 0;
      return ctrl;
    }

    if (!ai.wp || Math.hypot(ai.wp.x - m.x, ai.wp.z - m.z) < 1.8 || ai.stuckT > 1.5) {
      if (ai.wp && !ai.wp.final && !mustClearItch && urgency < 0.7 && rng() < 0.65) {
        // Insert a clone-like pause between meandering legs.
        ai.mode = 'legPause';
        const pauses = ['idle', 'practice', 'phone', 'crouch', 'clap'];
        ai.coverState = pauses[Math.floor(rng() * pauses.length)];
        ai.coverT = (1.2 + rng() * 2.5) * (1 - 0.5 * urgency);
        ai.stuckT = 0;
        return ctrl;
      }
      ai.wp = mustClearItch && itchSec < 12
        ? { x: ball.x, z: ball.z, final: true }
        : pickMeanderWaypoint(world, m, ball.x, ball.z, urgency);
      ai.stuckT = 0;
    }

    const sv = steerVector(m, ai, ai.wp.x, ai.wp.z);
    ctrl.moveX = sv.x;
    ctrl.moveZ = sv.z;
    ctrl.faceYaw = Math.atan2(sv.x, sv.z);
    return ctrl;
  }

  // 8. Cover mode (~80% of time): act like a clone until next objective window or urgent itch.
  if (wantsGolf && (world.time >= ai.nextObjAt || mustClearItch)) {
    const ball = pickTargetBall(world, m, urgency, mustClearItch);
    if (ball) {
      ai.targetBallId = ball.id;
      ai.mode = 'approach';
      ai.wp = pickMeanderWaypoint(world, m, ball.x, ball.z, urgency);
      ai.stuckT = 0;
      return ctrl;
    }
  }

  ai.coverT -= dt;
  if (ai.coverT <= 0 || (ai.coverState === 'wander' && ai.stuckT > 1.4)) {
    ai.stuckT = 0;
    pickCoverAction(world, m, ai, urgency);
  }

  if (ai.coverState === 'wander' && ai.wp) {
    const d = Math.hypot(ai.wp.x - m.x, ai.wp.z - m.z);
    if (d < 1.3) {
      // Arrived at wander destination; pick a stationary clone pose (bias practice near ball sites).
      const nearSite = BALL_SITES.some((s) => Math.hypot(s.x - m.x, s.z - m.z) < 8);
      if (nearSite && rng() < 0.45) {
        ai.coverState = 'practice';
        ai.coverT = rand(rng, CONFIG.clone.durations.practice);
      } else {
        pickCoverAction(world, m, ai, urgency);
      }
    } else {
      const sv = steerVector(m, ai, ai.wp.x, ai.wp.z);
      ctrl.moveX = sv.x;
      ctrl.moveZ = sv.z;
      ctrl.faceYaw = Math.atan2(sv.x, sv.z);
      return ctrl;
    }
  }

  // Stationary cover pose.
  if (ai.coverState === 'crouch') {
    ctrl.crouch = true;
    if (m.emote) ctrl.emote = m.emote;
  } else if (
    ai.coverState === 'practice' ||
    ai.coverState === 'phone' ||
    ai.coverState === 'sit' ||
    ai.coverState === 'clap'
  ) {
    if (m.emote !== ai.coverState) ctrl.emote = ai.coverState;
  } else {
    // idle
    if (m.emote) ctrl.emote = m.emote;
  }

  return ctrl;
}

export default { think };
