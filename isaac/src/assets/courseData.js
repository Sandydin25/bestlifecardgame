// MEDHAJ — course layout + pure gameplay queries (no three.js; safe to import in Node for sims).
// World units are meters. Ground is y = 0. North = -Z, East = +X.
// Cloverleaf: clubhouse in the middle, three holes radiate out (H1 north-west, H2 north-east,
// H3 south), separated by wooded ridges with hedges so no perch sees more than one green.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const BOUNDS = { minX: -110, maxX: 110, minZ: -80, maxZ: 80 };
export const FAIRWAY_WIDTH = 18;

export const CLUBHOUSE = { minX: -11, maxX: 11, minZ: -7, maxZ: 7, height: 6.5 };
export const PATIO = { minX: -16, maxX: 16, minZ: -11, maxZ: 12 };

// Each hole: tee box (center, facing yaw toward first fairway leg), fairway polyline, green.
export const HOLES = [
  {
    n: 1, par: 3,
    tee: { x: -20, z: -12 },
    fairway: [ { x: -20, z: -12 }, { x: -50, z: -20 }, { x: -85, z: -42 } ],
    green: { x: -85, z: -42, r: 9 }, cup: { x: -87, z: -44 },
  },
  {
    n: 2, par: 3,
    tee: { x: 20, z: -12 },
    fairway: [ { x: 20, z: -12 }, { x: 50, z: -17 }, { x: 82, z: -45 } ],
    green: { x: 82, z: -45, r: 9.5 }, cup: { x: 84, z: -46 },
  },
  {
    n: 3, par: 3,
    tee: { x: 0, z: 16 },
    fairway: [ { x: 0, z: 16 }, { x: -12, z: 38 }, { x: 6, z: 62 } ],
    green: { x: 6, z: 62, r: 9 }, cup: { x: 7, z: 64 },
  },
];

export const BUNKERS = [
  { x: -93, z: -51, r: 4.5 }, { x: -73, z: -50, r: 4 }, { x: -45, z: -27, r: 4.5 },
  { x: 91, z: -37, r: 4.5 }, { x: 73, z: -56, r: 4 }, { x: 47, z: -7, r: 4 },
  { x: 17, z: 68, r: 4.5 }, { x: -5, z: 71, r: 4 }, { x: 9, z: 31, r: 3.5 },
];

// Water: ellipses + a creek polyline (width w). Water is wade-able (slow), carts can't enter.
export const PONDS = [ { x: 40, z: -31, rx: 10, rz: 7 } ];
export const CREEK = { pts: [ { x: -44, z: 44 }, { x: -22, z: 49 }, { x: 0, z: 46 }, { x: 22, z: 44 }, { x: 52, z: 51 } ], w: 3.6 };
export const BRIDGE = { x: -8, z: 47.2, halfW: 2.4, halfL: 4 }; // crosses the creek north-south; walkable + cart-able

// Ball lie sites: clusters of 2–3 balls, 20–50 m from a green, each next to cover.
export const BALL_SITES = [
  { id: 0, hole: 1, x: -60, z: -24 }, { id: 1, hole: 1, x: -70, z: -8 }, { id: 2, hole: 1, x: -57, z: -47 },
  { id: 3, hole: 2, x: 58, z: -24 }, { id: 4, hole: 2, x: 70, z: -14 }, { id: 5, hole: 2, x: 54, z: -54 },
  { id: 6, hole: 3, x: -14, z: 32 }, { id: 7, hole: 3, x: 22, z: 30 },
];

// Parked golf carts (one per hole). yaw: facing direction, forward = (sin yaw, cos yaw).
export const CARTS = [
  { id: 0, x: -31, z: -3, yaw: -1.2 },
  { id: 1, x: 31, z: -3, yaw: 1.2 },
  { id: 2, x: -14, z: 19, yaw: 0.4 },
];

export const MARSHAL_START = { x: 0, z: 9.8, yaw: Math.PI }; // south patio, facing the clubhouse (north)

// Cart paths (visual + slightly faster? purely visual in v1).
export const PATHS = [
  [ { x: -12, z: -9 }, { x: -20, z: -16 }, { x: -48, z: -29 }, { x: -74, z: -36 } ],
  [ { x: 12, z: -9 }, { x: 22, z: -18 }, { x: 52, z: -25 }, { x: 72, z: -38 } ],
  [ { x: 4, z: 12 }, { x: 4, z: 22 }, { x: -8, z: 34 }, { x: -8, z: 52 }, { x: -2, z: 58 } ],
  [ { x: -16, z: 0 }, { x: -31, z: -3 } ], [ { x: 16, z: 0 }, { x: 31, z: -3 } ],
];

