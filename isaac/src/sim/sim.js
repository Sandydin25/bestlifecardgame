// MEDHAJ — simulation entry point (pure JS, Node-runnable).
// Orchestrates rules, Medhajs/clones, golf balls, and Marshal in fixed-dt ticks.

import { createWorld } from './world.js';
import * as rules from './rules.js';
import * as medhaj from './medhaj.js';
import * as golf from './golf.js';
import * as marshal from './marshal.js';

export function createSim(opts = {}) {
  const world = createWorld(opts);
  golf.initBalls(world);

  if (world.practice) {
    world.phase = 'play';
    world.phaseTime = 0;
  }

  function step(dt = 1 / 60, controls = {}) {
    if (world.phase === 'ended') return;

    rules.preStep(world, dt);
    if (world.phase === 'ended') return;

    const medhajCtrl = controls ? controls.medhaj || null : null;
    const marshalCtrl = controls ? controls.marshal || null : null;

    medhaj.update(world, dt, medhajCtrl);
    golf.update(world, dt);
    marshal.update(world, dt, marshalCtrl);

    rules.postStep(world, dt);
  }

  return { world, step };
}

export default { createSim };
