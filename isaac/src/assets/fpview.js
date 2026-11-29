// MEDHAJ — first-person Marshal view (POV arms + ball launcher), rendered as an overlay with its own camera
// so it never clips into walls/trees and keeps a fixed FOV while the world camera zooms. Built by Claude.
//
// Usage (game.js) — unchanged from the first version:
//   const fp = createFirstPersonView({ variant: 'isaac' | 'coltin', environment? });
//   each frame (Marshal mode, after the world render):
//       fp.update(dt, { speed, sprinting, zoom, driving, steer, stunned, shotsLeft, lookDX?, lookDY? });
//       post.renderOverlay(fp.scene, fp.camera)   // or fp.render(renderer)
//   events: fp.fire()  fp.horn()  fp.flag()  fp.reload()        on resize: fp.setAspect(w / h)
//   fp.setSunDirection(vec3 in camera space) to match the world light (optional).
//
// LOOK (second pass, 2026-11-29): chunky, faceted, flat-shaded low-poly like the world props. The Marshal wears an
// orange hi-vis jacket (reflective tape on the sleeve), black work gloves, a little skin at the wrist (ISAAC / COLTIN
// tone) and a wristwatch on the left arm. The launcher is held diagonally in the lower right.
//
// HOW THE ARMS WORK: each glove is modelled on the thing it holds (pistol grip, fore-grip, horn can, steering wheel).
// The two forearms are separate meshes that are re-aimed every frame from the glove's wrist to an "elbow" pinned just
// outside a bottom corner of the screen. So in every state and at every aspect ratio the sleeves enter from the
// bottom-left / bottom-right corners and stay attached to the hands — nothing outside needs to move or scale the rig.
// (camera.children[0] is an empty compatibility group; the content lives in camera.children[1].)
import * as THREE from 'three';
import { M, S, sweep, rbox, mergeS, grad, sstep, sculptMaterial, createBallMesh, MARSHAL_VARIANTS, DEFAULT_MARSHAL, assetQuality } from './models.js';

const V3 = THREE.Vector3;
const at = (x, y, z, rx = 0, ry = 0, rz = 0) => M(x, y, z, rx, ry, rz);
const mul = (...ms) => ms.reduce((a, b) => a.clone().multiply(b));
const rad = (d) => (d * Math.PI) / 180;
const MIRROR = new THREE.Matrix4().makeScale(-1, 1, 1);
const lit = (a, b) => grad(a, b, (x, y, z, nx, ny) => 0.2 + 0.8 * sstep(-0.7, 0.85, ny));     // darker underneath

/** Right-handed basis matrix from three roughly-orthogonal axes (x is flipped if needed) at position p. */
function basis(x, y, z, p) {
  const X = x.clone().normalize(), Y = y.clone().normalize(), Z = z.clone().normalize();
  if (new V3().crossVectors(X, Y).dot(Z) < 0) X.negate();
  return new THREE.Matrix4().makeBasis(X, Y, Z).setPosition(p);
}
/** Flip triangle winding (needed after baking a mirrored matrix into a geometry). */
function flip(g) { const i = g.index.array; for (let k = 0; k < i.length; k += 3) { const t = i[k + 1]; i[k + 1] = i[k + 2]; i[k + 2] = t; } return g; }
/**
 * Faceted tube along +Z through rings [z, rx, ry = rx, cx = 0, cy = 0] (z ascending). n sides, with a flat facet on
 * top (+Y). Indexed and unwelded between calls, so every call can carry its own flat colour block.
 */
function loft(rings, n = 8, { cap0 = false, cap1 = false, phase = Math.PI / n } = {}) {
  const pos = [], idx = [];
  for (const [z, rx, ry = rx, cx = 0, cy = 0] of rings) for (let j = 0; j < n; j++) { const a = phase + (j / n) * Math.PI * 2; pos.push(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry, z); }
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < n; j++) {
    const j2 = (j + 1) % n, A = i * n + j, B = i * n + j2, C = (i + 1) * n + j, D = (i + 1) * n + j2;
    idx.push(A, B, D, A, D, C);
  }
  const fan = (ring, z, front) => {
    const c = pos.length / 3, r = rings[ring]; pos.push(r[3] || 0, r[4] || 0, z);
    for (let j = 0; j < n; j++) { const a = ring * n + j, b = ring * n + ((j + 1) % n); front ? idx.push(c, a, b) : idx.push(c, b, a); }
  };
  if (cap0) fan(0, rings[0][0], false);
  if (cap1) fan(rings.length - 1, rings[rings.length - 1][0], true);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const chamfer = (w, h, d, r = 0.006) => rbox(w, h, d, r, 1);
const ico = (r, d = 1) => new THREE.IcosahedronGeometry(r, d);