// Separator ridges (between petals) from the clubhouse outward. Gaps leave walkable passes.
const SEPARATORS = [
  { a: { x: 0, z: -15 }, b: { x: 0, z: -80 }, gaps: [0.38, 0.72] },
  { a: { x: -17, z: 9 }, b: { x: -110, z: 54 }, gaps: [0.3, 0.68] },
  { a: { x: 17, z: 9 }, b: { x: 110, z: 54 }, gaps: [0.3, 0.68] },
];

// ---------------------------------------------------------------- geometry helpers
export function distToSeg(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz || 1e-9;
  let t = ((px - ax) * dx + (pz - az) * dz) / l2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = ax + t * dx, cz = az + t * dz;
  return Math.hypot(px - cx, pz - cz);
}
export function distToPolyline(px, pz, pts) {
  let d = Infinity;
  for (let i = 0; i < pts.length - 1; i++) d = Math.min(d, distToSeg(px, pz, pts[i].x, pts[i].z, pts[i + 1].x, pts[i + 1].z));
  return d;
}
function inBox(x, z, b, pad = 0) { return x > b.minX - pad && x < b.maxX + pad && z > b.minZ - pad && z < b.maxZ + pad; }
function ellipseVal(x, z, e, pad = 0) { const dx = (x - e.x) / (e.rx + pad), dz = (z - e.z) / (e.rz + pad); return dx * dx + dz * dz; }
function teeBox(h) {
  const nx = h.fairway[1].x - h.tee.x, nz = h.fairway[1].z - h.tee.z, l = Math.hypot(nx, nz);
  return { x: h.tee.x, z: h.tee.z, ux: nx / l, uz: nz / l, halfL: 4, halfW: 3 };
}
export const TEE_BOXES = HOLES.map(teeBox);
function inTee(x, z, t) {
  const dx = x - t.x, dz = z - t.z;
  const along = dx * t.ux + dz * t.uz, across = -dx * t.uz + dz * t.ux;
  return Math.abs(along) <= t.halfL && Math.abs(across) <= t.halfW;
}
function onBridge(x, z) { return Math.abs(x - BRIDGE.x) <= BRIDGE.halfW && Math.abs(z - BRIDGE.z) <= BRIDGE.halfL; }

export function inWater(x, z, pad = 0) {
  if (onBridge(x, z)) return false;
  for (const p of PONDS) if (ellipseVal(x, z, p, pad) <= 1) return true;
  return distToPolyline(x, z, CREEK.pts) <= CREEK.w / 2 + pad;
}

/** Surface type at a point: 'oob' | 'water' | 'bunker' | 'green' | 'tee' | 'fairway' | 'path' | 'rough' */
export function surfaceAt(x, z) {
  if (x < BOUNDS.minX || x > BOUNDS.maxX || z < BOUNDS.minZ || z > BOUNDS.maxZ) return 'oob';
  if (inWater(x, z)) return 'water';
  for (const b of BUNKERS) if (Math.hypot(x - b.x, z - b.z) <= b.r) return 'bunker';
  for (const h of HOLES) if (Math.hypot(x - h.green.x, z - h.green.z) <= h.green.r) return 'green';
  for (const t of TEE_BOXES) if (inTee(x, z, t)) return 'tee';
  for (const h of HOLES) if (distToPolyline(x, z, h.fairway) <= FAIRWAY_WIDTH / 2) return 'fairway';
  if (inBox(x, z, PATIO)) return 'path';
  return 'rough';
}

/** Movement speed multiplier for walkers on a surface (carts handled separately). */
export function speedFactor(surface) {
  return surface === 'water' ? 0.48 : surface === 'bunker' ? 0.75 : 1;
}

/** Green (hole) the point is on, or null. */
export function greenAt(x, z) {
  for (const h of HOLES) if (Math.hypot(x - h.green.x, z - h.green.z) <= h.green.r) return h;
  return null;
}
export function nearestHole(x, z) {
  let best = null, bd = Infinity;
  for (const h of HOLES) { const d = Math.hypot(x - h.green.x, z - h.green.z); if (d < bd) { bd = d; best = h; } }
  return { hole: best, dist: bd };
}

