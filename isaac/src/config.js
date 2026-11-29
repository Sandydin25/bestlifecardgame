// MEDHAJ — every gameplay tunable lives here (see SPEC.md). Pure data; safe in Node.
// Units: meters, seconds, m/s. "Real" = a real Medhaj (human or AI), "clone" = NPC Medhaj.

export const CONFIG = {
  // ---------------------------------------------------------------- round & ratios
  round: {
    defaultReals: 3,          // you + 2 AI teammates (Medhaj mode) or 3 AI reals (Marshal mode)
    minReals: 1, maxReals: 9,
    seconds: 240,             // 4:00; Marshal wins when it hits 0 before Par
    teeOffSeconds: 8,         // Marshal faces the clubhouse wall with a scorecard; herd already moving
    goldenPinAt: 60,          // last 60 s: one random active hole turns gold
    goldenMultiplier: 2,      // points ×2 on the golden hole (golden ace = +6, not instant win)
    goldenInstantWin: false,  // FIXES_R1 §B.2: golden ace awards +6 pts, does not instant-win
    goldenMarshalBonusShots: 1, // FIXES_R1 §B.2: Marshal gets +1 shot when Golden Pin starts
    parPerRealDefault: 3,     // FIXES_R1 §B.1: Quick 2 / Normal 3 / Long 4
    parPresets: { quick: 2, normal: 3, long: 4 },
    smallRoomMaxReals: 2,     // FIXES_R1 §B.5: <=2 reals -> 2 active holes
    smallRoomActiveHoles: 2,
    resultHoldSeconds: 0,     // balls already in flight at the buzzer still score (resolved before ending)
  },
  clones: (reals) => Math.min(72, 30 + 6 * reals),        // 3 reals → 48 clones (≈1 : 16)
  shots: (reals) => Math.min(5, 3 + Math.floor(reals / 3)), // 1–2 reals → 3, 3–5 → 4, 6+ → 5; +1 refund per real tag
  par: (reals, perReal = 3) => 3 + (Number.isFinite(perReal) ? perReal : 3) * reals, // 3 reals Normal → 12 pts
  hornCooldown: (reals) => (reals >= 6 ? 20 : 28),        // FIXES_R1 §B.5: >=6 reals → 20 s
  flagCount: (reals) => (reals >= 6 ? 3 : 2),             // FIXES_R1 §B.5: >=6 reals → 3 flags
  berserkTeamCap: (reals) => 1 + Math.floor(reals / 4),   // FIXES_R1 §C: 1 + floor(reals/4)
  aiTeammatePointCap: (par) => Math.max(0, par - 2),       // Medhaj mode: bots can't finish without the human

  // ---------------------------------------------------------------- Medhaj (hider)
  medhaj: {
    radius: 0.35,
    walk: 2.7,                // inside the clone range so it blends
    turnRate: 6.5,            // rad/s yaw slew while walking (FIXES_R1 §B.4: clone parity)
    chargeTurnRate: 8.0,      // rad/s yaw slew while charging a swing
    accel: 9,                 // velocity smoothing k (FIXES_R1 §B.4: close to clone range)
    idleLookMaxRad: 1.2,      // max head lookYaw clamp when orbiting camera while idle
    horse: { speed: 9.0, staminaMax: 100, drain: 20, regen: 15, regenDelay: 1.0, mountMin: 25, mountTime: 0.25 },
    fart: { up: 5, forward: 8, jitter: 0.25, airtime: 1.1, cooldown: 18, hearRange: 60, pingFuzz: 8, mountedForwardMul: 1.6 },
    fore: { radius: 20, cooldown: 28, duckSeconds: 0.6, scatterSeconds: 3 },
    itch: { drainSeconds: 75, startReserve: [50, 75], warnSeconds: 10, yipsEvery: 6 },
    swing: {
      range: 1.5,             // must be this close to a lying ball
      cooldown: 6,            // FIXES_R1 §B.1: 6 s per-player swing cooldown
      minHold: 0.35, maxHold: 1.25,
      minDist: 8, maxDist: 60, // carry distance mapped linearly from hold time
      dirJitterDeg: 3,        // small human error
      staminaRefund: 25,      // FIXES_R1 §B.6: +25 horse stamina on every real hit (was 50)
      revealMarshalSeconds: 1.5, // FIXES_R1 §B.6: reveal Marshal for 1.5 s (was 2.5)
      aimAssistDeg: 25,       // HUD shows green-distance tick + cup pip when facing within 25° of a flag
    },
    freezeGrace: 0.6,         // after the air horn, moving later than this is a visible tell
  },

  // ---------------------------------------------------------------- Viking Berserker (FIXES_R1 §C)
  berserk: {
    roarSeconds: 1.0,         // rooted war-cry on activation
    duration: 10.0,           // active chase duration after roar
    speed: 6.0,               // m/s (faster than Marshal walk 4.0, slower than sprint 6.5 / cart 8.0)
    scale: 1.6,               // visual & hitbox scale multiplier
    roarScatterRadius: 25,    // clones within 25 m scatter on horses
    roarScatterSeconds: 3.0,
    armorHits: 1,             // first launcher hit absorbed; second hit tags
    armorKnockback: 4.0,      // m knockback on armor hit
    armorStagger: 0.6,        // s stagger on armor hit
    armorDurationPenalty: 3.0,// -3 s remaining duration on armor hit
    tackleRange: 1.5,         // contact <= 1.5 m (host-judged)
    tacklePoseSeconds: 0.45,  // brief lunge pose when landing a tackle
    marshalStunSeconds: 2.5,  // Marshal rooted, no shooting, 0.3x look speed
    marshalLookScale: 0.3,
    marshalShotFloor: 1,      // -1 shot but never below 1
    tackleImmunitySeconds: 1.5, // immunity after stun ends
    hornRootRadius: 18,       // air horn within 18 m roots berserker
    hornRootSeconds: 1.5,
    exhaustedSeconds: 8.0,    // post-berserk slumped walk, no abilities, one hit tags
    exhaustedSpeed: 1.6,
    teamCap: (reals) => 1 + Math.floor(reals / 4),
  },

  // ---------------------------------------------------------------- golf balls
  ball: {
    ballsPerSite: [2, 3], targetBalls: 17,
    respawnDelay: 8, respawnMinDist: 20, // a hit ball's replacement appears at a different site ≥20 m away
    gravity: 9.8, launchAngleDeg: 32, rollFriction: { green: 1.6, fairway: 3.0, rough: 6.5, tee: 3.0, path: 2.5, bunker: 30, water: 99 },
    bounce: 0.35,
    cupRadius: 0.45, birdieRadius: 2.0, // FIXES_R1 §B.1: cup radius 0.45 m (was 0.55)
    trailHiddenFirst: 7,      // observers only see the trail after 7 m of flight
    trailFadeSeconds: 1.5,
    points: { green: 1, birdie: 2, ace: 3 }, // highest applicable only
  },

  // ---------------------------------------------------------------- clones (the baseline to imitate)
  clone: {
    walk: [2.2, 3.0],
    // state weights for the next decision (FIXES_R1 §B.4: rideFun 1 -> 3)
    weights: { wander: 34, idle: 18, practice: 12, crouch: 10, phone: 8, sit: 6, clap: 5, rideFun: 3 },
    durations: { idle: [2, 5], practice: [1.5, 4.5], crouch: [1.5, 3], phone: [2, 5], sit: [4, 8], clap: [2, 3], rideFun: [2, 3] },
    wanderDist: [5, 25],
    herdToNeighbor: 0.2,      // share of wander targets near another clone
    herdToBallSite: 0.45,     // share of wander targets near a ball site (where the action is)
    faceGreenAtSite: true,    // clones near balls face the nearest green and practice-swing
    spookRadius: 25, spookRide: [2.5, 4.0], reactDelay: [0.1, 0.4],
    hornReact: [0.35, 0.9],   // FIXES_R1 §B.3: fair latency-matched clone freeze delay
    hornExtraStepChance: 0.08,// ~8% of clones take one extra step before freezing
    hornExtraStepDur: [0.22, 0.36],
    hornFreeze: 2.0,
    fartStareRadius: 10, fartStareSeconds: 1.0,
    shankEvery: [18, 28],     // herd-wide: some clone near a ball whacks it (never scores)
    fakeAimedShotChance: 0.35,// share of clone shanks that are aimed toward a green (same anim/sound/trail; never counts)
  },

  // ---------------------------------------------------------------- Marshal (hunter)
  marshal: {
    radius: 0.45, eyeHeight: 1.7,
    largeRoomReals: 6,        // FIXES_R1 §B.5: >=6 reals -> 20 s horn CD & 3 flags
    walk: 4.0, sprint: 6.5, sprintSeconds: 4, sprintRegenSeconds: 6,
    launcher: { speed: 55, gravity: 9.8, reload: 1.2, hitRadius: 0.5, maxLife: 4 },
    zoom: 3,
    horn: { radius: 30, cooldown: 28, cooldownLarge: 20, freeze: 2.3, dismountRadius: 18, berserkRootRadius: 18, berserkRootSeconds: 1.5 },
    flags: { count: 2, countLarge: 3, radius: 18, replantSeconds: 3, pingSeconds: 3 },
    cart: { speed: 8.0, accel: 4, turnRate: 1.6, enterSeconds: 0.8, interactRange: 2.8 },
  },

  // ---------------------------------------------------------------- AI
  ai: {
    marshal: {
      fovDeg: 75, range: 80, perceptionHz: 5,
      hearAngleErrDeg: 15, hearDistErr: 10,
      losBreakSeconds: 1.0,   // tracking breaks after 1 s out of sight
      suspicionHalfLife: 15,
      witnessedContact: 45,   // saw club hit a real ball
      greenBoundFlight: 25,   // saw a ball fly toward a green, linked to its launcher
      clusterSplitRadius: 4,  // if others within 4 m swung recently, split suspicion evenly (+35 each max)
      clusterSplitCap: 35,
      movingDuringHorn: 120,  // per second, after freezeGrace
      ridingUnspooked: 15,    // per second, riding with no spook nearby
      fartSeen: 60, yipsSeen: 60,
      threshold: { easy: 85, normal: 65, hard: 50 },
      aimSettle: { easy: 1.0, normal: 0.7, hard: 0.45 },
      aimErrorM: { easy: 1.2, normal: 0.6, hard: 0.3 },
      reaction: { easy: 0.8, normal: 0.5, hard: 0.3 },
      hornWhenVisibleAtLeast: 6,
    },
    medhaj: {
      hornReact: [0.3, 0.85],  // human-ish lag; sometimes too slow
      cloneTimeShare: 0.8,     // behaves like a clone ~80% of the time
      greenFacePause: [0.4, 1.0], // brief green-facing pause before swinging (a learnable tell)
    },
  },

  difficulties: ['easy', 'normal', 'hard'],
};

export default CONFIG;
