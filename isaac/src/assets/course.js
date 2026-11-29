// MEDHAJ — builds the 3-hole golf course scene from courseData.js. Built by Claude.
// Art direction: bright, soft, lush stylized low-poly. Everything here is visual only; gameplay data and
// collision live in courseData.js and are not touched.
//
// COORDINATION NOTE (2026-11-28): two graphics agents work in src/assets. This thread ("Fable (Mac): MEDHAJ graphics
// art pass") owns the environment and look: course.js, foliage.js, grass.js, sky.js, water.js, wind.js, postfx.js,
// fx.js, fpview.js and dev/assets.html. models.js (characters, pony, cart, ball, props) belongs to the other thread and
// is only imported here, never edited. If you tune character materials, tune them against this light rig
// (sky.js LIGHT: sun 3.0 warm, hemisphere 2.05, scene.environmentIntensity 0.42, Neutral tone mapping, exposure 1.0).
import * as THREE from 'three';
import { COLORS, part, merge, M, G, setAssetQuality } from './models.js';
import { buildSpecies, foliageMaterial, fernGeometry, FoliageBuilder, leafShell, leafCores, LEAF_TINTS } from './foliage.js';
import { WIND } from './wind.js';
import { createSky, SKY, SUN_DIR, LIGHT } from './sky.js';
import { createWater } from './water.js';
import { createGrass, grassAt } from './grass.js';
import C, { mulberry32, heightAt } from './courseData.js';

const GROUND = { minX: -150, maxX: 150, minZ: -115, maxZ: 115 }; // painted area (300 × 230 m)