// ---------------------------------------------------------------- the launcher (gun space: +X right, +Y up, −Z forward)
const AXIS_Y = 0.052;                                   // barrel axis above the grip origin
const GRIP = at(0, -0.064, 0.036, -0.26, 0, 0);         // pistol grip (raked back)
const FORE = at(0, -0.064, -0.2, 0.1, 0, 0);            // vertical fore-grip (canted forward)
const HOP_Y = AXIS_Y + 0.047;                           // hopper floor
const MUZZLE_Z = -0.35;
function launcherParts() {
  const P = [];
  const green = lit('#1D3F27', '#3C7A4B'), orange = lit('#D2590A', '#FF9632'), dark = lit('#121315', '#30333A');
  const steel = lit('#77828A', '#DCE3E8'), gold = lit('#A8780A', '#FFD257');
  const AX = at(0, AXIS_Y, 0);
  const tube = (rings, col, o = {}) => P.push(S(loft(rings, 8, o), col, { m: o.m || AX, rough: o.rough ?? 0.62, metal: o.metal ?? 0.04 }));
  // octagonal barrel, steel breech with a pressure gauge, flared orange muzzle with a dark bore
  tube([[-0.288, 0.042], [0.104, 0.042]], green, { rough: 0.5, metal: 0.1 });
  tube([[0.104, 0.042], [0.11, 0.046], [0.126, 0.046], [0.142, 0.033]], steel, { cap1: true, rough: 0.35, metal: 0.35 });
  tube([[MUZZLE_Z, 0.05], [MUZZLE_Z + 0.008, 0.058], [-0.31, 0.056], [-0.288, 0.042]], orange, { rough: 0.5 });
  tube([[MUZZLE_Z - 0.001, 0.04], [MUZZLE_Z, 0.05]], orange, { rough: 0.5 });
  tube([[MUZZLE_Z - 0.0005, 0.04], [MUZZLE_Z, 0.0401]], '#0A0C0B', { cap0: true, rough: 1 });
  for (const z0 of [-0.205, -0.03]) tube([[z0 - 0.024, 0.042], [z0 - 0.019, 0.047], [z0 + 0.019, 0.047], [z0 + 0.024, 0.042]], orange, { rough: 0.5 });
  P.push(S(chamfer(0.01, 0.02, 0.022, 0.003), orange, { m: at(0, AXIS_Y + 0.06, -0.326), rough: 0.5 }));                 // front sight
  {
    const gm = mul(at(0, AXIS_Y + 0.004, 0.139), M(0, 0, 0, -0.42, 0, 0));
    tube([[0, 0.027], [0.012, 0.025]], gold, { m: gm, cap1: true, rough: 0.3, metal: 0.4 });
    tube([[0.012, 0.019], [0.0135, 0.019]], '#FBF6E6', { m: gm, cap1: true, rough: 0.6 });
    P.push(S(box(0.004, 0.017, 0.002), '#D2312D', { m: mul(gm, at(0.004, 0.006, 0.0148, 0, 0, -0.6)), rough: 0.5 }));
  }
  // receiver, pistol grip, trigger guard and red trigger
  P.push(S(chamfer(0.048, 0.052, 0.2, 0.009), dark, { m: at(0, 0.0, -0.03), rough: 0.78 }));
  P.push(S(chamfer(0.036, 0.126, 0.048, 0.009), dark, { m: GRIP, rough: 0.95 }));
  P.push(S(chamfer(0.041, 0.015, 0.054, 0.005), '#0C0D0E', { m: mul(GRIP, at(0, -0.066, 0)), rough: 0.7 }));
  P.push(S(box(0.011, 0.008, 0.066), dark, { m: at(0, -0.058, -0.03), rough: 0.6 }));
  P.push(S(box(0.011, 0.042, 0.008), dark, { m: at(0, -0.04, -0.064, -0.2, 0, 0), rough: 0.6 }));
  P.push(S(box(0.008, 0.028, 0.01), '#D2312D', { m: at(0, -0.036, -0.022, -0.3, 0, 0), rough: 0.45 }));
  // under-barrel rail + fore-grip
  P.push(S(chamfer(0.03, 0.017, 0.16, 0.004), dark, { m: at(0, 0.004, -0.195), rough: 0.7 }));
  P.push(S(chamfer(0.035, 0.116, 0.04, 0.009), lit('#17301F', '#2F5C3B'), { m: FORE, rough: 0.95 }));
  P.push(S(chamfer(0.04, 0.014, 0.045, 0.005), '#0C0D0E', { m: mul(FORE, at(0, -0.06, 0)), rough: 0.7 }));
  // brass air bottle slung under the breech on the left (the side the Marshal sees)
  {
    const bm = mul(at(-0.041, 0.006, 0.02), M(0, 0, 0, 0, 0, 0));
    P.push(S(loft([[-0.075, 0.012], [-0.062, 0.021], [0.04, 0.021], [0.052, 0.014]], 6, { cap0: true, cap1: true }), gold, { m: bm, rough: 0.35, metal: 0.45 }));
    P.push(S(loft([[-0.092, 0.008], [-0.075, 0.009]], 6, { cap0: true }), dark, { m: bm, rough: 0.6 }));
    P.push(S(box(0.012, 0.05, 0.012), dark, { m: at(-0.03, 0.006, -0.02), rough: 0.7 }));
  }
  // wire ball hopper over the breech: plate, feed neck, four posts, two square hoops
  const y0 = HOP_Y, y1 = y0 + 0.046, hx = 0.047, z0 = -0.094, z1 = 0.024, b = 0.0078, zm = (z0 + z1) / 2, wire = { rough: 0.3, metal: 0.4 };
  P.push(S(chamfer(hx * 2 + 0.014, 0.009, z1 - z0 + 0.014, 0.003), lit('#3E464B', '#7C878E'), { m: at(0, y0, zm), rough: 0.5, metal: 0.3 }));
  P.push(S(chamfer(0.052, 0.014, 0.066, 0.004), dark, { m: at(0, y0 - 0.009, zm), rough: 0.7 }));
  for (const [x, z] of [[hx, z0], [hx, z1], [-hx, z1], [-hx, z0]]) P.push(S(box(b, y1 - y0, b), steel, { m: at(x, (y0 + y1) / 2, z), ...wire }));
  for (const y of [y0 + 0.024, y1]) {
    for (const z of [z0, z1]) P.push(S(box(hx * 2 + b, b, b), steel, { m: at(0, y, z), ...wire }));
    for (const x of [hx, -hx]) P.push(S(box(b, b, z1 - z0 + b), steel, { m: at(x, y, zm), ...wire }));
  }
  return P;
}
/** Resting spots for up to five balls in the hopper (gun space). */
const BALL_R = 0.0222;
const HOPPER = [[-0.023, HOP_Y + 0.027, 0.0], [0.023, HOP_Y + 0.027, -0.01], [-0.022, HOP_Y + 0.027, -0.046], [0.024, HOP_Y + 0.027, -0.06], [0.001, HOP_Y + 0.058, -0.03]];

