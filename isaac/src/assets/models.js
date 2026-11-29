// MEDHAJ — sculpted stylized characters & props with procedural rigs. Built by Claude.
// Style: smooth, chunky, bright daytime stylized PBR. Every character is ONE skinned mesh (one draw call):
// smooth lathe/sweep/capsule forms, painted canvas atlas (face + jersey), per-vertex roughness/metalness.
// Convention: characters face +Z locally. Set rig.root.rotation.y = yaw to face (sin yaw, cos yaw).
//
// COORDINATION NOTE (2026-11-28, two graphics agents were launched on src/assets at the same time):
//   This file is owned by the thread "MEDHAJ Oh Deer-level 3D graphics overhaul (Fable 5.2)" and was fully rewritten
//   by it (characters, pony, cart, ball, spotter flag, air horn, launcher viewmodel). That thread does NOT touch
//   course.js / foliage.js / grass.js / sky.js / wind.js / postfx.js / fx.js / fpview.js / courseData.js.
//   If you are the other agent ("Fable (Mac): MEDHAJ graphics art pass"): please do not rewrite this file; every old
//   export and signature is still here (part, merge, M, G, tube, vcMat, vcSmoothMat, COLORS, MARSHAL_VARIANTS, …),
//   plus optional smooth-sculpt helpers you may import: S, lathe, sweep, rbox, mergeS, sculptMaterial, sculptMat, grad.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

export const COLORS = {
  purple: '#4F2683', purpleDark: '#3A1B63', gold: '#FFC62F', cream: '#F3EBD3', white: '#F6F3EC',
  skin: '#EBB189', skinShade: '#D69878', hair: '#1C1513', khaki: '#D6C290', shoe: '#FAFAFA', sole: '#4A4A4E',
  belt: '#3A2E22', steel: '#C9CDD2', grip: '#232323',
  pony: '#B57C46', ponyLight: '#E6C08D', mane: '#3B271A', hoof: '#2B2B2B',
  vest: '#FF7A1A', reflect: '#F4F48C', polo: '#F4F4F0', pants: '#B9A57A', boot: '#6B4226', hat: '#C7B27A', marshalSkin: '#E9B48C', stache: '#5A3A22',
  launcher: '#2F5D3A', orange: '#FF8A1F', black: '#151515',
  cartBody: '#F6F2E8', cartRoof: '#4F2683', seat: '#DDBB82', tire: '#1E1E1E',
};

// ------------------------------------------------------------------ quality + shared materials
let _quality = (typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse) and (hover: none)').matches) ? 'low' : 'high';
const _cache = { high: {}, low: {} };
const cached = (key, make) => (_cache[_quality][key] || (_cache[_quality][key] = make()));
/** Call before building anything (buildCourse does it). 'high' = PBR materials lit by the sky environment. */
export function setAssetQuality(q) { _quality = q === 'low' ? 'low' : 'high'; }
export function assetQuality() { return _quality; }
/** Segment count helper: fewer segments on 'low'. */
const Q = (n) => (_quality === 'low' ? Math.max(5, Math.round(n * 0.62)) : n);

/**
 * The shared "sculpt" material: vertex colors (× optional atlas map), per-vertex roughness/metalness (aPbr),
 * and a soft sky-coloured rim light. Lambert fallback on 'low'.
 */
