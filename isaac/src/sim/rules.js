// MEDHAJ — round rules: tee-off -> play -> ended, clock, Golden Pin, win/lose resolution.
// Pure JS (no DOM, no three.js, no window). All randomness from world.rng.

import { aliveReals } from './world.js';

function finishRound(world, result) {
  if (world.phase === 'ended') return;
  world.result = result;
  world.phase = 'ended';
  world.phaseTime = 0;
  world.events.emit('phase', { phase: 'ended' });
  world.events.emit('end', { result });
}

export function preStep(world, dt) {
  if (world.phase === 'ended') return;

  world.time += dt;
  world.phaseTime += dt;

  if (world.practice) {
    if (world.phase === 'teeoff') {
      world.phase = 'play';
      world.phaseTime = 0;
      world.events.emit('phase', { phase: 'play' });
    }
    return;
  }

  const cfg = world.config.round;
  const hasWall = Number.isFinite(world.wallElapsed);
  const wallElapsed = hasWall ? Math.max(0, world.wallElapsed) : null;
  let transitionedToPlay = false;

  if (world.phase === 'teeoff') {
    if (hasWall) {
      world.phaseTime = Math.max(world.phaseTime, wallElapsed);
    }
    if (world.phaseTime + 1e-6 >= cfg.teeOffSeconds) {
      const overflow = Math.max(0, world.phaseTime - cfg.teeOffSeconds);
      world.phase = 'play';
      world.phaseTime = overflow;
      if (hasWall) {
        world.clock = Math.max(0, world.roundSeconds - overflow);
      }
      world.events.emit('phase', { phase: 'play' });
      transitionedToPlay = true;
    } else {
      return;
    }
  }

  if (world.phase === 'play') {
    if (!transitionedToPlay) {
      const nextDtClock = Math.max(0, world.clock - dt);
      if (hasWall) {
        const wallPlayElapsed = Math.max(0, wallElapsed - cfg.teeOffSeconds);
        const wallClock = Math.max(0, world.roundSeconds - wallPlayElapsed);
        world.phaseTime = Math.max(world.phaseTime, wallPlayElapsed);
        world.clock = Math.min(nextDtClock, wallClock);
      } else {
        world.clock = nextDtClock;
      }
    }

    if (world.goldenPin === null && world.clock <= cfg.goldenPinAt + 1e-6) {
      const activeHoles = Array.isArray(world.activeHoles) && world.activeHoles.length > 0
        ? world.course.HOLES.filter((h) => world.activeHoles.includes(h.n))
        : world.course.HOLES;
      const pool = activeHoles.length > 0 ? activeHoles : world.course.HOLES;
      const picked = pool[Math.floor(world.rng() * pool.length)];
      world.goldenPin = picked.n;
      // Golden Pin grants the Marshal +1 shot (FIXES_R1 §B.2).
      if (world.marshal) {
        const bonus = Number.isFinite(cfg.goldenMarshalBonusShots) ? cfg.goldenMarshalBonusShots : 1;
        world.marshal.shots += bonus;
      }
      world.events.emit('goldenPin', { hole: picked.n });
    }
  }
}

export function postStep(world, _dt) {
  if (world.phase === 'ended' || world.practice) return;

  // Instant win/end already decided during step (e.g., disconnect resolution).
  if (world.result) {
    finishRound(world, world.result);
    return;
  }

  // 1. Medhajs win on reaching Par (only during active play; never during tee-off).
  if (world.phase === 'play' && world.team.score >= world.team.par) {
    finishRound(world, { winner: 'medhajs', reason: 'Team Medhaj reached Par!' });
    return;
  }

  const remainingReals = aliveReals(world).length;

  // 2. Marshal wins when all real Medhajs are tagged.
  if (remainingReals <= 0) {
    finishRound(world, { winner: 'marshal', reason: 'All real Medhajs were tagged!' });
    return;
  }

  const hasPendingShots = Boolean(world.pendingShots && world.pendingShots.size > 0);
  const hasActiveProjectiles = world.net?.authoritative
    ? hasPendingShots
    : (hasPendingShots || world.projectiles.some((p) => !p.dead));
  const hasActiveRealBalls = world.balls.some(
    (b) => b.real && (b.state === 'flight' || b.state === 'roll')
  );

  // 3. Medhajs win if the Marshal's last shot resolved as a miss while >=1 real is free.
  //    In authoritative multiplayer, out-of-ammo is declared only once pendingShots is empty.
  if (
    world.phase === 'play' &&
    world.marshal &&
    world.marshal.shots <= 0 &&
    !hasActiveProjectiles &&
    remainingReals > 0
  ) {
    finishRound(world, { winner: 'medhajs', reason: 'The Marshal ran out of shots!' });
    return;
  }

  // 4. Marshal wins when the clock expires before Par, once in-flight/rolling real balls and pending shots finish.
  if (
    world.phase === 'play' &&
    world.clock <= 0 &&
    !hasActiveRealBalls &&
    !hasActiveProjectiles
  ) {
    finishRound(world, { winner: 'marshal', reason: 'Time expired before Par!' });
  }
}

export default { preStep, postStep };