const PAL = {
  rough: '#63A248', roughDark: '#538F42', roughLight: '#76B154', outside: '#5B9945', firstCut: '#74B454',
  fairA: '#82C05E', fairB: '#90CB69', fringe: '#8AC664', greenA: '#9AD272', greenB: '#A6DA7D', tee: '#8ECA68',
  sand: '#F0DEAC', sandLight: '#F8EBC4', sandEdge: '#C9AC72', lipDirt: '#A98A58',
  path: '#DCCBA4', pathEdge: '#BFA77C', patio: '#E4D8C0', patioLine: '#CBBDA1',
  bank: '#C9BE8C', bankWet: '#8E9A62', bed: '#2C6F96',
};
const sstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function vnoise(x, z) {
  const h = (i, j) => { let n = (i * 374761393 + j * 668265263) | 0; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = h(i, j), b = h(i + 1, j), c = h(i, j + 1), d = h(i + 1, j + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const bunkerR = (b, a, grow = 0) => b.r * (1 + 0.1 * Math.sin(a * 3 + b.x) + 0.06 * Math.cos(a * 5 + b.z)) + grow;

/**
 * Paint the whole course into one canvas (the ground texture; also handy for minimaps).
 * opts.size: texture width in px (default 2048).
 */
export function paintGround(opts = {}) {
  const W = opts.size || 2048, PX = W / (GROUND.maxX - GROUND.minX), H = Math.round((GROUND.maxZ - GROUND.minZ) * PX);
  const K = (W / 2048) ** 2;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const X = (x) => (x - GROUND.minX) * PX, Z = (z) => (z - GROUND.minZ) * PX;
  const rng = mulberry32(77);
  const B = C.BOUNDS;
  g.fillStyle = PAL.outside; g.fillRect(0, 0, W, H);
  g.fillStyle = PAL.rough; g.fillRect(X(B.minX), Z(B.minZ), (B.maxX - B.minX) * PX, (B.maxZ - B.minZ) * PX);
  // big soft drifts of lighter / darker meadow
  for (let i = 0; i < 520; i++) {
    const x = rng() * W, y = rng() * H, r = (6 + rng() * 20) * PX, light = rng() < 0.5;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, light ? 'rgba(170,205,105,0.2)' : 'rgba(52,108,62,0.2)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  for (let i = 0; i < 3800; i++) {
    const x = rng() * W, y = rng() * H, r = (0.7 + rng() * 2.0) * PX, v = rng();
    g.fillStyle = v < 0.5 ? 'rgba(52,112,58,0.09)' : v < 0.85 ? 'rgba(168,214,112,0.09)' : 'rgba(214,210,120,0.09)';
    g.beginPath(); g.ellipse(x, y, r, r * (0.6 + rng() * 0.5), rng() * 3, 0, Math.PI * 2); g.fill();
  }
  // fine tufty speckle: what the rough looks like from far away
  const speck = Math.round(150000 * K);
  for (let i = 0; i < speck; i++) {
    const x = rng() * W, y = rng() * H, v = rng(), s = (0.12 + rng() * 0.3) * PX;
    g.fillStyle = v < 0.5 ? 'rgba(36,96,34,0.11)' : 'rgba(176,232,112,0.10)';
    g.fillRect(x, y, s, s * (0.6 + rng()));
  }
  const poly = (pts) => { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(X(p.x), Z(p.z)) : g.moveTo(X(p.x), Z(p.z)))); };
  g.lineCap = 'round'; g.lineJoin = 'round';
  // soft contact shade under trees, bushes and hedges (grounds them at any distance; real shadows add on top)
  for (const t of C.TREES) {
    const r = (t.kind === 'pine' ? 1.9 : 2.5) * t.s * PX, x = X(t.x), y = Z(t.z);
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, 'rgba(18,56,24,0.34)'); gr.addColorStop(0.55, 'rgba(18,56,24,0.16)'); gr.addColorStop(1, 'rgba(18,56,24,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  for (const b of C.BUSHES) {
    const r = 1.5 * b.s * PX, x = X(b.x), y = Z(b.z), gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, 'rgba(18,56,24,0.36)'); gr.addColorStop(1, 'rgba(18,56,24,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  for (const h of C.HEDGES) {
    g.strokeStyle = 'rgba(18,56,24,0.16)'; g.lineWidth = 2.6 * PX; g.beginPath(); g.moveTo(X(h.ax), Z(h.az)); g.lineTo(X(h.bx), Z(h.bz)); g.stroke();
    g.strokeStyle = 'rgba(18,56,24,0.18)'; g.lineWidth = 1.5 * PX; g.stroke();
  }
  // trodden patches where balls lie
  for (const s of C.BALL_SITES) {
    const x = X(s.x), y = Z(s.z), r = 4.2 * PX, gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, 'rgba(176,214,104,0.5)'); gr.addColorStop(0.6, 'rgba(160,208,98,0.28)'); gr.addColorStop(1, 'rgba(160,208,98,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  // cart paths: crushed stone with a darker shoulder
  for (const p of C.PATHS) { poly(p); g.strokeStyle = 'rgba(96,120,60,0.35)'; g.lineWidth = 3.3 * PX; g.stroke(); }
  for (const p of C.PATHS) { poly(p); g.strokeStyle = PAL.pathEdge; g.lineWidth = 2.7 * PX; g.stroke(); }
  for (const p of C.PATHS) { poly(p); g.strokeStyle = PAL.path; g.lineWidth = 2.25 * PX; g.stroke(); }
  for (const p of C.PATHS) { poly(p); g.strokeStyle = 'rgba(245,234,205,0.5)'; g.lineWidth = 1.1 * PX; g.stroke(); }
  for (const p of C.PATHS) for (let i = 0; i < p.length - 1; i++) {
    const L = Math.hypot(p[i + 1].x - p[i].x, p[i + 1].z - p[i].z), n = Math.round(L * 26 * Math.sqrt(K));
    for (let k = 0; k < n; k++) {
      const t = rng(), o = (rng() - 0.5) * 2.2, dx = (p[i + 1].x - p[i].x) / L, dz = (p[i + 1].z - p[i].z) / L;
      g.fillStyle = rng() < 0.5 ? 'rgba(150,128,92,0.3)' : 'rgba(255,248,226,0.4)';
      const s = (0.05 + rng() * 0.1) * PX; g.fillRect(X(p[i].x + dx * L * t - dz * o), Z(p[i].z + dz * L * t + dx * o), s, s);
    }
  }
  // fairways: first cut, then a diamond mowing pattern
  for (const h of C.HOLES) { poly(h.fairway); g.strokeStyle = PAL.firstCut; g.lineWidth = (C.FAIRWAY_WIDTH + 3.6) * PX; g.stroke(); }
  const stripeCv = (a, b, period) => {
    const s = document.createElement('canvas'); s.width = s.height = Math.max(4, Math.round(period * PX));
    const c = s.getContext('2d'); c.fillStyle = a; c.fillRect(0, 0, s.width, s.height); c.fillStyle = b; c.fillRect(0, 0, s.width / 2, s.height);
    return s;
  };
  const pat = (a, b, period, deg) => { const p = g.createPattern(stripeCv(a, b, period), 'repeat'); if (p.setTransform) p.setTransform(new DOMMatrix().rotate(deg)); return p; };
  for (const h of C.HOLES) { poly(h.fairway); g.strokeStyle = pat(PAL.fairA, PAL.fairB, 7, 34); g.lineWidth = C.FAIRWAY_WIDTH * PX; g.stroke(); }
  g.globalAlpha = 0.42;
  for (const h of C.HOLES) { poly(h.fairway); g.strokeStyle = pat(PAL.fairB, PAL.fairA, 7, -56); g.lineWidth = C.FAIRWAY_WIDTH * PX; g.stroke(); }
  g.globalAlpha = 1;
  // tee boxes
  for (const t of C.TEE_BOXES) {
    g.save(); g.translate(X(t.x), Z(t.z)); g.rotate(Math.atan2(t.uz, t.ux));
    g.fillStyle = PAL.firstCut; g.fillRect(-(t.halfL + 0.7) * PX, -(t.halfW + 0.7) * PX, (t.halfL + 0.7) * 2 * PX, (t.halfW + 0.7) * 2 * PX);
    g.fillStyle = PAL.tee; g.fillRect(-t.halfL * PX, -t.halfW * PX, t.halfL * 2 * PX, t.halfW * 2 * PX);
    g.fillStyle = 'rgba(255,255,255,0.13)'; for (let k = -t.halfL; k < t.halfL; k += 1.6) g.fillRect(k * PX, -t.halfW * PX, 0.8 * PX, t.halfW * 2 * PX);
    g.restore();
  }
  // patio: warm pavers
  {
    const P = C.PATIO;
    g.fillStyle = 'rgba(96,120,60,0.3)'; g.fillRect(X(P.minX - 0.5), Z(P.minZ - 0.5), (P.maxX - P.minX + 1) * PX, (P.maxZ - P.minZ + 1) * PX);
    g.fillStyle = PAL.patio; g.fillRect(X(P.minX), Z(P.minZ), (P.maxX - P.minX) * PX, (P.maxZ - P.minZ) * PX);
    for (let x = P.minX; x < P.maxX; x += 1.6) for (let z = P.minZ; z < P.maxZ; z += 1.6) {
      const v = rng(); g.fillStyle = v < 0.33 ? 'rgba(255,250,235,0.35)' : v < 0.66 ? 'rgba(170,150,115,0.14)' : 'rgba(0,0,0,0)';
      g.fillRect(X(x), Z(z), 1.6 * PX, 1.6 * PX);
    }
    g.strokeStyle = PAL.patioLine; g.lineWidth = Math.max(1, 0.07 * PX); g.lineCap = 'butt';
    for (let x = P.minX; x <= P.maxX + 0.01; x += 1.6) { g.beginPath(); g.moveTo(X(x), Z(P.minZ)); g.lineTo(X(x), Z(P.maxZ)); g.stroke(); }
    for (let z = P.minZ; z <= P.maxZ + 0.01; z += 1.6) { g.beginPath(); g.moveTo(X(P.minX), Z(z)); g.lineTo(X(P.maxX), Z(z)); g.stroke(); }
    g.lineCap = 'round';
  }
  // greens: collar, fine mowing stripes, soft highlight
  for (const h of C.HOLES) {
    const { x, z, r } = h.green, cx = X(x), cy = Z(z);
    g.fillStyle = PAL.firstCut; g.beginPath(); g.arc(cx, cy, (r + 2.5) * PX, 0, Math.PI * 2); g.fill();
    g.fillStyle = PAL.fringe; g.beginPath(); g.arc(cx, cy, (r + 1.5) * PX, 0, Math.PI * 2); g.fill();
    g.save(); g.beginPath(); g.arc(cx, cy, r * PX, 0, Math.PI * 2); g.clip();
    g.fillStyle = PAL.greenA; g.fillRect(cx - r * PX, cy - r * PX, r * 2 * PX, r * 2 * PX);
    g.translate(cx, cy); g.rotate(0.5 + h.n * 0.9);
    g.fillStyle = PAL.greenB; for (let k = -r; k < r; k += 2.4) g.fillRect(k * PX, -r * PX, 1.2 * PX, r * 2 * PX);
    g.rotate(Math.PI / 2); g.globalAlpha = 0.3; for (let k = -r; k < r; k += 2.4) g.fillRect(k * PX, -r * PX, 1.2 * PX, r * 2 * PX);
    g.globalAlpha = 1; g.restore();
    const gr = g.createRadialGradient(cx, cy, 0, cx, cy, r * PX);
    gr.addColorStop(0, 'rgba(215,250,160,0.22)'); gr.addColorStop(0.75, 'rgba(215,250,160,0.04)'); gr.addColorStop(1, 'rgba(60,130,50,0.16)');
    g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, r * PX, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(70,140,58,0.35)'; g.lineWidth = 0.12 * PX; g.beginPath(); g.arc(cx, cy, r * PX, 0, Math.PI * 2); g.stroke();
  }
  // bunkers: dirt under the lip, pale raked sand, a soft shadow thrown by the sunny-side lip
  for (const b of C.BUNKERS) {
    const blob = (grow, ox = 0, oz = 0) => { for (let i = 0; i <= 40; i++) { const a = (i / 40) * Math.PI * 2, rr = Math.max(0.05, bunkerR(b, a, grow)); const px = X(b.x + ox + Math.cos(a) * rr), pz = Z(b.z + oz + Math.sin(a) * rr); i ? g.lineTo(px, pz) : g.moveTo(px, pz); } g.closePath(); };
    g.beginPath(); blob(0.75); g.fillStyle = PAL.lipDirt; g.fill();
    g.beginPath(); blob(0.12);
    const gr = g.createRadialGradient(X(b.x), Z(b.z), 0, X(b.x), Z(b.z), b.r * 1.2 * PX);
    gr.addColorStop(0, PAL.sandLight); gr.addColorStop(1, PAL.sand); g.fillStyle = gr; g.fill();
    g.save(); g.beginPath(); blob(0.1); g.clip();
    g.strokeStyle = 'rgba(176,146,92,0.2)'; g.lineWidth = 0.08 * PX;
    for (let k = 0.3; k < b.r; k += 0.38) { g.beginPath(); blob(-k); g.stroke(); }
    for (const [sh, al] of [[0.35, 0.16], [0.75, 0.13], [1.25, 0.1]]) {
      g.beginPath(); g.rect(X(b.x - b.r * 2), Z(b.z - b.r * 2), b.r * 4 * PX, b.r * 4 * PX); blob(0.1, -sh, -sh * 0.75);
      g.fillStyle = `rgba(128,96,58,${al})`; g.fill('evenodd');
    }
    g.restore();
  }
  // water: sandy bank → wet margin → bed (the animated surface is a mesh on top)
  const bankStroke = (extra, col) => {
    for (const p of C.PONDS) { g.fillStyle = col; g.beginPath(); g.ellipse(X(p.x), Z(p.z), (p.rx + extra) * PX, (p.rz + extra) * PX, 0, 0, Math.PI * 2); g.fill(); }
    poly(C.CREEK.pts); g.strokeStyle = col; g.lineWidth = (C.CREEK.w + extra * 2) * PX; g.stroke();
  };
  bankStroke(1.9, 'rgba(120,150,70,0.45)'); bankStroke(1.35, PAL.bank); bankStroke(0.55, PAL.bankWet); bankStroke(0, PAL.bed);
  for (const p of C.PONDS) for (let i = 0; i < 220; i++) {
    const a = rng() * Math.PI * 2, k = 1.03 + rng() * 0.12;
    g.fillStyle = rng() < 0.5 ? 'rgba(120,112,84,0.5)' : 'rgba(240,232,200,0.6)';
    const s = (0.06 + rng() * 0.14) * PX; g.fillRect(X(p.x + Math.cos(a) * p.rx * k), Z(p.z + Math.sin(a) * p.rz * k), s, s);
  }
  return cv;
}

// ------------------------------------------------------------------ small helpers
let _flatMat;
/** Flat-shaded vertex-colour material for course props (shared; never disposed by course.dispose). */
function propMat() { return _flatMat || (_flatMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })); }
function shadeByHeight(geo, y0, y1, dark = 0.6) {
  const p = geo.attributes.position, c = geo.attributes.color;
  for (let i = 0; i < p.count; i++) {
    const k = Math.max(0, Math.min(1, (p.getY(i) - y0) / (y1 - y0))), f = dark + (1 - dark) * k;
    c.setXYZ(i, c.getX(i) * f, c.getY(i) * f, c.getZ(i) * f);
  }
  c.needsUpdate = true;
  return geo;
}
function instanced(geo, list, mat, tintFn) {
  const im = new THREE.InstancedMesh(geo, mat, list.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), col = new THREE.Color(), p = new THREE.Vector3(), s = new THREE.Vector3();
  list.forEach((t, i) => {
    q.setFromEuler(e.set(t.rx || 0, t.rot || 0, t.rz || 0));
    m.compose(p.set(t.x, t.y ?? 0, t.z), q, s.set(t.s ?? 1, (t.s ?? 1) * (t.sy || 1), t.s ?? 1));
    im.setMatrixAt(i, m);
    if (tintFn) im.setColorAt(i, col.set(tintFn(t, i)));
  });
  im.instanceMatrix.needsUpdate = true;
  if (im.instanceColor) im.instanceColor.needsUpdate = true;
  im.computeBoundingSphere(); im.computeBoundingBox();
  return im;
}
const hash01 = (x, z, k = 0) => { const v = Math.sin(x * 12.9898 + z * 78.233 + k * 37.719) * 43758.5453; return v - Math.floor(v); };