// ---------------------------------------------------------------- gloves
/**
 * A chunky black work glove gripping a rod. Canonical space (right hand): the rod runs along +Y through the origin,
 * the palm is on the rod's +X side, the fingers wrap round the front (−Z) to the −X side, the thumb wraps round the
 * back (+Z). `m` places the hand (bake MIRROR into it for a left hand).
 *   a, b      rod half-extents (x, z)        wrap   how far the fingertips reach round (degrees)
 *   indexAt   optional centre-line [[x,y,z]…] for the index finger, in the TARGET space (trigger finger)
 *   thumb     optional custom centre-line (canonical)                wrist   where the forearm joins (canonical)
 * Returns { parts, wrist, back }: sculpted parts plus the wrist point and back-of-hand direction in the target space.
 */
function gloveParts(m, o = {}) {
  const { a = 0.018, b = 0.025, wrap = 200, k = 1.34, indexAt = null, thumb = null, wrist = null } = o;
  const mirrored = m.determinant() < 0, P = [], inv = m.clone().invert();
  const index = indexAt ? indexAt.map((q) => new V3(...q).applyMatrix4(inv).toArray()) : null;   // trigger finger: given in the target space
  const black = grad('#0E0F11', '#2A2C32', (x, y, z, nx, ny, nz) => 0.2 + 0.8 * sstep(-0.7, 0.8, ny * 0.85 + nz * 0.25));
  const pad = grad('#24262B', '#4A4E57', (x, y, z, nx, ny, nz) => 0.2 + 0.8 * sstep(-0.7, 0.8, ny * 0.85 + nz * 0.25));
  const put = (g, col, extra = {}) => { const out = S(g, col, { m, rough: 0.92, ...extra }); if (mirrored) flip(out); P.push(out); };
  const sp = 0.0202 * k, fr = [0.0112, 0.0118, 0.0112, 0.0099].map((r) => r * k);
  // four fingers: fat five-sided tubes with a few hard bends
  for (let i = 0; i < 4; i++) {
    const y = sp * (1.5 - i), r = fr[i], end = wrap - (i === 3 ? 20 : i === 0 ? 6 : 0);
    const pts = i === 0 && index ? index : [0, 0.2, 0.46, 0.73, 1].map((t, n) => {
      const ph = rad(8 + (end - 8) * t), ex = n === 0 ? 0.011 * k : n === 1 ? 0.004 * k : 0;
      return [(a + r + ex) * Math.cos(ph), y - t * 0.004 * k, -(b + r + ex) * Math.sin(ph)];
    });
    put(sweep(pts, [r * 1.14, r * 1.07, r, r * 0.95, r * 0.84], { sides: 6, steps: 7 }), black);
  }
  // back of the hand: a flat slab from the knuckle line to the wrist, with a grey armoured knuckle guard
  const padN = new V3(1, 0, 0.3).normalize();
  const W = wrist ? new V3(...wrist) : new V3(a + 0.014 * k, -0.012 * k, b + 0.064 * k);
  put(sweep([[a + 0.021 * k, 0, -b * 0.62], [a + 0.03 * k, -0.002, b * 0.45], W], [0.047 * k, 0.05 * k, 0.037 * k], { sides: 8, steps: 4, squash: 0.44, up: padN, roll: Math.PI / 8 }), black);
  put(chamfer(0.013 * k, 0.072 * k, 0.03 * k, 0.004), pad, { m: mul(m, at(a + 0.039 * k, 0, -b * 0.28, 0, -0.29, 0)), rough: 0.75 });
  put(ico(0.024 * k, 1), black, { m: mul(m, at(a + 0.004 * k, -sp * 0.2, b + 0.02 * k), M(0, 0, 0, 0, 0, 0, 0.9, 1.5, 1)) });   // heel of the palm
  // thumb
  const yT = sp * 1.55, tr = 0.0132 * k;
  const tp = thumb || [[a + 0.012 * k, yT + 0.004, b + 0.02 * k], [a * 0.3, yT + 0.017 * k, b + tr + 0.006 * k], [-a * 0.75, yT + 0.016 * k, b * 0.72 + tr * 0.5], [-(a + tr), yT + 0.01 * k, b * 0.12], [-(a + tr * 0.96), yT + 0.004 * k, -b * 0.55]];
  put(sweep(tp, [tr * 1.22, tr * 1.1, tr, tr * 0.95, tr * 0.82], { sides: 6, steps: 7 }), black);
  // wrist ball: the cuff on the forearm swivels round this
  put(ico(0.043, 1), black, { m: mul(m, at(W.x, W.y, W.z)) });
  return { parts: P, wrist: W.clone().applyMatrix4(m), back: padN.clone().transformDirection(m).normalize() };
}