export function sculptMaterial({ map = null, rim = 0.2, fill = 0.09, key = 'x' } = {}) {
  if (_quality !== 'high') return new THREE.MeshLambertMaterial({ vertexColors: true, map });
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, map, roughness: 0.8, metalness: 0, envMapIntensity: 1.0 });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aPbr;\nvarying vec2 vPbr;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vPbr = aPbr;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPbr;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor = clamp(vPbr.x, 0.045, 1.0);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n  metalnessFactor = clamp(vPbr.y, 0.0, 1.0);')
      .replace('#include <opaque_fragment>', `{
        float rimK = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 3.0);
        outgoingLight += vec3(0.80, 0.90, 1.0) * rimK * ${rim.toFixed(3)} * (0.3 + 0.7 * clamp(normal.y * 0.5 + 0.5, 0.0, 1.0)) * (1.0 - metalnessFactor);
        // soft fill so faces never go muddy in shade, and metals keep their own colour under a dark reflection
        outgoingLight += diffuseColor.rgb * (${fill.toFixed(3)} + 0.3 * metalnessFactor);
      }
      #include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => `sculpt-${rim}-${fill}-${key}`;
  return mat;
}
/** Shared smooth sculpt material without a map (pony, cart, small props). */
export function sculptMat() { return cached('sculpt', () => sculptMaterial({ key: 'vc' })); }
const litMat = (opts) => (_quality === 'high' ? new THREE.MeshStandardMaterial({ roughness: 0.84, metalness: 0, ...opts }) : new THREE.MeshLambertMaterial(opts));
/** Legacy shared flat-shaded vertex-colour material (low-poly parts built with part()/merge()). */
export function vcMat() { return cached('vcFlat', () => litMat({ vertexColors: true, flatShading: true })); }
/** Legacy smooth-shaded vertex-colour material. */
export function vcSmoothMat() { return cached('vcSmooth', () => litMat({ vertexColors: true, roughness: 0.7 })); }

// ------------------------------------------------------------------ math helpers
const V3 = THREE.Vector3;
const _c = new THREE.Color(), _v = new V3(), _q = new THREE.Quaternion();
const DEG = Math.PI / 180;
const clamp01 = (x) => Math.max(0, Math.min(1, x));
export const sstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const WHITE_UV = [0.875, 0.125];
export function M(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  return new THREE.Matrix4().compose(
    new V3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new V3(sx, sy, sz),
  );
}
const _Y = new V3(0, 1, 0);
/** Matrix that moves the origin to `pos` and points local +Y along `dir` (optional uniform scale). */
export function orient(pos, dir, s = 1) {
  const d = (dir.isVector3 ? dir.clone() : new V3(dir[0], dir[1], dir[2])).normalize();
  const p = pos.isVector3 ? pos : new V3(pos[0], pos[1], pos[2]);
  return new THREE.Matrix4().compose(p, new THREE.Quaternion().setFromUnitVectors(_Y, d), new V3(s, s, s));
}
/** Colour function: blend two hex colours by tf(x,y,z,nx,ny,nz) → 0..1. */
export function grad(a, b, tf) {
  const A = new THREE.Color(a), B = new THREE.Color(b), T = new THREE.Color();
  return (x, y, z, nx, ny, nz) => T.copy(A).lerp(B, clamp01(tf(x, y, z, nx, ny, nz)));
}

// ------------------------------------------------------------------ legacy low-poly helpers (used by fpview.js)
/** Bake a primitive into a non-indexed, vertex-colored geometry (position/normal/color + default uv/aPbr). */
export function part(geo, color, matrix) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  geo.dispose();
  if (matrix) g.applyMatrix4(matrix);
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  g.clearGroups();
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3), uv = new Float32Array(n * 2), pbr = new Float32Array(n * 2);
  _c.set(color);
  for (let i = 0; i < n; i++) { col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b; uv[i * 2] = WHITE_UV[0]; uv[i * 2 + 1] = WHITE_UV[1]; pbr[i * 2] = 0.8; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('aPbr', new THREE.BufferAttribute(pbr, 2));
  return g;
}
export function merge(parts) {
  const g = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  g.computeBoundingSphere();
  return g;
}
export const G = {
  box: (w, h, d) => new THREE.BoxGeometry(w, h, d),
  cyl: (rt, rb, h, s = 6, thetaStart = 0) => new THREE.CylinderGeometry(rt, rb, h, s, 1, false, thetaStart),
  ico: (r, d = 0) => new THREE.IcosahedronGeometry(r, d),
  sph: (r, w = 10, h = 7, ps, pl, ts, tl) => new THREE.SphereGeometry(r, w, h, ps, pl, ts, tl),
  cone: (r, h, s = 6) => new THREE.ConeGeometry(r, h, s),
};
/** Cylinder from p0 to p1 (arrays [x,y,z]) with radii r0 → r1, baked as a colored part. */
export function tube(p0, p1, r0, r1, color, seg = 7) {
  const a = new V3(...p0), b = new V3(...p1);
  const d = b.clone().sub(a), len = d.length();
  const g = new THREE.CylinderGeometry(r1, r0, len, seg);
  const q = new THREE.Quaternion().setFromUnitVectors(_Y, d.normalize());
  const m = new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), q, new V3(1, 1, 1));
  return part(g, color, m);
}

// ------------------------------------------------------------------ sculpt toolkit (smooth, indexed)
/** Smooth normals with position welding (no seams at duplicated vertices / poles). */
export function smoothNormals(g) {
  const p = g.attributes.position, n = p.count, idx = g.index.array;
  const acc = new Float32Array(n * 3), rep = new Uint32Array(n), keys = new Map();
  for (let i = 0; i < n; i++) {
    const k = `${Math.round(p.getX(i) * 2e4)},${Math.round(p.getY(i) * 2e4)},${Math.round(p.getZ(i) * 2e4)}`;
    let r = keys.get(k); if (r === undefined) { keys.set(k, i); r = i; } rep[i] = r;
  }
  const a = new V3(), b = new V3(), c = new V3();
  for (let t = 0; t < idx.length; t += 3) {
    const i0 = idx[t], i1 = idx[t + 1], i2 = idx[t + 2];
    a.fromBufferAttribute(p, i0); b.fromBufferAttribute(p, i1); c.fromBufferAttribute(p, i2);
    b.sub(a); c.sub(a); b.cross(c);
    for (const i of [rep[i0], rep[i1], rep[i2]]) { acc[i * 3] += b.x; acc[i * 3 + 1] += b.y; acc[i * 3 + 2] += b.z; }
  }
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const r = rep[i]; let x = acc[r * 3], y = acc[r * 3 + 1], z = acc[r * 3 + 2];
    const l = Math.hypot(x, y, z) || 1; out[i * 3] = x / l; out[i * 3 + 1] = y / l; out[i * 3 + 2] = z / l;
  }
  g.setAttribute('normal', new THREE.BufferAttribute(out, 3));
  return g;
}
const sph = (r = 1, w = 20, h = 14) => new THREE.SphereGeometry(r, Q(w), Q(h));
const caps = (r, len, cs = 5, rs = 12) => new THREE.CapsuleGeometry(r, len, Q(cs), Q(rs));
const cylg = (rt, rb, h, s = 14, open = false) => new THREE.CylinderGeometry(rt, rb, h, Q(s), 1, open);
const tor = (R, r, rs = 8, ts = 24, arc = Math.PI * 2) => new THREE.TorusGeometry(R, r, Q(rs), Q(ts), arc);
/** Unit sphere with welded seam (safe to warp). */
function weldedSphere(w = 28, h = 20) {
  const g = new THREE.SphereGeometry(1, Q(w), Q(h));
  g.deleteAttribute('uv'); g.deleteAttribute('normal');
  return mergeVertices(g, 1e-5);
}
/** Rounded box: k segments per corner, radius r. */
export function rbox(w, h, d, r = 0.02, k = 2) {
  r = Math.max(0.0005, Math.min(r, w / 2, h / 2, d / 2));
  if (_quality === 'low') k = Math.max(1, k - 1);
  const n = 2 * k + 1, half = [w / 2, h / 2, d / 2];
  const g = new THREE.BoxGeometry(2, 2, 2, n, n, n);
  const p = g.attributes.position, nor = g.attributes.normal;
  const map1 = (c, hf) => { const i = Math.round(((c + 1) / 2) * n); return i <= k ? -hf + r * (i / k) : hf - r * ((n - i) / k); };
  for (let i = 0; i < p.count; i++) {
    const x = map1(p.getX(i), half[0]), y = map1(p.getY(i), half[1]), z = map1(p.getZ(i), half[2]);
    const ix = Math.max(-half[0] + r, Math.min(half[0] - r, x)), iy = Math.max(-half[1] + r, Math.min(half[1] - r, y)), iz = Math.max(-half[2] + r, Math.min(half[2] - r, z));
    let dx = x - ix, dy = y - iy, dz = z - iz; const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
    p.setXYZ(i, ix + dx * r, iy + dy * r, iz + dz * r); nor.setXYZ(i, dx, dy, dz);
  }
  return g;
}
/**
 * Surface of revolution around Y. profile: [[r, y], …] travelling with the outside on the right
 * (up the outside; outward along bottoms, inward along tops). Angle a: x = r sin a, z = r cos a (a = 0 is +Z).
 * uv.x = (a + π) / 2π (front = 0.5), uv.y = normalised height.
 */
export function lathe(profile, sides = 16, o = {}) {
  const { a0 = -Math.PI, a1 = Math.PI, smooth = 0, sx = 1, sz = 1, flip = false } = o;
  let prof = profile;
  if (smooth) {
    const cv = new THREE.SplineCurve(profile.map(([r, y]) => new THREE.Vector2(r, y)));
    prof = cv.getPoints((profile.length - 1) * smooth).map((q) => [Math.max(0, q.x), q.y]);
  }
  const nS = Q(sides), cols = nS + 1, rows = prof.length;
  let y0 = Infinity, y1 = -Infinity; for (const [, y] of prof) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const pos = [], uv = [], idx = [];
  for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
    const a = a0 + ((a1 - a0) * j) / nS, [r, y] = prof[i];
    pos.push(r * Math.sin(a) * sx, y, r * Math.cos(a) * sz);
    uv.push((a + Math.PI) / (Math.PI * 2), (y - y0) / Math.max(1e-6, y1 - y0));
  }
  for (let i = 0; i < rows - 1; i++) for (let j = 0; j < nS; j++) {
    const a = i * cols + j, b = a + 1, c = a + cols, d = c + 1;
    if (flip) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return smoothNormals(g);
}
/**
 * Tapered tube swept along a Catmull-Rom curve. points: [[x,y,z]|Vector3]; radii: number | number[] (evenly spaced keys).
 * squash flattens the section along the `up` direction (e.g. hair locks, straps). closed = loop.
 */
export function sweep(points, radii, o = {}) {
  const { sides = 8, squash = 1, up = null, closed = false, roll = 0, capEnds = true } = o;
  const pts = points.map((q) => (q.isVector3 ? q : new V3(q[0], q[1], q[2])));
  const nS = Q(sides), nT = Q(o.steps ?? Math.max(6, (pts.length - 1) * 4));
  const curve = new THREE.CatmullRomCurve3(pts, closed, 'centripetal');
  const rAt = (t) => {
    if (typeof radii === 'number') return radii;
    const f = t * (radii.length - 1), i = Math.min(radii.length - 2, Math.floor(f)), k = f - i;
    const p0 = radii[Math.max(0, i - 1)], p1 = radii[i], p2 = radii[i + 1], p3 = radii[Math.min(radii.length - 1, i + 2)];
    const v = 0.5 * (2 * p1 + (-p0 + p2) * k + (2 * p0 - 5 * p1 + 4 * p2 - p3) * k * k + (-p0 + 3 * p1 - 3 * p2 + p3) * k * k * k);
    return Math.max(0.0006, Math.min(Math.max(p1, p2) * 1.15, v));
  };
  const rings = closed ? nT : nT + 1, pos = [], idx = [];
  const T = new V3(), N = new V3(), B = new V3(), P = new V3();
  for (let i = 0; i < rings; i++) {
    const t = i / nT;
    curve.getPointAt(t, P); curve.getTangentAt(t, T).normalize();
    if (i === 0) {
      const u = up ? (up.isVector3 ? up.clone() : new V3(up[0], up[1], up[2])) : (Math.abs(T.y) < 0.9 ? new V3(0, 1, 0) : new V3(1, 0, 0));
      N.copy(u).addScaledVector(T, -u.dot(T));
      if (N.lengthSq() < 1e-6) N.set(1, 0, 0).addScaledVector(T, -T.x);
      N.normalize();
    } else N.addScaledVector(T, -N.dot(T)).normalize();
    B.crossVectors(T, N);
    const r = rAt(t);
    for (let j = 0; j < nS; j++) {
      const a = (j / nS) * Math.PI * 2 + roll, cs = Math.cos(a) * r * squash, sn = Math.sin(a) * r;
      pos.push(P.x + N.x * cs + B.x * sn, P.y + N.y * cs + B.y * sn, P.z + N.z * cs + B.z * sn);
    }
  }
  const segs = closed ? rings : rings - 1;
  for (let i = 0; i < segs; i++) for (let j = 0; j < nS; j++) {
    const i2 = (i + 1) % rings, j2 = (j + 1) % nS;
    const a = i * nS + j, b = i * nS + j2, c = i2 * nS + j, d = i2 * nS + j2;
    idx.push(a, b, c, b, d, c);
  }
  if (!closed && capEnds) {
    const c0 = pos.length / 3; curve.getPointAt(0, P); pos.push(P.x, P.y, P.z);
    const c1 = c0 + 1; curve.getPointAt(1, P); pos.push(P.x, P.y, P.z);
    const last = (rings - 1) * nS;
    for (let j = 0; j < nS; j++) { const j2 = (j + 1) % nS; idx.push(c0, j2, j, c1, last + j, last + j2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return smoothNormals(g);
}
/**
 * Finish a sculpted piece → indexed geometry with position, normal, color, uv, aPbr.
 * color: hex | (x,y,z,nx,ny,nz) => THREE.Color.   opts: m (Matrix4), warp(v), rough, metal, ao(x,y,z,nx,ny,nz) → multiplier,
 * uvMap(u,v) → [u,v] (remap the generator's uv into an atlas), uv(x,y,z) → [u,v] (after m).
 */
export function S(g, color = '#FFFFFF', o = {}) {
  if (!g.index) { g.deleteAttribute('uv'); g.deleteAttribute('normal'); g = mergeVertices(g, 1e-5); }
  const n = g.attributes.position.count;
  if (o.warp) {
    const p = g.attributes.position;
    for (let i = 0; i < n; i++) { _v.fromBufferAttribute(p, i); o.warp(_v, i); p.setXYZ(i, _v.x, _v.y, _v.z); }
  }
  if (o.m) g.applyMatrix4(o.m);
  if (o.warp || !g.attributes.normal) smoothNormals(g);
  const p = g.attributes.position, nr = g.attributes.normal, src = g.attributes.uv;
  const col = new Float32Array(n * 3), pbr = new Float32Array(n * 2), uv = new Float32Array(n * 2);
  const fn = typeof color === 'function'; if (!fn) _c.set(color);
  const rough = o.rough ?? 0.8, metal = o.metal ?? 0;
  for (let i = 0; i < n; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), nx = nr.getX(i), ny = nr.getY(i), nz = nr.getZ(i);
    const cc = fn ? color(x, y, z, nx, ny, nz) : _c;
    const k = o.ao ? o.ao(x, y, z, nx, ny, nz) : 1;
    col[i * 3] = cc.r * k; col[i * 3 + 1] = cc.g * k; col[i * 3 + 2] = cc.b * k;
    pbr[i * 2] = rough; pbr[i * 2 + 1] = metal;
    let t = WHITE_UV;
    if (o.uvMap && src) t = o.uvMap(src.getX(i), src.getY(i)); else if (o.uv) t = o.uv(x, y, z);
    uv[i * 2] = t[0]; uv[i * 2 + 1] = t[1];
  }
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  g.clearGroups(); g.morphAttributes = {};
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('aPbr', new THREE.BufferAttribute(pbr, 2));
  return g;
}
/** Merge sculpted pieces into one static geometry. */
export function mergeS(parts) {
  const g = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  g.computeBoundingSphere(); g.computeBoundingBox();
  return g;
}
const mesh = (geo, mat = sculptMat()) => { const m = new THREE.Mesh(geo, mat); m.castShadow = true; return m; };

// ------------------------------------------------------------------ skinning assembler
/** bones: [[name, parentIndex, x, y, z], …] (bind offsets relative to the parent). */
class Assembly {
  constructor(bones) {
    this.bones = bones; this.index = {}; this.world = [];
    bones.forEach(([name, parent, x, y, z], i) => { this.index[name] = i; const w = parent < 0 ? [0, 0, 0] : this.world[parent]; this.world.push([w[0] + x, w[1] + y, w[2] + z]); });
    this.parts = [];
  }
  /** geo is authored in `frame`'s bind space. skin: undefined (rigid on frame) | boneName | (x,y,z) => [boneA, boneB, weightB]. */
  add(frame, geo, skin) {
    const n = geo.attributes.position.count, p = geo.attributes.position;
    const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
    const fi = this.index[typeof skin === 'string' ? skin : frame];
    for (let i = 0; i < n; i++) {
      if (typeof skin === 'function') {
        const [a, b, w] = skin(p.getX(i), p.getY(i), p.getZ(i)); const wb = clamp01(w);
        si[i * 4] = this.index[a]; si[i * 4 + 1] = this.index[b]; sw[i * 4] = 1 - wb; sw[i * 4 + 1] = wb;
      } else { si[i * 4] = fi; sw[i * 4] = 1; }
    }
    geo.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
    geo.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
    const o = this.world[this.index[frame]]; geo.translate(o[0], o[1], o[2]);
    this.parts.push(geo);
    return this;
  }
  build(sphere) {
    const g = mergeGeometries(this.parts, false);
    for (const p of this.parts) p.dispose();
    g.boundingSphere = sphere || new THREE.Sphere(new V3(0, 0.9, 0), 1.5);
    g.userData.inverses = this.world.map((w) => new THREE.Matrix4().makeTranslation(-w[0], -w[1], -w[2]));
    g.userData.bones = this.bones;
    return g;
  }
}
const _I = new THREE.Matrix4();
/** Instantiate bones + a SkinnedMesh for an assembled geometry. Returns { mesh, bones: {name: Bone}, skeleton }. */
function skinned(geo, mat, parent, sphere) {
  const list = [], map = {};
  for (const [name, pi, x, y, z] of geo.userData.bones) {
    const b = new THREE.Bone(); b.name = name; b.position.set(x, y, z);
    if (pi < 0) parent.add(b); else list[pi].add(b);
    list.push(b); map[name] = b;
  }
  const skeleton = new THREE.Skeleton(list, geo.userData.inverses);
  const m = new THREE.SkinnedMesh(geo, mat);
  m.bind(skeleton, _I);
  m.castShadow = true;
  m.boundingSphere = sphere || new THREE.Sphere(new V3(0, 0.8, 0), 1.7);
  parent.add(m);
  return { mesh: m, bones: map, skeleton };
}

// ------------------------------------------------------------------ canvas painting helpers
function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function atlasTexture(cv) {
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.wrapS = THREE.RepeatWrapping;
  return t;
}
/** Subtle woven-cloth hatch over a rectangle. */
function weave(g, x, y, w, h, a = 0.05, step = 6) {
  g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.lineWidth = 1;
  for (let k = -h; k < w + h; k += step) {
    g.strokeStyle = `rgba(255,255,255,${a})`; g.beginPath(); g.moveTo(x + k, y); g.lineTo(x + k + h, y + h); g.stroke();
    g.strokeStyle = `rgba(0,0,0,${a * 1.2})`; g.beginPath(); g.moveTo(x + k + h, y); g.lineTo(x + k, y + h); g.stroke();
  }
  g.restore();
}
const FACE_MAX = 62; // degrees from straight-ahead that map to the edge of a face texture
/**
 * Paint a 512² stylized face. Coordinates are degrees on the head (yaw right, pitch up).
 * spec: { skin, brow, eyes, mouth: 'grin'|'smile'|'small', blush, shades }
 */
function paintFace(spec) {
  const Sz = 512, cv = canvas(Sz, Sz), g = cv.getContext('2d');
  const K = Sz / 2 / FACE_MAX, X = (d) => Sz / 2 + d * K, Y = (d) => Sz / 2 - d * K;
  g.fillStyle = spec.skin; g.fillRect(0, 0, Sz, Sz);
  g.lineCap = 'round'; g.lineJoin = 'round';
  const blob = (x, y, rx, ry, rgb, a) => {
    g.save(); g.translate(X(x), Y(y)); g.scale(rx * K, ry * K);
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    gr.addColorStop(0, `rgba(${rgb},${a})`); gr.addColorStop(0.55, `rgba(${rgb},${a * 0.55})`); gr.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = gr; g.beginPath(); g.arc(0, 0, 1, 0, Math.PI * 2); g.fill(); g.restore();
  };
  // soft painted light: glowing forehead, rosy cheeks, gentle eye sockets, a little shade under the nose
  blob(0, 27, 34, 18, '255,242,226', 0.2);
  for (const s of [-1, 1]) {
    blob(s * 33, -12.5, 15, 10.5, spec.blush || '244,120,108', 0.42);
    blob(s * 20.5, 6.5, 15, 9, '190,122,94', 0.15);
  }
  blob(0, -17.6, 7, 3.4, '164,92,70', 0.3);
  // ---- brows: thick, softly arched, tapering outward
  for (const s of [-1, 1]) {
    const by = spec.browY ?? -1;
    g.fillStyle = spec.brow;
    g.beginPath();
    g.moveTo(X(s * 8.0), Y(12.6 + by));
    g.bezierCurveTo(X(s * 8.4), Y(16.8 + by), X(s * 15), Y(19.6 + by), X(s * 22.5), Y(19.6 + by));
    g.bezierCurveTo(X(s * 27), Y(19.2 + by), X(s * 31.5), Y(16.2 + by), X(s * 33.5), Y(12.6 + by));
    g.bezierCurveTo(X(s * 29), Y(15.0 + by), X(s * 25.5), Y(15.5 + by), X(s * 21.5), Y(15.3 + by));
    g.bezierCurveTo(X(s * 16), Y(14.8 + by), X(s * 11), Y(12.8 + by), X(s * 9.0), Y(11.0 + by));
    g.closePath(); g.fill();
  }
  // ---- eyes: big friendly smiling almonds, warm brown irises, bright catchlights
  if (spec.eyes) {
    for (const s of [-1, 1]) {
      const cx = s * 20.5, cy = 1.5, hw = 10.4, yc = cy - 2.4;
      const top = () => { g.moveTo(X(cx - hw), Y(yc)); g.bezierCurveTo(X(cx - hw * 0.56), Y(yc + 10.4), X(cx + hw * 0.56), Y(yc + 10.4), X(cx + hw), Y(yc)); };
      const path = () => { g.beginPath(); top(); g.bezierCurveTo(X(cx + hw * 0.5), Y(yc + 2.5), X(cx - hw * 0.5), Y(yc + 2.5), X(cx - hw), Y(yc)); g.closePath(); };
      g.save(); path(); g.fillStyle = '#FFFAF2'; g.fill(); g.clip();
      const ix = X(cx - s * 0.7), iy = Y(cy + 1.7), ir = 5.8 * K;
      const ig = g.createRadialGradient(ix, iy + ir * 0.25, ir * 0.1, ix, iy, ir);
      ig.addColorStop(0, '#7A4A26'); ig.addColorStop(0.55, '#4A2B16'); ig.addColorStop(0.92, '#23130A'); ig.addColorStop(1, '#160B06');
      g.fillStyle = ig; g.beginPath(); g.arc(ix, iy, ir, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#0C0604'; g.beginPath(); g.arc(ix, iy, ir * 0.46, 0, Math.PI * 2); g.fill();
      const lg = g.createLinearGradient(0, Y(cy + 6.5), 0, Y(cy + 1.5));
      lg.addColorStop(0, 'rgba(40,18,12,0.5)'); lg.addColorStop(1, 'rgba(40,18,12,0)');
      g.fillStyle = lg; g.fillRect(X(cx - hw) - 4, Y(cy + 7), hw * 2 * K + 8, 6 * K);
      g.fillStyle = '#FFFFFF';
      g.beginPath(); g.arc(ix - 1.9 * K, iy - 2.2 * K, 1.95 * K, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.arc(ix + 2.4 * K, iy + 1.5 * K, 0.9 * K, 0, Math.PI * 2); g.fill();
      g.restore();
      g.strokeStyle = '#1B1210'; g.lineWidth = 1.7 * K; g.beginPath(); top(); g.stroke();
      g.lineWidth = 1.1 * K; g.beginPath(); g.moveTo(X(cx + s * hw), Y(yc)); g.lineTo(X(cx + s * (hw + 1.2)), Y(yc + 0.9)); g.stroke();
      g.strokeStyle = 'rgba(150,88,66,0.38)'; g.lineWidth = 0.55 * K;
      g.beginPath(); g.moveTo(X(cx - hw * 0.8), Y(yc + 7.4)); g.bezierCurveTo(X(cx - hw * 0.4), Y(yc + 13.2), X(cx + hw * 0.4), Y(yc + 13.2), X(cx + hw * 0.8), Y(yc + 7.4)); g.stroke();
      g.strokeStyle = 'rgba(128,72,54,0.6)'; g.lineWidth = 0.6 * K;
      g.beginPath(); g.moveTo(X(cx - hw * 0.94), Y(yc - 0.2)); g.bezierCurveTo(X(cx - hw * 0.5), Y(yc + 2.0), X(cx + hw * 0.5), Y(yc + 2.0), X(cx + hw * 0.94), Y(yc - 0.2)); g.stroke();
    }
  }
  // ---- mouth
  if (spec.mouth === 'grin') {
    const w = spec.mouthW ?? 21.5, y0 = spec.mouthY ?? -22.5, depth = spec.mouthD ?? 16.5;
    const topEdge = () => { g.moveTo(X(-w), Y(y0)); g.bezierCurveTo(X(-w * 0.45), Y(y0 - 3.2), X(w * 0.45), Y(y0 - 3.2), X(w), Y(y0)); };
    const mouth = () => { g.beginPath(); topEdge(); g.bezierCurveTo(X(w * 0.83), Y(y0 - depth), X(-w * 0.83), Y(y0 - depth), X(-w), Y(y0)); g.closePath(); };
    g.save(); mouth(); g.fillStyle = '#5C1C20'; g.fill(); g.clip();
    g.fillStyle = '#E36A72'; g.beginPath(); g.ellipse(X(0), Y(y0 - depth * 0.79), w * 0.5 * K, depth * 0.27 * K, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(255,176,176,0.35)'; g.beginPath(); g.ellipse(X(0), Y(y0 - depth * 0.71), w * 0.26 * K, depth * 0.1 * K, 0, 0, Math.PI * 2); g.fill();
    // upper teeth: one clean bright band following the lip
    g.save(); g.beginPath(); g.moveTo(X(-w - 2), Y(y0 + 4)); g.lineTo(X(w + 2), Y(y0 + 4)); g.lineTo(X(w - 0.6), Y(y0 - 3.6));
    g.bezierCurveTo(X(w * 0.5), Y(y0 - depth * 0.55), X(-w * 0.5), Y(y0 - depth * 0.55), X(-w + 0.6), Y(y0 - 3.6)); g.closePath();
    g.fillStyle = '#FFFEFA'; g.fill(); g.clip();
    g.strokeStyle = 'rgba(176,164,160,0.4)'; g.lineWidth = 1.3;
    for (const t of [0, 3.7, 7.5, 11.4, 15.3, 19]) for (const s of t ? [-1, 1] : [1]) { g.beginPath(); g.moveTo(X(s * t), Y(y0 + 2)); g.lineTo(X(s * t * 0.97), Y(y0 - depth * 0.52)); g.stroke(); }
    const tg = g.createLinearGradient(0, Y(y0 - 1.5), 0, Y(y0 - 4.6));
    tg.addColorStop(0, 'rgba(206,150,146,0.45)'); tg.addColorStop(1, 'rgba(206,150,146,0)');
    g.fillStyle = tg; g.fillRect(X(-w - 2), Y(y0 + 4), (w + 2) * 2 * K, 9 * K);
    for (const s of [-1, 1]) { const sg = g.createLinearGradient(X(s * w), 0, X(s * w * 0.66), 0); sg.addColorStop(0, 'rgba(90,30,34,0.45)'); sg.addColorStop(1, 'rgba(90,30,34,0)'); g.fillStyle = sg; g.fillRect(X(-w - 2), Y(y0 + 4), (w + 2) * 2 * K, depth * K); }
    g.restore(); g.restore();
    g.strokeStyle = '#A85A54'; g.lineWidth = 0.6 * K; g.beginPath(); topEdge(); g.stroke();
    g.strokeStyle = 'rgba(196,112,104,0.9)'; g.lineWidth = 0.85 * K; g.beginPath(); g.moveTo(X(w), Y(y0)); g.bezierCurveTo(X(w * 0.83), Y(y0 - depth), X(-w * 0.83), Y(y0 - depth), X(-w), Y(y0)); g.stroke();
    blob(0, y0 - depth * 0.86 - 2.4, w * 0.5, 2.2, '255,222,204', 0.28);
    g.strokeStyle = 'rgba(158,84,68,0.5)'; g.lineWidth = 0.6 * K;
    for (const s of [-1, 1]) { g.beginPath(); g.moveTo(X(s * (w + 1.0)), Y(y0 + 2.0)); g.quadraticCurveTo(X(s * (w + 2.4)), Y(y0 - 0.4), X(s * (w + 0.8)), Y(y0 - 2.8)); g.stroke(); }
  } else if (spec.mouth === 'small') {
    g.strokeStyle = '#A85550'; g.lineWidth = 1.0 * K;
    g.beginPath(); g.moveTo(X(-8), Y(-31.5)); g.quadraticCurveTo(X(0), Y(-35.5), X(8), Y(-31.5)); g.stroke();
    blob(0, -38.5, 7, 2.2, '255,214,200', 0.3);
  }
  return cv;
}

// ------------------------------------------------------------------ head sculpting (shared by Medhaj & Marshals)
/** Returns helpers for a stylized head centred at (0, cy, 0) in head-bone space. uvRect: [u0, v0, size] of the face in the atlas. */
function makeHead({ R, cy, sx = 1, sy = 0.97, sz = 0.95, cheeks = 1, jaw = 0.1, uvRect = [0, 0, 0.5] }) {
  const dir = (yaw, pitch) => new V3(Math.sin(yaw * DEG) * Math.cos(pitch * DEG), Math.sin(pitch * DEG), Math.cos(yaw * DEG) * Math.cos(pitch * DEG));
  const bumps = [
    [dir(0, -54), 0.5, 0.04], [dir(32, -17), 0.36, 0.034 * cheeks], [dir(-32, -17), 0.36, 0.034 * cheeks],
    [dir(19, 4), 0.17, -0.016], [dir(-19, 4), 0.17, -0.016], [dir(0, 17), 0.5, 0.012],
  ];
  const surf = (n, mul = 1, out = new V3()) => {
    let r = 1;
    for (const [d, rad, amp] of bumps) { const dd = n.distanceToSquared(d); r += amp * Math.exp(-dd / (rad * rad)); }
    const t = Math.max(0, -n.y), jx = 1 - jaw * Math.pow(t, 1.5), jz = 1 - 0.04 * t, fz = n.z > 0 ? 1 - 0.035 * n.z : 1;
    return out.set(n.x * R * sx * jx * r * mul, n.y * R * sy * r * mul + cy, n.z * R * sz * jz * fz * r * mul);
  };
  const at = (yaw, pitch, mul = 1) => surf(dir(yaw, pitch), mul);
  const skull = () => {
    const g = weldedSphere(34, 24), p = g.attributes.position, n = p.count;
    const uv = new Float32Array(n * 2), unit = new V3();
    for (let i = 0; i < n; i++) {
      unit.fromBufferAttribute(p, i).normalize();
      const th = Math.acos(Math.max(-1, Math.min(1, unit.z))) / DEG, ph = Math.atan2(unit.y, unit.x);
      const rr = Math.min(th / FACE_MAX, 1) * 0.5;
      uv[i * 2] = uvRect[0] + (0.5 + rr * Math.cos(ph)) * uvRect[2]; uv[i * 2 + 1] = uvRect[1] + (0.5 + rr * Math.sin(ph)) * uvRect[2];
      surf(unit, 1, _v); p.setXYZ(i, _v.x, _v.y, _v.z);
    }
    smoothNormals(g);
    const out = S(g, '#FFFFFF', { rough: 0.62, ao: (x, y, z) => 0.9 + 0.1 * sstep(cy - R * 0.95, cy - R * 0.45, y) });
    out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    return out;
  };
  /** Hair shell from elevation elTop down to hairline(|az|°) → el°, with a tucked-in rim for thickness. */
  const cap = (hairline, radius, color, { elTop = 90, nAz = 36, nT = 8, rough = 0.5 } = {}) => {
    const A = Q(nAz), Tn = Q(nT), pos = [], idx = [], cols = A, rows = Tn + 2;
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
      const az = -180 + (360 * j) / A, t = Math.min(1, i / Tn), hl = hairline(az);
      const el = elTop + (hl - elTop) * Math.pow(t, 0.85);
      const q = surf(dir(az, el), i > Tn ? radius(az, el) * 0.9 : radius(az, el), _v);
      pos.push(q.x, i > Tn ? q.y + 0.004 : q.y, q.z);
    }
    for (let i = 0; i < rows - 1; i++) for (let j = 0; j < cols; j++) {
      const j2 = (j + 1) % cols, a = i * cols + j, b = i * cols + j2, c = (i + 1) * cols + j, d = (i + 1) * cols + j2;
      idx.push(a, c, b, b, c, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
    return S(smoothNormals(g), color, { rough });
  };
  /** A flattened, tapered lock of hair following keys [[az°, el°, radiusMul], …] over the head. */
  const lock = (keys, widths, color, { thick = 0.55, sides = 7, steps, rough = 0.46, ao } = {}) => {
    const pts = keys.map(([az, el, m]) => at(az, el, m));
    const up = pts[Math.min(1, pts.length - 1)].clone().sub(new V3(0, cy, 0)).normalize();
    return S(sweep(pts, widths, { sides, steps: steps ?? (keys.length - 1) * 3, squash: thick, up }), color, { rough, ao });
  };
  return { R, cy, dir, at, surf, skull, cap, lock };
}
const interpKeys = (keys) => (az) => {
  const a = Math.abs(az);
  for (let i = 0; i < keys.length - 1; i++) if (a <= keys[i + 1][0]) { const t = (a - keys[i][0]) / (keys[i + 1][0] - keys[i][0]); return keys[i][1] + (keys[i + 1][1] - keys[i][1]) * (t * t * (3 - 2 * t)); }
  return keys[keys.length - 1][1];
};

// ------------------------------------------------------------------ Medhaj textures
const MEDHAJ_FACE = { skin: COLORS.skin, brow: '#1E1513', eyes: true, mouth: 'grin', blush: '240,112,104' };
/** Block-letter "M" with a gold outline, centred at (cx, cy). */
function paintM(g, cx, cy, w, h) {
  const P = [[0, 1], [0, 0], [0.235, 0], [0.5, 0.52], [0.765, 0], [1, 0], [1, 1], [0.79, 1], [0.79, 0.43], [0.585, 0.86], [0.415, 0.86], [0.21, 0.43], [0.21, 1]];
  const path = () => { g.beginPath(); P.forEach(([x, y], i) => { const px = cx - w / 2 + x * w, py = cy - h / 2 + y * h; i ? g.lineTo(px, py) : g.moveTo(px, py); }); g.closePath(); };
  g.lineJoin = 'miter'; g.miterLimit = 3;
  g.save(); g.translate(3, 4); path(); g.fillStyle = 'rgba(30,10,60,0.45)'; g.lineWidth = 15; g.strokeStyle = 'rgba(30,10,60,0.45)'; g.stroke(); g.fill(); g.restore();
  path(); g.strokeStyle = '#FFC62F'; g.lineWidth = 14; g.stroke();
  path(); g.strokeStyle = '#3A1B63'; g.lineWidth = 3; g.stroke();
  path(); g.fillStyle = '#FFFFFF'; g.fill();
  g.lineJoin = 'round';
}
function paintJersey(g, W, H) {
  const base = g.createLinearGradient(0, 0, 0, H);
  base.addColorStop(0, '#5A2D94'); base.addColorStop(0.5, '#4F2683'); base.addColorStop(1, '#432071');
  g.fillStyle = base; g.fillRect(0, 0, W, H);
  // side panels under the arms with gold piping
  for (const u of [0.25, 0.75]) {
    const x = u * W;
    g.fillStyle = '#3F1D6C'; g.fillRect(x - 34, H * 0.2, 68, H * 0.8);
    g.fillStyle = '#FFC62F'; g.fillRect(x - 38, H * 0.2, 5, H * 0.8); g.fillRect(x + 33, H * 0.2, 5, H * 0.8);
  }
  weave(g, 0, 0, W, H, 0.045, 6);
  // hem trim
  g.fillStyle = '#FFC62F'; g.fillRect(0, H - 30, W, 9); g.fillStyle = '#FFFFFF'; g.fillRect(0, H - 19, W, 4);
  // V collar (front, u = 0.5): skin inside, white band, gold edge
  const cx = W / 2, vy = 128, vw = 92;
  g.fillStyle = COLORS.skin; g.beginPath(); g.moveTo(cx - vw, 0); g.lineTo(cx, vy); g.lineTo(cx + vw, 0); g.closePath(); g.fill();
  g.lineJoin = 'miter'; g.lineCap = 'butt';
  g.strokeStyle = '#FFC62F'; g.lineWidth = 34; g.beginPath(); g.moveTo(cx - vw - 4, -4); g.lineTo(cx, vy + 4); g.lineTo(cx + vw + 4, -4); g.stroke();
  g.strokeStyle = '#FFFFFF'; g.lineWidth = 18; g.beginPath(); g.moveTo(cx - vw - 2, -4); g.lineTo(cx, vy + 2); g.lineTo(cx + vw + 2, -4); g.stroke();
  // rounded collar band round the rest of the neck
  g.fillStyle = '#FFC62F'; g.fillRect(0, 0, cx - vw - 8, 20); g.fillRect(cx + vw + 8, 0, W, 20);
  g.fillStyle = '#FFFFFF'; g.fillRect(0, 20, cx - vw - 14, 7); g.fillRect(cx + vw + 14, 20, W, 7);
  // emblems: big M on the chest, M on the back (wraps across the seam)
  paintM(g, cx, 272, 128, 150);
  g.fillStyle = '#FFC62F'; g.fillRect(cx - 62, 362, 124, 9);
  for (const bx of [0, W]) { paintM(g, bx, 250, 150, 172); g.fillStyle = '#FFC62F'; g.fillRect(bx - 74, 352, 148, 10); }
  // soft shading: darker toward the hem and under the arms
  const sh = g.createLinearGradient(0, H * 0.55, 0, H);
  sh.addColorStop(0, 'rgba(20,6,40,0)'); sh.addColorStop(1, 'rgba(20,6,40,0.2)');
  g.fillStyle = sh; g.fillRect(0, 0, W, H);
}
function medhajMaterial() {
  return cached('medhajMat', () => {
    const cv = canvas(1024, 1024), g = cv.getContext('2d');
    g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, 1024, 1024);
    paintJersey(g, 1024, 512);
    g.drawImage(paintFace(MEDHAJ_FACE), 0, 512);
    return sculptMaterial({ map: atlasTexture(cv), key: 'medhaj' });
  });
}

// ------------------------------------------------------------------ Medhaj geometry (cached, shared by all clones)
const HUMAN_BONES = (hipX, shX) => [
  ['hips', -1, 0, 0.5, 0],
  ['legL', 0, hipX, 0, 0], ['shinL', 1, 0, -0.25, 0], ['footL', 2, 0, -0.18, 0],
  ['legR', 0, -hipX, 0, 0], ['shinR', 4, 0, -0.25, 0], ['footR', 5, 0, -0.18, 0],
  ['torso', 0, 0, 0, 0],
  ['armL', 7, shX, 0.44, 0], ['foreL', 8, 0, -0.2, 0], ['itemL', 9, 0, -0.19, 0],
  ['armR', 7, -shX, 0.44, 0], ['foreR', 11, 0, -0.2, 0], ['itemR', 12, 0, -0.19, 0],
  ['head', 7, 0, 0.58, 0],
];
const HEAD_R = 0.33, HEAD_Y = 0.31;
const legSkin = (L) => (x, y) => (y > -0.36 ? ['leg' + L, 'shin' + L, sstep(-0.2, -0.3, y)] : ['shin' + L, 'foot' + L, sstep(-0.405, -0.45, y)]);
const armSkin = (L) => (x, y) => ['arm' + L, 'fore' + L, sstep(-0.14, -0.26, y)];
const rigid = (b) => () => [b, b, 0];

function buildMedhaj(helmet) {
  const c = COLORS, A = new Assembly(HUMAN_BONES(0.11, 0.3));
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const khaki = grad('#B9A674', c.khaki, (x, y, z, nx, ny) => 0.45 + 0.55 * sstep(-0.7, 0.3, ny));
  const skin = grad(c.skinShade, c.skin, (x, y, z, nx, ny) => 0.5 + 0.5 * sstep(-0.8, 0.4, ny));
  const purple = grad('#42207A', '#5A2D94', (x, y, z, nx, ny) => 0.4 + 0.6 * sstep(-0.8, 0.3, ny));
  const goldC = grad('#E2A51C', '#FFDC6A', (x, y, z, nx, ny) => 0.4 + 0.6 * sstep(-0.5, 0.8, ny)), goldM = { rough: 0.34, metal: 0.65 };
  // ---- legs: shorts leg, bare knee & calf, ribbed sock, saddle golf shoe
  for (const s of [1, -1]) {
    const L = s > 0 ? 'L' : 'R', leg = 'leg' + L, foot = rigid('foot' + L), sk = legSkin(L);
    A.add(leg, S(lathe([[0.058, -0.185], [0.101, -0.222], [0.105, -0.205], [0.103, -0.1], [0.098, -0.02], [0.07, 0.035], [0, 0.05]], 12), khaki, { rough: 0.9 }), sk);
    A.add(leg, S(lathe([[0, -0.43], [0.046, -0.43], [0.05, -0.37], [0.058, -0.31], [0.054, -0.25], [0.06, -0.2], [0.062, -0.12]], 10), skin, { rough: 0.65 }), sk);
    const rib = grad('#D6D2C8', '#FFFFFF', (x, y, z) => 0.5 + 0.5 * Math.cos(Math.atan2(x, z) * 9));
    A.add(leg, S(lathe([[0.048, -0.458], [0.056, -0.43], [0.058, -0.372], [0.0615, -0.352], [0.0615, -0.33], [0.054, -0.325]], 18), rib, { rough: 0.92 }), sk);
    A.add(leg, S(lathe([[0.0618, -0.352], [0.0628, -0.346], [0.0618, -0.34]], 12), c.purple), sk);
    A.add(leg, S(lathe([[0.0618, -0.34], [0.0626, -0.337], [0.0618, -0.334]], 12), c.gold), sk);
    // shoe: white upper, purple saddle with laces, dark sole
    A.add(leg, S(sweep([[0, -0.45, -0.072], [0, -0.446, -0.03], [0, -0.449, 0.04], [0, -0.457, 0.1], [0, -0.464, 0.148]], [0.04, 0.056, 0.061, 0.057, 0.043, 0.014], { sides: 10, steps: 9, squash: 0.74, up: [0, 1, 0] }), grad('#DCD8D0', c.shoe, (x, y, z, nx, ny) => 0.5 + 0.5 * ny), { rough: 0.42 }), foot);
    A.add(leg, S(sweep([[0, -0.4485, 0.0], [0, -0.4505, 0.066]], [0.0622, 0.0612], { sides: 10, steps: 2, squash: 0.745, up: [0, 1, 0] }), c.purple, { rough: 0.5 }), foot);
    for (const z of [0.018, 0.046]) A.add(leg, S(box(0.05, 0.006, 0.011), '#FFFFFF', { m: M(0, -0.4025 - z * 0.03, z) }), foot);
    A.add(leg, S(lathe([[0, -0.5], [0.058, -0.5], [0.063, -0.491], [0.061, -0.474], [0, -0.474]], 14, { sz: 2.12 }), c.sole, { m: M(0, 0, 0.036), rough: 0.9 }), foot);
  }
  // ---- pelvis / shorts
  A.add('hips', S(sph(1, 16, 10), khaki, { m: M(0, -0.04, 0, 0, 0, 0, 0.212, 0.135, 0.168), rough: 0.9 }));
  // ---- torso: jersey (painted atlas wrap), belt, collar, neck, gold chain
  A.add('torso', S(lathe([[0.19, -0.012], [0.212, 0.02], [0.222, 0.1], [0.236, 0.22], [0.25, 0.32], [0.248, 0.39], [0.216, 0.452], [0.156, 0.494], [0.106, 0.514], [0.086, 0.532]], 24, { smooth: 2, sz: 0.8 }),
    '#FFFFFF', { uvMap: (u, v) => [u, 0.5 + 0.5 * v], rough: 0.78 }));
  A.add('torso', S(lathe([[0.2, -0.008], [0.223, -0.002], [0.227, 0.02], [0.223, 0.042], [0.2, 0.048]], 20, { sz: 0.8 }), c.belt, { rough: 0.55 }));
  A.add('torso', S(rbox(0.066, 0.046, 0.016, 0.007, 1), goldC, { m: M(0, 0.02, 0.185), ...goldM }));
  A.add('torso', S(tor(0.09, 0.016, 6, 18), grad('#33175A', '#55298C', (x, y, z, nx, ny) => 0.5 + 0.5 * ny), { m: M(0, 0.522, -0.004, Math.PI / 2, 0, 0, 1, 0.88, 1), rough: 0.8 }));
  A.add('torso', S(cylg(0.07, 0.076, 0.12, 12, true), skin, { m: M(0, 0.56, 0), rough: 0.65 }));
  A.add('torso', S(sweep([[0, 0.53, -0.09], [0.102, 0.524, -0.01], [0.08, 0.45, 0.172], [0, 0.372, 0.208], [-0.08, 0.45, 0.172], [-0.102, 0.524, -0.01]], 0.0062, { sides: 5, steps: 22, closed: true }), goldC, { rough: 0.28, metal: 0.8 }));
  A.add('torso', S(cylg(0.023, 0.023, 0.008, 12), goldC, { m: M(0, 0.353, 0.21, Math.PI / 2 - 0.06, 0, 0), rough: 0.28, metal: 0.8 }));
  // ---- arms: sleeve with white/gold stripes, forearm, hand (left = white golf glove)
  for (const s of [1, -1]) {
    const L = s > 0 ? 'L' : 'R', arm = 'arm' + L, sk = armSkin(L), fore = rigid('fore' + L);
    A.add(arm, S(lathe([[0.0875, -0.132], [0.091, -0.08], [0.0965, -0.02], [0.093, 0.03], [0.074, 0.07], [0.04, 0.09], [0, 0.095]], 14, { smooth: 2 }), purple, { rough: 0.8 }));
    A.add(arm, S(lathe([[0.0885, -0.153], [0.0902, -0.142], [0.0885, -0.131]], 14), '#FFFFFF', { rough: 0.8 }));
    A.add(arm, S(lathe([[0.05, -0.166], [0.088, -0.174], [0.0902, -0.164], [0.0885, -0.153]], 14), c.gold, { rough: 0.7 }));
    A.add(arm, S(lathe([[0, -0.378], [0.043, -0.372], [0.048, -0.33], [0.055, -0.26], [0.052, -0.2], [0.057, -0.13], [0.059, -0.05]], 10), skin, { rough: 0.65 }), sk);
    const glove = s > 0, hc = glove ? grad('#DAD6CC', '#FFFFFF', (x, y, z, nx, ny) => 0.55 + 0.45 * ny) : skin;
    const hr = glove ? 0.6 : 0.65, hs = glove ? 1.06 : 1;
    A.add(arm, S(sph(1, 12, 8), hc, { m: M(0, -0.4, 0.004, 0, 0, 0, 0.05 * hs, 0.062 * hs, 0.057 * hs), rough: hr }), fore);
    A.add(arm, S(caps(0.021 * hs, 0.05, 3, 8), hc, { m: M(0, -0.438, 0.012, Math.PI / 2, 0, 0), rough: hr }), fore);
    A.add(arm, S(caps(0.018 * hs, 0.03, 3, 6), hc, { m: M(-s * 0.012, -0.392, 0.055, 0.9, 0, 0), rough: hr }), fore);
    if (glove) {
      A.add(arm, S(lathe([[0.046, -0.366], [0.054, -0.362], [0.057, -0.348], [0.055, -0.334], [0.048, -0.332]], 12), '#FFFFFF', { rough: 0.6 }), fore);
      A.add(arm, S(box(0.012, 0.03, 0.036), c.gold, { m: M(s * 0.05, -0.392, 0.002), rough: 0.5 }), fore);
    }
  }
  // ---- golf club (right hand): ribbed grip, steel shaft, sculpted wood head
  A.add('itemR', S(lathe([[0, -0.152], [0.0125, -0.15], [0.0165, -0.14], [0.019, 0.0], [0.0175, 0.04], [0, 0.047]], 8), grad('#151515', '#3A3A3A', (x, y) => 0.5 + 0.5 * Math.cos(y * 520)), { rough: 0.85 }));
  A.add('itemR', S(cylg(0.0085, 0.0072, 0.54, 6), '#E4E8EE', { m: M(0, -0.41, 0), rough: 0.3, metal: 0.8 }));
  A.add('itemR', S(cylg(0.0105, 0.012, 0.035, 6), '#18181A', { m: M(0, -0.672, 0.004), rough: 0.4 }));
  A.add('itemR', S(sph(1, 12, 8), grad('#3A1A66', '#6A3AA8', (x, y, z, nx, ny) => 0.4 + 0.6 * ny), { m: M(0, -0.708, 0.045, 0, 0, 0, 0.034, 0.03, 0.066), rough: 0.26, metal: 0.25 }));
  A.add('itemR', S(sph(1, 10, 6), goldC, { m: M(0, -0.728, 0.046, 0, 0, 0, 0.033, 0.012, 0.064), ...goldM }));
  A.add('itemR', S(box(0.006, 0.04, 0.085), '#EEF1F4', { m: M(-0.031, -0.71, 0.046), rough: 0.3, metal: 0.8 }));
  // ---- phone (left hand, hidden unless posing)
  A.add('itemL', S(rbox(0.076, 0.148, 0.013, 0.012, 1), '#17171B', { m: M(0, -0.02, 0.05), rough: 0.35, metal: 0.5 }));
  A.add('itemL', S(box(0.066, 0.132, 0.004), '#8AD8FF', { m: M(0, -0.02, 0.0575), rough: 0.12 }));
  // ---- head
  const H = makeHead({ R: HEAD_R, cy: HEAD_Y, cheeks: 1, jaw: 0.1, uvRect: [0, 0, 0.5] });
  A.add('head', H.skull());
  const np = H.at(0, -10.5, 0.99);
  A.add('head', S(sph(1, 12, 8), grad('#E3A688', '#F6CAAA', (x, y, z, nx, ny) => 0.5 + 0.5 * ny), { m: M(np.x, np.y, np.z + 0.006, 0, 0, 0, 0.046, 0.031, 0.034), rough: 0.55 }));
  for (const s of [1, -1]) {
    const e = H.at(s * 90, -3, 0.99);
    A.add('head', S(sph(1, 10, 8), grad('#CF8C74', c.skin, (x, y, z, nx) => 0.25 + 0.75 * sstep(0.1, 0.8, Math.abs(nx))), { m: M(e.x, e.y, e.z - 0.01, 0, s * -0.25, 0, 0.034, 0.072, 0.052), rough: 0.62 }));
  }
  // hair: warm near-black with a soft sheen; chunky flattened locks over a volume cap
  const hairG = grad('#0E0A09', '#3C2B25', (x, y, z, nx, ny) => 0.12 + 0.88 * sstep(-0.3, 0.95, ny));
  let li = 0;
  const lk = (keys, w, o = {}) => { const k = 0.88 + 0.26 * (((li++ * 7) % 5) / 4); A.add('head', H.lock(keys, w, hairG, { sides: 5, steps: (keys.length - 1) * 2, rough: 0.4, ao: () => k, ...o })); };
  const WF = [0.012, 0.055, 0.075, 0.066, 0.045, 0.01], WS = [0.012, 0.05, 0.066, 0.058, 0.04, 0.01], WB = [0.012, 0.055, 0.072, 0.066, 0.05, 0.012];
  if (!helmet) {
    const hl = interpKeys([[0, 40], [25, 39], [48, 31], [64, 8], [76, -12], [92, -10], [112, -26], [140, -40], [180, -44]]);
    A.add('head', H.cap(hl, (az, el) => 1.04 + 0.085 * Math.pow(Math.max(0, Math.sin(el * DEG)), 1.4), hairG, { nAz: 32, nT: 8, rough: 0.4 }));
    // swept fringe from a part just left of centre (roots start inside the cap, so nothing knots at the crown)
    lk([[-12, 66, 1.06], [2, 58, 1.145], [20, 46, 1.145], [36, 35, 1.12], [47, 27, 1.085], [52, 21, 1.06]], WF, { sides: 6 });
    lk([[-10, 74, 1.07], [14, 68, 1.165], [36, 56, 1.165], [54, 42, 1.13], [64, 31, 1.09], [68, 24, 1.065]], WF, { sides: 6 });
    lk([[-16, 66, 1.06], [-28, 58, 1.145], [-40, 47, 1.145], [-50, 36, 1.12], [-57, 27, 1.085], [-60, 21, 1.06]], WF, { sides: 6 });
    lk([[-14, 74, 1.07], [-34, 69, 1.165], [-52, 57, 1.165], [-65, 43, 1.13], [-72, 31, 1.09], [-74, 24, 1.065]], WF, { sides: 6 });
    lk([[-12, 64, 1.06], [-4, 55, 1.13], [8, 46, 1.125], [18, 39, 1.1], [24, 34, 1.075]], [0.01, 0.04, 0.052, 0.04, 0.01], { sides: 6 });
    lk([[-14, 62, 1.06], [-22, 52, 1.13], [-28, 43, 1.115], [-31, 36, 1.085], [-32, 31, 1.065]], [0.01, 0.04, 0.05, 0.036, 0.008], { sides: 6 });
    lk([[30, 60, 1.06], [42, 50, 1.13], [52, 40, 1.115], [58, 32, 1.085]], [0.01, 0.045, 0.04, 0.008]);
    lk([[-44, 60, 1.06], [-56, 50, 1.13], [-66, 39, 1.115], [-72, 30, 1.085]], [0.01, 0.045, 0.04, 0.008]);
    // sides over the temples and ears
    for (const s of [1, -1]) {
      lk([[s * 52, 70, 1.07], [s * 66, 58, 1.16], [s * 79, 36, 1.15], [s * 85, 14, 1.125], [s * 84, -4, 1.105], [s * 80, -16, 1.09]], WS);
      lk([[s * 78, 72, 1.07], [s * 90, 60, 1.165], [s * 102, 36, 1.155], [s * 104, 12, 1.135], [s * 100, -10, 1.125], [s * 96, -22, 1.135]], WS);
      lk([[s * 104, 72, 1.07], [s * 116, 56, 1.165], [s * 122, 28, 1.16], [s * 120, 0, 1.145], [s * 114, -22, 1.14], [s * 110, -34, 1.165]], WS);
    }
    // back: long wavy locks down to the nape with flicked tips
    [[140, 4, 1.17], [162, -4, 1.19], [180, 4, 1.17], [-162, -4, 1.2], [-140, 4, 1.17]].forEach(([az, w, fl]) =>
      lk([[az * 0.92, 70, 1.07], [az, 56, 1.165], [az + w, 26, 1.165], [az - w, -6, 1.15], [az, -30, 1.14], [az, -44, fl]], WB));
    // tousled swirl ridges lying round the crown (kept off the very top so nothing knots there) + one cowlick
    lk([[-34, 70, 1.07], [4, 77, 1.16], [48, 75, 1.16], [92, 64, 1.14], [118, 54, 1.12]], [0.01, 0.05, 0.056, 0.05, 0.012], { steps: 8 });
    lk([[-40, 72, 1.07], [-82, 76, 1.16], [-124, 70, 1.16], [-158, 58, 1.14]], [0.01, 0.052, 0.054, 0.012], { steps: 7 });
    lk([[96, 76, 1.07], [140, 76, 1.16], [176, 68, 1.155], [-160, 56, 1.135]], [0.01, 0.052, 0.054, 0.012], { steps: 7 });
    lk([[150, 66, 1.09], [164, 60, 1.19], [172, 55, 1.255]], [0.012, 0.032, 0.006], { thick: 0.7, steps: 5 });
  } else {
    // hair escaping below the helmet: sides + nape
    const hl = interpKeys([[0, 30], [50, 26], [64, 8], [76, -12], [92, -10], [112, -26], [140, -40], [180, -44]]);
    A.add('head', H.cap(hl, () => 1.045, hairG, { elTop: 26, nAz: 32, nT: 4, rough: 0.4 }));
    for (const s of [1, -1]) {
      lk([[s * 72, 22, 1.06], [s * 80, 10, 1.12], [s * 85, -3, 1.115], [s * 83, -13, 1.085]], [0.03, 0.058, 0.05, 0.02]);
      lk([[s * 98, 20, 1.06], [s * 104, 6, 1.135], [s * 103, -9, 1.125], [s * 99, -19, 1.1]], [0.03, 0.06, 0.052, 0.022]);
    }
    [[138, 1.15], [162, 1.17], [180, 1.15], [-162, 1.18], [-138, 1.15]].forEach(([az, fl]) => lk([[az, 14, 1.06], [az, -2, 1.15], [az, -24, 1.145], [az, -42, fl]], [0.03, 0.064, 0.058, 0.02]));
    // ---- Vikings helmet: satin purple dome, bevelled gold trim + crest, curved ivory horns with gold ferrules
    const Mh = M(0, HEAD_Y + 0.09, -0.006, -0.13, 0, 0);
    const hm = (m2) => (m2 ? Mh.clone().multiply(m2) : Mh);
    const satin = grad('#45217C', '#6A38AE', (x, y, z, nx, ny) => 0.3 + 0.7 * sstep(-0.2, 0.9, ny));
    A.add('head', S(lathe([[0.366, -0.014], [0.37, 0.03], [0.36, 0.1], [0.327, 0.18], [0.262, 0.256], [0.162, 0.312], [0.06, 0.337], [0, 0.342]], 26, { smooth: 2, sz: 0.985 }), satin, { m: hm(), rough: 0.32, metal: 0.15 }));
    A.add('head', S(lathe([[0.28, 0.004], [0.366, -0.02]], 26, { sz: 0.985 }), '#2A1248', { m: hm(), rough: 0.8 }));
    A.add('head', S(lathe([[0.36, -0.024], [0.384, -0.016], [0.39, 0.01], [0.381, 0.034], [0.366, 0.04]], 26, { sz: 0.985 }), goldC, { m: hm(), ...goldM }));
    const crest = []; for (let k = 0; k <= 8; k++) { const ph = (6 + (168 * k) / 8) * DEG; crest.push([0, Math.sin(ph) * 0.343 + 0.004, Math.cos(ph) * 0.372]); }
    A.add('head', S(sweep(crest, [0.02, 0.03, 0.034, 0.036, 0.034, 0.03, 0.02], { sides: 6, steps: 14, squash: 0.5, up: [0, 0, 1] }), goldC, { m: hm(), ...goldM }));
    for (let k = 0; k < 6; k++) { const a = (30 + 60 * k) * DEG; A.add('head', S(sph(0.016, 6, 4), goldC, { m: hm(M(Math.sin(a) * 0.39, 0.009, Math.cos(a) * 0.384)), ...goldM })); }
    for (const s of [1, -1]) {
      const pts = [[s * 0.3, 0.05, 0], [s * 0.4, 0.086, 0.004], [s * 0.5, 0.168, 0.018], [s * 0.558, 0.3, 0.04], [s * 0.553, 0.43, 0.06], [s * 0.528, 0.505, 0.07]];
      A.add('head', S(sweep(pts, [0.084, 0.078, 0.064, 0.046, 0.025, 0.004], { sides: 12, steps: 14 }), grad('#E8DAB6', '#FFFBEF', (x, y) => sstep(0.4, 0.9, y)), { m: hm(), rough: 0.36, ao: (x, y) => 0.84 + 0.16 * sstep(0.44, 0.62, y) }));
      A.add('head', S(lathe([[0.078, -0.034], [0.094, -0.026], [0.098, 0.0], [0.091, 0.022], [0.08, 0.028]], 12), goldC, { m: hm(orient([s * 0.336, 0.063, 0.002], [s * 0.94, 0.34, 0.03])), ...goldM }));
    }
  }
  return A.build();
}
function medhajGeos() {
  return cached('medhajGeos', () => ({ hair: buildMedhaj(false), helmet: buildMedhaj(true) }));
}

// ------------------------------------------------------------------ pose system
const JOINTS = ['hipsY', 'bodyY', 'bodyRx', 'bodyYaw', 'torsoRx', 'torsoRy', 'torsoRz', 'headRx', 'headRy', 'headRz',
  'aLx', 'aLy', 'aLz', 'aRx', 'aRy', 'aRz', 'lLx', 'lLz', 'lRx', 'lRz', 'clubRx', 'clubRz', 'eL', 'eR', 'kL', 'kR', 'foot'];
const NEUTRAL = { aLz: 0.1, aRz: -0.1, clubRx: -0.5, foot: 1 };
const smooth = (t) => t * t * (3 - 2 * t);
const lerpPose = (a, b, t) => { const o = {}; const k = smooth(Math.max(0, Math.min(1, t))); for (const j of JOINTS) o[j] = (a[j] ?? NEUTRAL[j] ?? 0) * (1 - k) + (b[j] ?? NEUTRAL[j] ?? 0) * k; return o; };
/** How far the hips must drop so a bent leg (thigh lx, knee k, splay lz) keeps its foot on the ground. */
const drop = (lx, k, lz = 0) => -(0.5 - (0.25 * Math.cos(lx) + 0.18 * Math.cos(lx + k)) * Math.cos(lz) - 0.07);
const STANCE = -Math.PI / 2; // golfer stands side-on: their left shoulder points along the facing (aim) direction
const KNEE = { lLx: -0.2, lRx: -0.2, kL: 0.38, kR: 0.38, lLz: 0.13, lRz: -0.13, hipsY: drop(-0.2, 0.38, 0.13) };
const SW = {
  address: { ...KNEE, bodyYaw: STANCE, torsoRx: 0.4, headRx: 0.3, aLx: -0.5, aLz: -0.36, aRx: -0.5, aRz: 0.36, clubRx: 0.05 },
  top: { ...KNEE, bodyYaw: STANCE, torsoRx: 0.27, torsoRy: -1.1, headRx: 0.3, headRy: 0.95, aLx: -2.3, aLz: -0.5, aRx: -2.3, aRz: 0.2, clubRx: 1.45 },
  impact: { ...KNEE, bodyYaw: STANCE, torsoRx: 0.38, torsoRy: 0.2, headRx: 0.3, headRy: -0.1, aLx: -0.55, aLz: -0.3, aRx: -0.55, aRz: 0.4, clubRx: 0.0 },
  finish: { bodyYaw: STANCE, hipsY: 0, torsoRx: 0.05, torsoRy: 1.35, headRx: -0.05, headRy: -0.7, aLx: -2.45, aLz: 0.35, aRx: -2.45, aRz: 0.65, clubRx: 1.2, lLz: 0.1, lRx: 0.12, kR: 0.5, lRz: -0.1, foot: 0.4 },
};
function swingCycle(t) {
  // address → top → impact → finish → hold → address  (2.1 s)
  if (t < 0.3) return SW.address;
  if (t < 0.85) return lerpPose(SW.address, SW.top, (t - 0.3) / 0.55);
  if (t < 1.0) return lerpPose(SW.top, SW.impact, (t - 0.85) / 0.15);
  if (t < 1.3) return lerpPose(SW.impact, SW.finish, (t - 1.0) / 0.3);
  if (t < 1.7) return SW.finish;
  return lerpPose(SW.finish, SW.address, (t - 1.7) / 0.4);
}
const walkLegs = (p, a, amp = 0.6, knee = 1.0) => ({
  lLx: amp * Math.sin(p) * a, lRx: -amp * Math.sin(p) * a,
  kL: knee * Math.max(0, -Math.cos(p - 0.5)) * a + 0.08 * a, kR: knee * Math.max(0, Math.cos(p - 0.5)) * a + 0.08 * a, foot: 0.6,
});

const MEDHAJ_POSES = {
  idle: (t, o, r) => ({ hipsY: 0.008 * Math.sin(t * 2.2), headRy: 0.35 * Math.sin(t * 0.6 + r.seed), headRx: 0.04 * Math.sin(t * 0.9 + r.seed), torsoRz: 0.012 * Math.sin(t * 0.7 + r.seed), aLz: 0.12, aRz: -0.12, eL: 0.22, eR: 0.3, clubRx: -0.5 }),
  walk: (t, o, r) => {
    const p = r.walkPhase, a = Math.min(1, (o.speed ?? 2.5) / 2.5);
    return { hipsY: 0.03 * Math.abs(Math.sin(p)) * a - 0.01 * a, torsoRz: 0.05 * Math.sin(p) * a, torsoRy: -0.12 * Math.sin(p) * a, torsoRx: 0.05 * a, headRz: -0.03 * Math.sin(p), headRx: 0.05 * Math.sin(2 * p) * a, headRy: 0.1 * Math.sin(p) * a,
      ...walkLegs(p, a), aLx: -0.5 * Math.sin(p) * a, aRx: 0.4 * Math.sin(p) * a - 0.12, aLz: 0.12, aRz: -0.12, eL: 0.2 + 0.35 * a + 0.25 * Math.max(0, -Math.sin(p)) * a, eR: 0.3, clubRx: -0.5 + 0.38 * a - 0.3 * Math.sin(p) * a };
  },
  crouch: (t) => ({ hipsY: drop(-0.95, 1.65, 0.3), lLz: 0.3, lRz: -0.3, lLx: -0.95, lRx: -0.95, kL: 1.65, kR: 1.65, torsoRx: 0.5, headRx: -0.36 + 0.05 * Math.sin(t * 1.3), aLx: -0.85, aLz: -0.08, eL: 0.55, aRx: -0.7, aRz: 0.18, eR: 0.3, clubRx: -0.25 }),
  sit: (t, o, r) => ({ hipsY: -0.385, lLx: -1.72, lRx: -1.66, kL: 0.95, kR: 0.8, lLz: 0.16, lRz: -0.16, foot: 0.75, torsoRx: -0.16, aLx: -0.55, aLz: 0.2, eL: 0.75, aRx: 0.5, aRz: -0.3, eR: 0.15, clubRx: -1.25, headRy: 0.4 * Math.sin(t * 0.5 + r.seed), headRx: -0.05 }),
  clap: (t) => {
    const k = (t % 1.2) / 1.2, clap = k > 0.42 && k < 0.58;
    return { hipsY: clap ? -0.02 : 0.02, aLx: -2.85, aRx: -2.85, aLz: clap ? -0.12 : 0.62, aRz: clap ? 0.12 : -0.62, headRx: -0.28, clubRx: 0.2, torsoRx: -0.06 };
  },
  phone: (t) => ({ aLx: -0.5, aLy: 0.15, aLz: -0.28, eL: 1.78, aRx: -0.05, eR: 0.25, headRx: 0.4 + 0.03 * Math.sin(t * 3), headRy: 0.1, torsoRx: 0.07, clubRx: -0.5 }),
  practice: (t) => swingCycle(t % 2.1),
  swing: (t, o) => lerpPose(SW.address, SW.top, o.charge ?? 0),
  follow: (t) => (t < 0.12 ? lerpPose(SW.top, SW.impact, t / 0.12) : t < 0.38 ? lerpPose(SW.impact, SW.finish, (t - 0.12) / 0.26) : SW.finish),
  ride: (t, o, r) => {
    const b = Math.abs(Math.sin(r.gallopPhase)) * 0.05;
    return { hipsY: 0.205 + b, lLz: 0.62, lRz: -0.62, lLx: -0.55, lRx: -0.55, kL: 0.95, kR: 0.95, foot: 0.3, torsoRx: 0.26, headRx: -0.14, aLx: -0.95, aLz: -0.22, eL: 0.5,
      aRx: -2.85 + 0.35 * Math.sin(t * 12), aRz: -0.3 + 0.25 * Math.cos(t * 12), clubRx: 0.25 };
  },
  air: (t) => ({ aLz: 2.2 + 0.45 * Math.sin(t * 25), aRz: -2.2 - 0.45 * Math.sin(t * 25 + 1), lLx: -0.9, kL: 1.1, lRx: 0.5 + 0.35 * Math.sin(t * 18), kR: 0.7, foot: 0, torsoRx: -0.25, headRx: -0.3, clubRx: 0.4 }),
  duck: () => ({ hipsY: drop(-0.9, 1.55, 0.3), lLz: 0.3, lRz: -0.3, lLx: -0.9, lRx: -0.9, kL: 1.55, kR: 1.55, torsoRx: 0.75, aLx: -2.45, aLz: -0.4, eL: 1.1, aRx: -2.45, aRz: 0.4, eR: 1.1, headRx: 0.5, clubRx: 0.3 }),
  yips: (t) => {
    const p = { ...swingCycle((t * 2.6) % 2.1) };
    p.torsoRz = (p.torsoRz || 0) + 0.25 * Math.sin(t * 41); p.headRz = 0.3 * Math.sin(t * 37); p.headRx = (p.headRx || 0) + 0.2 * Math.sin(t * 29);
    return p;
  },
  stare: (t, o) => { const y = Math.max(-1.2, Math.min(1.2, o.lookYaw ?? 0)); return { headRy: y, torsoRy: y * 0.35, aLz: 0.12, aRz: -0.12, eL: 0.22, eR: 0.3, clubRx: -0.5, headRx: -0.05 }; },
  tagged: (t) => ({ bodyRx: -Math.PI / 2, bodyY: 0.2, aLz: 1.35, aRz: -1.35, lLz: 0.3, lRz: -0.3, kL: 0.25, kR: 0.1, foot: 0, headRx: -0.2, headRy: 0.3 * Math.sin(t * 2), clubRx: -1.4 }),
  // Berserker set (SPEC §13): roar on activation, stomp-run, tackle lunge, exhausted slump
  berserk: (t, o, r) => {
    const p = r.walkPhase, a = Math.min(1, (o.speed ?? 0) / 3);
    const roar = t < 0.9;
    return { hipsY: 0.04 * Math.abs(Math.sin(p)) * a, torsoRx: roar ? -0.3 : 0.3, headRx: roar ? -0.45 : -0.1, ...walkLegs(p, a, 0.75, 1.2),
      aLx: roar ? -2.6 : -0.9 + 0.6 * Math.sin(p) * a, aLz: roar ? 0.9 : 0.5, aRx: roar ? -2.6 : -0.9 - 0.6 * Math.sin(p) * a, aRz: roar ? -0.9 : -0.5, eL: roar ? 0.5 : 1.0, eR: roar ? 0.5 : 1.0, clubRx: 0.6 };
  },
  tackle: () => ({ torsoRx: 0.95, hipsY: -0.08, headRx: -0.5, aLx: -1.6, aLz: 0.25, aRx: -1.6, aRz: -0.25, lLx: 0.6, lRx: -0.7, kR: 0.8, foot: 0.3, clubRx: 0.4 }),
  exhausted: (t) => ({ torsoRx: 0.55, hipsY: drop(-0.3, 0.6) + 0.02 * Math.sin(t * 3), lLx: -0.3, lRx: -0.3, kL: 0.6, kR: 0.6, headRx: 0.45 + 0.1 * Math.sin(t * 3), aLx: -0.25, aLz: 0.05, aRx: -0.25, aRz: -0.05, clubRx: -1.0 }),
};

class BaseRig {
  constructor(poses) {
    this.poses = poses;
    this.root = new THREE.Group();
    this.body = new THREE.Group();
    this.root.add(this.body);
    this.cur = {}; this.tgt = {};
    for (const j of JOINTS) this.cur[j] = this.tgt[j] = NEUTRAL[j] ?? 0;
    this.poseName = 'idle'; this.poseOpts = {}; this.poseT = 0; this.rate = 12;
    this.walkPhase = 0; this.gallopPhase = 0; this.seed = Math.random() * 10;
    this.lift = 0; this.frozen = false;
    this.shadow = blobShadow(0.42);
    this.root.add(this.shadow);
  }
  /** Bind an assembled humanoid geometry: creates bones + one SkinnedMesh under this.body. */
  bindHuman(geo, mat) {
    const sk = skinned(geo, mat, this.body);
    this.mesh = sk.mesh; this.bones = sk.bones; this.skeleton = sk.skeleton;
    const b = sk.bones;
    this.hips = b.hips; this.torso = b.torso; this.head = b.head;
    this.armL = b.armL; this.armR = b.armR; this.legL = b.legL; this.legR = b.legR;
    this.handL = b.itemL; this.handR = b.itemR;
  }
  setPose(name, opts = {}) {
    if (name === 'freeze') { if (!this.frozen) { this.frozen = true; for (const j of JOINTS) this.tgt[j] = this.cur[j]; } this.poseOpts = opts; return; }
    this.frozen = false;
    if (!this.poses[name]) name = 'idle';
    if (name !== this.poseName) { this.poseName = name; this.poseT = 0; }
    this.poseOpts = opts;
  }
  setLift(y) { this.lift = y || 0; }
  setVisible(v) { this.root.visible = v; }
  update(dt) {
    this.poseT += dt;
    const o = this.poseOpts || {};
    if (this.poseName === 'walk' || this.poseName === 'run' || this.poseName === 'berserk') this.walkPhase += dt * Math.max(1.5, o.speed ?? 2.5) * (this.poseName === 'run' ? 2.6 : 3.6);
    if (!this.frozen) {
      const p = this.poses[this.poseName](this.poseT, o, this);
      for (const j of JOINTS) this.tgt[j] = p[j] ?? NEUTRAL[j] ?? 0;
    }
    const fast = this.poseName === 'practice' || this.poseName === 'follow' || this.poseName === 'yips' || this.poseName === 'swing' || this.poseName === 'clap';
    const k = 1 - Math.exp(-dt * (fast ? 28 : this.rate));
    for (const j of JOINTS) this.cur[j] += (this.tgt[j] - this.cur[j]) * k;
    this.apply();
    // blob shadow stays on the ground and shrinks with height
    this.body.position.y = this.lift + this.cur.bodyY;
    const s = Math.max(0.35, 1 - this.lift * 0.14);
    this.shadow.scale.set(s, s, s);
    this.shadow.material.opacity = 0.3 * s;
  }
  apply() {
    const c = this.cur, b = this.bones;
    b.hips.position.y = 0.5 + c.hipsY;
    this.body.rotation.set(c.bodyRx, c.bodyYaw, 0);
    b.torso.rotation.set(c.torsoRx, c.torsoRy, c.torsoRz);
    b.head.rotation.set(c.headRx, c.headRy, c.headRz);
    b.armL.rotation.set(c.aLx, c.aLy, c.aLz); b.foreL.rotation.x = -c.eL;
    b.armR.rotation.set(c.aRx, c.aRy, c.aRz); b.foreR.rotation.x = -c.eR;
    b.legL.rotation.set(c.lLx, 0, c.lLz); b.shinL.rotation.x = c.kL; b.footL.rotation.x = -(c.lLx + c.kL) * c.foot;
    b.legR.rotation.set(c.lRx, 0, c.lRz); b.shinR.rotation.x = c.kR; b.footR.rotation.x = -(c.lRx + c.kR) * c.foot;
  }
  dispose() {
    this.root.removeFromParent();
    if (this.skeleton) this.skeleton.dispose();
    if (this.shadow?.material) this.shadow.material.dispose();
  }
}

let _shadowGeo, _shadowTex;
function blobShadow(r) {
  if (!_shadowTex) {
    const cv = canvas(64, 64);
    const g = cv.getContext('2d'); const gr = g.createRadialGradient(32, 32, 2, 32, 32, 31);
    gr.addColorStop(0, 'rgba(10,30,20,1)'); gr.addColorStop(0.55, 'rgba(10,30,20,0.5)'); gr.addColorStop(1, 'rgba(10,30,20,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    _shadowTex = new THREE.CanvasTexture(cv);
    _shadowGeo = new THREE.PlaneGeometry(1, 1); _shadowGeo.rotateX(-Math.PI / 2);
  }
  const m = new THREE.Mesh(_shadowGeo, new THREE.MeshBasicMaterial({ map: _shadowTex, transparent: true, opacity: 0.3, depthWrite: false }));
  m.position.y = 0.03; m.renderOrder = -1; m.userData.noAO = true;
  const holder = new THREE.Group(); m.scale.set(r * 2, 1, r * 2); holder.add(m); holder.material = m.material;
  return holder;
}

// ------------------------------------------------------------------ Medhaj rig
class MedhajRig extends BaseRig {
  constructor({ helmet = true } = {}) {
    super(MEDHAJ_POSES);
    const g = medhajGeos();
    this.bindHuman(helmet ? g.helmet : g.hair, medhajMaterial());
    this.club = this.bones.itemR; this.phone = this.bones.itemL;
    this.phone.scale.setScalar(0.0001); this._phoneOn = false;
    this.helmet = helmet;
    this.horse = null; this.mounted = false; this.speed = 0;
  }
  setHelmet(on) { this.helmet = on; this.mesh.geometry = on ? medhajGeos().helmet : medhajGeos().hair; }
  /** Berserker look (SPEC §13): 1.6× size, glowing gold aura. Scale eases in/out in update(). */
  setBerserk(on) {
    this.berserk = on;
    if (on && !this.aura) {
      const mat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, uniforms: { uOp: { value: 0.6 } },
        vertexShader: 'varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
        fragmentShader: 'uniform float uOp; varying vec3 vN; varying vec3 vV; void main(){ float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.0); gl_FragColor = vec4(mix(vec3(1.0, 0.72, 0.12), vec3(1.0, 0.93, 0.55), f), (0.08 + 0.92 * f) * uOp); }',
      });
      this.aura = new THREE.Mesh(new THREE.SphereGeometry(0.95, 24, 16), mat);
      this.aura.position.y = 0.95; this.aura.scale.set(0.8, 1.15, 0.8); this.aura.userData.noAO = true;
      this.body.add(this.aura);
    }
    if (this.aura) this.aura.visible = on;
  }
  setMounted(on) {
    if (on === this.mounted) return;
    this.mounted = on;
    if (on) { if (!this.horse) { this.horse = new HorseRig(); this.body.add(this.horse.root); } this.horse.root.visible = true; }
    else if (this.horse) this.horse.root.visible = false;
  }
  setPose(name, opts = {}) {
    if (this.mounted && !['air', 'tagged', 'freeze', 'swing', 'follow', 'berserk', 'tackle'].includes(name)) name = 'ride';
    super.setPose(name, opts);
  }
  update(dt) {
    const sp = this.poseOpts?.speed ?? 0;
    if (this.mounted) this.gallopPhase += dt * (4 + sp * 1.6);
    super.update(dt);
    if (this.horse && this.mounted) this.horse.update(dt, this.poseName === 'air' ? 9 : sp, this.gallopPhase);
    const ph = this.poseName === 'phone';
    if (ph !== this._phoneOn) { this._phoneOn = ph; this.phone.scale.setScalar(ph ? 1 : 0.0001); }
    this.shadow.scale.multiplyScalar(this.mounted ? 1.5 : 1);
    const target = this.berserk ? 1.6 : 1;
    this.bScale = (this.bScale ?? 1) + (target - (this.bScale ?? 1)) * (1 - Math.exp(-dt * 6));
    this.body.scale.setScalar(this.bScale);
    if (this.aura && this.aura.visible) { this.aura.material.uniforms.uOp.value = 0.55 + 0.2 * Math.sin(this.poseT * 9); const k = 1 + 0.04 * Math.sin(this.poseT * 7); this.aura.scale.set(0.8 * k, 1.15 * k, 0.8 * k); }
  }
  apply() {
    super.apply();
    this.club.rotation.set(this.cur.clubRx, 0, this.cur.clubRz);
  }
  dispose() {
    if (this.aura) { this.aura.geometry.dispose(); this.aura.material.dispose(); this.aura = null; }
    if (this.horse) this.horse.dispose();
    super.dispose();
  }
}
export function createMedhajRig(opts) { return new MedhajRig(opts); }

// ------------------------------------------------------------------ Mini horse (one skinned mesh)
const HORSE_BONES = [
  ['body', -1, 0, 0, 0],
  ['legFL', 0, 0.14, 0.31, 0.27], ['legFR', 0, -0.14, 0.31, 0.27], ['legBL', 0, 0.14, 0.31, -0.27], ['legBR', 0, -0.14, 0.31, -0.27],
  ['head', 0, 0, 0.5, 0.36], ['tail', 0, 0, 0.48, -0.42],
];
function buildHorse() {
  const c = COLORS, A = new Assembly(HORSE_BONES);
  const coat = grad(c.ponyLight, c.pony, (x, y, z, nx, ny) => sstep(-0.75, -0.05, ny));
  const mane = grad('#2A1A10', '#5C3F29', (x, y, z, nx, ny) => 0.2 + 0.8 * sstep(-0.2, 0.9, ny));
  // chubby barrel body with a round chest and rump
  A.add('body', S(sweep([[0, 0.445, -0.45], [0, 0.425, -0.26], [0, 0.4, -0.02], [0, 0.405, 0.2], [0, 0.435, 0.4]], [0.05, 0.19, 0.228, 0.222, 0.205, 0.215, 0.185, 0.06], { sides: 16, steps: 16, squash: 0.92, up: [0, 1, 0] }), coat, { rough: 0.72 }));
  // saddle blanket (purple, gold trim), little saddle, girth
  A.add('body', arcBand(0.236, 0.218, -0.2, 0.17, 1.25, grad('#42207A', '#5E3099', (x, y) => sstep(0.42, 0.62, y)), { rough: 0.85 }));
  A.add('body', arcBand(0.24, 0.221, -0.216, -0.19, 1.3, c.gold, { rough: 0.6 }));
  A.add('body', arcBand(0.24, 0.221, 0.16, 0.186, 1.3, c.gold, { rough: 0.6 }));
  A.add('body', arcBand(0.243, 0.224, -0.045, 0.0, Math.PI, '#4A3324', { rough: 0.7 }));
  A.add('body', S(sph(1, 14, 8), grad('#5A3A22', '#8A5A34', (x, y, z, nx, ny) => 0.4 + 0.6 * ny), { m: M(0, 0.632, -0.02, 0, 0, 0, 0.125, 0.04, 0.165), rough: 0.5 }));
  A.add('body', S(sph(1, 8, 6), c.purpleDark, { m: M(0, 0.66, 0.125, 0, 0, 0, 0.04, 0.035, 0.035), rough: 0.5 }));
  // legs: tapered with dark hooves
  for (const [n, sx, sz] of [['legFL', 1, 1], ['legFR', -1, 1], ['legBL', 1, -1], ['legBR', -1, -1]]) {
    A.add(n, S(sweep([[-sx * 0.02, 0.1, -sz * 0.03], [0, -0.04, 0], [0, -0.16, sz * 0.006], [0, -0.255, 0]], [0.105, 0.074, 0.05, 0.053], { sides: 10, steps: 8 }), coat, { rough: 0.72 }));
    A.add(n, S(lathe([[0, -0.31], [0.058, -0.31], [0.062, -0.3], [0.052, -0.25], [0.046, -0.245]], 12), c.hoof, { rough: 0.45 }));
  }
  // neck (blends into the body), head, soft pale muzzle
  const neckSkin = (x, y) => ['head', 'body', 1 - sstep(-0.06, 0.1, y)];
  A.add('head', S(sweep([[0, -0.1, -0.12], [0, 0.0, -0.05], [0, 0.12, 0.03], [0, 0.22, 0.1]], [0.17, 0.15, 0.125, 0.11], { sides: 12, steps: 8 }), coat, { rough: 0.72 }), neckSkin);
  A.add('head', S(sph(1, 18, 14), coat, { m: M(0, 0.27, 0.15, 0, 0, 0, 0.125, 0.128, 0.14), rough: 0.72 }));
  A.add('head', S(sph(1, 16, 12), grad('#F3D9B4', c.ponyLight, (x, y, z, nx, ny) => 0.5 - 0.5 * ny), { m: M(0, 0.215, 0.285, 0.25, 0, 0, 0.095, 0.082, 0.108), rough: 0.6 }));
  for (const s of [1, -1]) {
    A.add('head', S(sph(1, 8, 6), '#5A3A2E', { m: M(s * 0.036, 0.228, 0.378, 0, 0, 0, 0.014, 0.011, 0.01), rough: 0.6 }));
    // googly eyes: glossy whites, big pupils (a little cross-eyed), catchlights, sleepy lids
    A.add('head', S(sph(0.054, 14, 10), '#FFFFFF', { m: M(s * 0.09, 0.305, 0.215), rough: 0.12 }));
    A.add('head', S(sph(0.035, 12, 8), '#141014', { m: M(s * 0.079, 0.298 + (s > 0 ? 0 : 0.008), 0.246), rough: 0.08 }));
    A.add('head', S(sph(0.011, 6, 5), '#FFFFFF', { m: M(s * 0.07, 0.314, 0.276), rough: 0.1 }));
    A.add('head', S(new THREE.SphereGeometry(0.057, Q(14), Q(5), 0, Math.PI * 2, 0, 0.82), coat, { m: M(s * 0.09, 0.305, 0.215, -0.3, 0, s * -0.3), rough: 0.72 }));
    // ears
    A.add('head', S(sweep([[s * 0.06, 0.36, 0.09], [s * 0.085, 0.42, 0.085], [s * 0.1, 0.475, 0.075]], [0.04, 0.034, 0.006], { sides: 8, steps: 6, squash: 0.55, up: [0, 0, 1] }), coat, { rough: 0.72 }));
  }
  // halter
  A.add('head', S(tor(0.097, 0.011, 6, 18), c.purple, { m: M(0, 0.225, 0.262, 0.25, 0, 0, 1, 0.9, 1), rough: 0.6 }));
  A.add('head', S(sph(0.016, 8, 6), c.gold, { m: M(0.092, 0.24, 0.255), rough: 0.3, metal: 0.9 }));
  // mane: forelock + locks flopping down the neck
  A.add('head', S(sweep([[0, 0.4, 0.1], [0.015, 0.4, 0.2], [0.03, 0.345, 0.265], [0.035, 0.29, 0.285]], [0.045, 0.055, 0.04, 0.008], { sides: 8, steps: 9, squash: 0.6, up: [0, 1, 0] }), mane, { rough: 0.5 }));
  A.add('head', S(sweep([[-0.01, 0.41, 0.08], [-0.04, 0.41, 0.17], [-0.06, 0.36, 0.22]], [0.04, 0.045, 0.008], { sides: 8, steps: 7, squash: 0.6, up: [0, 1, 0] }), mane, { rough: 0.5 }));
  for (let k = 0; k < 6; k++) {
    const t = k / 5, y = 0.4 - t * 0.36, z = 0.05 - t * 0.2, side = k % 2 ? 1 : -1;
    A.add('head', S(sweep([[0, y, z], [side * 0.06, y - 0.02, z - 0.03], [side * 0.115, y - 0.1, z - 0.04], [side * 0.12, y - 0.17, z - 0.03]], [0.05, 0.06, 0.045, 0.008], { sides: 8, steps: 8, squash: 0.55, up: [0, 1, 0] }), mane, { rough: 0.5 }), neckSkin);
  }
  // tail: flowing locks
  for (const [dx, len] of [[0, 1], [0.04, 0.85], [-0.04, 0.9], [0, 0.7]]) {
    A.add('tail', S(sweep([[0, 0.02, 0.03], [dx * 0.5, 0.0, -0.07], [dx, -0.12 * len, -0.15], [dx * 1.3, -0.27 * len, -0.16], [dx * 1.5, -0.37 * len, -0.12]], [0.03, 0.055, 0.06, 0.045, 0.008], { sides: 8, steps: 10, squash: 0.75 }), mane, { rough: 0.5 }));
  }
  return A.build(new THREE.Sphere(new V3(0, 0.45, 0), 0.9));
}
/** A band of a cylinder lying along Z (around the pony's barrel): radii r (x) / ry (y), z0..z1, half-angle a from the top. */
function arcBand(rx, ry, z0, z1, a, col, o) {
  const g = lathe([[1, z0], [1.012, (z0 + z1) / 2], [1, z1]], 18, { a0: -a, a1: a });
  // lathe: x = r sin a, y = h, z = r cos a  →  pony: X = −r sin a, Y = r cos a (up at a = 0), Z = h (a proper rotation)
  return S(g, col, { ...o, warp: (v) => { const X = v.x * rx, Y = v.z * ry + 0.405, Z = v.y; v.set(-X, Y, Z); } });
}
class HorseRig {
  constructor() {
    this.root = new THREE.Group();
    this.inner = new THREE.Group(); this.inner.scale.setScalar(1.05); this.root.add(this.inner);
    const sk = skinned(cached('horseGeo', buildHorse), sculptMat(), this.inner, new THREE.Sphere(new V3(0, 0.45, 0), 1.0));
    this.mesh = sk.mesh; this.skeleton = sk.skeleton; this.bones = sk.bones;
    const b = sk.bones;
    this.legs = [[b.legFL, 0], [b.legFR, Math.PI], [b.legBL, Math.PI * 0.5], [b.legBR, Math.PI * 1.5]];
    this.head = b.head; this.tail = b.tail;
    this.t = 0; this.phase = 0;
  }
  update(dt, speed = 0, phase) {
    this.t += dt;
    if (phase === undefined) { this.phase += dt * (4 + speed * 1.6); phase = this.phase; }
    const a = Math.min(1, speed / 6);
    for (const [l, ph] of this.legs) l.rotation.x = Math.sin(phase + ph) * 0.95 * a;
    this.inner.position.y = Math.abs(Math.sin(phase)) * 0.05 * a;
    this.head.rotation.x = Math.sin(phase * 2) * 0.12 * a - 0.05 + 0.03 * Math.sin(this.t * 1.3);
    this.head.rotation.y = 0.12 * Math.sin(this.t * 0.8) * (1 - a);
    this.tail.rotation.x = 0.4 * a + Math.sin(this.t * 7) * 0.15;
    this.tail.rotation.y = Math.sin(this.t * 5) * 0.4;
  }
  dispose() { this.root.removeFromParent(); this.skeleton.dispose(); }
}
export function createHorseRig() { return new HorseRig(); }

// ------------------------------------------------------------------ Marshal (the hunter)
// Two playable Marshal looks (SPEC_MULTIPLAYER §7). Aviators hide the eyes.
export const MARSHAL_VARIANTS = {
  isaac: { id: 'isaac', name: 'ISAAC', skin: '#E6BE98', nose: '#D9A27F', hair: '#141112', hat: '#24345C', hatBand: '#FFC62F', headwear: 'cap', facial: 'none' },
  coltin: { id: 'coltin', name: 'COLTIN', skin: '#F2C8AC', nose: '#E8927E', hair: '#8A5A2B', hat: '#C7B27A', hatBand: '#8D7A4E', headwear: 'bucket', facial: 'stache' },
};
export const DEFAULT_MARSHAL = 'isaac';
const variantOf = (v) => MARSHAL_VARIANTS[v] || MARSHAL_VARIANTS[DEFAULT_MARSHAL];

/** Ball launcher in hand space: grip at the origin, barrel along −Y, wire hopper on +Z. Returns sculpted parts (no balls). */
function launcherParts() {
  const P = [];
  const green = grad('#234A2D', '#3B7448', (x, y, z, nx, ny, nz) => 0.3 + 0.7 * sstep(-0.4, 0.9, nz));
  const orange = grad('#E26A10', '#FF9A33', (x, y, z, nx, ny, nz) => 0.3 + 0.7 * sstep(-0.4, 0.9, nz));
  const wire = { rough: 0.3, metal: 0.95 }, steel = '#C9D0D6';
  const bz = 0.092; // barrel axis height above the grip
  // barrel with bevelled muzzle, bands and a rounded breech
  P.push(S(lathe([[0, 0.12], [0.05, 0.115], [0.072, 0.09], [0.076, 0.05], [0.076, -0.62], [0.07, -0.63]], 20, { flip: true }), green, { m: M(0, 0, bz), rough: 0.5, metal: 0.15 }));
  P.push(S(lathe([[0.07, -0.74], [0.092, -0.735], [0.097, -0.71], [0.095, -0.66], [0.082, -0.635], [0.07, -0.63]], 20), orange, { m: M(0, 0, bz), rough: 0.45 }));
  P.push(S(lathe([[0.058, -0.6], [0.058, -0.738], [0.07, -0.74]], 16), '#101312', { m: M(0, 0, bz), rough: 0.9 }));
  P.push(S(lathe([[0, -0.6], [0.058, -0.6]], 16), '#0A0C0B', { m: M(0, 0, bz), rough: 1 }));
  for (const y of [-0.12, -0.5]) P.push(S(lathe([[0.076, y - 0.03], [0.081, y - 0.022], [0.081, y + 0.022], [0.076, y + 0.03]], 20), orange, { m: M(0, 0, bz), rough: 0.45 }));
  // pistol grip, trigger guard + trigger, fore-grip, top rail
  P.push(S(rbox(0.04, 0.056, 0.125, 0.014, 2), '#1B1C1E', { m: M(0, 0.006, -0.03, 0.22, 0, 0), rough: 0.85 }));
  P.push(S(tor(0.03, 0.006, 6, 12, Math.PI), '#1B1C1E', { m: M(0, -0.045, 0.008, 0, Math.PI / 2, 0).multiply(M(0, 0, 0, 0, 0, Math.PI)), rough: 0.6 }));
  P.push(S(rbox(0.008, 0.012, 0.03, 0.003, 1), '#D2312D', { m: M(0, -0.042, 0.0, 0.3, 0, 0), rough: 0.4 }));
  P.push(S(rbox(0.044, 0.13, 0.05, 0.016, 2), '#26402E', { m: M(0, -0.44, 0.012), rough: 0.8 }));
  P.push(S(rbox(0.026, 0.3, 0.014, 0.004, 1), '#1B1C1E', { m: M(0, -0.36, bz + 0.08), rough: 0.6 }));
  // wire ball hopper: chrome frame over the breech, feeding the barrel
  const hy0 = -0.265, hy1 = -0.085, hz0 = bz + 0.07, hz1 = bz + 0.2, hx = 0.076;
  for (const z of [hz0 + 0.02, hz1]) P.push(S(sweep([[hx, hy0, z], [hx, hy1, z], [-hx, hy1, z], [-hx, hy0, z]], 0.0058, { sides: 6, steps: 16, closed: true }), steel, wire));
  for (const [x, y] of [[hx, hy0], [hx, hy1], [-hx, hy1], [-hx, hy0]]) P.push(S(cylg(0.0055, 0.0055, hz1 - hz0 + 0.01, 6), steel, { m: M(x, y, (hz0 + hz1) / 2, Math.PI / 2, 0, 0), ...wire }));
  for (const y of [hy0, hy1]) P.push(S(sweep([[hx, y, hz0 + 0.02], [hx * 0.5, y, hz0 - 0.012], [-hx * 0.5, y, hz0 - 0.012], [-hx, y, hz0 + 0.02]], 0.005, { sides: 6, steps: 8 }), steel, wire));
  P.push(S(rbox(0.11, 0.15, 0.012, 0.004, 1), '#5F6A70', { m: M(0, (hy0 + hy1) / 2, hz0 - 0.004), rough: 0.5, metal: 0.6 }));
  return P;
}
/** Where the golf balls sit in the hopper (hand space). */
const HOPPER_BALLS = [[0.034, -0.13, 0.205], [-0.036, -0.15, 0.21], [0.0, -0.215, 0.207], [0.03, -0.235, 0.268], [-0.03, -0.12, 0.272], [-0.012, -0.18, 0.276]];
function airhornParts() {
  return [
    S(lathe([[0, -0.09], [0.044, -0.088], [0.05, -0.07], [0.05, 0.03], [0.036, 0.05], [0.02, 0.056]], 16), grad('#B4201E', '#E8423C', (x, y, z, nx) => 0.5 + 0.5 * nx), { m: M(0, -0.03, 0.05, Math.PI / 2, 0, 0), rough: 0.35, metal: 0.3 }),
    S(lathe([[0.016, 0.05], [0.022, 0.09], [0.045, 0.15], [0.09, 0.192], [0.084, 0.19], [0.04, 0.148], [0.018, 0.09]], 18), grad('#CFCAC0', '#FBF9F2', (x, y, z, nx, ny) => 0.5 + 0.5 * nx), { m: M(0, -0.03, 0.05, Math.PI / 2, 0, 0), rough: 0.4 }),
    S(cylg(0.02, 0.022, 0.04, 10), '#1A1A1C', { m: M(0, 0.03, 0.02), rough: 0.5 }),
  ];
}
function paintVest(g, W, H, v) {
  const base = g.createLinearGradient(0, 0, 0, H);
  base.addColorStop(0, '#FF8A2A'); base.addColorStop(1, '#F06E12');
  g.fillStyle = base; g.fillRect(0, 0, W, H);
  // mesh fabric
  g.fillStyle = 'rgba(120,40,0,0.13)';
  for (let y = 0; y < H; y += 7) for (let x = (y / 7) % 2 ? 3.5 : 0; x < W; x += 7) g.fillRect(x, y, 2.4, 2.4);
  // hem binding + zipper edges at the front opening (u = 0.5)
  g.fillStyle = '#C9520A'; g.fillRect(0, H - 16, W, 16); g.fillRect(0, 0, W, 12);
  g.fillStyle = '#C9520A'; g.fillRect(W / 2 - 46, 0, 14, H); g.fillRect(W / 2 + 32, 0, 14, H);
  // name patch on the back (wraps over the seam)
  for (const bx of [0, W]) {
    const pw = 228, ph = 116, px = bx - pw / 2, py = 150;
    g.fillStyle = '#17184A'; g.fillRect(px - 5, py - 5, pw + 10, ph + 10);
    g.fillStyle = '#F4F48C'; g.fillRect(px, py, pw, ph);
    g.fillStyle = '#17184A'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '900 30px "Archivo Black", "Arial Black", Arial, sans-serif'; g.fillText('MARSHAL', bx, py + 30);
    g.font = '900 58px Anton, Impact, "Arial Black", Arial, sans-serif'; g.fillText(v.name, bx, py + 80, pw - 16);
  }
}
function marshalMaterial(v) {
  return cached('marshalMat-' + v.id, () => {
    const cv = canvas(1024, 1024), g = cv.getContext('2d');
    g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, 1024, 1024);
    paintVest(g, 1024, 512, v);
    const stache = v.facial === 'stache';
    g.drawImage(paintFace({ skin: v.skin, brow: stache ? '#6E4722' : '#191413', eyes: false, mouth: stache ? 'small' : 'grin', mouthW: 14, mouthY: -25, mouthD: 12.5, blush: stache ? '236,120,104' : '236,128,110', browY: 2.5 }), 0, 512);
    return sculptMaterial({ map: atlasTexture(cv), key: 'marshal-' + v.id });
  });
}
function buildMarshal(v) {
  const c = COLORS, A = new Assembly(HUMAN_BONES(0.13, 0.38));
  const skin = grad(new THREE.Color(v.skin).multiplyScalar(0.82).getStyle(), v.skin, (x, y, z, nx, ny) => 0.5 + 0.5 * sstep(-0.8, 0.4, ny));
  const pants = grad('#9C8A60', '#C4B085', (x, y, z, nx, ny) => 0.45 + 0.55 * sstep(-0.7, 0.3, ny));
  const polo = grad('#D5D5CF', '#FFFFFF', (x, y, z, nx, ny) => 0.45 + 0.55 * sstep(-0.7, 0.3, ny));
  const leather = grad('#4A2C18', '#7C4E2C', (x, y, z, nx, ny) => 0.4 + 0.6 * sstep(-0.5, 0.8, ny));
  // ---- legs: trousers + lace-up work boots
  for (const s of [1, -1]) {
    const L = s > 0 ? 'L' : 'R', leg = 'leg' + L, foot = rigid('foot' + L), sk = legSkin(L);
    A.add(leg, S(lathe([[0.058, -0.395], [0.086, -0.405], [0.084, -0.3], [0.092, -0.2], [0.108, -0.08], [0.108, -0.01], [0.074, 0.04], [0, 0.052]], 14, { smooth: 2 }), pants, { rough: 0.9 }), sk);
    A.add(leg, S(lathe([[0.05, -0.47], [0.066, -0.455], [0.073, -0.41], [0.074, -0.365], [0.068, -0.358]], 14), leather, { rough: 0.55 }), sk);
    A.add(leg, S(sweep([[0, -0.448, -0.078], [0, -0.442, -0.03], [0, -0.446, 0.045], [0, -0.456, 0.115], [0, -0.462, 0.165]], [0.046, 0.064, 0.07, 0.068, 0.056, 0.02], { sides: 12, steps: 12, squash: 0.76, up: [0, 1, 0] }), leather, { rough: 0.5 }), foot);
    A.add(leg, S(sph(1, 12, 8), '#3A2212', { m: M(0, -0.452, 0.135, 0, 0, 0, 0.062, 0.043, 0.05), rough: 0.4 }), foot);
    for (const z of [0.0, 0.028, 0.056]) A.add(leg, S(new THREE.BoxGeometry(0.056, 0.008, 0.012), '#E7D6A8', { m: M(0, -0.392 - z * 0.06, z) }), foot);
    A.add(leg, S(lathe([[0, -0.5], [0.066, -0.5], [0.071, -0.49], [0.069, -0.47], [0, -0.47]], 16, { sz: 2.05 }), '#2A211B', { m: M(0, 0, 0.043), rough: 0.9 }), foot);
  }
  A.add('hips', S(sph(1, 16, 10), pants, { m: M(0, -0.03, 0, 0, 0, 0, 0.25, 0.12, 0.2), rough: 0.9 }));
  // ---- torso: white polo, belt, open hi-vis vest (painted mesh fabric + name patch) with reflective tape + badge
  const prof = [[0.23, -0.012], [0.262, 0.03], [0.278, 0.14], [0.286, 0.25], [0.292, 0.35], [0.282, 0.42], [0.21, 0.482], [0.125, 0.512], [0.094, 0.532]];
  A.add('torso', S(lathe(prof, 24, { smooth: 2, sz: 0.82 }), polo, { rough: 0.85 }));
  A.add('torso', S(lathe([[0.24, -0.01], [0.268, -0.004], [0.272, 0.02], [0.268, 0.044], [0.24, 0.05]], 24, { sz: 0.82 }), c.belt, { rough: 0.55 }));
  A.add('torso', S(rbox(0.07, 0.05, 0.016, 0.007, 1), '#D9DDE2', { m: M(0, 0.02, 0.224), rough: 0.25, metal: 0.95 }));
  // polo collar + placket
  A.add('torso', S(tor(0.1, 0.02, 6, 18), polo, { m: M(0, 0.522, -0.004, Math.PI / 2, 0, 0, 1, 0.88, 1.2), rough: 0.85 }));
  A.add('torso', S(rbox(0.03, 0.15, 0.008, 0.003, 1), '#E4E4DE', { m: M(0, 0.41, 0.2, -0.32, 0, 0), rough: 0.85 }));
  A.add('torso', S(cylg(0.078, 0.086, 0.12, 14, true), skin, { m: M(0, 0.56, 0), rough: 0.65 }));
  const gap = 0.19, vProf = [[0.25, 0.062], [0.286, 0.056], [0.295, 0.14], [0.302, 0.25], [0.308, 0.35], [0.298, 0.424], [0.228, 0.486]];
  A.add('torso', S(lathe(vProf, 28, { smooth: 2, sz: 0.82, a0: gap, a1: Math.PI * 2 - gap }), '#FFFFFF', { uvMap: (u, vv) => [u, 0.5 + 0.5 * vv], rough: 0.9 }));
  const tape = { rough: 0.32, metal: 0.1 }, tapeC = grad('#E3EE58', '#FBFFB4', (x, y, z, nx, ny) => 0.5 + 0.5 * ny);
  for (const [y0, y1, r0, r1] of [[0.125, 0.172, 0.2985, 0.3025], [0.3, 0.347, 0.309, 0.3115]]) {
    A.add('torso', S(lathe([[r0, y0], [r0 + 0.002, (y0 + y1) / 2], [r1, y1]], 30, { sz: 0.82, a0: gap, a1: Math.PI * 2 - gap }), tapeC, tape));
    A.add('torso', S(lathe([[r0 + 0.0015, y0 + 0.017], [r0 + 0.0035, (y0 + y1) / 2], [r1 + 0.0015, y1 - 0.017]], 30, { sz: 0.82, a0: gap, a1: Math.PI * 2 - gap }), '#F4F7FA', { rough: 0.22, metal: 0.45 }));
  }
  for (const a of [0.42, -0.42, Math.PI - 0.5, Math.PI + 0.5]) A.add('torso', S(lathe([[0.3115, 0.345], [0.31, 0.39], [0.301, 0.424], [0.232, 0.487]], 4, { smooth: 2, sz: 0.82, a0: a - 0.085, a1: a + 0.085 }), tapeC, tape));
  // badge on the chest
  { const a = 0.66, r = 0.31, m = M(Math.sin(a) * r, 0.39, Math.cos(a) * r * 0.82, 0, a, 0);
    A.add('torso', S(rbox(0.09, 0.064, 0.008, 0.012, 1), '#FFFFFF', { m: m.clone().multiply(M(0, 0, 0.002)), rough: 0.5 }));
    A.add('torso', S(cylg(0.021, 0.021, 0.008, 12), '#FFD24A', { m: m.clone().multiply(M(-0.02, 0, 0.007, Math.PI / 2, 0, 0)), rough: 0.3, metal: 0.7 }));
    A.add('torso', S(rbox(0.032, 0.008, 0.004, 0.002, 1), '#24345C', { m: m.clone().multiply(M(0.022, 0.012, 0.007)) }));
    A.add('torso', S(rbox(0.032, 0.008, 0.004, 0.002, 1), '#24345C', { m: m.clone().multiply(M(0.022, -0.008, 0.007)) })); }
  // ---- arms: polo sleeves with a navy cuff, forearms, hands
  for (const s of [1, -1]) {
    const L = s > 0 ? 'L' : 'R', arm = 'arm' + L, sk = armSkin(L), fore = rigid('fore' + L);
    A.add(arm, S(lathe([[0.084, -0.15], [0.087, -0.08], [0.093, -0.02], [0.09, 0.03], [0.072, 0.068], [0.04, 0.088], [0, 0.093]], 14, { smooth: 2 }), polo, { rough: 0.85 }));
    A.add(arm, S(lathe([[0.056, -0.166], [0.084, -0.174], [0.0865, -0.162], [0.0845, -0.15]], 14), '#24345C', { rough: 0.8 }));
    A.add(arm, S(lathe([[0, -0.378], [0.048, -0.372], [0.054, -0.33], [0.062, -0.26], [0.059, -0.2], [0.064, -0.13], [0.066, -0.05]], 10), skin, { rough: 0.65 }), sk);
    A.add(arm, S(sph(1, 12, 8), skin, { m: M(0, -0.4, 0.004, 0, 0, 0, 0.056, 0.068, 0.062), rough: 0.65 }), fore);
    A.add(arm, S(caps(0.023, 0.054, 3, 8), skin, { m: M(0, -0.44, 0.014, Math.PI / 2, 0, 0), rough: 0.65 }), fore);
    A.add(arm, S(caps(0.02, 0.032, 3, 6), skin, { m: M(-s * 0.012, -0.392, 0.06, 0.9, 0, 0), rough: 0.65 }), fore);
  }
  // wrist watch (left)
  A.add('armL', S(lathe([[0.05, -0.352], [0.056, -0.348], [0.056, -0.33], [0.05, -0.326]], 12), '#1E1E22', { rough: 0.5 }), rigid('foreL'));
  A.add('armL', S(cylg(0.022, 0.022, 0.012, 12), '#FFC62F', { m: M(0.056, -0.339, 0, 0, 0, Math.PI / 2), rough: 0.25, metal: 0.95 }), rigid('foreL'));
  // ---- launcher (right hand) with golf balls in the wire hopper; air horn (left hand, hidden unless honking)
  for (const p of launcherParts()) A.add('itemR', p);
  for (const [x, y, z] of HOPPER_BALLS) A.add('itemR', S(sph(0.04, 10, 7), grad('#D4D4CE', '#FFFFFF', (px, py, pz, nx, ny, nz) => 0.5 + 0.5 * nz), { m: M(x, y, z), rough: 0.3 }));
  for (const p of airhornParts()) A.add('itemL', p);
  // ---- head
  const R = 0.3, cy = 0.3;
  const H = makeHead({ R, cy, cheeks: 0.8, jaw: 0.16, sz: 0.96, uvRect: [0, 0, 0.5] });
  A.add('head', H.skull());
  const np = H.at(0, -8, 0.99);
  A.add('head', S(sph(1, 16, 12), grad(v.nose, v.skin, (x, y, z, nx, ny) => 0.3 + 0.7 * ny), { m: M(np.x, np.y, np.z + 0.012, 0, 0, 0, 0.047, 0.042, 0.046), rough: 0.55 }));
  for (const s of [1, -1]) {
    const e = H.at(s * 90, -2, 0.99);
    A.add('head', S(sph(1, 12, 10), grad(v.nose, v.skin, (x, y, z, nx) => 0.25 + 0.75 * sstep(0.1, 0.8, Math.abs(nx))), { m: M(e.x, e.y, e.z - 0.01, 0, s * -0.25, 0, 0.032, 0.066, 0.048), rough: 0.62 }));
  }
  const hc = new THREE.Color(v.hair), hairC = grad(hc.clone().multiplyScalar(0.6).getStyle(), hc.clone().lerp(new THREE.Color('#FFFFFF'), 0.16).getStyle(), (x, y, z, nx, ny) => 0.15 + 0.85 * sstep(-0.3, 0.95, ny));
  const hl = interpKeys([[0, 34], [50, 28], [66, 8], [78, -9], [92, -6], [112, -22], [140, -34], [180, -38]]);
  A.add('head', H.cap(hl, () => 1.04, hairC, { elTop: 34, nT: 5 }));
  for (const s of [1, -1]) A.add('head', H.lock([[s * 72, 22, 1.05], [s * 80, 8, 1.085], [s * 80, -8, 1.07]], [0.04, 0.045, 0.01], hairC));
  // ---- aviators: glossy mirrored lenses, gold rims, double bridge, temples
  const lensC = grad('#2C3E63', '#9DB6DC', (x, y, z) => sstep(cy + 0.07, cy - 0.05, y)), goldM = { rough: 0.3, metal: 0.7 };
  const rimPts = {};
  for (const s of [1, -1]) {
    const ctr = H.at(s * 19.5, 4.5, 1.1), f = H.dir(s * 19.5, 4.5).multiplyScalar(0.45).add(new V3(0, 0, 1)).normalize();
    const xa = new V3().crossVectors(_Y, f).normalize(), ya = new V3().crossVectors(f, xa);
    const basis = new THREE.Matrix4().makeBasis(xa, ya, f).setPosition(ctr);
    const tear = (q) => { const lo = Math.max(0, -q.y); q.x += s * 0.2 * lo; q.y *= q.y < 0 ? 1.12 : 0.9; };
    A.add('head', S(weldedSphere(14, 10), lensC, { warp: (q) => { tear(q); q.x *= 0.078; q.y *= 0.064; q.z *= 0.012; q.applyMatrix4(basis); }, rough: 0.05, metal: 1 }));
    const ring = [];
    for (let k = 0; k < 14; k++) { const a = (k / 14) * Math.PI * 2, q = new V3(Math.cos(a), Math.sin(a), 0); tear(q); q.x *= 0.079; q.y *= 0.065; ring.push(q.applyMatrix4(basis)); }
    A.add('head', S(sweep(ring, 0.0062, { sides: 5, steps: 24, closed: true }), '#FFC62F', goldM));
    rimPts[s] = { inner: new V3(-s * 0.079, 0.012, 0).applyMatrix4(basis), top: new V3(-s * 0.07, 0.045, 0).applyMatrix4(basis), outer: new V3(s * 0.078, 0.03, 0).applyMatrix4(basis) };
    A.add('head', S(sweep([rimPts[s].outer, H.at(s * 58, 8, 1.075), H.at(s * 86, 6, 1.06)], 0.005, { sides: 6, steps: 8 }), '#FFC62F', goldM));
  }
  const mid = (a, b, lift) => a.clone().add(b).multiplyScalar(0.5).add(new V3(0, lift, 0.008));
  A.add('head', S(sweep([rimPts[1].inner, mid(rimPts[1].inner, rimPts[-1].inner, 0.004), rimPts[-1].inner], 0.0055, { sides: 6, steps: 6 }), '#FFC62F', goldM));
  A.add('head', S(sweep([rimPts[1].top, mid(rimPts[1].top, rimPts[-1].top, 0.002), rimPts[-1].top], 0.005, { sides: 6, steps: 6 }), '#FFC62F', goldM));
  if (v.facial === 'stache') {
    const st = grad(hc.clone().multiplyScalar(0.7).getStyle(), hc.clone().lerp(new THREE.Color('#FFFFFF'), 0.12).getStyle(), (x, y, z, nx, ny) => 0.3 + 0.7 * ny);
    for (const s of [1, -1]) A.add('head', H.lock([[s * 1, -19.5, 1.07], [s * 8, -20, 1.085], [s * 15, -23, 1.07], [s * 20.5, -28, 1.035]], [0.03, 0.036, 0.027, 0.006], st, { thick: 0.62, sides: 8, steps: 9, rough: 0.6 }));
  }
  // ---- headwear
  const hatC = new THREE.Color(v.hat), hatG = grad(hatC.clone().multiplyScalar(0.72).getStyle(), hatC.clone().lerp(new THREE.Color('#FFFFFF'), 0.1).getStyle(), (x, y, z, nx, ny) => 0.3 + 0.7 * sstep(-0.4, 0.9, ny));
  if (v.headwear === 'cap') {
    const Mc = M(0, cy + 0.085, -0.004, -0.1, 0, 0), mc = (m2) => Mc.clone().multiply(m2);
    A.add('head', S(lathe([[0.324, -0.012], [0.327, 0.03], [0.31, 0.11], [0.26, 0.19], [0.17, 0.245], [0.07, 0.268], [0, 0.272]], 28, { smooth: 2 }), hatG, { m: Mc, rough: 0.9 }));
    A.add('head', S(lathe([[0.26, 0.0], [0.324, -0.014]], 28), hatC.clone().multiplyScalar(0.5).getStyle(), { m: Mc, rough: 0.9 }));
    A.add('head', S(sph(0.026, 10, 8), v.hatBand, { m: mc(M(0, 0.272, 0)), rough: 0.6 }));
    A.add('head', S(sph(1, 18, 8), hatG, { m: mc(M(0, 0.002, 0.35, 0.3, 0, 0, 0.245, 0.027, 0.215)), rough: 0.9, warp: (q) => { q.y -= 0.8 * q.x * q.x; } }));
    A.add('head', S(rbox(0.086, 0.066, 0.012, 0.014, 1), v.hatBand, { m: mc(M(0, 0.118, 0.3, -0.36, 0, 0)), rough: 0.45, metal: 0.5 }));
  } else {
    const Mc = M(0, cy + 0.125, -0.004, -0.1, 0, 0);
    A.add('head', S(lathe([[0.312, -0.01], [0.3, 0.1], [0.27, 0.19], [0.14, 0.232], [0, 0.238]], 26, { smooth: 2 }), hatG, { m: Mc, rough: 0.95 }));
    A.add('head', S(lathe([[0.27, 0.0], [0.4, -0.05], [0.462, -0.08], [0.474, -0.072], [0.41, -0.03], [0.312, -0.004]], 28, { smooth: 2 }), hatG, { m: Mc, rough: 0.95 }));
    A.add('head', S(lathe([[0.31, 0.002], [0.314, 0.008], [0.309, 0.05], [0.304, 0.056]], 26), v.hatBand, { m: Mc, rough: 0.8 }));
  }
  return A.build();
}
const MARSHAL_POSES = {
  idle: (t, o, r) => ({ hipsY: 0.008 * Math.sin(t * 2), aRx: -0.9, aRz: 0.15, aLx: -0.85, aLz: -0.45, headRy: 0.3 * Math.sin(t * 0.5 + r.seed) }),
  walk: (t, o, r) => { const p = r.walkPhase; return { hipsY: 0.03 * Math.abs(Math.sin(p)) - 0.01, ...walkLegs(p, 1, 0.55, 0.9), aRx: -0.9, aRz: 0.15, aLx: -0.85, aLz: -0.45, torsoRz: 0.04 * Math.sin(p) }; },
  run: (t, o, r) => { const p = r.walkPhase; return { hipsY: 0.06 * Math.abs(Math.sin(p)) - 0.02, ...walkLegs(p, 1, 0.9, 1.4), torsoRx: 0.25, aRx: -1.0, aRz: 0.15, aLx: -0.9, aLz: -0.45, headRx: -0.2 }; },
  aim: () => ({ aRx: -1.52, aRz: 0.05, aLx: -1.45, aLz: -0.5, aLy: 0.2, torsoRx: 0.05, headRx: 0.05, lLx: 0.15, lRx: -0.15 }),
  drive: () => ({ hipsY: -0.08, lLx: -1.4, lRx: -1.4, kL: 1.25, kR: 1.25, foot: 0.8, aLx: -1.0, aLz: -0.15, aRx: -1.0, aRz: 0.15, torsoRx: -0.05 }),
  horn: (t) => ({ aLx: -2.75, aLz: 0.15, aRx: -0.9, aRz: 0.15, headRx: -0.15, hipsY: 0.02 * Math.sin(t * 30) }),
  plant: () => ({ hipsY: drop(-0.9, 1.55, 0.3), lLz: 0.3, lRz: -0.3, lLx: -0.9, lRx: -0.9, kL: 1.55, kR: 1.55, torsoRx: 0.6, aLx: -1.2, aRx: -0.9, headRx: -0.3 }),
  stunned: (t) => ({ hipsY: -0.385, lLx: -1.7, lRx: -1.64, kL: 0.9, kR: 0.78, lLz: 0.2, lRz: -0.2, foot: 0.75, torsoRx: -0.25, torsoRz: 0.12 * Math.sin(t * 4), headRz: 0.25 * Math.sin(t * 5), aLx: 0.5, aLz: 0.5, aRx: 0.5, aRz: -0.5 }),
  tagged: () => ({}),
};
class MarshalRig extends BaseRig {
  constructor({ variant = DEFAULT_MARSHAL } = {}) {
    super(MARSHAL_POSES);
    const v = variantOf(variant);
    this.variant = v.id;
    this.bindHuman(cached('marshalGeo-' + v.id, () => buildMarshal(v)), marshalMaterial(v));
    this.launcher = this.bones.itemR; this.club = this.launcher;
    this.airhorn = this.bones.itemL; this.airhorn.scale.setScalar(0.0001); this._hornOn = false;
    this.shadow.scale.setScalar(1.25);
  }
  setMounted() {}
  setHelmet() {}
  setBerserk() {}
  update(dt) {
    super.update(dt);
    const on = this.poseName === 'horn';
    if (on !== this._hornOn) { this._hornOn = on; this.airhorn.scale.setScalar(on ? 1 : 0.0001); }
    this.shadow.scale.multiplyScalar(1.25);
  }
}
/** opts.variant: 'isaac' | 'coltin' (see MARSHAL_VARIANTS). */
export function createMarshalRig(opts) { return new MarshalRig(opts); }

// ------------------------------------------------------------------ golf ball (dimpled)
function ballMaterial() {
  return cached('ballMat', () => {
    const W = 256, H = 128, cv = canvas(W, H), g = cv.getContext('2d');
    g.fillStyle = '#808080'; g.fillRect(0, 0, W, H);
    for (let r = 0; r < 12; r++) {
      const y = ((r + 0.5) / 12) * H, lat = (y / H - 0.5) * Math.PI, n = Math.max(4, Math.round(26 * Math.cos(lat)));
      for (let k = 0; k < n; k++) {
        const x = ((k + (r % 2) * 0.5) / n) * W, rx = (W / n) * 0.36, ry = (H / 12) * 0.36;
        const gr = g.createRadialGradient(x, y, 0, x, y, Math.max(rx, ry));
        gr.addColorStop(0, 'rgba(20,20,20,0.9)'); gr.addColorStop(0.7, 'rgba(60,60,60,0.5)'); gr.addColorStop(1, 'rgba(128,128,128,0)');
        g.fillStyle = gr; g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); g.fill();
        if (x < rx) { g.beginPath(); g.ellipse(x + W, y, rx, ry, 0, 0, Math.PI * 2); g.fill(); }
      }
    }
    if (_quality !== 'high') return new THREE.MeshLambertMaterial({ color: '#FFFFFF', emissive: '#555555' });
    const t = new THREE.CanvasTexture(cv); t.wrapS = THREE.RepeatWrapping; t.anisotropy = 4;
    return new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.28, metalness: 0, bumpMap: t, bumpScale: 1.4, emissive: '#3A3A36' });
  });
}
export function createBallMesh() {
  const m = new THREE.Mesh(cached('ballGeo', () => new THREE.SphereGeometry(0.07, Q(18), Q(12))), ballMaterial());
  m.castShadow = true;
  return m;
}

// ------------------------------------------------------------------ first-person launcher viewmodel
/** First-person launcher viewmodel. Add `vm.root` to the camera. */
export function createLauncherViewModel({ variant = DEFAULT_MARSHAL } = {}) {
  const v = variantOf(variant);
  const skin = grad(new THREE.Color(v.skin).multiplyScalar(0.8).getStyle(), v.skin, (x, y, z, nx, ny, nz) => 0.45 + 0.55 * sstep(-0.6, 0.6, nz));
  const polo = grad('#D5D5CF', '#FFFFFF', (x, y, z, nx, ny, nz) => 0.45 + 0.55 * sstep(-0.6, 0.6, nz));
  const P = launcherParts(), sk = { rough: 0.6 };
  const finger = (pts, r = 0.0118) => P.push(S(sweep(pts, [r, r * 1.05, r, r * 0.86], { sides: 8, steps: 8 }), skin, sk));
  // right hand on the pistol grip (palm on the camera-right side = −X), index along the trigger guard
  P.push(S(rbox(0.036, 0.082, 0.092, 0.016, 2), skin, { m: M(-0.036, 0.016, -0.028, 0.22, 0, 0), ...sk }));
  for (let i = 0; i < 3; i++) { const z = -0.022 - i * 0.025; finger([[-0.04, -0.012, z], [-0.026, -0.04, z], [0.006, -0.046, z - 0.002], [0.03, -0.028, z - 0.003], [0.032, -0.004, z - 0.002]]); }
  finger([[-0.04, -0.016, 0.006], [-0.03, -0.05, 0.01], [-0.02, -0.078, 0.012], [-0.012, -0.096, 0.012]], 0.0112);
  finger([[-0.038, 0.04, 0.0], [-0.012, 0.05, 0.016], [0.016, 0.036, 0.02], [0.03, 0.014, 0.016]], 0.0135);
  P.push(S(sweep([[-0.04, 0.03, -0.035], [-0.062, 0.15, -0.105], [-0.085, 0.3, -0.2], [-0.105, 0.44, -0.29]], [0.036, 0.04, 0.05, 0.058], { sides: 12, steps: 10 }), skin, sk));
  P.push(S(sweep([[-0.098, 0.39, -0.258], [-0.112, 0.5, -0.33], [-0.125, 0.6, -0.4]], [0.068, 0.076, 0.082], { sides: 12, steps: 5 }), polo, { rough: 0.85 }));
  P.push(S(sweep([[-0.0955, 0.372, -0.246], [-0.1, 0.402, -0.266]], [0.069, 0.071], { sides: 12, steps: 2 }), '#24345C', { rough: 0.8 }));
  // left hand cupping the fore-grip from below, thumb up the near side
  P.push(S(rbox(0.086, 0.1, 0.036, 0.016, 2), skin, { m: M(0.004, -0.44, -0.03, 0, 0, 0.1), ...sk }));
  for (let i = 0; i < 4; i++) { const y = -0.478 + i * 0.025; finger([[0.02, y, -0.036], [-0.03, y, -0.03], [-0.046, y, 0.0], [-0.042, y - 0.002, 0.03], [-0.03, y - 0.002, 0.046]]); }
  finger([[0.04, -0.41, -0.024], [0.05, -0.424, 0.006], [0.044, -0.44, 0.034], [0.036, -0.452, 0.05]], 0.0135);
  P.push(S(sweep([[0.02, -0.41, -0.046], [0.2, -0.2, -0.17], [0.42, 0.04, -0.31], [0.62, 0.27, -0.44]], [0.038, 0.046, 0.056, 0.064], { sides: 12, steps: 10 }), skin, sk));
  P.push(S(sweep([[0.58, 0.22, -0.41], [0.7, 0.36, -0.49], [0.82, 0.5, -0.57]], [0.074, 0.082, 0.09], { sides: 12, steps: 5 }), polo, { rough: 0.85 }));
  P.push(S(sweep([[0.565, 0.2, -0.4], [0.59, 0.232, -0.418]], [0.075, 0.077], { sides: 12, steps: 2 }), '#24345C', { rough: 0.8 }));
  // wrist watch on the left arm
  P.push(S(sweep([[0.075, -0.346, -0.084], [0.1, -0.316, -0.101]], [0.0445, 0.0455], { sides: 12, steps: 2 }), '#1E1E22', { rough: 0.5 }));
  P.push(S(cylg(0.021, 0.021, 0.012, 14), '#FFD24A', { m: orient([0.07, -0.345, -0.05], [-0.3, -0.3, 0.9]), rough: 0.3, metal: 0.7 }));
  const m = new THREE.Mesh(mergeS(P), sculptMat());
  // a loaded ball peeking from the muzzle + the hopper load, all dimpled
  const balls = [...HOPPER_BALLS, [0, -0.66, 0.092]].map(([x, y, z]) => { const b = new THREE.SphereGeometry(0.04, 20, 14); b.translate(x, y, z); return b; });
  const ballMesh = new THREE.Mesh(mergeGeometries(balls, false), ballMaterial());
  for (const b of balls) b.dispose();
  const holder = new THREE.Group(); holder.add(m, ballMesh);
  const pivot = new THREE.Group();
  holder.rotation.set(Math.PI / 2, Math.PI, 0); // barrel along camera −Z, hopper on top
  pivot.add(holder);
  const root = new THREE.Group();
  root.add(pivot);
  const base = new V3(0.25, -0.265, -0.6);
  pivot.scale.setScalar(0.78);
  pivot.position.copy(base);
  pivot.rotation.set(0, 0.05, 0);
  holder.traverse((o) => { o.frustumCulled = false; });
  let kick = 0, bobT = 0;
  return {
    root,
    recoil() { kick = 1; },
    update(dt, moving = false) {
      kick = Math.max(0, kick - dt * 4);
      bobT += dt * (moving ? 9 : 2);
      const b = moving ? 0.012 : 0.004;
      pivot.position.set(base.x + Math.sin(bobT * 0.5) * b, base.y + Math.abs(Math.sin(bobT)) * b, base.z + kick * 0.09);
      pivot.rotation.x = kick * 0.25;
    },
  };
}

// ------------------------------------------------------------------ golf cart (skinned: body + 4 spinning wheels = 1 draw)
const CART_BONES = [['body', -1, 0, 0, 0], ['wFL', 0, 0.62, 0.24, 0.78], ['wFR', 0, -0.62, 0.24, 0.78], ['wBL', 0, 0.62, 0.24, -0.72], ['wBR', 0, -0.62, 0.24, -0.72]];
function buildCart() {
  const c = COLORS, A = new Assembly(CART_BONES), add = (g) => A.add('body', g);
  const body = grad('#D9D4C6', c.cartBody, (x, y, z, nx, ny) => 0.35 + 0.65 * sstep(-0.6, 0.6, ny));
  const chrome = { rough: 0.25, metal: 0.75 }, gloss = { rough: 0.3, metal: 0.1 };
  const purple = grad('#3A1A66', '#5B2E97', (x, y, z, nx, ny) => 0.35 + 0.65 * sstep(-0.3, 0.9, ny));
  const seat = grad('#B9965C', c.seat, (x, y, z, nx, ny) => 0.35 + 0.65 * sstep(-0.4, 0.8, ny));
  // tub, rounded nose cowl, rear deck
  add(S(rbox(1.26, 0.3, 2.24, 0.12, 3), body, { m: M(0, 0.47, 0.0), ...gloss }));
  add(S(rbox(1.22, 0.5, 0.66, 0.22, 4), body, { m: M(0, 0.76, 0.8), ...gloss }));
  add(S(rbox(1.22, 0.4, 0.72, 0.14, 3), body, { m: M(0, 0.74, -0.76), ...gloss }));
  add(S(rbox(1.1, 0.04, 0.64, 0.015, 1), '#26262A', { m: M(0, 0.632, 0.28), rough: 0.95 }));
  add(S(rbox(1.14, 0.1, 0.1, 0.04, 2), '#2B2B30', { m: M(0, 0.98, 0.5, 0.5, 0, 0), rough: 0.7 }));
  // racing stripes + pinstripe
  for (const s of [1, -1]) {
    add(S(rbox(0.014, 0.085, 1.96, 0.006, 1), purple, { m: M(s * 0.632, 0.485, 0), rough: 0.4 }));
    add(S(rbox(0.016, 0.018, 1.96, 0.006, 1), c.gold, { m: M(s * 0.632, 0.548, 0), rough: 0.35, metal: 0.6 }));
  }
  add(S(rbox(0.52, 0.17, 0.02, 0.03, 2), c.gold, { m: M(0, 0.8, 1.122), rough: 0.34, metal: 0.65 }));
  add(S(rbox(0.47, 0.125, 0.02, 0.025, 2), purple, { m: M(0, 0.8, 1.128), rough: 0.4 }));
  // curved fenders over each wheel (outer shell + dark inner liner)
  for (const [x, , z] of CART_BONES.slice(1).map((b) => [b[2], b[3], b[4]])) {
    const s = Math.sign(x), fm = M(x - s * 0.02, 0.24, z, 0, 0, -Math.PI / 2);
    add(S(lathe([[0.3, -0.13], [0.33, -0.12], [0.34, 0], [0.33, 0.12], [0.3, 0.13]], 14, { a0: -Math.PI / 2 - 1.75, a1: -Math.PI / 2 + 1.75, smooth: 2 }), body, { m: fm, ...gloss }));
    add(S(lathe([[0.296, -0.13], [0.326, -0.12], [0.336, 0], [0.326, 0.12], [0.296, 0.13]], 14, { a0: -Math.PI / 2 - 1.75, a1: -Math.PI / 2 + 1.75, smooth: 2, flip: true }), '#3B3B40', { m: fm, rough: 0.9 }));
  }
  // bumpers, headlights, grille
  add(S(sweep([[-0.56, 0.4, 1.1], [-0.3, 0.4, 1.17], [0.3, 0.4, 1.17], [0.56, 0.4, 1.1]], 0.04, { sides: 8, steps: 12 }), '#D9DDE2', chrome));
  add(S(sweep([[-0.56, 0.42, -1.12], [0, 0.42, -1.17], [0.56, 0.42, -1.12]], 0.035, { sides: 8, steps: 10 }), '#D9DDE2', chrome));
  for (const s of [1, -1]) {
    add(S(lathe([[0, -0.02], [0.074, -0.02], [0.082, 0.0], [0.074, 0.02], [0.07, 0.024]], 16), '#D9DDE2', { m: M(s * 0.42, 0.72, 1.115, Math.PI / 2, 0, 0), ...chrome }));
    add(S(sph(1, 14, 8), '#FFF4B8', { m: M(s * 0.42, 0.72, 1.132, 0, 0, 0, 0.066, 0.066, 0.03), rough: 0.08 }));
    add(S(sph(1, 10, 6), '#E8432F', { m: M(s * 0.46, 0.74, -1.118, 0, 0, 0, 0.05, 0.04, 0.02), rough: 0.15 }));
  }
  for (let k = 0; k < 4; k++) add(S(rbox(0.3, 0.014, 0.012, 0.004, 1), '#3A3A40', { m: M(0, 0.6 + k * 0.03, 1.132), rough: 0.5, metal: 0.6 }));
  // cushioned bench seat with piping + chrome hip rails
  add(S(rbox(1.1, 0.17, 0.52, 0.075, 3), seat, { m: M(0, 0.74, -0.08), rough: 0.6 }));
  add(S(rbox(1.1, 0.46, 0.15, 0.07, 3), seat, { m: M(0, 1.06, -0.36, -0.14, 0, 0), rough: 0.6 }));
  add(S(rbox(0.02, 0.172, 0.522, 0.008, 1), '#8E6F3E', { m: M(0, 0.742, -0.08), rough: 0.7 }));
  add(S(rbox(0.02, 0.462, 0.152, 0.008, 1), '#8E6F3E', { m: M(0, 1.06, -0.36, -0.14, 0, 0), rough: 0.7 }));
  for (const s of [1, -1]) add(S(sweep([[s * 0.59, 0.68, 0.12], [s * 0.61, 0.9, 0.06], [s * 0.61, 0.94, -0.16], [s * 0.59, 0.72, -0.3]], 0.016, { sides: 6, steps: 12 }), '#D9DDE2', chrome));
  // steering column + wheel
  add(S(sweep([[0.3, 0.86, 0.66], [0.3, 1.05, 0.5]], 0.02, { sides: 8, steps: 2 }), '#2B2B30', { rough: 0.5 }));
  { const wm = orient([0.3, 1.06, 0.49], [0, 0.77, -0.64]);
    add(S(tor(0.155, 0.02, 8, 24), '#1C1C1F', { m: wm.clone().multiply(M(0, 0, 0, Math.PI / 2, 0, 0)), rough: 0.5 }));
    for (let k = 0; k < 3; k++) add(S(rbox(0.15, 0.014, 0.024, 0.006, 1), '#2B2B30', { m: wm.clone().multiply(M(0, 0, 0, 0, (k * Math.PI * 2) / 3 + 0.52, 0)).multiply(M(0.075, 0, 0)), rough: 0.5 }));
    add(S(sph(1, 12, 8), c.gold, { m: wm.clone().multiply(M(0, 0.006, 0, 0, 0, 0, 0.04, 0.018, 0.04)), rough: 0.34, metal: 0.65 })); }
  // canopy roof (purple, gold trim) on four posts; the front pair frames the windshield
  add(S(rbox(1.4, 0.12, 1.96, 0.06, 3), purple, { m: M(0, 2.045, 0.02), rough: 0.36, metal: 0.1, warp: (v) => { v.y += 0.06 * (1 - (v.x / 0.7) ** 2) * (1 - (v.z / 0.98) ** 2); } }));
  add(S(rbox(1.44, 0.05, 2.0, 0.022, 2), grad('#E2A51C', '#FFDC6A', (x, y, z, nx, ny) => 0.4 + 0.6 * ny), { m: M(0, 1.995, 0.02), rough: 0.34, metal: 0.65 }));
  add(S(rbox(1.3, 0.02, 1.86, 0.01, 1), '#EFE9DA', { m: M(0, 1.97, 0.02), rough: 0.9 }));
  for (const s of [1, -1]) {
    add(S(sweep([[s * 0.6, 0.98, 1.0], [s * 0.615, 1.5, 0.93], [s * 0.62, 1.98, 0.86]], 0.026, { sides: 8, steps: 8 }), '#2B2B30', { rough: 0.4, metal: 0.6 }));
    add(S(sweep([[s * 0.6, 0.9, -0.5], [s * 0.615, 1.5, -0.62], [s * 0.62, 1.98, -0.7]], 0.026, { sides: 8, steps: 8 }), '#2B2B30', { rough: 0.4, metal: 0.6 }));
  }
  add(S(sweep([[-0.6, 0.985, 1.0], [0, 0.985, 1.0], [0.6, 0.985, 1.0]], 0.022, { sides: 8, steps: 4 }), '#2B2B30', { rough: 0.4, metal: 0.6 }));
  // golf bag on the rear deck: purple, gold collar + stripes, pocket, strap, clubs
  { const bm = M(0.26, 0.9, -0.92, -0.2, 0, 0), b = (m2) => bm.clone().multiply(m2);
    add(S(lathe([[0, 0], [0.14, 0.0], [0.155, 0.03], [0.15, 0.62], [0.16, 0.7], [0.16, 0.74], [0.13, 0.74]], 18), purple, { m: bm, rough: 0.6 }));
    add(S(lathe([[0.13, 0.74], [0.13, 0.66], [0, 0.66]], 18), '#1D0C36', { m: bm, rough: 0.9 }));
    for (const y of [0.14, 0.6]) add(S(lathe([[0.151, y - 0.02], [0.158, y], [0.151, y + 0.02]], 18), c.gold, { m: bm, rough: 0.4, metal: 0.5 }));
    add(S(lathe([[0.158, 0.7], [0.167, 0.72], [0.158, 0.745]], 18), c.gold, { m: bm, rough: 0.4, metal: 0.5 }));
    add(S(rbox(0.16, 0.22, 0.07, 0.03, 2), grad('#3A1A66', '#5B2E97', (x, y, z, nx, ny) => 0.5 + 0.5 * ny), { m: b(M(0, 0.33, -0.15)), rough: 0.6 }));
    add(S(sweep([[0.15, 0.62, 0.02], [0.24, 0.42, 0.03], [0.16, 0.16, 0.02]], 0.016, { sides: 6, steps: 8, squash: 0.5 }), '#1D0C36', { m: bm, rough: 0.7 }));
    for (const [x, z, h, kind] of [[0.05, 0.05, 0.24, 0], [-0.06, 0.04, 0.2, 1], [0.0, -0.06, 0.28, 2], [-0.05, -0.04, 0.16, 1]]) {
      add(S(cylg(0.008, 0.008, h + 0.1, 6), '#D8DCE2', { m: b(M(x, 0.7 + h / 2, z)), rough: 0.25, metal: 1 }));
      if (kind === 0) add(S(sph(1, 12, 8), c.gold, { m: b(M(x, 0.78 + h, z + 0.02, 0, 0, 0, 0.04, 0.045, 0.06)), rough: 0.6 }));
      else if (kind === 2) add(S(sph(1, 12, 8), '#FFFFFF', { m: b(M(x, 0.78 + h, z + 0.02, 0, 0, 0, 0.042, 0.048, 0.064)), rough: 0.6 }));
      else add(S(rbox(0.022, 0.05, 0.075, 0.008, 1), '#D8DCE2', { m: b(M(x, 0.76 + h, z + 0.025, 0.3, 0, 0)), rough: 0.25, metal: 1 }));
    } }
  // wheels: rounded tyre, chrome hub with five spokes, gold cap
  for (const [n, , x] of CART_BONES.slice(1)) {
    const s = Math.sign(x), wm = M(0, 0, 0, 0, 0, -Math.PI / 2);
    A.add(n, S(lathe([[0.13, -0.085], [0.2, -0.09], [0.232, -0.07], [0.242, 0], [0.232, 0.07], [0.2, 0.09], [0.13, 0.085]], 22, { smooth: 2 }), grad('#111113', '#2C2C30', (px, py, pz) => sstep(0.17, 0.24, Math.hypot(py, pz))), { m: wm, rough: 0.9 }));
    A.add(n, S(lathe([[0.13, 0.085], [0.13, -0.085]], 16), '#0E0E10', { m: wm, rough: 0.9 }));
    for (const side of [1, -1]) {
      A.add(n, S(lathe(side > 0 ? [[0.135, 0.07], [0.12, 0.095], [0.05, 0.1], [0, 0.1]] : [[0, -0.1], [0.05, -0.1], [0.12, -0.095], [0.135, -0.07]], 16), '#C9CED4', { m: wm, ...chrome }));
    }
    for (let k = 0; k < 5; k++) A.add(n, S(rbox(0.012, 0.115, 0.026, 0.005, 1), '#EEF1F4', { m: M(s * 0.102, 0, 0, (k * Math.PI * 2) / 5, 0, 0).multiply(M(0, 0.07, 0)), ...chrome }));
    A.add(n, S(sph(1, 10, 6), c.gold, { m: M(s * 0.103, 0, 0, 0, 0, 0, 0.014, 0.034, 0.034), rough: 0.34, metal: 0.65 }));
  }
  const g = A.build(new THREE.Sphere(new V3(0, 1.0, 0), 1.9));
  // tinted windshield: its own translucent piece
  const ws = S(lathe([[2.2, 0.0], [2.2, 0.96]], 10, { a0: -0.262, a1: 0.262 }), '#BFE6F8', { m: M(0, 0.69, -1.2, -0.14, 0, 0), rough: 0.05 });
  return { body: g, windshield: ws };
}
function windshieldMaterial() {
  return cached('glassMat', () => (_quality === 'high'
    ? new THREE.MeshStandardMaterial({ color: '#A8DBF2', transparent: true, opacity: 0.34, roughness: 0.04, metalness: 0.3, side: THREE.DoubleSide, depthWrite: false })
    : new THREE.MeshLambertMaterial({ color: '#A8DBF2', transparent: true, opacity: 0.34, side: THREE.DoubleSide, depthWrite: false })));
}
export function createCartRig() {
  const g = cached('cartGeo', buildCart);
  const root = new THREE.Group();
  const sk = skinned(g.body, sculptMat(), root, new THREE.Sphere(new V3(0, 1.0, 0), 2.0));
  const glass = new THREE.Mesh(g.windshield, windshieldMaterial()); glass.renderOrder = 2; glass.userData.noAO = true; root.add(glass);
  const wheels = [sk.bones.wFL, sk.bones.wFR, sk.bones.wBL, sk.bones.wBR];
  const sh = blobShadow(1); sh.scale.set(1.5, 1, 2.4); root.add(sh);
  return {
    root,
    update(dt, speed = 0) { for (const w of wheels) w.rotation.x += (speed * dt) / 0.24; },
    dispose() {
      root.removeFromParent();
      sk.skeleton.dispose();
      if (sh.material) sh.material.dispose();
    },
  };
}

// ------------------------------------------------------------------ small props
export function createSpotterFlag() {
  const geo = cached('spotterGeo', () => {
    const c = COLORS, P = [];
    P.push(S(lathe([[0, 0], [0.2, 0.0], [0.21, 0.02], [0.16, 0.05], [0.05, 0.07], [0.03, 0.09], [0, 0.09]], 16), '#5E6368', { rough: 0.5, metal: 0.5 }));
    P.push(S(cylg(0.016, 0.02, 1.26, 8), '#F4F4F0', { m: M(0, 0.7, 0), rough: 0.4, metal: 0.3 }));
    P.push(S(sph(0.034, 10, 8), c.gold, { m: M(0, 1.35, 0), rough: 0.34, metal: 0.65 }));
    // pennant: gently waved cloth
    const cloth = new THREE.BoxGeometry(0.42, 0.26, 0.012, 10, 4, 1);
    P.push(S(cloth, grad('#E2600C', '#FF9A33', (x, y, z) => 0.5 + 0.5 * Math.sin(x * 22)), { m: M(0.225, 1.18, 0), warp: (v) => { const k = (v.x + 0.21) / 0.42; v.z += Math.sin(k * 7) * 0.02 * k; v.y *= 1 - 0.45 * k; }, rough: 0.7 }));
    P.push(S(cylg(0.052, 0.052, 0.022, 16), '#FFFFFF', { m: M(0.14, 1.18, 0, Math.PI / 2, 0, 0), rough: 0.6 }));
    P.push(S(cylg(0.026, 0.026, 0.028, 12), '#17184A', { m: M(0.14, 1.18, 0, Math.PI / 2, 0, 0), rough: 0.6 }));
    return mergeS(P);
  });
  const g = new THREE.Group();
  const m = mesh(geo); g.add(m);
  g.userData.flagMesh = m;
  return g;
}
export function createAirHornMesh() { return mesh(cached('airhornGeo', () => mergeS(airhornParts()))); }

let _lieGeo, _lieMat;
/** Soft gold ground ring for lying golf balls (show only to Medhaj players within ~10 m). Animate scale/opacity in game.js. */
export function createLieMarker() {
  if (!_lieGeo) {
    _lieGeo = new THREE.RingGeometry(0.16, 0.24, 32); _lieGeo.rotateX(-Math.PI / 2);
    _lieMat = new THREE.MeshBasicMaterial({ color: '#FFC62F', transparent: true, opacity: 0.55, depthWrite: false });
  }
  const m = new THREE.Mesh(_lieGeo, _lieMat.clone());
  m.position.y = 0.025; m.renderOrder = 1; m.userData.noAO = true;
  return m;
}