/** Ground height everywhere, including the hills beyond the painted world. */
function farHeight(x, z) {
  const T = C.TERRAIN;
  const cx = Math.max(T.minX + 0.01, Math.min(T.maxX - 1.01, x)), cz = Math.max(T.minZ + 0.01, Math.min(T.maxZ - 1.01, z));
  const out = Math.hypot(x - cx, z - cz), base = heightAt(cx, cz);
  if (out <= 0) return base;
  const n = vnoise(x / 95 + 5.3, z / 95 - 3.1), n2 = vnoise(x / 38 - 8.2, z / 38 + 4.4);
  return base + sstep(0, 80, out) * (2 + n * 17 + n2 * 5) - sstep(240, 420, out) * 9;
}

// ------------------------------------------------------------------ hedges
function hedgeGeos(rngSeed = 505) {
  const shell = new FoliageBuilder(), core = new FoliageBuilder();
  let seed = rngSeed;
  for (const h of C.HEDGES) {
    const dx = h.bx - h.ax, dz = h.bz - h.az, L = Math.hypot(dx, dz), yaw = Math.atan2(dx, dz), n = Math.max(2, Math.round(L / 0.8));
    const blobs = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n, j = hash01(h.ax + i, h.az, 3);
      // rounded "pillow" lumps along the run; rz (local) follows the hedge direction after rotation below
      blobs.push({ x: h.ax + dx * t, y: h.h * 0.5 + (j - 0.5) * 0.08, z: h.az + dz * t, r: 0.66 + j * 0.1, ry: (h.h * 0.56) / 0.7, rz: 1 });
    }
    const from = shell.col.length;
    leafShell(shell, blobs, { density: 20, size: [0.2, 0.3], bottomDark: 0.46, seed: seed++, skipUnder: 0.05, droop: 0.2 });
    // bake a per-hedge green (hedges are one merged mesh, no instance tint)
    const tint = new THREE.Color(['#55964A', '#5D9A48', '#4F9050', '#629E4C'][Math.floor(hash01(h.ax, h.az) * 4)]);
    for (let i = from; i < shell.col.length; i += 3) { shell.col[i] *= tint.r; shell.col[i + 1] *= tint.g; shell.col[i + 2] *= tint.b; }
    const cfrom = core.col.length;
    leafCores(core, blobs, { scale: 0.86, dark: 0.34, detail: 1 });
    for (let i = cfrom; i < core.col.length; i += 3) { core.col[i] *= tint.r; core.col[i + 1] *= tint.g; core.col[i + 2] *= tint.b; }
    void yaw;
  }
  return { shell: shell.build(), core: core.build() };
}

