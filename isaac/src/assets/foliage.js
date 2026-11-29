// MEDHAJ — lush stylized foliage. Built by Claude.
//
// Crowns are real geometry, not alpha cards: a dark inner "core" blob for depth, wrapped in a shell of chunky
// leaf sprigs whose vertex colours carry baked light (bright warm tips, cool dark interiors, darker undersides).
// That gives fluffy, layered canopies with clean anti-aliased edges and no ambient-occlusion smearing.
// Each species = two meshes: `solid` (trunk + cores: static, casts the shadow) and `leaves` (the shell: sways
// and flutters in the wind). Per-instance colour tints the leaves, never the bark.
import * as THREE from 'three';
import { mulberry32 } from './courseData.js';
import { WIND } from './wind.js';
export { WIND };

/**
 * Patch any material so vertices sway with wind (kept for compatibility; used by flags/reeds).
 * heightRef: local height where sway is full strength. amp: max sway in metres.
 */
export function addWind(material, { heightRef = 1, amp = 0.12, freq = 1.6 } = {}) {
  material.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = WIND.uTime; sh.uniforms.uWindStrength = WIND.uStrength;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uWindStrength;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          vec3 wpos = vec3(0.0);
          #ifdef USE_INSTANCING
            wpos = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          #else
            wpos = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          #endif
          float hk = clamp(position.y / ${heightRef.toFixed(3)}, 0.0, 1.0);
          hk = hk * hk;
          float ph = uTime * ${freq.toFixed(3)} + wpos.x * 0.21 + wpos.z * 0.17 + position.x * 0.5;
          float gust = 0.65 + 0.35 * sin(uTime * 0.37 + wpos.x * 0.03);
          transformed.x += sin(ph + position.y * 0.6) * ${amp.toFixed(3)} * hk * gust * uWindStrength;
          transformed.z += cos(ph * 0.83 + position.x * 0.9) * ${(amp * 0.6).toFixed(3)} * hk * gust * uWindStrength;
        }`);
  };
  material.customProgramCacheKey = () => `wind-${heightRef}-${amp}-${freq}`;
  return material;
}

// ------------------------------------------------------------------ geometry builder
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _n = new THREE.Vector3();
export class FoliageBuilder {
  constructor() { this.pos = []; this.nor = []; this.col = []; this.leaf = []; }
  /** one vertex: position, normal, colour [r,g,b], leaf (tipWeight, phase, tintAmount) */
  v(p, n, c, tip = 0, phase = 0, tint = 1) {
    this.pos.push(p.x, p.y, p.z); this.nor.push(n.x, n.y, n.z); this.col.push(c[0], c[1], c[2]); this.leaf.push(tip, phase, tint);
  }
  /** bake a three geometry (smooth normals kept) with a per-vertex colour function */
  mesh(geo, matrix, colorFn, tint = 1) {
    const g = geo.index ? geo.toNonIndexed() : geo; if (matrix) g.applyMatrix4(matrix);
    const p = g.attributes.position, n = g.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      _a.fromBufferAttribute(p, i); _n.fromBufferAttribute(n, i).normalize();
      this.v(_a, _n, colorFn(_a, _n), 0, 0, tint);
    }
    if (g !== geo) g.dispose(); geo.dispose();
  }
  get triangles() { return this.pos.length / 9; }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aLeaf', new THREE.Float32BufferAttribute(this.leaf, 3));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}
const mat4 = (x, y, z, sx = 1, sy = sx, sz = sx, ry = 0) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(sx, sy, sz));
const brd = (b) => [b.r, b.r * (b.ry ?? 0.85), b.r * (b.rz ?? 1)];
function insideBlob(p, b, k) { const [rx, ry, rz] = brd(b); const dx = (p.x - b.x) / (rx * k), dy = (p.y - b.y) / (ry * k), dz = (p.z - b.z) / (rz * k); return dx * dx + dy * dy + dz * dz < 1; }

/**
 * Wrap blobs [{x,y,z,r,ry?,rz?}] in a shell of leaf sprigs.
 * opts: density (sprigs / m²), size [min,max] leaf length, width (× length), leaves per sprig, droop, lift,
 *       bottomDark (brightness under the crown), seed, tint (0/1), skipUnder (drop sprigs on the hidden underside),
 *       blossom: { chance, color } → sprinkle untinted bright blossoms.
 */
export function leafShell(B, blobs, opts = {}) {
  const { density = 12, size = [0.3, 0.44], width = 0.8, leaves = 3, droop = 0.25, lift = 0.4, bottomDark = 0.6,
    seed = 1, tint = 1, skipUnder = 0.55, blossom = null, warm = [1.1, 1.05, 0.9], cool = [0.74, 0.8, 0.84], bright = 1 } = opts;
  const rng = mulberry32(seed);
  let minY = Infinity, maxY = -Infinity, cx = 0, cy = 0, cz = 0, wsum = 0;
  for (const b of blobs) { const [, ry] = brd(b); minY = Math.min(minY, b.y - ry); maxY = Math.max(maxY, b.y + ry); const w = b.r ** 3; cx += b.x * w; cy += b.y * w; cz += b.z * w; wsum += w; }
  cx /= wsum; cy /= wsum; cz /= wsum;
  const u = new THREE.Vector3(), p = new THREE.Vector3(), nrm = new THREE.Vector3(), t1 = new THREE.Vector3(), t2 = new THREE.Vector3(), d = new THREE.Vector3(), side = new THREE.Vector3();
  const fanN = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), X = new THREE.Vector3(1, 0, 0), q = new THREE.Vector3(), m1 = new THREE.Vector3(), m2 = new THREE.Vector3(), tipP = new THREE.Vector3();
  for (const b of blobs) {
    const [rx, ry, rz] = brd(b);
    const pw = 1.6, area = 4 * Math.PI * Math.pow((Math.pow(rx * ry, pw) + Math.pow(rx * rz, pw) + Math.pow(ry * rz, pw)) / 3, 1 / pw);
    const count = Math.max(6, Math.round(area * density * (b.dens ?? 1)));
    const off = rng() * 10;
    for (let k = 0; k < count; k++) {
      // jittered Fibonacci sphere → even cover
      const yy = 1 - ((k + 0.5) / count) * 2, rr = Math.sqrt(Math.max(0, 1 - yy * yy)), th = k * 2.39996 + off + (rng() - 0.5) * 0.5;
      u.set(Math.cos(th) * rr, yy + (rng() - 0.5) * 0.12, Math.sin(th) * rr).normalize();
      if (u.y < -skipUnder && rng() < 0.8) continue;
      const depth = 0.88 + rng() * 0.2;
      p.set(b.x + u.x * rx * depth, b.y + u.y * ry * depth, b.z + u.z * rz * depth);
      let hidden = false;
      for (const o of blobs) if (o !== b && insideBlob(p, o, 0.86)) { hidden = true; break; }
      if (hidden) continue;
      nrm.set(u.x / rx, u.y / ry, u.z / rz).normalize();
      t1.copy(nrm).cross(Math.abs(nrm.y) > 0.92 ? X : up).normalize(); t2.copy(nrm).cross(t1).normalize();
      // one shading normal per sprig: mostly "which way does this part of the crown face", lifted toward the sky
      q.set(p.x - cx, p.y - cy, p.z - cz).normalize();
      fanN.copy(nrm).multiplyScalar(0.5).addScaledVector(q, 0.5).addScaledVector(up, 0.32);
      fanN.x += (rng() - 0.5) * 0.36; fanN.y += (rng() - 0.5) * 0.3; fanN.z += (rng() - 0.5) * 0.36; fanN.normalize();
      const yk = Math.max(0, Math.min(1, (p.y - minY) / Math.max(0.01, maxY - minY)));
      const shade = (bottomDark + (1 - bottomDark) * Math.pow(yk, 0.75)) * (0.74 + rng() * 0.46) * (0.82 + 0.18 * (depth - 0.88) / 0.2) * bright;
      const phase = rng();
      const main = rng() * Math.PI * 2, L0 = (size[0] + rng() * (size[1] - size[0])) * (b.leaf ?? 1);
      const isBlossom = blossom && rng() < blossom.chance && u.y > -0.25;
      const n = isBlossom ? 1 : leaves;
      for (let i = 0; i < n; i++) {
        const phi = main + (i - (n - 1) / 2) * 1.05 + (rng() - 0.5) * 0.4, L = L0 * (0.82 + rng() * 0.3), W = L * width;
        d.copy(t1).multiplyScalar(Math.cos(phi)).addScaledVector(t2, Math.sin(phi)).multiplyScalar(0.8).addScaledVector(nrm, lift);
        d.y -= droop; d.normalize();
        side.copy(d).cross(nrm).normalize();
        if (isBlossom) {
          // a small bright star of petals sitting proud of the leaves (untinted)
          const c = blossom.color, s = L0 * 0.34;
          q.copy(p).addScaledVector(nrm, 0.07);
          for (let e = 0; e < 3; e++) {
            const a0 = (e / 3) * Math.PI * 2 + main, a1 = a0 + 1.2;
            m1.copy(q).addScaledVector(t1, Math.cos(a0) * s).addScaledVector(t2, Math.sin(a0) * s);
            m2.copy(q).addScaledVector(t1, Math.cos(a1) * s).addScaledVector(t2, Math.sin(a1) * s);
            const cc = [c[0] * (0.92 + rng() * 0.12), c[1] * (0.92 + rng() * 0.12), c[2] * (0.92 + rng() * 0.12)];
            tipP.copy(q).addScaledVector(nrm, 0.05);
            B.v(tipP, fanN, cc, 1, phase, blossom.tint ?? 0); B.v(m1, fanN, cc, 1, phase, blossom.tint ?? 0); B.v(m2, fanN, cc, 1, phase, blossom.tint ?? 0);
          }
          continue;
        }
        m1.copy(p).addScaledVector(d, L * 0.5).addScaledVector(side, W * 0.5).addScaledVector(nrm, L * 0.08);
        m2.copy(p).addScaledVector(d, L * 0.5).addScaledVector(side, -W * 0.5).addScaledVector(nrm, L * 0.08);
        tipP.copy(p).addScaledVector(d, L);
        const s2 = shade * (0.94 + rng() * 0.12);
        const cb = [cool[0] * s2 * 0.74, cool[1] * s2 * 0.74, cool[2] * s2 * 0.74];
        const cm = [s2 * 0.97, s2 * 0.98, s2 * 0.93];
        const ct = [warm[0] * s2, warm[1] * s2, warm[2] * s2];
        B.v(p, fanN, cb, 0, phase, tint); B.v(m1, fanN, cm, 0.5, phase, tint); B.v(tipP, fanN, ct, 1, phase, tint);
        B.v(p, fanN, cb, 0, phase, tint); B.v(tipP, fanN, ct, 1, phase, tint); B.v(m2, fanN, cm, 0.5, phase, tint);
      }
    }
  }
  return { minY, maxY };
}
/** Dark inner blobs: fill the crown so gaps between leaves read as depth, and cast the tree's shadow. */
export function leafCores(B, blobs, { scale = 0.84, dark = 0.56, detail = 1, tint = 1 } = {}) {
  let minY = Infinity, maxY = -Infinity;
  for (const b of blobs) { const [, ry] = brd(b); minY = Math.min(minY, b.y - ry); maxY = Math.max(maxY, b.y + ry); }
  for (const b of blobs) {
    const [rx, ry, rz] = brd(b);
    B.mesh(new THREE.IcosahedronGeometry(1, detail), mat4(b.x, b.y, b.z, rx * scale, ry * scale, rz * scale), (p) => {
      const k = dark * (0.78 + 0.4 * Math.max(0, Math.min(1, (p.y - minY) / Math.max(0.01, maxY - minY))));
      return [k * 0.9, k * 0.98, k];
    }, tint);
  }
}
/** A tapered, gently bent tube along a spine of {x,y,z,r}. colorAt(t 0..1, ringIndex) → [r,g,b]. */
export function barkTube(B, spine, colorAt, sides = 7) {
  const rings = [], tan = new THREE.Vector3(), ax = new THREE.Vector3(), ay = new THREE.Vector3(), ref = new THREE.Vector3(1, 0, 0.2).normalize();
  for (let i = 0; i < spine.length; i++) {
    const a = spine[Math.max(0, i - 1)], b = spine[Math.min(spine.length - 1, i + 1)];
    tan.set(b.x - a.x, b.y - a.y, b.z - a.z).normalize();
    ax.copy(ref).addScaledVector(tan, -ref.dot(tan)).normalize(); ay.copy(tan).cross(ax).normalize();
    const ring = [];
    for (let s = 0; s < sides; s++) {
      const th = (s / sides) * Math.PI * 2, c = Math.cos(th), sn = Math.sin(th);
      const n = new THREE.Vector3().copy(ax).multiplyScalar(c).addScaledVector(ay, sn);
      ring.push({ p: new THREE.Vector3(spine[i].x, spine[i].y, spine[i].z).addScaledVector(n, spine[i].r), n });
    }
    rings.push(ring);
  }
  for (let i = 0; i < rings.length - 1; i++) {
    const c0 = colorAt(i / (rings.length - 1), i), c1 = colorAt((i + 1) / (rings.length - 1), i + 1);
    for (let s = 0; s < sides; s++) {
      const a = rings[i][s], b = rings[i][(s + 1) % sides], c = rings[i + 1][s], d = rings[i + 1][(s + 1) % sides];
      B.v(a.p, a.n, c0, 0, 0, 0); B.v(b.p, b.n, c0, 0, 0, 0); B.v(c.p, c.n, c1, 0, 0, 0);
      B.v(b.p, b.n, c0, 0, 0, 0); B.v(d.p, d.n, c1, 0, 0, 0); B.v(c.p, c.n, c1, 0, 0, 0);
    }
  }
}
function trunk(B, { h = 2.4, r0 = 0.27, r1 = 0.15, bend = 0.22, color = '#7A553A', dark = '#4E3524', seed = 3, birch = false, branches = [], sides = 7 }) {
  const rng = mulberry32(seed), cA = new THREE.Color(color), cD = new THREE.Color(dark);
  const ang = rng() * Math.PI * 2, bx = Math.cos(ang) * bend, bz = Math.sin(ang) * bend;
  const spine = [], N = birch ? 22 : 6;
  spine.push({ x: 0, y: -0.25, z: 0, r: r0 * 1.7 });
  spine.push({ x: 0, y: 0.1, z: 0, r: r0 * 1.22 });
  for (let i = 1; i <= N; i++) { const t = i / N, s = Math.sin(t * Math.PI); spine.push({ x: bx * s * (1 - t * 0.4), y: 0.1 + (h - 0.1) * t, z: bz * s * (1 - t * 0.4), r: r0 + (r1 - r0) * Math.pow(t, 0.8) }); }
  const bands = []; if (birch) for (let i = 3; i < N; i++) if (rng() < 0.3) bands.push(i);
  barkTube(B, spine, (t, i) => {
    if (birch) { const mark = bands.includes(i - 2); const k = mark ? 0.2 : 0.92 + 0.08 * Math.sin(i * 5.1); return [k * (mark ? 1 : 0.98), k * (mark ? 1 : 0.97), k * (mark ? 1 : 0.93)]; }
    const k = Math.min(1, 0.25 + t * 1.5), n = 0.92 + 0.16 * ((Math.sin(i * 12.9) + 1) / 2);
    return [(cD.r + (cA.r - cD.r) * k) * n, (cD.g + (cA.g - cD.g) * k) * n, (cD.b + (cA.b - cD.b) * k) * n];
  }, sides);
  const top = spine[spine.length - 1];
  for (const br of branches) {
    const y0 = h * (br.from ?? 0.72), t0 = y0 / h, s0 = Math.sin(t0 * Math.PI);
    const st = { x: bx * s0 * (1 - t0 * 0.4), y: y0, z: bz * s0 * (1 - t0 * 0.4) };
    const mid = { x: (st.x + br.x) / 2, y: (st.y + br.y) / 2 + 0.15, z: (st.z + br.z) / 2 };
    const col = birch ? () => [0.88, 0.86, 0.82] : () => [cA.r * 0.85, cA.g * 0.85, cA.b * 0.85];
    barkTube(B, [{ ...st, r: r1 * 0.85 }, { ...mid, r: r1 * 0.6 }, { x: br.x, y: br.y, z: br.z, r: r1 * 0.32 }], col, 5);
  }
  return top;
}

// ------------------------------------------------------------------ species
// Instance tints (leaf albedo). Vertex colours carry the light/dark structure.
export const LEAF_TINTS = {
  green: ['#74B04E', '#67A549', '#82BA57', '#5D9A48', '#8EC25E', '#6FAA50'],
  autumn: ['#DC6650', '#E67B4C', '#EC9A4C', '#D25A6C', '#EEB254'],
  blossom: ['#F7B8CE', '#F2A4C0', '#F9D2DF', '#F7E4EC'],
  birch: ['#A4C85A', '#B2CF66', '#97BF56'],
  poplar: ['#72AC50', '#80B658', '#66A14C'],
  pine: ['#3F8656', '#3A7A50', '#4A9060', '#3C8468'],
  bush: ['#68A64A', '#76B052', '#5E9C48', '#80B858'],
  flower: ['#FF8FB8', '#FFFFFF', '#FFD84A', '#C9A2FF', '#FF7A66'],
};
const SPECIES = {
  oak: {
    kind: 'round', tints: 'green',
    trunk: { h: 2.3, r0: 0.29, r1: 0.17, bend: 0.2, seed: 3, branches: [{ x: 0.75, y: 2.75, z: 0.3 }, { x: -0.7, y: 2.7, z: -0.25 }, { x: -0.2, y: 2.9, z: 0.75 }] },
    blobs: [{ x: 0, y: 3.55, z: 0, r: 1.8, ry: 0.8 }, { x: 1.1, y: 2.85, z: 0.4, r: 1.25 }, { x: -1.0, y: 2.8, z: -0.4, r: 1.2 }, { x: 0.1, y: 4.55, z: -0.2, r: 1.05 },
      { x: -0.35, y: 2.8, z: 1.1, r: 1.05 }, { x: 0.4, y: 2.75, z: -1.1, r: 1.0 }],
    shell: { density: 12, size: [0.3, 0.44], seed: 11 }, wind: 5,
  },
  maple: {
    kind: 'round', tints: 'autumn',
    trunk: { h: 2.4, r0: 0.25, r1: 0.14, bend: 0.3, color: '#6B4A36', dark: '#3F2B20', seed: 9, branches: [{ x: 0.65, y: 2.9, z: 0.2 }, { x: -0.6, y: 2.85, z: -0.3 }] },
    blobs: [{ x: 0, y: 4.0, z: 0, r: 1.55, ry: 1.2 }, { x: 0.95, y: 2.95, z: 0.3, r: 1.15 }, { x: -0.9, y: 2.9, z: -0.4, r: 1.1 }, { x: 0, y: 2.8, z: 1.0, r: 1.0 }, { x: -0.1, y: 5.2, z: 0.1, r: 0.9 },
      { x: 0.2, y: 2.85, z: -1.0, r: 0.95 }],
    shell: { density: 12, size: [0.28, 0.42], seed: 21, bottomDark: 0.56 }, wind: 5.5,
  },
  blossom: {
    kind: 'round', tints: 'blossom',
    trunk: { h: 1.9, r0: 0.22, r1: 0.13, bend: 0.35, color: '#5E4034', dark: '#3A2620', seed: 15, branches: [{ x: 0.9, y: 2.5, z: 0.2 }, { x: -0.85, y: 2.5, z: -0.25 }, { x: 0.1, y: 2.5, z: 0.85 }, { x: -0.1, y: 2.55, z: -0.9 }] },
    blobs: [{ x: 0, y: 3.1, z: 0, r: 1.5, ry: 0.66 }, { x: 1.2, y: 2.7, z: 0.2, r: 1.05, ry: 0.78 }, { x: -1.1, y: 2.7, z: -0.3, r: 1.0, ry: 0.78 }, { x: 0.2, y: 2.65, z: 1.1, r: 0.98, ry: 0.78 },
      { x: -0.2, y: 2.7, z: -1.15, r: 0.98, ry: 0.78 }, { x: 0, y: 3.85, z: 0, r: 1.0, ry: 0.7 }],
    shell: { density: 13, size: [0.24, 0.36], seed: 31, bottomDark: 0.68, warm: [1.06, 1.04, 1.02], cool: [0.84, 0.74, 0.8] }, wind: 4.2, core: { dark: 0.66 },
  },
  birch: {
    kind: 'tall', tints: 'birch',
    trunk: { h: 5.2, r0: 0.17, r1: 0.075, bend: 0.3, birch: true, seed: 5, branches: [{ x: 0.55, y: 4.7, z: 0.25, from: 0.74 }, { x: -0.5, y: 4.9, z: -0.3, from: 0.8 }, { x: 0.15, y: 4.3, z: -0.45, from: 0.68 }] },
    blobs: [{ x: 0, y: 5.75, z: 0, r: 1.3, ry: 1.15 }, { x: 0.7, y: 4.8, z: 0.3, r: 0.92 }, { x: -0.62, y: 5.0, z: -0.36, r: 0.88 }, { x: 0.1, y: 6.9, z: 0.1, r: 0.8 }, { x: 0.2, y: 4.35, z: -0.55, r: 0.7 }],
    shell: { density: 10, size: [0.22, 0.34], seed: 13, bottomDark: 0.64, lift: 0.3, droop: 0.4 }, wind: 6.5, core: { scale: 0.74, dark: 0.6 },
  },
  poplar: {
    kind: 'tall', tints: 'poplar',
    trunk: { h: 3.4, r0: 0.2, r1: 0.11, bend: 0.1, color: '#8A7458', dark: '#58483A', seed: 25 },
    blobs: [{ x: 0, y: 4.0, z: 0, r: 0.98, ry: 1.3 }, { x: 0, y: 5.5, z: 0, r: 1.08, ry: 1.4 }, { x: 0, y: 7.05, z: 0, r: 0.88, ry: 1.55 }, { x: 0, y: 8.35, z: 0, r: 0.55, ry: 1.8 }],
    shell: { density: 11, size: [0.26, 0.38], seed: 23, bottomDark: 0.58, lift: 0.55, droop: -0.25 }, wind: 8,
  },
  fir: {
    kind: 'pine', tints: 'pine',
    trunk: { h: 1.6, r0: 0.24, r1: 0.16, bend: 0.04, color: '#5E3F2A', dark: '#3A271B', seed: 7 },
    blobs: [{ x: 0, y: 1.55, z: 0, r: 1.8, ry: 0.3 }, { x: 0, y: 2.35, z: 0, r: 1.55, ry: 0.31 }, { x: 0, y: 3.15, z: 0, r: 1.3, ry: 0.33 }, { x: 0, y: 3.95, z: 0, r: 1.04, ry: 0.36 },
      { x: 0, y: 4.7, z: 0, r: 0.78, ry: 0.42 }, { x: 0, y: 5.4, z: 0, r: 0.52, ry: 0.55 }, { x: 0, y: 6.05, z: 0, r: 0.28, ry: 1.0 }],
    shell: { density: 13, size: [0.34, 0.5], width: 0.5, seed: 17, bottomDark: 0.52, droop: 0.6, lift: 0.15, skipUnder: 0.2, warm: [1.06, 1.07, 0.94], cool: [0.66, 0.78, 0.84] }, wind: 6,
    cone: { y0: 0.95, y1: 6.2, r: 1.25 },
  },
  bush: {
    kind: 'bush', tints: 'bush',
    blobs: [{ x: 0, y: 0.62, z: 0, r: 0.98, ry: 0.72 }, { x: 0.58, y: 0.55, z: 0.25, r: 0.7, ry: 0.78 }, { x: -0.52, y: 0.5, z: -0.22, r: 0.64, ry: 0.78 }, { x: 0.05, y: 0.5, z: 0.62, r: 0.56, ry: 0.75 }, { x: -0.1, y: 0.52, z: -0.6, r: 0.55, ry: 0.75 }],
    shell: { density: 20, size: [0.2, 0.3], seed: 19, bottomDark: 0.52, skipUnder: 0.1 }, wind: 1.5, core: { scale: 0.86, dark: 0.5 },
  },
  // flowering shrub: leaves keep a baked green (untinted); the instance colour paints the blossoms instead
  flowerBush: {
    kind: 'bush', tints: 'flower',
    blobs: [{ x: 0, y: 0.6, z: 0, r: 0.95, ry: 0.74 }, { x: 0.55, y: 0.52, z: 0.3, r: 0.68, ry: 0.78 }, { x: -0.5, y: 0.5, z: -0.25, r: 0.66, ry: 0.78 }, { x: -0.05, y: 0.5, z: 0.6, r: 0.55, ry: 0.75 }, { x: 0.1, y: 0.5, z: -0.6, r: 0.55, ry: 0.75 }],
    shell: { density: 20, size: [0.2, 0.3], seed: 29, bottomDark: 0.52, skipUnder: 0.1, tint: 0, baked: '#62A04A', blossom: { chance: 0.3, color: [1, 1, 1], tint: 1 } }, wind: 1.5, core: { scale: 0.86, dark: 0.5, tint: 0, baked: '#62A04A' },
  },
};
function bakeTint(B, from, hex) { // multiply colours of vertices added since `from` by a fixed colour
  const c = new THREE.Color(hex);
  for (let i = from; i < B.col.length; i += 3) { if (B.leaf[i + 2] !== 0) continue; B.col[i] *= c.r; B.col[i + 1] *= c.g; B.col[i + 2] *= c.b; }
}
function buildOne(def, lod) {
  const solid = new FoliageBuilder(), leaves = new FoliageBuilder();
  if (def.trunk) trunk(solid, { ...def.trunk, sides: lod ? 5 : 7 });
  const coreOpt = { ...(def.core || {}), detail: lod >= 2 ? 0 : 1 };
  if (def.cone) {
    const c = def.cone;
    solid.mesh(new THREE.ConeGeometry(c.r, c.y1 - c.y0, lod ? 6 : 9, 1, true), mat4(0, (c.y0 + c.y1) / 2, 0), (p) => { const k = 0.3 + 0.2 * (p.y - c.y0) / (c.y1 - c.y0); return [k * 0.8, k * 0.95, k]; }, 1);
  } else {
    const from = solid.col.length;
    leafCores(solid, def.blobs, coreOpt);
    if (coreOpt.baked) { for (let i = from; i < solid.col.length; i += 3) solid.leaf[i + 2] = 0; bakeTint(solid, from, coreOpt.baked); }
  }
  const sh = { ...def.shell };
  if (lod === 1) { sh.density = (sh.density || 12) * 0.42; sh.size = [sh.size[0] * 1.45, sh.size[1] * 1.45]; }
  else if (lod >= 2) { sh.density = (sh.density || 12) * 0.16; sh.size = [sh.size[0] * 2.3, sh.size[1] * 2.3]; sh.leaves = 2; }
  if (lod && sh.blossom) sh.blossom = { ...sh.blossom, chance: sh.blossom.chance * 0.6 };
  const from = leaves.col.length;
  leafShell(leaves, def.blobs, sh);
  if (sh.baked) bakeTint(leaves, from, sh.baked);
  return { solid: solid.build(), leaves: leaves.build(), kind: def.kind, tints: LEAF_TINTS[def.tints], windRef: def.wind };
}
/**
 * All species, built once per call. lod: 0 = full detail (playable area), 1 = chunkier (just beyond the fence),
 * 2 = very cheap (far scenery). `only` limits which species are built.
 * → { oak, maple, blossom, birch, poplar, fir, bush, flowerBush } each { solid, leaves, kind, tints, windRef }
 */
export function buildSpecies({ lod = 0, only = null } = {}) {
  const out = {}, tier = lod === true ? 2 : Number(lod) || 0;
  for (const k of Object.keys(SPECIES)) if (!only || only.includes(k)) out[k] = buildOne(SPECIES[k], tier);
  return out;
}
/** Legacy shape (round/tall/pine/bush → {trunk, crown}); new code should use buildSpecies(). */
export function speciesGeometries() {
  const s = buildSpecies();
  return { round: { trunk: s.oak.solid, crown: s.oak.leaves }, tall: { trunk: s.birch.solid, crown: s.birch.leaves }, pine: { trunk: s.fir.solid, crown: s.fir.leaves }, bush: { crown: s.bush.leaves } };
}

/** A low fern / leafy ground plant (visual only): arching fronds from one root. */
export function fernGeometry(seed = 41) {
  const B = new FoliageBuilder(), rng = mulberry32(seed), n = 11;
  const p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), p2 = new THREE.Vector3(), p3 = new THREE.Vector3(), p4 = new THREE.Vector3(), nn = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rng() * 0.6, L = 0.42 + rng() * 0.26, w = 0.06 + rng() * 0.035, rise = 0.3 + rng() * 0.2;
    const dx = Math.cos(a), dz = Math.sin(a), sx = -dz, sz = dx;
    const at = (t, s, out) => out.set(dx * L * t + sx * w * s, Math.sin(t * 2.3) * rise, dz * L * t + sz * w * s);
    at(0.02, 0.25, p0); at(0.02, -0.25, p1); at(0.5, 1, p2); at(0.5, -1, p3); at(1, 0, p4);
    nn.set(dx * 0.3, 1, dz * 0.3).normalize();
    const k = 0.9 + rng() * 0.2, cb = [0.5 * k, 0.6 * k, 0.55 * k], cm = [0.92 * k, 0.97 * k, 0.85 * k], ct = [1.08 * k, 1.05 * k, 0.8 * k], ph = rng();
    B.v(p0, nn, cb, 0, ph, 1); B.v(p1, nn, cb, 0, ph, 1); B.v(p3, nn, cm, 0.5, ph, 1);
    B.v(p0, nn, cb, 0, ph, 1); B.v(p3, nn, cm, 0.5, ph, 1); B.v(p2, nn, cm, 0.5, ph, 1);
    B.v(p2, nn, cm, 0.5, ph, 1); B.v(p3, nn, cm, 0.5, ph, 1); B.v(p4, nn, ct, 1, ph, 1);
  }
  return B.build();
}

// ------------------------------------------------------------------ materials
const LAMBERT_WRAP = /* glsl */`
varying vec3 vViewPosition;
struct LambertMaterial { vec3 diffuseColor; float specularStrength; };
void RE_Direct_Lambert( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight ) {
	float dotNL = saturate( ( dot( geometryNormal, directLight.direction ) + FOLIAGE_WRAP ) / ( 1.0 + FOLIAGE_WRAP ) );
	reflectedLight.directDiffuse += dotNL * directLight.color * BRDF_Lambert( material.diffuseColor );
	// light glowing through the far side of the canopy when you look toward the sun
	float through = pow( saturate( dot( - geometryViewDir, directLight.direction ) ), 3.0 ) * ( 1.0 - dotNL );
	reflectedLight.directDiffuse += through * FOLIAGE_BACK * directLight.color * BRDF_Lambert( material.diffuseColor ) * vec3( 1.1, 1.05, 0.7 );
}
void RE_IndirectDiffuse_Lambert( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight ) {
	reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
}
#define RE_Direct				RE_Direct_Lambert
#define RE_IndirectDiffuse		RE_IndirectDiffuse_Lambert
`;
/**
 * Leaf/bark material. wind: false for the static `solid` mesh.
 * heightRef: height (m, local) where the whole-tree sway is full strength.
 */
export function foliageMaterial({ wind = true, heightRef = 5, sway = 0.07, flutter = 0.035, wrap = 0.45, back = 0.55 } = {}) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: wind ? THREE.DoubleSide : THREE.FrontSide });
  const f = (x) => Number(x).toFixed(4);
  mat.defines = { FOLIAGE_WRAP: f(wind ? wrap : wrap * 0.6), FOLIAGE_BACK: f(wind ? back : 0), HEIGHT_REF: f(heightRef), SWAY: f(sway), FLUTTER: f(flutter) };
  if (wind) mat.defines.FOLIAGE_WIND = 1;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = WIND.uTime; sh.uniforms.uWindStrength = WIND.uStrength;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aLeaf;\nuniform float uTime;\nuniform float uWindStrength;')
      .replace('#include <color_vertex>', `vColor = vec4( color, 1.0 );
        #ifdef USE_INSTANCING_COLOR
          vColor.rgb *= mix( vec3( 1.0 ), instanceColor.rgb, aLeaf.z );
        #endif`)
      .replace('#include <begin_vertex>', `vec3 transformed = vec3( position );
        #ifdef FOLIAGE_WIND
        {
          vec3 wo = vec3( 0.0 );
          #ifdef USE_INSTANCING
            wo = instanceMatrix[ 3 ].xyz;
          #endif
          float hk = clamp( position.y / HEIGHT_REF, 0.0, 1.0 ); hk *= hk;
          float ph = uTime * 1.25 + wo.x * 0.21 + wo.z * 0.17;
          float gust = 0.6 + 0.4 * sin( uTime * 0.37 + wo.x * 0.03 + wo.z * 0.02 );
          transformed.x += sin( ph ) * SWAY * hk * gust * uWindStrength;
          transformed.z += cos( ph * 0.83 ) * SWAY * 0.6 * hk * gust * uWindStrength;
          float fp = uTime * 4.3 + aLeaf.y * 31.0 + position.x * 1.7 + position.z * 1.3;
          transformed += vec3( sin( fp ), cos( fp * 1.3 ) * 0.8, sin( fp * 0.7 + 1.0 ) ) * aLeaf.x * FLUTTER * uWindStrength * ( 0.55 + 0.45 * gust );
        }
        #endif`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0;\nvec3 normal = normalize( vNormal );\nvec3 nonPerturbedNormal = normal;')
      .replace('#include <lights_lambert_pars_fragment>', LAMBERT_WRAP);
  };
  mat.customProgramCacheKey = () => `medhaj-foliage-${wind ? 1 : 0}-${f(heightRef)}-${f(sway)}-${f(flutter)}-${f(wrap)}-${f(back)}`;
  return mat;
}
/** Legacy helper kept for compatibility: { leaf, bushLeaf, trunk, birch, grass } → all map to the new materials. */
export function foliageMaterials() {
  const leaf = foliageMaterial({ wind: true, heightRef: 5 });
  const bushLeaf = foliageMaterial({ wind: true, heightRef: 1.5, sway: 0.03 });
  const trunk = foliageMaterial({ wind: false });
  return { leaf, bushLeaf, trunk, birch: trunk, grass: bushLeaf };
}
/** Legacy: a small static grass tuft (the course now uses grass.js fields instead). */
export function grassTuftGeometry() { return fernGeometry(7); }