// ---------------------------------------------------------------- generated props (deterministic)
// tree: { x, z, kind: 'round'|'pine'|'tall', s (scale), rot, col: true if it has a collider, inside: bool }
// bush: { x, z, s, rot }   hedge: { ax, az, bx, bz, h }  (thickness = HEDGE_THICK)
export const HEDGE_THICK = 1.1;
export const TREES = [];
export const BUSHES = [];
export const HEDGES = [];
export const PROPS = []; // { type: 'bench'|'washer'|'flagpole'|'sign', x, z, yaw }

function clearOfPlay(x, z, pad) {
  if (surfaceAt(x, z) === 'oob') return true; // outside: scenery only
  if (inWater(x, z, 2)) return false;
  if (inBox(x, z, PATIO, 3)) return false;
  for (const h of HOLES) {
    if (Math.hypot(x - h.green.x, z - h.green.z) < h.green.r + 5 + pad) return false;
    if (distToPolyline(x, z, h.fairway) < FAIRWAY_WIDTH / 2 + 2 + pad) return false;
    if (Math.hypot(x - h.tee.x, z - h.tee.z) < 7 + pad) return false;
  }
  for (const b of BUNKERS) if (Math.hypot(x - b.x, z - b.z) < b.r + 2.5) return false;
  for (const s of BALL_SITES) if (Math.hypot(x - s.x, z - s.z) < 5) return false;
  for (const c of CARTS) if (Math.hypot(x - c.x, z - c.z) < 4) return false;
  for (const p of PATHS) if (distToPolyline(x, z, p) < 2.2) return false;
  if (Math.abs(x - BRIDGE.x) < 5 && Math.abs(z - BRIDGE.z) < 7) return false;
  return true;
}
function farFromTrees(x, z, d) {
  for (const t of TREES) if (Math.hypot(x - t.x, z - t.z) < d) return false;
  return true;
}
function addTree(rng, x, z, kindBias) {
  const r = rng();
  const kind = kindBias || (r < 0.55 ? 'round' : r < 0.85 ? 'pine' : 'tall');
  const inside = surfaceAt(x, z) !== 'oob';
  TREES.push({ x, z, kind, s: 0.85 + rng() * 0.45, rot: rng() * Math.PI * 2, col: inside, inside });
}

