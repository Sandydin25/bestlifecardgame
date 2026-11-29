// MEDHAJ — lush grass carpet + wildflowers. Built by Claude.
//
// Real geometry blades (no alpha cards → clean MSAA edges, no AO smears), drawn as two wrap-around
// instanced fields that follow the camera: a dense near field and a sparser, chunkier far field.
// Every tuft is fixed in world space (the tile just wraps), so nothing swims when the camera moves.
// Blade height comes from a "field" texture (rough = tall, first cut = short, fairway/green/sand/water = none,
// ball sites = trimmed so balls stay visible); blade colour is sampled from the painted ground texture so the
// carpet always blends into whatever is underneath it.
import * as THREE from 'three';
import C, { mulberry32, heightAt } from './courseData.js';
import { WIND, STAINS } from './wind.js';
import { SUN_DIR, LIGHT } from './sky.js';

// ------------------------------------------------------------------ field texture (height, grass, flowers)
const FIELD_STEP = 0.5;
function vnoise(x, z) {
  const h = (i, j) => { let n = (i * 374761393 + j * 668265263) | 0; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = h(i, j), b = h(i + 1, j), c = h(i, j + 1), d = h(i + 1, j + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const sstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Distance (m) from a point to the nearest mown / hard / wet feature edge (≤ 0 = on it). */
export function playEdgeDist(x, z) {
  let d = Infinity;
  for (const h of C.HOLES) {
    d = Math.min(d, C.distToPolyline(x, z, h.fairway) - C.FAIRWAY_WIDTH / 2);
    d = Math.min(d, Math.hypot(x - h.green.x, z - h.green.z) - h.green.r - 1.6);
  }
  for (const t of C.TEE_BOXES) {
    const dx = x - t.x, dz = z - t.z, al = Math.abs(dx * t.ux + dz * t.uz) - t.halfL, ac = Math.abs(-dx * t.uz + dz * t.ux) - t.halfW;
    d = Math.min(d, Math.max(al, ac));
  }
  for (const b of C.BUNKERS) d = Math.min(d, Math.hypot(x - b.x, z - b.z) - b.r - 0.9);
  for (const p of C.PONDS) { const e = Math.sqrt(((x - p.x) / p.rx) ** 2 + ((z - p.z) / p.rz) ** 2); d = Math.min(d, (e - 1) * Math.min(p.rx, p.rz) - 0.5); }
  d = Math.min(d, C.distToPolyline(x, z, C.CREEK.pts) - C.CREEK.w / 2 - 0.5);
  for (const p of C.PATHS) d = Math.min(d, C.distToPolyline(x, z, p) - 1.35);
  const bx = Math.max(C.PATIO.minX - x, 0, x - C.PATIO.maxX), bz = Math.max(C.PATIO.minZ - z, 0, z - C.PATIO.maxZ);
  d = Math.min(d, Math.hypot(bx, bz) - 0.2);
  const gx = Math.max(Math.abs(x - C.BRIDGE.x) - C.BRIDGE.halfW - 0.3, 0), gz = Math.max(Math.abs(z - C.BRIDGE.z) - C.BRIDGE.halfL - 1.2, 0);
  d = Math.min(d, Math.hypot(gx, gz) - 0.2);
  return d;
}

let _fieldCache = null;
/** CPU-side field: Float32 arrays on a 0.5 m grid covering the painted world. Cached (pure function of the course). */
export function grassField() {
  if (_fieldCache) return _fieldCache;
  const T = C.TERRAIN, W = Math.round((T.maxX - T.minX) / FIELD_STEP), H = Math.round((T.maxZ - T.minZ) / FIELD_STEP);
  const height = new Float32Array(W * H), grass = new Float32Array(W * H), flowers = new Float32Array(W * H), light = new Float32Array(W * H);
  // spatial hash of things that grow taller grass around them
  const CELL = 8, grid = new Map();
  const put = (x, z, r, amt) => { const k = Math.floor(x / CELL) * 4096 + Math.floor(z / CELL); let a = grid.get(k); if (!a) grid.set(k, (a = [])); a.push(x, z, r, amt); };
  for (const t of C.TREES) put(t.x, t.z, (t.kind === 'pine' ? 2.6 : 3.4) * t.s, t.inside ? 0.55 : 0.4);
  for (const b of C.BUSHES) put(b.x, b.z, 2.2 * b.s, 0.4);
  for (const h of C.HEDGES) { const L = Math.hypot(h.bx - h.ax, h.bz - h.az), n = Math.max(2, Math.ceil(L / 1.5)); for (let i = 0; i <= n; i++) put(h.ax + (h.bx - h.ax) * (i / n), h.az + (h.bz - h.az) * (i / n), 2.2, 0.35); }
  const tallAt = (x, z) => {
    let best = 0; const ci = Math.floor(x / CELL), cj = Math.floor(z / CELL);
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
      const a = grid.get(i * 4096 + j); if (!a) continue;
      for (let k = 0; k < a.length; k += 4) { const d = Math.hypot(x - a[k], z - a[k + 1]); const v = a[k + 3] * (1 - sstep(0.5, a[k + 2], d)); if (v > best) best = v; }
    }
    return best;
  };
  const B = C.BOUNDS;
  for (let j = 0; j < H; j++) {
    const z = T.minZ + (j + 0.5) * FIELD_STEP;
    for (let i = 0; i < W; i++) {
      const x = T.minX + (i + 0.5) * FIELD_STEP, k = j * W + i;
      height[k] = heightAt(x, z);
      const inside = x > B.minX && x < B.maxX && z > B.minZ && z < B.maxZ;
      let g = 0;
      const s = inside ? C.surfaceAt(x, z) : 'rough';
      if (s === 'rough') {
        const d = inside ? playEdgeDist(x, z) : 99;
        if (d > 0) {
          // patchy meadow: mostly lush, with shorter and taller drifts
          const n = vnoise(x / 11 + 3.7, z / 11 - 8.1), n2 = vnoise(x / 3.7 - 5.2, z / 3.7 + 1.9);
          g = 0.74 + 0.36 * n + 0.14 * (n2 - 0.5);
          g += tallAt(x, z);
          g *= 0.3 + 0.7 * sstep(0.0, 3.2, d);                 // first cut: shorter toward mown edges
          if (!inside) g *= 1.12;                               // wilder beyond the fence
          for (const st of C.BALL_SITES) { const ds = Math.hypot(x - st.x, z - st.z); if (ds < 5.6) g *= 0.24 + 0.76 * sstep(2.7, 5.6, ds); }
          for (const c of C.CARTS) { const ds = Math.hypot(x - c.x, z - c.z); if (ds < 3.2) g *= 0.3 + 0.7 * sstep(1.4, 3.2, ds); }
          const edge = Math.min(Math.abs(x - B.minX), Math.abs(x - B.maxX), Math.abs(z - B.minZ), Math.abs(z - B.maxZ));
          if (edge < 0.8) g *= 0.55;                            // trampled strip under the fence rails
        }
      }
      grass[k] = Math.max(0, Math.min(1.7, g));
      // flower drifts: big soft patches, plus a ring of colour round the clubhouse and along tee boxes
      let f = 0;
      if (g > 0.5) {
        const fn = vnoise(x / 17 - 9.4, z / 17 + 2.2);
        f = sstep(0.56, 0.78, fn) * 0.9;
        const dc = Math.hypot(x / 1.15, z);
        if (dc < 30) f = Math.max(f, 0.75 * (1 - sstep(19, 30, dc)));
        if (!inside) f *= 0.5;
        f = Math.max(f, 0.06);
      }
      flowers[k] = f;
    }
  }
  // slope shading: blades use an "up" normal, so bake how much more/less light the hillside under them gets
  const S = LIGHT.sun * 0.95, Hm = LIGHT.hemi * 0.9, flat = S * SUN_DIR.y + Hm;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const i0 = Math.max(0, i - 2), i1 = Math.min(W - 1, i + 2), j0 = Math.max(0, j - 2), j1 = Math.min(H - 1, j + 2);
    const hx = (height[j * W + i1] - height[j * W + i0]) / ((i1 - i0) * FIELD_STEP), hz = (height[j1 * W + i] - height[j0 * W + i]) / ((j1 - j0) * FIELD_STEP);
    const l = Math.hypot(hx, 1, hz), nx = -hx / l, ny = 1 / l, nz = -hz / l;
    const lit = S * Math.max(0, nx * SUN_DIR.x + ny * SUN_DIR.y + nz * SUN_DIR.z) + Hm * (0.72 + 0.28 * ny);
    light[j * W + i] = Math.max(0.6, Math.min(1.3, lit / flat));
  }
  _fieldCache = { W, H, step: FIELD_STEP, minX: T.minX, minZ: T.minZ, sizeX: T.maxX - T.minX, sizeZ: T.maxZ - T.minZ, height, grass, flowers, light };
  return _fieldCache;
}
/** Grass height factor at a world point (0 = mown/none … ~1.6 = tall). Handy for placing props/fx. */
export function grassAt(x, z) {
  const f = grassField();
  const i = Math.floor((x - f.minX) / f.step), j = Math.floor((z - f.minZ) / f.step);
  if (i < 0 || j < 0 || i >= f.W || j >= f.H) return 0;
  return f.grass[j * f.W + i];
}
function fieldTexture() {
  const f = grassField(), n = f.W * f.H, data = new Uint16Array(n * 4), hf = THREE.DataUtils.toHalfFloat;
  for (let k = 0; k < n; k++) { data[k * 4] = hf(f.height[k]); data[k * 4 + 1] = hf(f.grass[k]); data[k * 4 + 2] = hf(f.flowers[k]); data[k * 4 + 3] = hf(f.light[k]); }
  const tex = new THREE.DataTexture(data, f.W, f.H, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

// ------------------------------------------------------------------ geometry
/** A tuft of pointed blades fanning out from one root. Unit height (scaled in the shader). */
function tuftGeometry({ blades = 7, seed = 1, spread = 0.17, width = 0.13 } = {}) {
  const rng = mulberry32(seed), pos = [], nor = [], aH = [], idx = [];
  for (let b = 0; b < blades; b++) {
    const th = (b / blades) * Math.PI * 2 + rng() * 0.9, rho = spread * Math.sqrt(0.08 + rng() * 0.92) * (b === 0 ? 0.2 : 1);
    const lx = Math.cos(th), lz = Math.sin(th), wx = -lz, wz = lx;      // lean dir, width dir
    const h = 0.62 + rng() * 0.38, w = width * (0.8 + rng() * 0.45), lean = (0.16 + rng() * 0.3) * h * (b === 0 ? 0.3 : 1);
    const bx = lx * rho, bz = lz * rho, o = pos.length / 3;
    const ring = (y, k, wk) => {
      const cx = bx + lx * lean * k, cz = bz + lz * lean * k;
      pos.push(cx - wx * w * wk, y, cz - wz * w * wk, cx + wx * w * wk, y, cz + wz * w * wk);
      nor.push(lx, 0, lz, lx, 0, lz); aH.push(y / h, y / h);
    };
    ring(0, 0, 0.5); ring(h * 0.48, 0.3, 0.4);
    pos.push(bx + lx * lean, h, bz + lz * lean); nor.push(lx, 0, lz); aH.push(1);
    idx.push(o, o + 1, o + 3, o, o + 3, o + 2, o + 2, o + 3, o + 4);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('aH', new THREE.Float32BufferAttribute(aH, 1));
  g.setIndex(idx);
  return g;
}
/** A little daisy: thin stem, six-petal head, raised centre. aH: 0..1 up the stem, 2 = petal, 3 = centre. */
function flowerGeometry() {
  const pos = [], nor = [], aH = [], idx = [];
  const stem = 0.012;
  pos.push(-stem, 0, -stem, stem, 0, stem, 0, 1, 0);
  for (let i = 0; i < 3; i++) nor.push(0, 1, 0);
  aH.push(0, 0, 1);
  idx.push(0, 1, 2);
  const o = pos.length / 3, R = 0.2, n = 5;
  pos.push(0, 1.0, 0); nor.push(0, 1, 0); aH.push(2);
  for (let i = 0; i < n * 2; i++) { const a = (i / (n * 2)) * Math.PI * 2, r = i % 2 ? R : R * 0.52; pos.push(Math.cos(a) * r, 1.0 + (i % 2 ? 0.035 : -0.01), Math.sin(a) * r); nor.push(0, 1, 0); aH.push(2); }
  for (let i = 0; i < n * 2; i++) idx.push(o, o + 1 + ((i + 1) % (n * 2)), o + 1 + i);
  const o2 = pos.length / 3, r2 = R * 0.34;
  pos.push(0, 1.07, 0); nor.push(0, 1, 0); aH.push(3);
  for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2; pos.push(Math.cos(a) * r2, 1.025, Math.sin(a) * r2); nor.push(0, 1, 0); aH.push(3); }
  for (let i = 0; i < 4; i++) idx.push(o2, o2 + 1 + ((i + 1) % 4), o2 + 1 + i);
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('aH', new THREE.Float32BufferAttribute(aH, 1));
  g.setIndex(idx);
  return g;
}
function scatterInstances(g, count, tile, seed, { colors = null } = {}) {
  const rng = mulberry32(seed), n = Math.ceil(Math.sqrt(count)), total = n * n, cell = tile / n;
  const off = new Float32Array(total * 4);
  for (let i = 0; i < total; i++) {
    off[i * 4] = ((i % n) + rng()) * cell; off[i * 4 + 1] = (Math.floor(i / n) + rng()) * cell;
    off[i * 4 + 2] = rng(); off[i * 4 + 3] = rng();
  }
  g.setAttribute('aOff', new THREE.InstancedBufferAttribute(off, 4));
  if (colors) {
    const col = new Float32Array(total * 3), c = new THREE.Color();
    for (let i = 0; i < total; i++) { c.set(colors[Math.floor(rng() * colors.length)]); col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
    g.setAttribute('aCol', new THREE.InstancedBufferAttribute(col, 3));
  }
  g.instanceCount = total;
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  return total;
}

// ------------------------------------------------------------------ material
const VERT_PARS = /* glsl */`
  attribute vec4 aOff; attribute float aH;
  #ifdef GRASS_FLOWER
    attribute vec3 aCol;
  #endif
  uniform sampler2D uField; uniform sampler2D uGround;
  uniform vec4 uWorld;      // minX, minZ, 1/sizeX, 1/sizeZ
  uniform vec4 uPatch;      // tile size, fade radius, blade height (m), tuft scale
  uniform vec3 uCenter;     // patch centre (x, _, z)
  uniform vec3 uTip;        // tip brightness tint
  uniform float uTime, uWindStrength;
  uniform vec4 uStains[4];   // x, z, radius, strength
  uniform vec3 uStainCol;
  varying vec3 vGrassCol;
`;
const VERT_MAIN = /* glsl */`
  vec2 gCell = floor((uCenter.xz - aOff.xy) / uPatch.x + 0.5);
  vec2 gRoot = aOff.xy + gCell * uPatch.x;
  vec2 gUv = (gRoot - uWorld.xy) * uWorld.zw;
  vec4 gFld = texture2D(uField, gUv);
  float gFade = 1.0 - smoothstep(uPatch.y * 0.66, uPatch.y, distance(gRoot, uCenter.xz));
  float gR1 = aOff.z, gR2 = aOff.w, gR3 = fract(aOff.z * 37.17 + aOff.w * 11.3);
  float gAng = gR1 * 6.2832, gCa = cos(gAng), gSa = sin(gAng);
  mat2 gRot = mat2(gCa, gSa, -gSa, gCa);
  vec3 gP = position; gP.xz = gRot * gP.xz;
  vec3 gN = normal; gN.xz = gRot * gN.xz;
  vec3 gGround = textureLod(uGround, vec2(gUv.x, 1.0 - gUv.y), 2.0).rgb;
  #ifdef GRASS_FLOWER
    float gOn = step(gR3, gFld.b) * step(0.4, gFld.g) * gFade;
    float gHt = (uPatch.z * clamp(gFld.g, 0.5, 1.5) * (0.85 + 0.4 * gR2) + 0.04) * gOn;
    float gY = min(aH, 1.0);
    float gHead = step(1.5, aH);
    gP.xz *= mix(1.0, uPatch.w * (0.7 + 0.6 * gR2), gHead) * gOn;
    gP.y = gY * gHt + (gP.y - gY) * uPatch.w * gOn;
    float gPh = uTime * 1.9 + gRoot.x * 0.37 + gRoot.y * 0.31;
    vec2 gBend = vec2(sin(gPh) + 0.4, cos(gPh * 0.8)) * 0.045 * gY * gY * uWindStrength * gOn;
    gP.xz += gBend;
    vec3 gStem = gGround * vec3(0.7, 0.85, 0.6);
    vGrassCol = (aH > 2.5 ? vec3(1.0, 0.78, 0.12) : (aH > 1.5 ? aCol * (0.92 + 0.16 * gR1) : gStem)) * gFld.a;
    vec3 objectNormal = vec3(0.0, 1.0, 0.0);
  #else
    float gG = gFld.g * gFade;
    float gHt = uPatch.z * gG * (0.72 + 0.56 * gR2);
    gP.xz *= uPatch.w * mix(0.55, 1.0, clamp(gFld.g, 0.0, 1.0)) * step(0.02, gG);
    gP.y *= gHt;
    // wind: a rolling wave + per-tuft flutter, strongest at the tips
    float gPh = uTime * 1.7 + gRoot.x * 0.33 + gRoot.y * 0.27;
    float gGust = 0.55 + 0.45 * sin(uTime * 0.43 + gRoot.x * 0.045 - gRoot.y * 0.03);
    vec2 gBend = (vec2(0.8, 0.45) * (sin(gPh) * 0.6 + 0.45) * gGust
               + vec2(sin(gPh * 2.3 + gR1 * 40.0), cos(gPh * 1.9 + gR2 * 40.0)) * 0.16)
               * aH * aH * 0.34 * gHt * uWindStrength;
    gP.xz += gBend; gP.y -= dot(gBend, gBend) * 0.9;
    // colour: rooted in the painted ground, brightening and warming toward the tips
    vec3 gBase = gGround * vec3(0.5, 0.6, 0.62);
    vec3 gTipC = gGround * uTip * (0.9 + 0.26 * gR3);
    gTipC = mix(gTipC, gGround * vec3(1.6, 1.42, 0.95), step(0.9, gR3) * 0.55);   // a few sun-bleached tufts
    gTipC = mix(gTipC, gGround * vec3(0.95, 1.12, 0.95), step(gR3, 0.14) * 0.6);   // and some deeper green ones
    vGrassCol = mix(gBase, gTipC, pow(aH, 0.75)) * gFld.a;
    // temporary cartoon splats (see wind.js STAINS): a star-burst of tinted blades
    for (int si = 0; si < 4; si++) {
      vec4 sn = uStains[si];
      if (sn.w > 0.002) {
        vec2 sd = gRoot - sn.xy;
        float sr = length(sd);
        if (sr < sn.z * 1.1) {
          float edge = sn.z * (0.74 + 0.26 * cos(atan(sd.y, sd.x) * 7.0 + sn.x * 3.1 + sn.y * 1.7));
          float sk = (1.0 - smoothstep(edge * 0.8, edge, sr)) * sn.w;
          vGrassCol = mix(vGrassCol, uStainCol * (0.55 + 0.6 * aH) * gFld.a, sk * 0.86);
        }
      }
    }
    vec3 objectNormal = normalize(vec3(gN.x * 0.28 + gBend.x * 2.0, 1.0, gN.z * 0.28 + gBend.y * 2.0));
  #endif
  vec3 gPos = vec3(gRoot.x + gP.x, gFld.r + gP.y, gRoot.y + gP.z);
`;
function grassMaterial(uniforms, flower) {
  const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  if (flower) mat.defines = { GRASS_FLOWER: 1 };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + VERT_PARS)
      .replace('#include <beginnormal_vertex>', VERT_MAIN)
      .replace('#include <begin_vertex>', 'vec3 transformed = gPos;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGrassCol;')
      .replace('#include <color_fragment>', 'diffuseColor.rgb *= vGrassCol;')
      .replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0;\nvec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;');
  };
  mat.customProgramCacheKey = () => (flower ? 'medhaj-flower' : 'medhaj-grass');
  return mat;
}

// ------------------------------------------------------------------ public
const FLOWER_COLS = ['#FFFFFF', '#FFFFFF', '#FFE45C', '#FFD23A', '#FF9EC6', '#F6B6FF', '#C9A8FF', '#FF7F6E'];
/**
 * createGrass({ high, groundTexture }) → { group, update(t), dispose() }
 * Add `group` to the scene. The fields find the active camera themselves (onBeforeRender).
 */
export function createGrass({ high = true, groundTexture } = {}) {
  const f = grassField(), field = fieldTexture();
  const shared = {
    uField: { value: field }, uGround: { value: groundTexture },
    uWorld: { value: new THREE.Vector4(f.minX, f.minZ, 1 / f.sizeX, 1 / f.sizeZ) },
    uTime: WIND.uTime, uWindStrength: WIND.uStrength, uStains: STAINS.uStains, uStainCol: STAINS.uStainCol,
  };
  const group = new THREE.Group(); group.name = 'grass';
  const layers = [];
  const _p = new THREE.Vector3(), _d = new THREE.Vector3();
  const addLayer = ({ geo, count, tile, radius, bladeH, scale, seed, flower = false, tip = [1.42, 1.36, 1.02] }) => {
    scatterInstances(geo, count, tile, seed, flower ? { colors: FLOWER_COLS } : {});
    const uniforms = {
      ...shared,
      uPatch: { value: new THREE.Vector4(tile, Math.min(radius, tile * 0.5), bladeH, scale) },
      uCenter: { value: new THREE.Vector3() }, uTip: { value: new THREE.Vector3(...tip) },
    };
    const mesh = new THREE.Mesh(geo, grassMaterial(uniforms, flower));
    mesh.frustumCulled = false; mesh.castShadow = false; mesh.receiveShadow = high;
    mesh.userData.noAO = true; mesh.name = flower ? 'flowers' : 'grassField';
    const R = uniforms.uPatch.value.y;
    mesh.onBeforeRender = (r, sc, cam) => {
      // centre the patch on the ground the camera is looking at
      _p.setFromMatrixPosition(cam.matrixWorld); cam.getWorldDirection(_d);
      const hz = Math.hypot(_d.x, _d.z) || 1e-4, camH = Math.max(0, _p.y - heightAt(_p.x, _p.z));
      const hit = _d.y < -0.02 ? (camH / -_d.y) * hz : 1e4;
      const ahead = Math.min(hit, R * 0.6 + Math.max(0, camH - 3) * 1.5);
      uniforms.uCenter.value.set(_p.x + (_d.x / hz) * ahead, 0, _p.z + (_d.z / hz) * ahead);
      uniforms.uPatch.value.z = camH > 110 ? 0 : bladeH;
    };
    group.add(mesh); layers.push(mesh);
    return mesh;
  };
  if (high) {
    addLayer({ geo: tuftGeometry({ blades: 7, seed: 11, width: 0.1, spread: 0.16 }), count: 30000, tile: 44, radius: 22, bladeH: 0.44, scale: 1.0, seed: 101 });
    addLayer({ geo: tuftGeometry({ blades: 4, seed: 12, spread: 0.2, width: 0.15 }), count: 36000, tile: 160, radius: 80, bladeH: 0.5, scale: 1.85, seed: 202 });
    addLayer({ geo: flowerGeometry(), count: 6400, tile: 80, radius: 40, bladeH: 0.46, scale: 0.34, seed: 303, flower: true });
  } else {
    addLayer({ geo: tuftGeometry({ blades: 5, seed: 11, width: 0.15 }), count: 9000, tile: 36, radius: 18, bladeH: 0.44, scale: 1.15, seed: 101 });
    addLayer({ geo: tuftGeometry({ blades: 3, seed: 12, spread: 0.2, width: 0.19 }), count: 13000, tile: 120, radius: 60, bladeH: 0.5, scale: 2.0, seed: 202 });
    addLayer({ geo: flowerGeometry(), count: 2500, tile: 70, radius: 35, bladeH: 0.46, scale: 0.36, seed: 303, flower: true });
  }
  return {
    group, layers, field,
    dispose() {
      for (const m of layers) { m.geometry.dispose(); m.material.dispose(); }
      field.dispose(); group.removeFromParent();
    },
  };
}