// ---------------------------------------------------------------- forearm (canonical: wrist at the origin, elbow along +Z, +Y = top)
const ARM_LEN = 0.66;
/** Hi-vis jacket sleeve → knitted cuff → bare wrist (+ watch) → glove cuff. Eight flat sides, flat top for the watch. */
function forearmParts(v, { watch = null, tab = '#24345C' } = {}) {
  const P = [], SY = 0.88;
  const orange = grad('#D95C0A', '#FF8A22', (x, y, z, nx, ny) => 0.15 + 0.85 * sstep(-0.8, 0.8, ny));
  const cuffC = grad('#9E3F06', '#D2600F', (x, y, z, nx, ny) => 0.15 + 0.85 * sstep(-0.8, 0.8, ny));
  const yellow = lit('#B9C21E', '#F4FB62'), silver = lit('#9AA3A8', '#F4F7F8');
  const black = lit('#0E0F11', '#2A2C32'), strap = lit('#24262B', '#4A4E57');
  const base = new THREE.Color(v.skin), skin = grad(base.clone().multiplyScalar(0.66).getStyle(), v.skin, (x, y, z, nx, ny) => 0.25 + 0.75 * sstep(-0.7, 0.7, ny));
  // gentle faceted creases: every ring is nudged by the same function of position, so neighbouring blocks stay welded
  const crease = (p) => { const th = Math.atan2(p.y, p.x), k = 1 + 0.045 * Math.sin(th * 3 + p.z * 31) * sstep(0.1, 0.2, p.z); p.x *= k; p.y *= k; };
  const seg = (rings, col, o = {}) => P.push(S(loft(rings.map(([z, r]) => [z, r, r * SY]), 8, o), col, { warp: crease, rough: o.rough ?? 0.9, metal: o.metal ?? 0 }));
  // glove cuff with a grey strap and a little coloured pull-tab
  seg([[-0.03, 0.036], [-0.004, 0.044], [0.05, 0.05], [0.054, 0.045]], black, { cap0: true });
  seg([[0.008, 0.045], [0.011, 0.0492], [0.03, 0.0512], [0.033, 0.047]], strap, { rough: 0.75 });
  P.push(S(chamfer(0.022, 0.006, 0.018, 0.002), tab, { m: at(0, 0.05 * SY + 0.001, 0.021), rough: 0.7 }));
  // bare wrist
  seg([[0.046, 0.0375], [0.105, 0.039]], skin, { rough: 0.65 });
  if (watch) {
    seg([[0.061, 0.039], [0.063, 0.0418], [0.087, 0.0422], [0.089, 0.039]], watch.strap, { rough: 0.6 });
    const fm = mul(at(0, 0.0418 * SY - 0.002, 0.075), M(0, 0, 0, -Math.PI / 2, 0, 0));          // loft +Z → up
    P.push(S(loft([[0, 0.023], [0.011, 0.021]], 8, { cap1: true }), watch.bezel, { m: fm, rough: 0.3, metal: 0.4 }));
    P.push(S(loft([[0.011, 0.0165], [0.0125, 0.0165]], 8, { cap1: true }), watch.dial, { m: fm, rough: 0.35 }));
    P.push(S(box(0.003, 0.012, 0.0015), watch.hand, { m: mul(fm, at(0.002, 0.004, 0.0135, 0, 0, -0.7)), rough: 0.4 }));
    P.push(S(box(0.003, 0.008, 0.0015), watch.hand, { m: mul(fm, at(-0.003, -0.001, 0.0135, 0, 0, 1.2)), rough: 0.4 }));
  }
  // knitted cuff, then the jacket sleeve with two bands of reflective tape (yellow / silver / yellow)
  seg([[0.098, 0.041], [0.103, 0.049], [0.13, 0.052], [0.135, 0.048]], cuffC, { rough: 0.95 });
  const R = (z) => 0.06 + 0.07 * sstep(0.12, ARM_LEN, z) + 0.006 * sstep(0.13, 0.17, z);
  const sleeve = (z0, z1, col, o) => { const n = Math.max(1, Math.round((z1 - z0) / 0.07)), rings = []; for (let i = 0; i <= n; i++) { const z = z0 + ((z1 - z0) * i) / n; rings.push([z, R(z)]); } seg(rings, col, o); };
  seg([[0.127, 0.05], [0.134, R(0.134)]], orange);
  sleeve(0.134, 0.215, orange);
  for (const s0 of [0.215, 0.405]) {
    sleeve(s0, s0 + 0.013, yellow, { rough: 0.5 }); sleeve(s0 + 0.013, s0 + 0.047, silver, { rough: 0.3, metal: 0.25 }); sleeve(s0 + 0.047, s0 + 0.06, yellow, { rough: 0.5 });
    sleeve(s0 + 0.06, s0 === 0.215 ? 0.405 : ARM_LEN, orange, s0 === 0.215 ? {} : { cap1: true });
  }
  return P;
}

// ---------------------------------------------------------------- air horn, steering wheel
function hornParts() {
  const red = lit('#9C1816', '#EC4A42'), white = lit('#BDB8AE', '#FDFBF5'), dark = lit('#121315', '#30333A');
  const UP = M(0, 0, 0, -Math.PI / 2, 0, 0), FWD = M(0, 0, 0, Math.PI, 0, 0);        // loft +Z → up / → forward (−Z)
  return [
    S(loft([[-0.1, 0.026], [-0.092, 0.032], [0.028, 0.032], [0.046, 0.02], [0.05, 0.013]], 8, { cap0: true, cap1: true }), red, { m: UP, rough: 0.4, metal: 0.2 }),
    S(loft([[-0.032, 0.0326], [0.004, 0.0326]], 8), '#FBF6E6', { m: UP, rough: 0.6 }),
    S(loft([[0.05, 0.014], [0.07, 0.013]], 8, { cap1: true }), dark, { m: UP, rough: 0.6 }),
    S(chamfer(0.022, 0.009, 0.03, 0.003), '#D9D9D9', { m: at(0, 0.074, 0.004), rough: 0.4, metal: 0.3 }),
    // the trumpet, pointing forward
    S(loft([[0, 0.012], [0.034, 0.016], [0.08, 0.03], [0.114, 0.056], [0.122, 0.06]], 8), white, { m: mul(at(0, 0.06, -0.006), FWD), rough: 0.45 }),
  ];
}
const WHEEL_R = 0.17;
function wheelParts() {
  const rim = lit('#141518', '#383B42'), gold = lit('#A8780A', '#FFD257');
  const P = [S(new THREE.TorusGeometry(WHEEL_R, 0.0165, 6, 16), rim, { rough: 0.7 })];
  for (const a of [Math.PI / 2, (Math.PI * 7) / 6, (Math.PI * 11) / 6]) P.push(S(chamfer(0.16, 0.028, 0.014, 0.004), rim, { m: mul(M(0, 0, -0.004, 0, 0, a), at(0.085, 0, 0)), rough: 0.7 }));
  P.push(S(loft([[-0.012, 0.046], [0.012, 0.042], [0.018, 0.03]], 8, { cap1: true }), rim, { rough: 0.6 }));
  P.push(S(loft([[0.018, 0.03], [0.023, 0.027]], 8, { cap1: true }), gold, { rough: 0.35, metal: 0.4 }));
  P.push(S(loft([[-0.32, 0.026], [-0.012, 0.022]], 6), rim, { rough: 0.7 }));           // steering column, away toward the dash
  return P;
}