(function generate() {
  const rng = mulberry32(20261128);
  // 1) separator ridges: trees + hedges along each line, leaving gaps
  for (const s of SEPARATORS) {
    const L = Math.hypot(s.b.x - s.a.x, s.b.z - s.a.z);
    const ux = (s.b.x - s.a.x) / L, uz = (s.b.z - s.a.z) / L;
    const steps = Math.floor(L / 4.2);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      if (s.gaps.some((g) => Math.abs(t - g) < 5 / L)) continue;
      const off = (rng() - 0.5) * 7;
      const x = s.a.x + ux * L * t - uz * off, z = s.a.z + uz * L * t + ux * off;
      if (clearOfPlay(x, z, -1) && farFromTrees(x, z, 3)) addTree(rng, x, z, rng() < 0.6 ? 'round' : 'pine');
      if (rng() < 0.5) {
        const o2 = (rng() - 0.5) * 9, bx = s.a.x + ux * L * t - uz * o2, bz = s.a.z + uz * L * t + ux * o2;
        if (clearOfPlay(bx, bz, -2)) BUSHES.push({ x: bx, z: bz, s: 0.8 + rng() * 0.6, rot: rng() * 6.28 });
      }
    }
    // hedge segments along the ridge, between the gaps
    const segs = [[0.08, s.gaps[0] - 0.08], [s.gaps[0] + 0.08, s.gaps[1] - 0.08], [s.gaps[1] + 0.08, 0.95]];
    for (const [t0, t1] of segs) {
      if (t1 - t0 < 0.05) continue;
      const side = rng() < 0.5 ? 1 : -1, off = side * 4.5;
      const ax = s.a.x + ux * L * t0 - uz * off, az = s.a.z + uz * L * t0 + ux * off;
      const bx = s.a.x + ux * L * t1 - uz * off, bz = s.a.z + uz * L * t1 + ux * off;
      const len = Math.hypot(bx - ax, bz - az);
      // chop into ≤14 m pieces so they look hand-planted and leave little squeeze gaps
      const n = Math.max(1, Math.ceil(len / 14));
      for (let k = 0; k < n; k++) {
        const k0 = k / n + 0.03, k1 = (k + 1) / n - 0.03;
        const hx0 = ax + (bx - ax) * k0, hz0 = az + (bz - az) * k0, hx1 = ax + (bx - ax) * k1, hz1 = az + (bz - az) * k1;
        if (clearOfPlay((hx0 + hx1) / 2, (hz0 + hz1) / 2, -2)) HEDGES.push({ ax: hx0, az: hz0, bx: hx1, bz: hz1, h: 1.6 });
      }
    }
  }
  // 2) cover groves next to each ball site (6–12 m away), plus a bush clump
  for (const site of BALL_SITES) {
    const base = rng() * Math.PI * 2;
    for (let i = 0; i < 5; i++) {
      const a = base + (rng() - 0.5) * 1.6, d = 7 + rng() * 6;
      const x = site.x + Math.cos(a) * d, z = site.z + Math.sin(a) * d;
      if (clearOfPlay(x, z, -1.5) && farFromTrees(x, z, 3.2)) addTree(rng, x, z, rng() < 0.7 ? 'round' : 'pine');
    }
    for (let i = 0; i < 3; i++) {
      const a = base + Math.PI + (rng() - 0.5) * 2, d = 5.5 + rng() * 4;
      const x = site.x + Math.cos(a) * d, z = site.z + Math.sin(a) * d;
      if (clearOfPlay(x, z, -2)) BUSHES.push({ x, z, s: 0.9 + rng() * 0.5, rot: rng() * 6.28 });
    }
  }
  // 3) hedge cover near each green approach (short arcs 14–20 m from the green, off the fairway)
  for (const h of HOLES) {
    const last = h.fairway[h.fairway.length - 2];
    const ang = Math.atan2(last.z - h.green.z, last.x - h.green.x);
    for (const side of [-1, 1]) {
      const a = ang + side * 0.95, d = h.green.r + 9;
      const cx = h.green.x + Math.cos(a) * d, cz = h.green.z + Math.sin(a) * d;
      const tx = -Math.sin(a) * 4, tz = Math.cos(a) * 4;
      if (clearOfPlay(cx, cz, -3)) HEDGES.push({ ax: cx - tx, az: cz - tz, bx: cx + tx, bz: cz + tz, h: 1.5 });
    }
  }
  // 4) scattered groves in the open rough
  for (let g = 0; g < 16; g++) {
    let cx = 0, cz = 0, ok = false;
    for (let tries = 0; tries < 40 && !ok; tries++) {
      cx = BOUNDS.minX + 8 + rng() * (BOUNDS.maxX - BOUNDS.minX - 16);
      cz = BOUNDS.minZ + 8 + rng() * (BOUNDS.maxZ - BOUNDS.minZ - 16);
      ok = clearOfPlay(cx, cz, 2) && farFromTrees(cx, cz, 9);
    }
    if (!ok) continue;
    const n = 3 + Math.floor(rng() * 5);
    for (let i = 0; i < n; i++) {
      const x = cx + (rng() - 0.5) * 14, z = cz + (rng() - 0.5) * 14;
      if (clearOfPlay(x, z, 0) && farFromTrees(x, z, 3.4)) addTree(rng, x, z);
    }
    if (rng() < 0.7) BUSHES.push({ x: cx + (rng() - 0.5) * 6, z: cz + (rng() - 0.5) * 6, s: 1 + rng() * 0.4, rot: rng() * 6.28 });
  }
  // 5) perimeter tree line just inside the fence + dense scenery outside (no colliders outside)
  const ring = (inset, spacing, jitter) => {
    const pts = [];
    const { minX, maxX, minZ, maxZ } = BOUNDS;
    for (let x = minX; x <= maxX; x += spacing) { pts.push([x, minZ + inset]); pts.push([x, maxZ - inset]); }
    for (let z = minZ; z <= maxZ; z += spacing) { pts.push([minX + inset, z]); pts.push([maxX - inset, z]); }
    for (const [x, z] of pts) {
      const jx = x + (rng() - 0.5) * jitter, jz = z + (rng() - 0.5) * jitter;
      if (clearOfPlay(jx, jz, 0) && farFromTrees(jx, jz, 3.6)) addTree(rng, jx, jz);
    }
  };
  ring(3.5, 7, 4);
  ring(-8, 6, 6);
  ring(-18, 7, 8);
  ring(-30, 9, 10);
  // 6) small props
  for (const t of TEE_BOXES) {
    PROPS.push({ type: 'washer', x: t.x - t.uz * 4.6, z: t.z + t.ux * 4.6, yaw: Math.atan2(t.ux, t.uz) });
    PROPS.push({ type: 'bench', x: t.x + t.uz * 5.2 - t.ux * 2, z: t.z - t.ux * 5.2 - t.uz * 2, yaw: Math.atan2(t.ux, t.uz) + Math.PI / 2 });
  }
  PROPS.push({ type: 'flagpole', x: -3.2, z: 11.2, yaw: 0 });
  PROPS.push({ type: 'bench', x: -6, z: 10.5, yaw: Math.PI });
  PROPS.push({ type: 'bench', x: 6, z: 10.5, yaw: Math.PI });
})();