// ------------------------------------------------------------------ bunker lips, rocks
function lipGeo() {
  const pos = [], col = [], idx = [];
  const cGrass = new THREE.Color(PAL.firstCut), cCrest = new THREE.Color('#86C262'), cDirt = new THREE.Color(PAL.lipDirt), cSand = new THREE.Color(PAL.sandEdge);
  const prof = [[1.05, -0.02, cGrass], [0.72, 0.11, cGrass], [0.4, 0.2, cCrest], [0.16, 0.14, cDirt], [0.02, 0.02, cSand], [-0.25, -0.02, cSand]];
  for (const b of C.BUNKERS) {
    const N = Math.max(28, Math.round(b.r * 9)), base = pos.length / 3;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2, wob = 0.85 + 0.3 * vnoise(b.x + Math.cos(a) * 3, b.z + Math.sin(a) * 3);
      for (const [off, y, c] of prof) {
        const rr = bunkerR(b, a, off);
        pos.push(b.x + Math.cos(a) * rr, y * wob, b.z + Math.sin(a) * rr); col.push(c.r, c.g, c.b);
      }
    }
    const P = prof.length;
    for (let i = 0; i < N; i++) for (let k = 0; k < P - 1; k++) {
      const a = base + i * P + k, bq = base + ((i + 1) % N) * P + k;
      idx.push(a, a + 1, bq, bq, a + 1, bq + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
function rocksGeo() {
  const parts = [], rng = mulberry32(606);
  const rock = (x, z, s) => {
    const c = ['#A9AAA4', '#BEBBB0', '#8F928E', '#C9C4B4'][(rng() * 4) | 0];
    parts.push(part(G.ico(s, 0), c, M(x, s * 0.22 + heightAt(x, z), z, rng() * 3, rng() * 3, 0, 1 + rng() * 0.5, 0.55 + rng() * 0.25, 1)));
  };
  for (const p of C.PONDS) for (let i = 0; i < 34; i++) {
    const a = rng() * Math.PI * 2, k = 1.03 + rng() * 0.1;
    rock(p.x + Math.cos(a) * p.rx * k, p.z + Math.sin(a) * p.rz * k, 0.14 + rng() * rng() * 0.5);
  }
  const cp = C.CREEK.pts;
  for (let i = 0; i < cp.length - 1; i++) for (let k = 0; k < 9; k++) {
    const t = rng(), x = cp[i].x + (cp[i + 1].x - cp[i].x) * t, z = cp[i].z + (cp[i + 1].z - cp[i].z) * t;
    const dx = cp[i + 1].x - cp[i].x, dz = cp[i + 1].z - cp[i].z, l = Math.hypot(dx, dz), side = rng() < 0.5 ? 1 : -1, off = C.CREEK.w / 2 + 0.25 + rng() * 0.4;
    if (Math.abs(x - C.BRIDGE.x) < 4) continue;
    rock(x + (-dz / l) * off * side, z + (dx / l) * off * side, 0.14 + rng() * 0.28);
  }
  // a few stepping stones in the creek
  for (let i = 0; i < cp.length - 1; i++) {
    const t = 0.3 + rng() * 0.4, x = cp[i].x + (cp[i + 1].x - cp[i].x) * t, z = cp[i].z + (cp[i + 1].z - cp[i].z) * t + (rng() - 0.5), s = 0.3 + rng() * 0.15;
    if (Math.abs(x - C.BRIDGE.x) > C.BRIDGE.halfW + 1.5) rock(x, z, s);
  }
  return merge(parts);
}

function fenceGeos() {
  const { minX, maxX, minZ, maxZ } = C.BOUNDS, posts = [];
  for (let x = minX; x <= maxX; x += 4) { posts.push({ x, z: minZ }); posts.push({ x, z: maxZ }); }
  for (let z = minZ + 4; z < maxZ; z += 4) { posts.push({ x: minX, z }); posts.push({ x: maxX, z }); }
  const wood = '#F1E9D6', woodD = '#DDD2B8';
  const rails = merge([0.5, 0.92].flatMap((y, i) => [
    part(G.box(maxX - minX, 0.1, 0.06), i ? wood : woodD, M(0, y, minZ)), part(G.box(maxX - minX, 0.1, 0.06), i ? wood : woodD, M(0, y, maxZ)),
    part(G.box(0.06, 0.1, maxZ - minZ), i ? wood : woodD, M(minX, y, 0)), part(G.box(0.06, 0.1, maxZ - minZ), i ? wood : woodD, M(maxX, y, 0)),
  ]));
  const postGeo = merge([part(G.box(0.15, 1.12, 0.15), wood, M(0, 0.56, 0)), part(G.cone(0.12, 0.12, 4), woodD, M(0, 1.18, 0, 0, Math.PI / 4, 0))]);
  return { rails, postGeo, posts: posts.map((p) => ({ ...p, rot: 0, s: 1 })) };
}

// ------------------------------------------------------------------ clubhouse, bridge, props
function textTexture(lines, { w = 512, h = 128, bg = '#4F2683', fg = '#FFC62F', font = 'Anton, Impact, sans-serif', border = '#FFC62F' } = {}) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  if (border) { g.strokeStyle = border; g.lineWidth = h * 0.06; g.strokeRect(h * 0.05, h * 0.05, w - h * 0.1, h - h * 0.1); }
  g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
  const lh = h / (lines.length + 0.4);
  lines.forEach((t, i) => { g.font = `${Math.round(lh * 0.78)}px ${font}`; g.fillText(t, w / 2, lh * (i + 0.7)); });
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  return tex;
}
function clubhouse() {
  const b = C.CLUBHOUSE, cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2, w = b.maxX - b.minX, d = b.maxZ - b.minZ;
  const wallA = '#F7ECD3', wallB = '#EFE1C2', trim = '#FFFFFF', gold = COLORS.gold, roof = '#5A2E92', roofD = '#48237A', stone = '#B8B1A4', wood = '#8A5A34';
  const parts = [];
  const add = (geo, color, m) => parts.push(part(geo, color, m));
  // stone plinth + clapboard walls
  add(G.box(w + 0.5, 0.5, d + 0.5), stone, M(cx, 0.25, cz));
  add(G.box(w + 0.62, 0.08, d + 0.62), '#D6CFC2', M(cx, 0.52, cz));
  const strips = 9, sh = (4.25 - 0.5) / strips;
  for (let i = 0; i < strips; i++) add(G.box(w + (i % 2 ? 0 : 0.05), sh, d + (i % 2 ? 0 : 0.05)), i % 2 ? wallB : wallA, M(cx, 0.5 + sh * (i + 0.5), cz));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(G.box(0.32, 3.8, 0.32), trim, M(cx + sx * (w / 2 + 0.02), 2.4, cz + sz * (d / 2 + 0.02)));
  add(G.box(w + 0.5, 0.26, d + 0.5), gold, M(cx, 4.33, cz));
  // gabled roof (ridge along X) with shingle courses, white fascia and gable ends
  const half = d / 2 + 1.1, rise = 3.3, slope = Math.hypot(half, rise), ang = Math.atan2(rise, half), ry0 = 4.45;
  for (const s of [-1, 1]) {
    add(G.box(w + 2.0, 0.24, slope + 0.2), roof, M(cx, ry0 + rise / 2, cz + s * half / 2, s * ang, 0, 0));
    for (let k = 1; k < 7; k++) { const t = k / 7; add(G.box(w + 2.04, 0.07, 0.16), roofD, M(cx, ry0 + rise * (1 - t) + 0.13, cz + s * half * t, s * ang, 0, 0)); }
    add(G.box(w + 2.06, 0.2, 0.14), trim, M(cx, ry0 - 0.02, cz + s * (half + 0.02)));
  }
  add(G.box(w + 2.2, 0.22, 0.5), gold, M(cx, ry0 + rise + 0.08, cz));
  const gable = new THREE.Shape([new THREE.Vector2(-d / 2 - 0.2, 0), new THREE.Vector2(d / 2 + 0.2, 0), new THREE.Vector2(0, rise * ((d / 2 + 0.2) / half))]);
  for (const s of [-1, 1]) {
    const gg = new THREE.ExtrudeGeometry(gable, { depth: 0.2, bevelEnabled: false }); gg.translate(0, 0, -0.1); gg.rotateY(Math.PI / 2);
    add(gg, wallA, M(cx + s * (w / 2 - 0.05), ry0 - 0.1, cz));
    add(G.cyl(0.72, 0.72, 0.1, 16), roof, M(cx + s * (w / 2 + 0.08), ry0 + 1.05, cz, 0, 0, Math.PI / 2));
    add(G.cyl(0.55, 0.55, 0.12, 16), '#9FD8F5', M(cx + s * (w / 2 + 0.1), ry0 + 1.05, cz, 0, 0, Math.PI / 2));
    add(G.box(0.14, 1.1, 0.07), trim, M(cx + s * (w / 2 + 0.14), ry0 + 1.05, cz)); add(G.box(0.14, 0.07, 1.1), trim, M(cx + s * (w / 2 + 0.14), ry0 + 1.05, cz));
  }
  // cupola + weathervane flag
  const ty = ry0 + rise;
  add(G.box(1.9, 1.3, 1.9), wallA, M(cx, ty + 0.6, cz)); add(G.box(2.1, 0.12, 2.1), trim, M(cx, ty + 1.26, cz));
  for (const [ax, az] of [[0, 0.96], [0, -0.96], [0.96, 0], [-0.96, 0]]) add(G.box(ax ? 0.06 : 0.9, 0.7, az ? 0.06 : 0.9), '#9FD8F5', M(cx + ax, ty + 0.72, cz + az));
  add(G.cone(1.6, 1.3, 4), roof, M(cx, ty + 1.95, cz, 0, Math.PI / 4, 0));
  add(G.cyl(0.03, 0.03, 1.3, 5), '#D9D9D9', M(cx, ty + 3.1, cz)); add(G.ico(0.12, 1), gold, M(cx, ty + 2.65, cz));
  add(G.box(0.6, 0.36, 0.03), gold, M(cx + 0.33, ty + 3.5, cz));
  // chimney
  add(G.box(1.3, 3.2, 1.3), '#B5533A', M(cx + 6.5, 6.6, cz - 2.6)); add(G.box(1.55, 0.25, 1.55), '#D8CFC0', M(cx + 6.5, 8.25, cz - 2.6));
  for (let k = 0; k < 4; k++) add(G.box(1.34, 0.05, 1.34), '#9A4330', M(cx + 6.5, 5.4 + k * 0.7, cz - 2.6));
  // windows (frame, glass, mullions, shutters, flower box) and doors, long sides
  const glass = '#A6DCF7', glassD = '#7FC4EC';
  const windowAt = (x, y, z, face /* 'z+'|'z-'|'x+'|'x-' */) => {
    const zAxis = face[0] === 'z', s = face[1] === '+' ? 1 : -1;
    const box = (ww, hh, dd, col, ox, oy, od) => (zAxis
      ? add(G.box(ww, hh, dd), col, M(x + ox, y + oy, z + s * od))
      : add(G.box(dd, hh, ww), col, M(x + s * od, y + oy, z + ox)));
    box(2.0, 1.75, 0.1, trim, 0, 0, 0.04); box(1.7, 1.45, 0.1, glass, 0, 0, 0.07); box(1.7, 0.7, 0.1, glassD, 0, -0.38, 0.075);
    box(0.07, 1.45, 0.1, trim, 0, 0, 0.1); box(1.7, 0.07, 0.1, trim, 0, 0, 0.1);
    box(0.42, 1.6, 0.07, roof, -1.25, 0, 0.06); box(0.42, 1.6, 0.07, roof, 1.25, 0, 0.06);
    box(2.0, 0.26, 0.34, wood, 0, -1.02, 0.2);
    const fc = ['#FF7FB0', '#FFD84A', '#FFFFFF', '#FF8A5C', '#C9A2FF'];
    for (let k = 0; k < 5; k++) {
      const ox = -0.8 + k * 0.4, col = fc[(k + Math.round(Math.abs(x + z))) % 5];
      zAxis ? add(G.ico(0.15, 0), col, M(x + ox, y - 0.84, z + s * 0.24, k, k * 2, 0)) : add(G.ico(0.15, 0), col, M(x + s * 0.24, y - 0.84, z + ox, k, k * 2, 0));
      zAxis ? add(G.ico(0.13, 0), '#4FA63C', M(x + ox + 0.2, y - 0.9, z + s * 0.26, k * 3, k, 0)) : add(G.ico(0.13, 0), '#4FA63C', M(x + s * 0.26, y - 0.9, z + ox + 0.2, k * 3, k, 0));
    }
  };
  for (const x of [-8, -4, 4, 8]) { windowAt(cx + x, 2.45, b.maxZ, 'z+'); windowAt(cx + x, 2.45, b.minZ, 'z-'); }
  for (const z of [-3.5, 3.5]) { windowAt(b.maxX, 2.45, cz + z, 'x+'); windowAt(b.minX, 2.45, cz + z, 'x-'); }
  for (const s of [1, -1]) {
    const zz = s > 0 ? b.maxZ : b.minZ;
    add(G.box(2.5, 3.1, 0.14), trim, M(cx, 1.95, zz + s * 0.03));
    for (const dx of [-0.55, 0.55]) {
      add(G.box(1.02, 2.5, 0.14), wood, M(cx + dx, 1.72, zz + s * 0.06));
      add(G.box(0.72, 0.8, 0.14), glass, M(cx + dx, 2.3, zz + s * 0.075));
      add(G.box(0.72, 0.9, 0.05), '#74492A', M(cx + dx, 1.08, zz + s * 0.14));
      add(G.ico(0.06, 0), gold, M(cx + dx * 0.25, 1.7, zz + s * 0.17));
    }
    add(G.box(2.2, 0.42, 0.14), glassD, M(cx, 3.2, zz + s * 0.075));
    add(G.box(3.2, 0.2, 1.0), stone, M(cx, 0.1, zz + s * 0.7)); add(G.box(2.8, 0.2, 0.5), '#C9C2B4', M(cx, 0.3, zz + s * 0.45));
    // lanterns
    for (const dx of [-1.75, 1.75]) { add(G.box(0.2, 0.34, 0.2), '#2B2B2B', M(cx + dx, 2.75, zz + s * 0.22)); add(G.box(0.14, 0.22, 0.14), '#FFE9A6', M(cx + dx, 2.74, zz + s * 0.24)); }
    // potted topiary
    for (const dx of [-2.6, 2.6]) {
      add(G.cyl(0.36, 0.28, 0.5, 8), '#B5633F', M(cx + dx, 0.25, zz + s * 0.75));
      add(G.ico(0.42, 1), '#4C9F3A', M(cx + dx, 0.95, zz + s * 0.75)); add(G.ico(0.3, 1), '#5DB245', M(cx + dx, 1.5, zz + s * 0.75));
    }
    // porch: posts, pitched roof, valance
    const pz = zz + s * 1.75, pw = s > 0 ? 11.5 : 6.5;
    add(G.box(pw, 0.2, 3.7), roof, M(cx, 3.42, pz, s * 0.13, 0, 0));
    for (let k = 1; k < 4; k++) add(G.box(pw + 0.04, 0.06, 0.12), roofD, M(cx, 3.56 - k * 0.11, pz + s * (k * 0.9 - 1.75), s * 0.13, 0, 0));
    add(G.box(pw + 0.1, 0.16, 0.12), trim, M(cx, 3.14, pz + s * 1.82));
    const px = pw / 2 - 0.5;
    for (const dx of s > 0 ? [-px, -px / 3, px / 3, px] : [-px, px]) {
      add(G.box(0.2, 3.1, 0.2), trim, M(cx + dx, 1.6, pz + s * 1.6));
      add(G.box(0.34, 0.24, 0.34), trim, M(cx + dx, 0.12, pz + s * 1.6)); add(G.box(0.3, 0.14, 0.3), trim, M(cx + dx, 3.06, pz + s * 1.6));
    }
  }
  const group = new THREE.Group();
  const body = new THREE.Mesh(shadeByHeight(merge(parts), 0, 1.2, 0.86), propMat()); body.userData.shared = true;
  group.add(body);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 1.3), new THREE.MeshLambertMaterial({ map: textTexture(['MEDHAJ GOLF CLUB'], { w: 640, h: 128 }) }));
  sign.position.set(cx, 4.12, b.maxZ + 3.42); group.add(sign);
  const board = new THREE.Mesh(new THREE.BoxGeometry(6.7, 1.56, 0.12), new THREE.MeshLambertMaterial({ color: '#FFFFFF' }));
  board.position.set(cx, 4.12, b.maxZ + 3.35); group.add(board);
  const signBack = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 1.3), new THREE.MeshLambertMaterial({ color: '#4F2683' }));
  signBack.position.set(cx, 4.12, b.maxZ + 3.28); signBack.rotation.y = Math.PI; group.add(signBack);
  const sign2 = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 1.1), new THREE.MeshLambertMaterial({ map: textTexture(['THE 19TH HOLE']) }));
  sign2.position.set(cx, 4.02, b.minZ - 0.34); sign2.rotation.y = Math.PI; group.add(sign2);
  const board2 = new THREE.Mesh(new THREE.BoxGeometry(4.7, 1.36, 0.12), new THREE.MeshLambertMaterial({ color: '#FFFFFF' }));
  board2.position.set(cx, 4.02, b.minZ - 0.26); group.add(board2);
  return group;
}
function bridge() {
  const Bq = C.BRIDGE, wood = '#B07A46', woodL = '#C48D55', woodD = '#7E552F', parts = [];
  for (let z = -Bq.halfL + 0.18, i = 0; z <= Bq.halfL - 0.1; z += 0.36, i++) parts.push(part(G.box(Bq.halfW * 2 + 0.2, 0.07, 0.31), i % 3 === 0 ? woodL : wood, M(Bq.x, 0.075, Bq.z + z, 0, (hash01(i, 2) - 0.5) * 0.02, 0)));
  for (const s of [-1, 1]) {
    parts.push(part(G.box(0.2, 0.2, Bq.halfL * 2 + 0.3), woodD, M(Bq.x + s * (Bq.halfW + 0.02), 0.02, Bq.z)));
    for (let k = 0; k <= 4; k++) {
      const z = -Bq.halfL + (k / 4) * Bq.halfL * 2, ph = 0.98 + Math.sin((k / 4) * Math.PI) * 0.16;
      parts.push(part(G.box(0.15, ph + 0.15, 0.15), woodD, M(Bq.x + s * Bq.halfW, ph / 2, Bq.z + z)));
      parts.push(part(G.ico(0.11, 0), woodL, M(Bq.x + s * Bq.halfW, ph + 0.14, Bq.z + z)));
      if (k < 4) {
        const z1 = -Bq.halfL + ((k + 1) / 4) * Bq.halfL * 2, ph1 = 0.98 + Math.sin(((k + 1) / 4) * Math.PI) * 0.16, L = Math.hypot(z1 - z, ph1 - ph), a = Math.atan2(ph1 - ph, z1 - z);
        parts.push(part(G.box(0.1, 0.1, L + 0.04), wood, M(Bq.x + s * Bq.halfW, (ph + ph1) / 2 - 0.04, Bq.z + (z + z1) / 2, -a, 0, 0)));
        parts.push(part(G.box(0.07, 0.07, L), wood, M(Bq.x + s * Bq.halfW, (ph + ph1) / 2 - 0.5, Bq.z + (z + z1) / 2, -a, 0, 0)));
      }
    }
  }
  return new THREE.Mesh(merge(parts), propMat());
}
function propsMesh() {
  const parts = [], rng = mulberry32(9);
  const at = (p, m) => m.premultiply(M(p.x, 0, p.z, 0, p.yaw || 0, 0));
  for (const p of C.PROPS) {
    if (p.type === 'bench') {
      const w = '#B5803F', wd = '#9A6A33', iron = '#3A3A3A';
      for (const k of [-0.2, 0, 0.2]) parts.push(part(G.box(1.8, 0.05, 0.17), k ? w : wd, at(p, M(0, 0.48, k))));
      for (const k of [0.62, 0.8, 0.98]) parts.push(part(G.box(1.8, 0.14, 0.045), k === 0.8 ? wd : w, at(p, M(0, k, -0.33 - (k - 0.62) * 0.2, -0.2, 0, 0))));
      for (const s of [-0.78, 0.78]) {
        parts.push(part(G.box(0.07, 0.48, 0.07), iron, at(p, M(s, 0.24, 0.24)))); parts.push(part(G.box(0.07, 1.05, 0.07), iron, at(p, M(s, 0.52, -0.32, -0.12, 0, 0))));
        parts.push(part(G.box(0.07, 0.06, 0.62), iron, at(p, M(s, 0.66, -0.02))));
      }
    } else if (p.type === 'washer') {
      parts.push(part(G.cyl(0.05, 0.06, 1.0, 6), '#2E5E3A', M(p.x, 0.5, p.z)));
      parts.push(part(G.cyl(0.16, 0.2, 0.07, 8), '#3A3A3A', M(p.x, 0.035, p.z)));
      parts.push(part(G.box(0.3, 0.34, 0.2), COLORS.purple, M(p.x, 1.12, p.z, 0, p.yaw, 0)));
      parts.push(part(G.box(0.32, 0.05, 0.22), COLORS.gold, M(p.x, 1.31, p.z, 0, p.yaw, 0)));
      parts.push(part(G.cyl(0.03, 0.03, 0.16, 6), '#D9D9D9', M(p.x, 1.4, p.z)));
      parts.push(part(G.ico(0.05, 0), COLORS.gold, M(p.x, 1.5, p.z)));
      parts.push(part(G.box(0.2, 0.3, 0.03), '#FFFFFF', M(p.x, 0.86, p.z, 0, p.yaw, 0.1)));
    } else if (p.type === 'flagpole') {
      parts.push(part(G.cyl(0.3, 0.36, 0.3, 8), '#C9C2B4', M(p.x, 0.15, p.z)));
      parts.push(part(G.cyl(0.07, 0.1, 8.4, 8), '#F2F2F2', M(p.x, 4.2, p.z)));
      parts.push(part(G.ico(0.17, 1), COLORS.gold, M(p.x, 8.5, p.z)));
    }
  }
  // tee markers, hole signs, yardage stakes, bunker rakes
  for (const t of C.TEE_BOXES) {
    const px = -t.uz, pz = t.ux;
    for (const [s, col] of [[1, COLORS.purple], [-1, COLORS.gold]]) {
      const x = t.x + px * 2 * s + t.ux * 2, z = t.z + pz * 2 * s + t.uz * 2;
      parts.push(part(G.ico(0.15, 1), col, M(x, 0.15, z))); parts.push(part(G.cyl(0.17, 0.2, 0.04, 8), '#FFFFFF', M(x, 0.02, z)));
    }
  }
  for (const h of C.HOLES) for (const [d, col] of [[0.38, '#FFFFFF'], [0.68, '#E0483C']]) {
    const f = h.fairway, L1 = Math.hypot(f[1].x - f[0].x, f[1].z - f[0].z), L2 = Math.hypot(f[2].x - f[1].x, f[2].z - f[1].z), tt = d * (L1 + L2);
    const seg = tt < L1 ? 0 : 1, k = seg ? (tt - L1) / L2 : tt / L1, ax = f[seg].x + (f[seg + 1].x - f[seg].x) * k, az = f[seg].z + (f[seg + 1].z - f[seg].z) * k;
    const nx = -(f[seg + 1].z - f[seg].z), nz = f[seg + 1].x - f[seg].x, nl = Math.hypot(nx, nz), x = ax + (nx / nl) * (C.FAIRWAY_WIDTH / 2 + 1.1), z = az + (nz / nl) * (C.FAIRWAY_WIDTH / 2 + 1.1);
    if (C.surfaceAt(x, z) !== 'rough') continue;
    parts.push(part(G.cyl(0.05, 0.05, 0.75, 6), '#F4F4F0', M(x, 0.37, z))); parts.push(part(G.cyl(0.055, 0.055, 0.2, 6), col, M(x, 0.62, z)));
  }
  for (const b of C.BUNKERS) {
    const a = hash01(b.x, b.z) * 6.28, x = b.x + Math.cos(a) * (b.r + 1.5), z = b.z + Math.sin(a) * (b.r + 1.5);
    if (C.surfaceAt(x, z) === 'water') continue;
    const m = (mm) => mm.premultiply(M(x, 0, z, 0, a + 0.6, 0));
    parts.push(part(G.cyl(0.018, 0.018, 1.6, 5), '#C7A46A', m(M(0, 0.06, 0, Math.PI / 2 - 0.04, 0, 0))));
    parts.push(part(G.box(0.5, 0.03, 0.05), '#2E7D4F', m(M(0, 0.04, 0.8))));
    for (let k = -2; k <= 2; k++) parts.push(part(G.box(0.02, 0.07, 0.02), '#2E7D4F', m(M(k * 0.1, 0.02, 0.82))));
  }
  // lily pads with lotus blooms, cattails round the pond
  for (const p of C.PONDS) {
    for (let i = 0; i < 12; i++) {
      const a = rng() * 6.28, d = 0.25 + rng() * 0.62, x = p.x + Math.cos(a) * p.rx * d, z = p.z + Math.sin(a) * p.rz * d, r = 0.32 + rng() * 0.25;
      parts.push(part(new THREE.CylinderGeometry(r, r, 0.02, 9, 1, false, 0.5, 5.6), i % 2 ? '#4FA347' : '#5DB552', M(x, 0.095, z, 0, rng() * 6, 0)));
      if (i % 3 === 0) { parts.push(part(G.cone(0.13, 0.16, 6), '#FF9CC5', M(x, 0.19, z, Math.PI, 0, 0))); parts.push(part(G.ico(0.05, 0), '#FFE45C', M(x, 0.2, z))); }
    }
    for (let i = 0; i < 46; i++) {
      const a = rng() * 6.28, k = 1.02 + rng() * 0.09, x = p.x + Math.cos(a) * p.rx * k, z = p.z + Math.sin(a) * p.rz * k, h = 0.9 + rng() * 0.7;
      const lx = (rng() - 0.5) * 0.25, lz = (rng() - 0.5) * 0.25;
      parts.push(part(G.cone(0.035, h, 4), rng() < 0.5 ? '#5E9A38' : '#6FAE42', M(x, h / 2, z, lz, 0, -lx)));
      if (i % 3 === 0) parts.push(part(G.cyl(0.04, 0.04, 0.2, 6), '#6B4428', M(x + lx * h * 0.42, h * 0.86, z + lz * h * 0.42, lz, 0, -lx)));
    }
  }
  return new THREE.Mesh(merge(parts), propMat());
}
function mushroomGeo() {
  return merge([
    part(G.cyl(0.035, 0.05, 0.13, 6), '#F4EEDD', M(0, 0.065, 0)),
    part(G.sph(0.11, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), '#E24A3B', M(0, 0.12, 0, 0, 0, 0, 1, 0.75, 1)),
    part(G.ico(0.022, 0), '#FFFFFF', M(0.05, 0.185, 0.02)), part(G.ico(0.018, 0), '#FFFFFF', M(-0.04, 0.18, -0.045)), part(G.ico(0.02, 0), '#FFFFFF', M(-0.02, 0.2, 0.05)),
  ]);
}
function bannerTexture() {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 160;
  const g = cv.getContext('2d');
  g.fillStyle = '#4F2683'; g.fillRect(0, 0, 256, 160); g.fillStyle = '#FFC62F'; g.fillRect(0, 0, 256, 22); g.fillRect(0, 138, 256, 22);
  g.fillStyle = '#FFFFFF'; g.font = '110px Anton, Impact, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('M', 128, 86);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

// ------------------------------------------------------------------ hole flags
function flagTexture(n, golden) {
  const cv = document.createElement('canvas'); cv.width = 128; cv.height = 96;
  const g = cv.getContext('2d');
  g.fillStyle = golden ? '#FFC62F' : '#FFE31A'; g.fillRect(0, 0, 128, 96);
  if (golden) { g.fillStyle = 'rgba(255,255,255,0.35)'; for (let i = 0; i < 6; i++) g.fillRect(i * 24, 0, 8, 96); }
  else { g.fillStyle = '#F2C200'; g.fillRect(0, 0, 128, 10); g.fillRect(0, 86, 128, 10); }
  g.fillStyle = golden ? '#4F2683' : '#3B3D92'; g.font = '72px Anton, Impact, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(n), 64, 52);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function holeFlag(h) {
  const group = new THREE.Group();
  group.position.set(h.cup.x, 0, h.cup.z);
  const poleParts = [part(G.cyl(0.028, 0.03, 2.7, 7), '#FFFFFF', M(0, 1.35, 0)), part(G.ico(0.05, 1), COLORS.gold, M(0, 2.73, 0))];
  for (let y = 0.3; y < 2.5; y += 0.5) poleParts.push(part(G.cyl(0.032, 0.032, 0.18, 7), '#D2312D', M(0, y, 0)));
  poleParts.push(part(new THREE.TorusGeometry(0.17, 0.02, 4, 16), '#FFFFFF', M(0, 0.012, 0, Math.PI / 2, 0, 0)));
  const pole = new THREE.Mesh(merge(poleParts), propMat()); pole.userData.shared = true; group.add(pole);
  const cup = new THREE.Mesh(new THREE.CircleGeometry(0.16, 16), new THREE.MeshBasicMaterial({ color: '#10160E' }));
  cup.rotation.x = -Math.PI / 2; cup.position.y = 0.016; group.add(cup);
  const flagGeo = new THREE.PlaneGeometry(0.95, 0.62, 8, 2); flagGeo.translate(0.475, 0, 0);
  const tex = flagTexture(h.n, false), texGold = flagTexture(h.n, true);
  const mirrored = (t) => { const m = t.clone(); m.wrapS = THREE.RepeatWrapping; m.repeat.x = -1; m.offset.x = 1; m.needsUpdate = true; return m; };
  const texB = mirrored(tex), texGoldB = mirrored(texGold);
  const flagMat = new THREE.MeshLambertMaterial({ map: tex, side: THREE.FrontSide });
  const flagMatB = new THREE.MeshLambertMaterial({ map: texB, side: THREE.BackSide });
  const flag = new THREE.Mesh(flagGeo, flagMat); flag.position.set(0.03, 2.3, 0); group.add(flag);
  const flagB = new THREE.Mesh(flagGeo, flagMatB); flagB.position.copy(flag.position); group.add(flagB);
  // golden-pin beacon (hidden by default): a soft tapering shaft of light
  const gcv = document.createElement('canvas'); gcv.width = 4; gcv.height = 128;
  const gg = gcv.getContext('2d'), grad = gg.createLinearGradient(0, 128, 0, 0);
  grad.addColorStop(0, '#ffffff'); grad.addColorStop(0.1, '#8a8a8a'); grad.addColorStop(0.45, '#242424'); grad.addColorStop(1, '#000000');
  gg.fillStyle = grad; gg.fillRect(0, 0, 4, 128);
  const fade = new THREE.CanvasTexture(gcv);
  const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 1.3, 40, 20, 1, true),
    new THREE.MeshBasicMaterial({ color: '#FFB300', alphaMap: fade, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  beacon.position.y = 20; beacon.visible = false; beacon.userData.noAO = true; group.add(beacon);
  const glow = new THREE.Mesh(new THREE.CircleGeometry(2.4, 28), new THREE.MeshBasicMaterial({ color: '#FFC62F', transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  glow.rotation.x = -Math.PI / 2; glow.position.y = 0.03; glow.visible = false; glow.userData.noAO = true; group.add(glow);
  const base = flagGeo.attributes.position.array.slice();
  return {
    group, flag, beacon, tex, texGold, texB, texGoldB, fade,
    setGolden(on) { flagMat.map = on ? texGold : tex; flagMatB.map = on ? texGoldB : texB; flagMat.needsUpdate = flagMatB.needsUpdate = true; beacon.visible = on; glow.visible = on; },
    update(t) {
      const a = flagGeo.attributes.position, w = WIND.uStrength.value;
      for (let i = 0; i < a.count; i++) {
        const x = base[i * 3], y = base[i * 3 + 1];
        a.setZ(i, (Math.sin(t * 5.2 + x * 5.5 + h.n) * 0.085 + Math.sin(t * 8.1 + x * 9 + y * 4) * 0.025) * x * w);
        a.setY(i, y - x * x * 0.07 + Math.sin(t * 4.1 + x * 4 + h.n) * 0.02 * x);
      }
      a.needsUpdate = true;
      if (beacon.visible) { beacon.material.opacity = 0.3 + 0.1 * Math.sin(t * 3); glow.material.opacity = 0.2 + 0.08 * Math.sin(t * 3 + 1); }
    },
  };
}

/**
 * Build the whole course into `scene`.
 * opts.quality: 'high' (real-time sun shadows, dense grass, full-detail foliage) | 'low' (mobile-friendly). Default: auto (touch → low).
 * Returns { root, quality, update(dt, t), setGoldenPin(n|null), setHoleActive(n, on), setShadowFocus(x, z), flagObjects, groundSize,
 *           sunDirection, setWind(strength), grassAt(x, z), dispose() }.
 * Call setShadowFocus(focus.x, focus.z) every frame so the sun's shadow box follows the action (no-op on 'low').
 * Also sets renderer tone mapping + shadow map; game.js should not override those.
 */
export function buildCourse(scene, renderer, opts = {}) {
  const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse) and (hover: none)').matches;
  const req = opts.quality;
  const quality = req === 'high' || req === 'low' ? req : (coarse ? 'low' : 'high');
  const high = quality === 'high';
  setAssetQuality(quality);
  if (renderer) {
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = high;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  }
  scene.background = new THREE.Color(SKY.haze);
  scene.fog = new THREE.FogExp2(SKY.haze, high ? 0.0041 : 0.0044);

  const root = new THREE.Group();
  root.name = 'courseRoot';
  scene.add(root);
  const extraTextures = [], disposers = [];
  const flat = propMat();
  const mark = (o) => { o.userData.shared = true; return o; };       // uses a shared material: don't dispose it
  const shadowy = (o, cast = true, recv = false) => { o.castShadow = high && cast; o.receiveShadow = high && recv; return o; };

  // ---- light: warm sun, bright cool sky fill (soft, never-black shadows)
  const hemi = new THREE.HemisphereLight(LIGHT.hemiSky, LIGHT.hemiGround, LIGHT.hemi);
  root.add(hemi);
  const sun = new THREE.DirectionalLight(LIGHT.sunColor, LIGHT.sun);
  sun.position.copy(SUN_DIR).multiplyScalar(110);
  root.add(sun); root.add(sun.target);
  const SHADOW_HALF = 46;
  if (high) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera; sc.left = -SHADOW_HALF; sc.right = SHADOW_HALF; sc.top = SHADOW_HALF; sc.bottom = -SHADOW_HALF; sc.near = 10; sc.far = 260;
    sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.05; sun.shadow.radius = 3.2;
    if ('intensity' in sun.shadow) sun.shadow.intensity = 0.9;
  }
  const sky = createSky({ clouds: 1 }); root.add(sky.mesh); disposers.push(() => sky.dispose());
  let envRT = null;
  scene.environment = null;
  if (high && renderer) {
    // soft image-based fill from our own sky for the PBR characters and props
    const pm = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene(), envSky = createSky({ clouds: 0, follow: false });
    envScene.add(envSky.mesh);
    const groundDisk = new THREE.Mesh(new THREE.CircleGeometry(280, 24), new THREE.MeshBasicMaterial({ color: '#5E9E42' }));
    groundDisk.rotation.x = -Math.PI / 2; groundDisk.position.y = -2; envScene.add(groundDisk);
    envRT = pm.fromScene(envScene, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.42;
    pm.dispose(); envSky.dispose(); groundDisk.geometry.dispose(); groundDisk.material.dispose();
  }

  // ---- ground: painted texture on the rolling heightfield
  const tex = new THREE.CanvasTexture(paintGround({ size: high ? 4096 : 2048 }));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 4;
  extraTextures.push(tex);
  const gw = GROUND.maxX - GROUND.minX, gd = GROUND.maxZ - GROUND.minZ;
  const groundGeo = new THREE.PlaneGeometry(gw, gd, high ? 300 : 150, high ? 230 : 115); groundGeo.rotateX(-Math.PI / 2);
  {
    const gp = groundGeo.attributes.position, cx0 = (GROUND.minX + GROUND.maxX) / 2, cz0 = (GROUND.minZ + GROUND.maxZ) / 2;
    for (let i = 0; i < gp.count; i++) gp.setY(i, heightAt(gp.getX(i) + cx0, gp.getZ(i) + cz0));
    groundGeo.computeVertexNormals();
  }
  const groundMat = new THREE.MeshLambertMaterial({ map: tex });
  {
    // tiling micro-detail so mown turf never reads as flat paint up close
    const dc = document.createElement('canvas'); dc.width = dc.height = 256; const dg = dc.getContext('2d'); const dr = mulberry32(88);
    dg.fillStyle = '#808080'; dg.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 5200; i++) { const v = 96 + Math.floor(dr() * 76); dg.fillStyle = `rgb(${v},${v},${v})`; const x = dr() * 256, y = dr() * 256; dg.fillRect(x, y, 1 + dr() * 1.5, 3 + dr() * 7); }
    const detail = new THREE.CanvasTexture(dc); detail.wrapS = detail.wrapT = THREE.RepeatWrapping; detail.anisotropy = 8;
    extraTextures.push(detail);
    groundMat.onBeforeCompile = (sh) => {
      sh.uniforms.uDetail = { value: detail };
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D uDetail;')
        .replace('#include <map_fragment>', '#include <map_fragment>\n  { float dd = texture2D(uDetail, vMapUv * 120.0).r; float dd2 = texture2D(uDetail, vMapUv * 27.0 + 0.37).r; diffuseColor.rgb *= 0.86 + 0.2 * dd + 0.1 * dd2; }');
    };
    groundMat.customProgramCacheKey = () => 'medhaj-ground';
  }
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.position.set((GROUND.minX + GROUND.maxX) / 2, 0, (GROUND.minZ + GROUND.maxZ) / 2);
  ground.receiveShadow = high; ground.name = 'ground';
  root.add(ground);

  // ---- rolling hills beyond the painted world (faceted, fading into the haze)
  {
    const step = high ? 10 : 16, ext = 560, n = Math.round((ext * 2) / step), pos = [], col = [], cA = new THREE.Color('#5E9C4A'), cB = new THREE.Color('#79B258'), cC = new THREE.Color('#4C8846'), cHaze = new THREE.Color('#A9C8B4'), c = new THREE.Color();
    const hAt = (x, z) => { const inPaint = x > GROUND.minX && x < GROUND.maxX && z > GROUND.minZ && z < GROUND.maxZ; return inPaint ? farHeight(x, z) - 1.2 : farHeight(x, z); };
    const push = (x, z) => {
      pos.push(x, hAt(x, z), z);
      const k = vnoise(x / 60 + 1.7, z / 60 - 9.2), k2 = vnoise(x / 23 + 4.1, z / 23 + 2.3);
      c.copy(cA).lerp(k > 0.5 ? cB : cC, Math.abs(k - 0.5) * 1.6).multiplyScalar(0.9 + k2 * 0.2);
      const outD = Math.max(GROUND.minX - x, x - GROUND.maxX, GROUND.minZ - z, z - GROUND.maxZ, 0);
      c.lerp(cHaze, sstep(30, 330, outD) * 0.55); col.push(c.r, c.g, c.b);
    };
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x0 = -ext + i * step, z0 = -ext + j * step, x1 = x0 + step, z1 = z0 + step;
      if (x0 > GROUND.minX + 2 && x1 < GROUND.maxX - 2 && z0 > GROUND.minZ + 2 && z1 < GROUND.maxZ - 2) continue;   // hidden under the course
      push(x0, z0); push(x0, z1); push(x1, z0); push(x1, z0); push(x0, z1); push(x1, z1);
    }
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); fg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); fg.computeVertexNormals();
    const far = mark(new THREE.Mesh(fg, flat)); far.name = 'farHills'; far.receiveShadow = false;
    root.add(far);
  }

  // ---- foliage
  const TREE_KINDS = ['oak', 'maple', 'blossom', 'birch', 'poplar', 'fir'];
  const tiers = [high ? buildSpecies({ lod: 0 }) : buildSpecies({ lod: 1 }), buildSpecies({ lod: high ? 1 : 2, only: TREE_KINDS }), buildSpecies({ lod: 2, only: TREE_KINDS })];
  const species = tiers[0];
  const leafMats = new Map(), solidMat = foliageMaterial({ wind: false });
  const leafMatFor = (ref) => { const k = Math.round(ref * 2) / 2; if (!leafMats.has(k)) leafMats.set(k, foliageMaterial({ wind: true, heightRef: k, sway: 0.016 * k, flutter: k < 2 ? 0.014 : 0.03 })); return leafMats.get(k); };
  const place = (sp, list, tintFn, far = false) => {
    if (!list.length) return;
    // far scenery never reaches the shadow box or shows AO: keep it out of both passes
    const solid = instanced(sp.solid, list, solidMat, tintFn); solid.castShadow = high && !far; solid.receiveShadow = high && !far; solid.userData.noAO = far; root.add(solid);
    const leaves = instanced(sp.leaves, list, leafMatFor(sp.windRef), tintFn); leaves.castShadow = false; leaves.receiveShadow = false; leaves.userData.noAO = true; root.add(leaves);
  };
  const B = C.BOUNDS;
  const outDist = (t) => Math.max(B.minX - t.x, t.x - B.maxX, B.minZ - t.z, t.z - B.maxZ, 0);
  const pickSpecies = (t) => {
    const h = hash01(t.x, t.z, 1), h2 = hash01(t.z, t.x, 2);
    if (t.kind === 'pine') return 'fir';
    if (t.kind === 'tall') return h < 0.34 ? 'poplar' : 'birch';
    if (h < 0.16) return 'maple';
    if (h2 < 0.11) return 'blossom';
    return 'oak';
  };
  const treeInst = (t) => ({ x: t.x, z: t.z, y: farHeight(t.x, t.z) - 0.06, rot: t.rot, s: t.s, sy: 0.92 + hash01(t.x, t.z, 5) * 0.2, h: hash01(t.x, t.z, 7) });
  const groups = {};
  const addTree = (t, name, tier) => { const key = name + ':' + tier; (groups[key] || (groups[key] = [])).push(treeInst(t)); };
  for (const t of C.TREES) addTree(t, pickSpecies(t), t.inside ? 0 : (outDist(t) > 22 ? 2 : 1));
  // extra scenery forest on the far hills (visual only, well outside the fence)
  {
    const rng = mulberry32(8181), want = high ? 680 : 260;
    for (let i = 0, n = 0; i < want * 12 && n < want; i++) {
      const x = (rng() - 0.5) * 640, z = (rng() - 0.5) * 560;
      const out = Math.max(B.minX - x, x - B.maxX, B.minZ - z, z - B.maxZ);
      if (out < 34 || out > 190) continue;
      if (vnoise(x / 46 + 3.3, z / 46 - 1.1) < 0.43 + out * 0.0008) continue;
      const r = rng(), kind = r < 0.5 ? 'round' : r < 0.82 ? 'pine' : 'tall';
      addTree({ x, z, kind, s: 1.2 + rng() * 0.8, rot: rng() * 6.28 }, pickSpecies({ x, z, kind }), 2); n++;
    }
  }
  const tintOf = (sp) => (t) => sp.tints[Math.floor(t.h * sp.tints.length) % sp.tints.length];
  for (const key of Object.keys(groups)) {
    const [name, tier] = key.split(':'); const sp = tiers[Number(tier)][name];
    place(sp, groups[key], tintOf(sp), Number(tier) === 2);
  }
  // bushes: 40 % flowering
  {
    const plain = [], flowering = [];
    for (const b of C.BUSHES) { const inst = { x: b.x, z: b.z, y: heightAt(b.x, b.z) - 0.04, rot: b.rot, s: b.s, h: hash01(b.x, b.z, 7) }; (hash01(b.x, b.z, 9) < 0.42 ? flowering : plain).push(inst); }
    place(species.bush, plain, tintOf(species.bush)); place(species.flowerBush, flowering, tintOf(species.flowerBush));
  }
  for (const set of tiers) for (const k of Object.keys(set)) disposers.push(() => { set[k].solid.dispose(); set[k].leaves.dispose(); });
  // hedges: clipped, leafy, one merged mesh (+ a cheap core that casts the shadow)
  if (C.HEDGES.length) {
    const hg = hedgeGeos();
    const core = new THREE.Mesh(hg.core, solidMat); shadowy(core, true, true); root.add(core);
    const shell = new THREE.Mesh(hg.shell, leafMatFor(1.5)); shell.userData.noAO = true; shell.receiveShadow = high; root.add(shell);
  }
  // undergrowth: ferns hugging the groves (visual only, walk-through)
  {
    const rng = mulberry32(7373), list = [];
    for (const t of C.TREES) {
      if (!t.inside) continue;
      const n = high ? 2 + Math.floor(rng() * 3) : 1 + Math.floor(rng() * 2);
      for (let i = 0; i < n; i++) {
        const a = rng() * 6.28, d = 0.9 + rng() * 2.6, x = t.x + Math.cos(a) * d, z = t.z + Math.sin(a) * d;
        if (grassAt(x, z) < 0.7) continue;
        list.push({ x, z, y: heightAt(x, z), rot: rng() * 6.28, s: 0.7 + rng() * 0.6, h: rng() });
      }
    }
    if (list.length) {
      const ferns = instanced(fernGeometry(), list, leafMatFor(1), (t) => ['#5E9E48', '#6AA84E', '#549246', '#76B054'][Math.floor(t.h * 4)]);
      ferns.userData.noAO = true; ferns.receiveShadow = high; root.add(ferns);
    }
  }
  // toadstools at the feet of a few trees
  {
    const rng = mulberry32(5151), list = [];
    for (const t of C.TREES) {
      if (!t.inside || rng() > 0.4) continue;
      const n = 1 + Math.floor(rng() * 3), a0 = rng() * 6.28;
      for (let i = 0; i < n; i++) { const a = a0 + i * 0.5, d = 0.55 + rng() * 0.5, x = t.x + Math.cos(a) * d, z = t.z + Math.sin(a) * d; list.push({ x, z, y: heightAt(x, z), rot: rng() * 6.28, s: 0.9 + rng() * 1.3, rx: (rng() - 0.5) * 0.3 }); }
    }
    if (list.length) root.add(shadowy(mark(instanced(mushroomGeo(), list, flat)), false, false));
  }

  const fence = fenceGeos();
  root.add(shadowy(mark(new THREE.Mesh(fence.rails, flat))));
  root.add(shadowy(mark(instanced(fence.postGeo, fence.posts, flat))));

  // ---- grass carpet + wildflowers (finds the camera by itself)
  const grass = createGrass({ high, groundTexture: tex }); root.add(grass.group); disposers.push(() => grass.dispose());

  // ---- built things
  const ch = clubhouse(); ch.traverse((o) => { if (o.isMesh) shadowy(o, true, true); }); root.add(ch);
  root.add(shadowy(mark(bridge()), true, true));
  root.add(shadowy(mark(propsMesh()), true, false));
  root.add(shadowy(mark(new THREE.Mesh(rocksGeo(), flat)), true, true));
  const lips = new THREE.Mesh(lipGeo(), new THREE.MeshLambertMaterial({ vertexColors: true })); shadowy(lips, true, true); root.add(lips);
  // the club banner on the flagpole
  const banners = [];
  {
    const btex = bannerTexture(); extraTextures.push(btex);
    for (const p of C.PROPS) {
      if (p.type !== 'flagpole') continue;
      const geo = new THREE.PlaneGeometry(2.2, 1.35, 10, 3); geo.translate(1.1, 0, 0);
      const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: btex, side: THREE.DoubleSide, emissive: '#2A1450', emissiveIntensity: 0.6 }));
      m.position.set(p.x + 0.08, 7.55, p.z); m.rotation.y = -0.5; shadowy(m, true, false); root.add(m);
      banners.push({ geo, base: geo.attributes.position.array.slice() });
    }
  }
  const water = createWater(); root.add(water.group); disposers.push(() => water.dispose());

  const flags = {};
  for (const h of C.HOLES) {
    const f = holeFlag(h);
    flags[h.n] = f;
    for (const t of [f.tex, f.texGold, f.texB, f.texGoldB, f.fade]) if (t) extraTextures.push(t);
    f.group.traverse((o) => { if (o.isMesh && !o.userData.noAO && o.material.type !== 'MeshBasicMaterial') shadowy(o); });
    root.add(f.group);
  }

  const texel = (SHADOW_HALF * 2) / 2048;
  const sunOff = SUN_DIR.clone().multiplyScalar(110);
  return {
    root,
    quality,
    flagObjects: flags,
    groundSize: { w: gw, d: gd },
    /** Unit vector toward the sun (world space) – use for the first-person overlay light. */
    sunDirection: SUN_DIR.clone(),
    sun, hemi,
    /** 0 = dead calm … 1 = default breeze … 2 = gusty. Affects grass, leaves, flags. */
    setWind(strength) { WIND.uStrength.value = Math.max(0, strength); },
    /** Grass height factor at a point (0 on mown turf, ~1 in the rough, up to 1.7 by trees). */
    grassAt,
    setGoldenPin(n) { for (const k in flags) flags[k].setGolden(Number(k) === n); },
    /** Hide/show a hole's flag + cup (inactive holes in small rooms, FIXES_R1 §B5). */
    setHoleActive(n, on) { const f = flags[n]; if (f) f.group.visible = !!on; },
    setShadowFocus(x, z) {
      if (!high) return;
      const sx = Math.round(x / texel) * texel, sz = Math.round(z / texel) * texel; // snap → no shimmer
      sun.target.position.set(sx, 0, sz);
      sun.position.set(sx + sunOff.x, sunOff.y, sz + sunOff.z);
    },
    update(dt, t) {
      WIND.uTime.value = t;
      sky.update(t); water.update(t);
      for (const k in flags) if (flags[k].group.visible) flags[k].update(t);
      for (const b of banners) {
        const a = b.geo.attributes.position, w = WIND.uStrength.value;
        for (let i = 0; i < a.count; i++) { const x = b.base[i * 3], y = b.base[i * 3 + 1]; a.setZ(i, (Math.sin(t * 3.4 + x * 2.6) * 0.16 + Math.sin(t * 5.7 + x * 5 + y * 3) * 0.04) * x * 0.5 * w); a.setY(i, y - x * x * 0.035); }
        a.needsUpdate = true;
      }
    },
    dispose() {
      const seenMat = new Set(), seenTex = new Set();
      for (const d of disposers) d();
      root.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.isInstancedMesh && typeof o.dispose === 'function') o.dispose();
        if (!o.material || o.userData.shared) return;
        for (const mat of Array.isArray(o.material) ? o.material : [o.material]) {
          if (!mat || mat === flat || seenMat.has(mat)) continue;
          seenMat.add(mat);
          if (mat.map && !seenTex.has(mat.map)) { seenTex.add(mat.map); mat.map.dispose(); }
          mat.dispose();
        }
      });
      for (const t of extraTextures) if (t && !seenTex.has(t)) { seenTex.add(t); t.dispose(); }
      if (sun.shadow?.map) sun.shadow.map.dispose();
      if (envRT) { envRT.dispose(); if (scene.environment === envRT.texture) scene.environment = null; }
      root.removeFromParent();
    },
  };
}