// ---------------------------------------------------------------- screen layout, keyed by aspect and blended between
// g*: where the pistol grip sits (NDC) and how far away (m);  yaw / pitch / roll: how the launcher is held;
// l* / r*: the elbows (NDC + depth) — just outside the bottom corners;  h*: the raised horn;  w*: the steering wheel.
const LAYOUT = [
  { a: 0.46, gx: 0.42, gy: -0.7, gd: 1.02, yaw: 0.36, pitch: 0.06, roll: 0.2, lx: -1.5, ly: -1.5, ld: 0.34, rx: 1.75, ry: -1.42, rd: 0.34, hx: -0.34, hy: -0.62, hd: 0.9, wy: -0.86, wd: 1.0 },
  { a: 1.0, gx: 0.44, gy: -0.6, gd: 0.74, yaw: 0.4, pitch: 0.02, roll: 0.2, lx: -1.25, ly: -1.5, ld: 0.3, rx: 1.45, ry: -1.5, rd: 0.3, hx: -0.4, hy: -0.52, hd: 0.72, wy: -0.9, wd: 0.76 },
  { a: 1.78, gx: 0.47, gy: -0.52, gd: 0.6, yaw: 0.44, pitch: -0.06, roll: 0.2, lx: -1.12, ly: -1.5, ld: 0.3, rx: 1.3, ry: -1.55, rd: 0.3, hx: -0.5, hy: -0.46, hd: 0.6, wy: -0.92, wd: 0.62 },
  { a: 2.17, gx: 0.42, gy: -0.52, gd: 0.6, yaw: 0.44, pitch: -0.06, roll: 0.2, lx: -1.08, ly: -1.5, ld: 0.3, rx: 1.22, ry: -1.55, rd: 0.3, hx: -0.46, hy: -0.46, hd: 0.6, wy: -0.92, wd: 0.62 },
];
function layoutFor(aspect, out) {
  let i = 0; while (i < LAYOUT.length - 2 && aspect > LAYOUT[i + 1].a) i++;
  const A = LAYOUT[i], B = LAYOUT[i + 1], t = Math.max(0, Math.min(1, (aspect - A.a) / (B.a - A.a)));
  for (const k in A) out[k] = A[k] + (B[k] - A[k]) * t;
  return out;
}