// ---------------------------------------------------------------- colliders
// circles: { x, z, r, sight: bool (blocks line of sight), cart: bool (blocks carts) }
// boxes:   { minX, maxX, minZ, maxZ, sight }   segs (hedges): { ax, az, bx, bz, r, h }
export const COLLIDERS = { circles: [], boxes: [], segs: [] };
(function buildColliders() {
  for (const t of TREES) {
    if (!t.col) continue;
    COLLIDERS.circles.push({ x: t.x, z: t.z, r: 0.45 * t.s, sight: false });
    // dense foliage blocks sight for round/pine trees (they reach low); tall trees don't.
    if (t.kind !== 'tall') COLLIDERS.circles.push({ x: t.x, z: t.z, r: (t.kind === 'round' ? 1.5 : 1.1) * t.s, sight: true, sightOnly: true });
  }
  for (const b of BUSHES) {
    if (surfaceAt(b.x, b.z) === 'oob') continue;
    COLLIDERS.circles.push({ x: b.x, z: b.z, r: 0.85 * b.s, sight: true });
  }
  for (const p of PROPS) {
    const r = p.type === 'bench' ? 0.9 : p.type === 'flagpole' ? 0.2 : 0.3;
    COLLIDERS.circles.push({ x: p.x, z: p.z, r, sight: false });
  }
  for (const h of HOLES) COLLIDERS.circles.push({ x: h.cup.x, z: h.cup.z, r: 0.06, sight: false, pin: true });
  COLLIDERS.boxes.push({ ...CLUBHOUSE, sight: true });
  for (const hd of HEDGES) COLLIDERS.segs.push({ ax: hd.ax, az: hd.az, bx: hd.bx, bz: hd.bz, r: HEDGE_THICK / 2, h: hd.h, sight: true });
})();

// uniform grid over circles/segs for fast queries
const CELL = 8;
const GRID = new Map();
const gkey = (i, j) => i * 1000 + j;
(function buildGrid() {
  const add = (minX, maxX, minZ, maxZ, item) => {
    for (let i = Math.floor(minX / CELL); i <= Math.floor(maxX / CELL); i++)
      for (let j = Math.floor(minZ / CELL); j <= Math.floor(maxZ / CELL); j++) {
        const k = gkey(i, j); let cell = GRID.get(k); if (!cell) GRID.set(k, (cell = { circles: [], segs: [] }));
        cell[item.kind].push(item.ref);
      }
  };
  for (const c of COLLIDERS.circles) add(c.x - c.r, c.x + c.r, c.z - c.r, c.z + c.r, { kind: 'circles', ref: c });
  for (const s of COLLIDERS.segs) add(Math.min(s.ax, s.bx) - s.r, Math.max(s.ax, s.bx) + s.r, Math.min(s.az, s.bz) - s.r, Math.max(s.az, s.bz) + s.r, { kind: 'segs', ref: s });
})();
function nearby(x, z, r) {
  const out = { circles: new Set(), segs: new Set() };
  for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++)
    for (let j = Math.floor((z - r) / CELL); j <= Math.floor((z + r) / CELL); j++) {
      const cell = GRID.get(gkey(i, j)); if (!cell) continue;
      for (const c of cell.circles) out.circles.add(c);
      for (const s of cell.segs) out.segs.add(s);
    }
  return out;
}

/**
 * Push a moving circle out of solid things. Mutates and returns pos {x, z}.
 * opts: { r = 0.35, cart = false (carts are also blocked by water), airborne = false (ignore hedges/bushes when y > 1.7),
 *         y = 0, ignoreCarts = [] }
 * Parked/driven carts are dynamic; pass them via opts.carts = [{x,z,yaw}] (approximated as a 1.3 m circle pair).
 */
export function collide(pos, opts = {}) {
  const r = opts.r ?? 0.35;
  const y = opts.y ?? 0;
  const near = nearby(pos.x, pos.z, r + 2);
  for (const c of near.circles) {
    if (c.sightOnly || c.pin) continue;
    if (y > 1.4 && c.r > 0.5) continue; // jumping over bushes
    const dx = pos.x - c.x, dz = pos.z - c.z, d = Math.hypot(dx, dz), m = c.r + r;
    if (d < m && d > 1e-6) { pos.x = c.x + (dx / d) * m; pos.z = c.z + (dz / d) * m; }
  }
  for (const s of near.segs) {
    if (y > s.h + 0.1) continue;
    const dx = s.bx - s.ax, dz = s.bz - s.az, l2 = dx * dx + dz * dz;
    let t = ((pos.x - s.ax) * dx + (pos.z - s.az) * dz) / l2; t = Math.max(0, Math.min(1, t));
    const cx = s.ax + dx * t, cz = s.az + dz * t;
    const ex = pos.x - cx, ez = pos.z - cz, d = Math.hypot(ex, ez), m = s.r + r;
    if (d < m) {
      if (d > 1e-6) { pos.x = cx + (ex / d) * m; pos.z = cz + (ez / d) * m; }
      else { pos.x = cx - (dz / Math.sqrt(l2)) * m; pos.z = cz + (dx / Math.sqrt(l2)) * m; }
    }
  }
  for (const b of COLLIDERS.boxes) {
    if (y > b.height) continue;
    if (pos.x > b.minX - r && pos.x < b.maxX + r && pos.z > b.minZ - r && pos.z < b.maxZ + r) {
      const pl = pos.x - (b.minX - r), pr = b.maxX + r - pos.x, pt = pos.z - (b.minZ - r), pb = b.maxZ + r - pos.z;
      const m = Math.min(pl, pr, pt, pb);
      if (m === pl) pos.x = b.minX - r; else if (m === pr) pos.x = b.maxX + r; else if (m === pt) pos.z = b.minZ - r; else pos.z = b.maxZ + r;
    }
  }
  if (opts.carts) {
    for (const c of opts.carts) {
      if (opts.ignoreCarts && opts.ignoreCarts.includes(c)) continue;
      if (y > 1.6) continue;
      const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw);
      for (const k of [-0.65, 0.65]) {
        const cx = c.x + fx * k, cz = c.z + fz * k;
        const dx = pos.x - cx, dz = pos.z - cz, d = Math.hypot(dx, dz), m = 0.75 + r;
        if (d < m && d > 1e-6) { pos.x = cx + (dx / d) * m; pos.z = cz + (dz / d) * m; }
      }
    }
  }
  if (opts.cart) {
    // carts can't drive into water: push back toward shore by sampling outward
    if (inWater(pos.x, pos.z, r)) {
      let best = null;
      for (let k = 0; k < 16 && !best; k++) {
        for (let a = 0; a < 16; a++) {
          const ang = (a / 16) * Math.PI * 2, d = 0.5 + k * 0.5;
          const x = pos.x + Math.cos(ang) * d, z = pos.z + Math.sin(ang) * d;
          if (!inWater(x, z, r)) { best = { x, z }; break; }
        }
      }
      if (best) { pos.x = best.x; pos.z = best.z; }
    }
  }
  // invisible perimeter wall
  pos.x = Math.max(BOUNDS.minX + 1 + r, Math.min(BOUNDS.maxX - 1 - r, pos.x));
  pos.z = Math.max(BOUNDS.minZ + 1 + r, Math.min(BOUNDS.maxZ - 1 - r, pos.z));
  return pos;
}

function segCircle(ax, az, bx, bz, cx, cz, r) { return distToSeg(cx, cz, ax, az, bx, bz) < r; }
function segSeg(a, b, c, d) {
  const o = (p, q, r) => Math.sign((q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x));
  return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b);
}
function segBox(ax, az, bx, bz, b) {
  // Liang–Barsky clip
  let t0 = 0, t1 = 1; const dx = bx - ax, dz = bz - az;
  const p = [-dx, dx, -dz, dz], q = [ax - b.minX, b.maxX - ax, az - b.minZ, b.maxZ - az];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) { if (q[i] < 0) return false; }
    else { const t = q[i] / p[i]; if (p[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; } }
  }
  return true;
}

/**
 * True if an eye at (ax,az) can see a target at (bx,bz). Blocked by foliage, bushes, hedges, the clubhouse.
 * Endpoints within 1 m of a blocker are not considered blocked by it (you can see someone standing at a bush).
 */