// ---------------------------------------------------------------- the view
export function createFirstPersonView({ variant = DEFAULT_MARSHAL, environment = null } = {}) {
  const v = MARSHAL_VARIANTS[variant] || MARSHAL_VARIANTS[DEFAULT_MARSHAL];
  const isaac = v.id === 'isaac';
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(56, 16 / 9, 0.02, 6);
  scene.add(camera);
  if (environment) { scene.environment = environment; scene.environmentIntensity = 0.5; }
  const hemi = new THREE.HemisphereLight('#EAF4FF', '#A7B58E', assetQuality() === 'high' ? 1.9 : 2.3); scene.add(hemi);
  const sun = new THREE.DirectionalLight('#FFE8C2', 2.6); sun.position.set(0.5, 1, 0.45); scene.add(sun);
  const fill = new THREE.DirectionalLight('#DCE8FF', 0.55); fill.position.set(-0.6, 0.2, 0.9); scene.add(fill);   // soft light from the viewer's side

  const mat = sculptMaterial({ rim: 0.1, fill: 0.08, key: 'fpview2' });
  mat.flatShading = true;                                                               // faceted, like the world props
  const compat = new THREE.Group(); compat.name = 'fpRigCompat'; camera.add(compat);     // legacy handle (children[0]); intentionally empty
  const rig = new THREE.Group(); rig.name = 'fpRig'; camera.add(rig);
  const gun = new THREE.Group(); rig.add(gun);
  const mk = (parts) => { const m = new THREE.Mesh(mergeS(parts), mat); m.frustumCulled = false; return m; };

  // details that differ per Marshal: skin at the wrist, watch, and the pull-tab on the glove cuff
  const watch = isaac
    ? { strap: lit('#111215', '#2C2E34'), bezel: lit('#A8780A', '#FFD257'), dial: '#101216', hand: '#FFFFFF' }
    : { strap: lit('#5C3A1E', '#A06E3E'), bezel: lit('#8E979D', '#F4F7F8'), dial: '#FBF7EA', hand: '#2A2A2A' };
  const tab = isaac ? '#3A56A8' : '#C9B26C';

  // --- launcher + right glove (trigger finger laid along the guard, thumb wrapped round the left of the grip)
  const gunParts = launcherParts();
  const handR = gloveParts(mul(GRIP, M(0, 0, 0, 0, -0.3, 0)), {
    a: 0.018, b: 0.024, wrap: 205, wrist: [0.03, -0.03, 0.105],
    indexAt: [[0.04, -0.02, 0.034], [0.037, -0.025, 0.002], [0.028, -0.03, -0.028], [0.013, -0.033, -0.044], [-0.002, -0.034, -0.038]],
  });
  gunParts.push(...handR.parts);
  gun.add(mk(gunParts));
  // --- golf balls in the hopper (shown = shots left, max 5): one instanced draw
  const ballProto = createBallMesh();
  const balls = new THREE.InstancedMesh(ballProto.geometry, ballProto.material, HOPPER.length);
  balls.frustumCulled = false; balls.castShadow = false; gun.add(balls);
  const ballK = HOPPER.map(() => 1), _bm = new THREE.Matrix4(), _bq = new THREE.Quaternion(), _be = new THREE.Euler(), _bp = new V3(), _bs = new V3();
  // --- left glove on the fore-grip (its own group so it can leave for the horn / flag)
  const leftPivot = new THREE.Group(); gun.add(leftPivot);
  const handL = gloveParts(mul(FORE, M(0, 0, 0, 0, -0.62, 0), MIRROR), { a: 0.0175, b: 0.02, wrap: 200, wrist: [0.03, -0.022, 0.1] });
  leftPivot.add(mk(handL.parts));
  // --- muzzle puff + ring
  const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(0.05, 1), new THREE.MeshBasicMaterial({ color: '#FFF6E2', transparent: true, opacity: 0, depthWrite: false }));
  puff.position.set(0, AXIS_Y, MUZZLE_Z - 0.05); gun.add(puff);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.008, 6, 20), new THREE.MeshBasicMaterial({ color: '#FFFFFF', transparent: true, opacity: 0, depthWrite: false }));
  ring.position.set(0, AXIS_Y, MUZZLE_Z - 0.03); gun.add(ring);

  // --- air horn in the left glove (raised into view on horn())
  const hornGroup = new THREE.Group(); rig.add(hornGroup); hornGroup.visible = false;
  const handH = gloveParts(mul(at(0, -0.034, 0), M(0, 0, 0, 0, -0.5, 0), MIRROR), {
    a: 0.032, b: 0.032, wrap: 150, wrist: [0.046, -0.05, 0.1],
    thumb: [[0.044, 0.03, 0.034], [0.036, 0.074, 0.034], [0.016, 0.108, 0.024], [0.004, 0.118, 0.008]],
  });
  hornGroup.add(mk([...hornParts(), ...handH.parts]));
  const blast = [0, 1, 2].map(() => { const r = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.006, 6, 20), new THREE.MeshBasicMaterial({ color: '#FFFFFF', transparent: true, opacity: 0, depthWrite: false })); r.position.set(0, 0.06, -0.15); hornGroup.add(r); return r; });

  // --- steering wheel + both gloves (cart)
  const drive = new THREE.Group(); rig.add(drive); drive.visible = false;
  const wheel = new THREE.Group(); drive.add(wheel);
  const wheelHands = {};
  {
    const parts = wheelParts(), Z = new V3(0, 0, 1);
    for (const s of [1, -1]) {
      // the back of the hand faces outward along the rim's radius, the index finger points to the top of the wheel
      const ang = s * 0.98, out = new V3(Math.sin(ang), Math.cos(ang), 0), top = new V3(-s * Math.cos(ang), s * Math.sin(ang), 0);
      const p = out.clone().multiplyScalar(WHEEL_R);
      const B = new THREE.Matrix4().makeBasis(s > 0 ? out : out.clone().negate(), top, Z).setPosition(p);
      const h = gloveParts(s > 0 ? B : mul(B, MIRROR), { a: 0.0165, b: 0.0165, wrap: 195, wrist: [0.02, -0.07, 0.078] });
      parts.push(...h.parts); wheelHands[s] = h;
    }
    wheel.add(mk(parts));
  }
  // --- the two forearms (re-aimed every frame: wrist of the active glove → elbow outside a bottom corner)
  const armL = mk(forearmParts(v, { watch, tab })), armR = mk(forearmParts(v, { tab }));
  armL.matrixAutoUpdate = armR.matrixAutoUpdate = false; rig.add(armL, armR);
  const HANDS = {
    gunR: { node: gun, ...handR }, gunL: { node: leftPivot, ...handL }, horn: { node: hornGroup, ...handH },
    wheelR: { node: wheel, ...wheelHands[1] }, wheelL: { node: wheel, ...wheelHands[-1] },
  };
  rig.traverse((o) => { o.frustumCulled = false; });

  // ------------------------------------------------------------ animation state
  const st = { t: 0, bob: 0, kick: 0, kickV: 0, roll: 0, rollV: 0, hornT: -1, flagT: -1, reloadT: -1, sprintK: 0, zoomK: 0, driveK: 0, stunK: 0, moveK: 0, puffT: 1, shots: -1, swayX: 0, swayY: 0 };
  const spring = (x, vel, target, k, d, dt) => { const acc = (target - x) * k - vel * d; vel += acc * dt; x += vel * dt; return [x, vel]; };
  const ease = (t) => t * t * (3 - 2 * t);
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const lerpK = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-dt * rate));
  const fit = { hw: 0.946, hh: 0.5317 }, L = {};
  function refit() { fit.hh = Math.tan((camera.fov * Math.PI) / 360); fit.hw = fit.hh * camera.aspect; layoutFor(camera.aspect, L); }
  refit();
  const _w = new V3(), _e = new V3(), _z = new V3(), _y = new V3(), _x = new V3(), _b = new V3();
  /** Point a forearm from a glove's wrist at an elbow given in NDC + depth. `face` twists its flat top toward the viewer. */
  function aim(arm, hand, ex, ey, ed, face) {
    hand.node.updateWorldMatrix(true, false);
    _w.copy(hand.wrist).applyMatrix4(hand.node.matrixWorld);
    _b.copy(hand.back).transformDirection(hand.node.matrixWorld);
    _e.set(ex * fit.hw * ed, ey * fit.hh * ed, -ed);
    _z.subVectors(_e, _w).normalize();
    _y.copy(_w).normalize().multiplyScalar(-face).add(_b);
    _y.addScaledVector(_z, -_y.dot(_z)).normalize();
    _x.crossVectors(_y, _z);
    arm.matrix.makeBasis(_x, _y, _z).setPosition(_w);
    arm.matrixWorldNeedsUpdate = true;
  }

  return {
    scene, camera,
    setAspect(a) { camera.aspect = a; camera.fov = a < 1 ? 56 + Math.min(1, (1 - a) / 0.55) * 14 : 56; camera.updateProjectionMatrix(); refit(); },
    setSunDirection(dir) { sun.position.copy(dir).normalize(); },
    /** Optional image-based light (pass scene.environment from the world) for glossier metal. */
    setEnvironment(tex) { scene.environment = tex; scene.environmentIntensity = 0.5; },
    fire() { st.kickV += 3.1; st.rollV += (Math.random() - 0.5) * 3; st.puffT = 0; st.reloadT = 0.0001; },
    reload() { st.reloadT = 0.0001; },
    horn() { st.hornT = 0; },
    flag() { st.flagT = 0; },
    /** opts: { speed (m/s), sprinting, zoom, driving, steer (−1..1), stunned, shotsLeft, lookDX, lookDY (rad/s, optional sway) } */
    update(dt, o = {}) {
      dt = Math.min(dt, 0.05);
      st.t += dt;
      refit();
      const speed = o.speed || 0, moving = speed > 0.3;
      st.moveK = lerpK(st.moveK, moving ? Math.min(1, speed / 4) : 0, 9, dt);
      st.bob += dt * (2.2 + speed * 1.35) * (moving ? 1 : 0.0) + dt * (moving ? 0 : 0.9);
      st.sprintK = lerpK(st.sprintK, o.sprinting && moving ? 1 : 0, 8, dt);
      st.zoomK = lerpK(st.zoomK, o.zoom ? 1 : 0, 10, dt);
      st.driveK = lerpK(st.driveK, o.driving ? 1 : 0, 7, dt);
      st.stunK = lerpK(st.stunK, o.stunned ? 1 : 0, 6, dt);
      [st.kick, st.kickV] = spring(st.kick, st.kickV, 0, 170, 17, dt);
      [st.roll, st.rollV] = spring(st.roll, st.rollV, 0, 120, 12, dt);
      // look sway: the launcher lags a touch behind the view
      st.swayX = lerpK(st.swayX, Math.max(-1, Math.min(1, (o.lookDX || 0) * 0.12)), 9, dt);
      st.swayY = lerpK(st.swayY, Math.max(-1, Math.min(1, (o.lookDY || 0) * 0.12)), 9, dt);

      // ---- where the launcher sits: the pistol grip is pinned in screen space at a depth that sets its apparent size.
      // Driving swaps launcher → wheel below the screen edge (launcher down first, then the wheel comes up).
      const d = L.gd, sp = st.sprintK, gunDown = clamp01(st.driveK * 2), wheelUp = clamp01(st.driveK * 2 - 1);
      const away = Math.max(st.zoomK, gunDown), drop = ease(away) * 1.5 * fit.hh * d;
      const bobAmp = 0.0035 + st.moveK * (0.011 + 0.01 * sp);
      const bx = Math.sin(st.bob) * bobAmp * st.moveK, by = -Math.abs(Math.cos(st.bob)) * bobAmp * 0.9 * st.moveK + Math.sin(st.t * 1.5) * 0.0028;
      gun.position.set(
        (L.gx + 0.1 * sp) * fit.hw * d + bx - st.swayX * 0.018,
        (L.gy - 0.05 * sp) * fit.hh * d + by - drop - st.stunK * 0.1 + st.swayY * 0.014,
        -d + st.kick * 0.085 + 0.03 * sp,
      );
      // sprint: the launcher is carried upright against the right shoulder (muzzle up, never across the bottom centre)
      gun.rotation.set(
        L.pitch + st.kick * 0.5 + sp * 0.34 - ease(away) * 0.4 - st.stunK * 0.5 + st.swayY * 0.05 + Math.sin(st.t * 1.5) * 0.004,
        L.yaw - sp * 0.2 + Math.sin(st.bob) * 0.012 * st.moveK + st.swayX * 0.06,
        L.roll + sp * 0.1 + Math.sin(st.bob * 0.5) * 0.012 * st.moveK - st.stunK * 0.45 + st.roll * 0.08 + Math.sin(st.t * 23) * 0.012 * st.stunK,
        'YXZ',
      );
      const gunShown = away < 0.985;
      gun.visible = gunShown;

      // ---- reload: a quick dip and twist; the next ball settles into the hopper
      if (st.reloadT >= 0) {
        st.reloadT += dt;
        const k = Math.min(1, st.reloadT / 1.0), dip = Math.sin(k * Math.PI);
        gun.rotation.z += dip * 0.14; gun.rotation.x += dip * 0.06; gun.position.y -= dip * 0.012;
        if (k >= 1) st.reloadT = -1;
      }
      // ---- hopper balls = shots left; they jostle when you move and pop out when spent
      const shots = Math.max(0, Math.min(5, Math.round(o.shotsLeft ?? (st.shots < 0 ? 5 : st.shots))));
      st.shots = shots;
      for (let i = 0; i < HOPPER.length; i++) {
        const want = i < shots ? 1 : 0;
        ballK[i] = lerpK(ballK[i], want, want ? 9 : 18, dt);
        const h = HOPPER[i], j = st.moveK * 0.0022 + Math.abs(st.kick) * 0.02, k = ballK[i];
        _bp.set(h[0] + Math.sin(st.t * 11 + i * 2.1) * j, h[1] + Math.abs(Math.sin(st.t * 13 + i * 1.3)) * j * 1.6 + (1 - k) * 0.03, h[2] + Math.cos(st.t * 9 + i) * j);
        _bq.setFromEuler(_be.set(i * 1.3 + st.t * j * 30, i * 2.1, i * 0.7));
        _bm.compose(_bp, _bq, _bs.setScalar(k > 0.03 ? (BALL_R / 0.07) * (0.4 + 0.6 * k) : 0));
        balls.setMatrixAt(i, _bm);
      }
      balls.instanceMatrix.needsUpdate = true;
      // ---- muzzle puff
      st.puffT += dt;
      const pk = Math.min(1, st.puffT / 0.2);
      puff.material.opacity = (1 - pk) * 0.8; puff.scale.setScalar(0.5 + pk * 2.4); puff.visible = pk < 1;
      ring.material.opacity = (1 - pk) * 0.7; ring.scale.setScalar(0.6 + pk * 2.6); ring.position.z = MUZZLE_Z - 0.03 - pk * 0.12; ring.visible = pk < 1;

      // ---- horn (1.0 s): the left glove lets go and drops away, comes back up holding the horn, blasts, and returns
      let leftAway = 0, hornUp = 0;
      if (st.hornT >= 0) {
        st.hornT += dt;
        const k = st.hornT / 1.0, blow = k > 0.28 && k < 0.74;
        leftAway = k < 0.5 ? clamp01(k / 0.1) : clamp01((1 - k) / 0.1);
        hornUp = k < 0.5 ? ease(clamp01((k - 0.1) / 0.17)) : ease(clamp01((0.9 - k) / 0.16));
        const hd = L.hd, shake = blow ? Math.sin(st.t * 46) * 0.004 : 0;
        hornGroup.position.set(L.hx * fit.hw * hd + shake, (L.hy - (1 - hornUp) * 1.25) * fit.hh * hd, -hd);
        hornGroup.rotation.set(0.1 + (blow ? 0.05 : 0), -0.5, 0.1 - (1 - hornUp) * 0.3);
        blast.forEach((r, i) => {
          const q = blow ? ((st.t * 2.6 + i / 3) % 1) : 1;
          r.visible = blow; r.material.opacity = (1 - q) * 0.75; r.scale.setScalar(0.5 + q * 2.6); r.position.z = -0.15 - q * 0.3;
        });
        if (k >= 1) st.hornT = -1;
      }
      const hornOn = hornUp > 0.001 && gunShown;
      hornGroup.visible = hornOn;
      // ---- flag: the left glove dips out of view to plant it and comes back (0.6 s)
      if (st.flagT >= 0) {
        st.flagT += dt;
        const k = st.flagT / 0.6;
        leftAway = Math.max(leftAway, Math.sin(Math.min(1, k) * Math.PI));
        if (k >= 1) st.flagT = -1;
      }
      const la = ease(Math.min(1, leftAway));
      leftPivot.position.set(-la * 0.2, -la * 0.42, la * 0.16);
      leftPivot.rotation.set(-la * 0.5, 0, la * 0.5);
      leftPivot.visible = !hornOn;

      // ---- cart: gloves on the wheel
      drive.visible = wheelUp > 0.001;
      if (drive.visible) {
        const wd = L.wd;
        drive.position.set(0, (L.wy - (1 - ease(wheelUp)) * 1.3) * fit.hh * wd, -wd);
        wheel.rotation.set(-0.62, 0, 0);
        wheel.rotateZ(-(o.steer || 0) * 0.62 + Math.sin(st.t * 1.3) * 0.03 * st.driveK);
        wheel.position.y = Math.sin(st.t * 17) * 0.0012 * Math.min(1, speed / 3);
      }

      // ---- forearms: from whichever glove is active to an elbow just outside the bottom corner
      const pump = Math.sin(st.bob) * (0.02 + 0.07 * sp) * st.moveK, dropN = drop / (fit.hh * L.ld);
      const driving = drive.visible && !gunShown;
      armL.visible = armR.visible = gunShown || drive.visible;
      if (armL.visible) {
        const hl = driving ? HANDS.wheelL : hornOn ? HANDS.horn : HANDS.gunL, hr = driving ? HANDS.wheelR : HANDS.gunR;
        const wdn = driving ? (1 - ease(wheelUp)) * 1.3 : 0;
        aim(armL, hl, L.lx + (driving ? 0.2 : 0), L.ly + pump - (driving ? wdn : dropN) - la * (hornOn ? 0 : 0.5), L.ld, 0.9);
        aim(armR, hr, L.rx - (driving ? 0.25 : 0) + 0.12 * sp, L.ry - pump - (driving ? wdn : dropN), L.rd, 0.5);
      }
    },
    render(renderer) {
      const ac = renderer.autoClear; renderer.autoClear = false; renderer.clearDepth(); renderer.render(scene, camera); renderer.autoClear = ac;
    },
    /** Test hook: key points in NDC (x right, y up, ±1 = screen edges) for the current pose. */
    probe() {
      const P = (node, x, y, z) => { node.updateWorldMatrix(true, false); const p = new V3(x, y, z).applyMatrix4(node.matrixWorld).project(camera); return [+p.x.toFixed(3), +p.y.toFixed(3)]; };
      return { muzzle: P(gun, 0, AXIS_Y, MUZZLE_Z), breech: P(gun, 0, AXIS_Y, 0.14), hopperTop: P(gun, 0, HOP_Y + 0.05, -0.035), gripBottom: P(gun, 0, -0.13, 0.07), foreBottom: P(gun, 0, -0.125, -0.21),
        wristR: P(HANDS.gunR.node, ...HANDS.gunR.wrist.toArray()), wristL: P(HANDS.gunL.node, ...HANDS.gunL.wrist.toArray()) };
    },
    dispose() {
      scene.traverse((o) => { if (!o.isMesh || o === balls) return; o.geometry?.dispose(); if (o.material !== mat) o.material?.dispose(); });   // ball geometry/material belong to models.js
      balls.dispose(); mat.dispose();
    },
  };
}