export function lineOfSight(ax, az, bx, bz) {
  const near = { circles: new Set(), segs: new Set() };
  const L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(L / (CELL * 0.75)));
  for (let k = 0; k <= n; k++) {
    const q = nearby(ax + (bx - ax) * (k / n), az + (bz - az) * (k / n), CELL * 0.6);
    q.circles.forEach((c) => near.circles.add(c)); q.segs.forEach((s) => near.segs.add(s));
  }
  for (const c of near.circles) {
    if (!c.sight) continue;
    if (Math.hypot(bx - c.x, bz - c.z) < c.r + 0.3 || Math.hypot(ax - c.x, az - c.z) < c.r + 0.3) continue;
    if (segCircle(ax, az, bx, bz, c.x, c.z, c.r)) return false;
  }
  const A = { x: ax, z: az }, B = { x: bx, z: bz };
  for (const s of near.segs) if (segSeg(A, B, { x: s.ax, z: s.az }, { x: s.bx, z: s.bz })) return false;
  for (const b of COLLIDERS.boxes) if (b.sight && segBox(ax, az, bx, bz, b)) return false;
  return true;
}

/** Is a point a legal place to stand (inside bounds, not inside a solid)? Water counts as walkable (wading). */
export function isWalkable(x, z, r = 0.4) {
  if (x < BOUNDS.minX + 2 || x > BOUNDS.maxX - 2 || z < BOUNDS.minZ + 2 || z > BOUNDS.maxZ - 2) return false;
  const p = { x, z }; collide(p, { r });
  return Math.hypot(p.x - x, p.z - z) < 1e-3;
}

/** Random walkable dry point; filter(x,z) optional. */
export function randomPoint(rng, filter, near, radius) {
  for (let i = 0; i < 200; i++) {
    let x, z;
    if (near) { const a = rng() * Math.PI * 2, d = Math.sqrt(rng()) * radius; x = near.x + Math.cos(a) * d; z = near.z + Math.sin(a) * d; }
    else { x = BOUNDS.minX + 4 + rng() * (BOUNDS.maxX - BOUNDS.minX - 8); z = BOUNDS.minZ + 4 + rng() * (BOUNDS.maxZ - BOUNDS.minZ - 8); }
    if (!isWalkable(x, z) || inWater(x, z)) continue;
    if (filter && !filter(x, z)) continue;
    return { x, z };
  }
  return near ? { x: near.x, z: near.z } : { x: 0, z: 20 };
}

/** Ball spots inside a site: up to 3 fixed spots within 2.5 m of the site center (dry, walkable). */
export const SITE_SPOTS = BALL_SITES.map((s) => {
  const rng = mulberry32(1000 + s.id);
  const spots = [];
  for (let i = 0; i < 40 && spots.length < 3; i++) {
    const a = rng() * Math.PI * 2, d = 0.6 + rng() * 2.2;
    const x = s.x + Math.cos(a) * d, z = s.z + Math.sin(a) * d;
    if (isWalkable(x, z, 0.3) && !inWater(x, z) && spots.every((p) => Math.hypot(p.x - x, p.z - z) > 1.4)) spots.push({ x, z });
  }
  return spots;
});


// ---------------------------------------------------------------- terrain (visual + physics height)
// Gentle rolling mounds in the rough; greens, fairways, tees, bunkers, water, paths, patio, ball sites,
// hedges and the fence line stay perfectly flat (height 0) so scoring and walking rules don't change.
// Big hills rise outside the fence. Precomputed on a 1 m grid; heightAt() is a cheap bilinear lookup.
export const TERRAIN = { minX: -150, maxX: 150, minZ: -115, maxZ: 115, step: 1 };
const TW = Math.round((TERRAIN.maxX - TERRAIN.minX) / TERRAIN.step) + 1;
const TD = Math.round((TERRAIN.maxZ - TERRAIN.minZ) / TERRAIN.step) + 1;
const HEIGHTS = new Float32Array(TW * TD);
function hash2(i, j) { let h = (i * 374761393 + j * 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
function vnoise(x, z) {
  const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash2(i, j), b = hash2(i + 1, j), c = hash2(i, j + 1), d = hash2(i + 1, j + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v; // 0..1
}
function featureDist(x, z) {
  let d = Infinity;
  for (const h of HOLES) {
    d = Math.min(d, distToPolyline(x, z, h.fairway) - FAIRWAY_WIDTH / 2 - 1.5);
    d = Math.min(d, Math.hypot(x - h.green.x, z - h.green.z) - h.green.r - 2.5);
    d = Math.min(d, Math.hypot(x - h.tee.x, z - h.tee.z) - 5);
  }
  for (const b of BUNKERS) d = Math.min(d, Math.hypot(x - b.x, z - b.z) - b.r - 1);
  for (const p of PONDS) d = Math.min(d, (Math.sqrt(ellipseVal(x, z, p)) - 1) * Math.min(p.rx, p.rz) - 1);
  d = Math.min(d, distToPolyline(x, z, CREEK.pts) - CREEK.w / 2 - 1);
  for (const p of PATHS) d = Math.min(d, distToPolyline(x, z, p) - 1.4);
  const bx = Math.max(PATIO.minX - x, 0, x - PATIO.maxX), bz = Math.max(PATIO.minZ - z, 0, z - PATIO.maxZ);
  d = Math.min(d, Math.hypot(bx, bz) - 1);
  for (const s of BALL_SITES) d = Math.min(d, Math.hypot(x - s.x, z - s.z) - 3.5);
  for (const c of CARTS) d = Math.min(d, Math.hypot(x - c.x, z - c.z) - 2.5);
  for (const hd of HEDGES) d = Math.min(d, distToSeg(x, z, hd.ax, hd.az, hd.bx, hd.bz) - 1.2);
  d = Math.min(d, Math.abs(x - BRIDGE.x) < 6 && Math.abs(z - BRIDGE.z) < 9 ? 0 : Infinity);
  // fence line (inside and just outside)
  const edge = Math.min(x - BOUNDS.minX, BOUNDS.maxX - x, z - BOUNDS.minZ, BOUNDS.maxZ - z);
  d = Math.min(d, Math.abs(edge) - 2);
  return d;
}
const smoothstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
(function buildTerrain() {
  for (let j = 0; j < TD; j++) {
    for (let i = 0; i < TW; i++) {
      const x = TERRAIN.minX + i * TERRAIN.step, z = TERRAIN.minZ + j * TERRAIN.step;
      const n1 = vnoise(x / 34 + 11.3, z / 34 - 4.1), n2 = vnoise(x / 13 - 2.7, z / 13 + 8.9);
      let h = Math.max(0, n1 - 0.38) * 3.1 + (n2 - 0.5) * 0.35;
      const inside = x > BOUNDS.minX && x < BOUNDS.maxX && z > BOUNDS.minZ && z < BOUNDS.maxZ;
      const mask = smoothstep(0.5, 11, featureDist(x, z));
      h *= mask;
      if (!inside) {
        const out = Math.max(BOUNDS.minX - x, x - BOUNDS.maxX, BOUNDS.minZ - z, z - BOUNDS.maxZ, 0);
        h += smoothstep(2, 34, out) * (5 + n1 * 6);
      }
      HEIGHTS[j * TW + i] = Math.max(-0.2, h);
    }
  }
})();
/** Ground height (m) at a world point. Flat (0) on every playable feature. */
export function heightAt(x, z) {
  const gx = (x - TERRAIN.minX) / TERRAIN.step, gz = (z - TERRAIN.minZ) / TERRAIN.step;
  if (gx < 0 || gz < 0 || gx >= TW - 1 || gz >= TD - 1) return 6; // far outside the painted world
  const i = Math.floor(gx), j = Math.floor(gz), fx = gx - i, fz = gz - j;
  const a = HEIGHTS[j * TW + i], b = HEIGHTS[j * TW + i + 1], c = HEIGHTS[(j + 1) * TW + i], d = HEIGHTS[(j + 1) * TW + i + 1];
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}
/** Terrain blocks sight between two eye points (heights above their own ground) — samples every 2 m. */
export function terrainBlocks(ax, az, aEye, bx, bz, bEye) {
  const ya = heightAt(ax, az) + aEye, yb = heightAt(bx, bz) + bEye;
  const L = Math.hypot(bx - ax, bz - az), n = Math.max(2, Math.ceil(L / 2));
  for (let k = 1; k < n; k++) {
    const t = k / n;
    if (heightAt(ax + (bx - ax) * t, az + (bz - az) * t) > ya + (yb - ya) * t) return true;
  }
  return false;
}

export const COURSE = {
  BOUNDS, FAIRWAY_WIDTH, CLUBHOUSE, PATIO, HOLES, BUNKERS, PONDS, CREEK, BRIDGE, BALL_SITES, SITE_SPOTS,
  CARTS, MARSHAL_START, PATHS, TREES, BUSHES, HEDGES, HEDGE_THICK, PROPS, TEE_BOXES, COLLIDERS,
  surfaceAt, speedFactor, greenAt, nearestHole, inWater, collide, lineOfSight, isWalkable, randomPoint,
  distToSeg, distToPolyline, mulberry32, heightAt, terrainBlocks, TERRAIN,
};
export default COURSE;
