// MEDHAJ — pooled particle effects, floating text, ground rings, dizzy stars. Built by Claude.
// Two InstancedMeshes cover everything (2 draw calls): soft round "puffs" (clouds, dust, droplets, trails)
// and thin tumbling "bits" (confetti, leaves, sparks). Usage: const fx = new Fx(scene); fx.update(dt, camera) every frame.
import * as THREE from 'three';
import { heightAt, inWater } from './courseData.js';
import { STAINS } from './wind.js';

const MAX = 700, MAX_BITS = 320;
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _e = new THREE.Euler(), _col = new THREE.Color();
let _starGeo, _starMat;
const R = Math.random, TAU = Math.PI * 2;
const BLOOD = ['#FF2D55', '#FF4F7B', '#EC1B45', '#FF7A9C', '#FF3B6B'];   // cherry / pink-red: candy, not gore
const MAX_SPLATS = 4, SPLAT_LIFE = 6;
let _splatTex, _splatGeo;
/** Comic "SPLAT" star-burst, drawn once: chunky outline, flat cherry fill, glossy highlight, satellite drops, a sparkle. */
function splatTexture() {
  if (_splatTex) return _splatTex;
  const S = 256, cv = document.createElement('canvas'); cv.width = cv.height = S;
  const g = cv.getContext('2d'), c = S / 2;
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const lobes = 11, pts = [];
  for (let i = 0; i < lobes * 2; i++) { const a = (i / (lobes * 2)) * TAU, r = i % 2 ? 44 + rnd() * 10 : 76 + rnd() * 26; pts.push([c + Math.cos(a) * r, c + Math.sin(a) * r]); }
  const burst = (k) => {   // rounded star through the points (quadratic curves between edge midpoints)
    g.beginPath();
    for (let i = 0; i <= pts.length; i++) {
      const p = pts[i % pts.length], q = pts[(i + 1) % pts.length];
      const px = c + (p[0] - c) * k, py = c + (p[1] - c) * k, mx = c + ((p[0] + q[0]) / 2 - c) * k, my = c + ((p[1] + q[1]) / 2 - c) * k;
      if (i === 0) g.moveTo(mx, my); else g.quadraticCurveTo(px, py, mx, my);
    }
    g.closePath();
  };
  g.lineJoin = 'round';
  burst(1); g.fillStyle = '#C5123A'; g.fill(); g.lineWidth = 9; g.strokeStyle = '#C5123A'; g.stroke();
  burst(0.93); g.fillStyle = '#FF2D55'; g.fill();
  burst(0.6); g.fillStyle = '#FF5C80'; g.fill();
  // satellite drops
  for (let i = 0; i < 8; i++) {
    const a = rnd() * TAU, r = 100 + rnd() * 16, s = 5 + rnd() * 6, x = c + Math.cos(a) * r, y = c + Math.sin(a) * r;
    g.fillStyle = '#C5123A'; g.beginPath(); g.arc(x, y, s + 2.5, 0, TAU); g.fill();
    g.fillStyle = '#FF2D55'; g.beginPath(); g.arc(x, y, s, 0, TAU); g.fill();
  }
  // cartoon gloss + a little four-point sparkle
  g.fillStyle = 'rgba(255,255,255,0.85)';
  g.beginPath(); g.ellipse(c - 22, c - 24, 15, 8, -0.6, 0, TAU); g.fill();
  g.beginPath(); g.arc(c - 2, c - 36, 4.5, 0, TAU); g.fill();
  g.save(); g.translate(c + 30, c + 18);
  g.beginPath(); for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU, r = i % 2 ? 3.5 : 14; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); } g.closePath(); g.fill();
  g.restore();
  _splatTex = new THREE.CanvasTexture(cv); _splatTex.colorSpace = THREE.SRGBColorSpace; _splatTex.anisotropy = 4;
  return _splatTex;
}

function pool(scene, geo, mat, max) {
  const mesh = new THREE.InstancedMesh(geo, mat, max);
  mesh.frustumCulled = false; mesh.castShadow = false; mesh.userData.noAO = true;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  for (let i = 0; i < max; i++) { mesh.setMatrixAt(i, _m.makeScale(0, 0, 0)); mesh.setColorAt(i, _col.set('#ffffff')); }
  scene.add(mesh);
  return { mesh, max, next: 0, p: Array.from({ length: max }, () => ({ life: 0 })) };
}

export class Fx {
  constructor(scene) {
    this.scene = scene;
    // puffs: smooth little clouds, bright on top and softly shaded underneath (never read as rocks)
    this.puffs = pool(scene, new THREE.IcosahedronGeometry(1, 2), new THREE.MeshLambertMaterial({ emissive: '#5A5A5A', emissiveIntensity: 0.55 }), MAX);
    this.bits = pool(scene, new THREE.BoxGeometry(1, 0.08, 0.62), new THREE.MeshLambertMaterial({ emissive: '#3A3A3A', emissiveIntensity: 0.5 }), MAX_BITS);
    this.mesh = this.puffs.mesh;      // kept for compatibility
    this.texts = []; this.rings = []; this.starSets = [];
    this.splats = [];     // pooled ground decals (created on first use, at most MAX_SPLATS)
    this._splatN = 0;
  }
  _spawn(x, y, z, o) {
    const pl = o.flat ? this.bits : this.puffs;
    let i = pl.next;
    for (let k = 0; k < pl.max; k++) { const j = (pl.next + k) % pl.max; if (pl.p[j].life <= 0) { i = j; break; } }
    pl.next = (i + 1) % pl.max;
    const p = pl.p[i];
    Object.assign(p, { x, y, z, vx: o.vx || 0, vy: o.vy || 0, vz: o.vz || 0, life: o.life, max: o.life, size: o.size, grow: o.grow || 0, g: o.g || 0, drag: o.drag || 0,
      spin: o.spin || 0, rot: R() * 6, shrinkLate: o.shrinkLate ?? 0.6, pop: o.pop ?? 0.12, squash: o.squash ?? 1, bounce: o.bounce ?? 0.3, sway: o.sway || 0, seed: R() * 10,
      hops: o.hops ?? -1 });   // hops: bounces allowed before it settles and shrinks away (−1 = keep bouncing)
    pl.mesh.setColorAt(i, _col.set(o.color));
    pl.mesh.instanceColor.needsUpdate = true;
    return p;
  }
  burst(x, y, z, n, f) { for (let i = 0; i < n; i++) this._spawn(x, y, z, f(i)); }

  /** A soft cloud pop (clone vanishing, horse appearing, landing puffs). */
  poof(x, y, z, color = '#FFFFFF') {
    this.burst(x, y + 0.5, z, 12, (i) => { const a = (i / 12) * TAU + R() * 0.5, s = 1.2 + R() * 1.4; return { color, vx: Math.cos(a) * s, vy: 0.3 + R() * 1.3, vz: Math.sin(a) * s, life: 0.5 + R() * 0.3, size: 0.2 + R() * 0.14, grow: 0.3, drag: 3.2, squash: 0.85 }; });
    this.burst(x, y + 0.6, z, 5, () => ({ color, vx: (R() - 0.5) * 0.6, vy: 0.6 + R() * 0.8, vz: (R() - 0.5) * 0.6, life: 0.55 + R() * 0.25, size: 0.3 + R() * 0.12, grow: 0.25, drag: 2.5 }));
  }
  /** Low tan dust (hooves, cart wheels, ball landing in the rough). */
  dust(x, y, z, color = '#D9C59A', n = 5) {
    this.burst(x, y + 0.08, z, n, () => { const a = R() * TAU, s = 0.4 + R() * 1.0; return { color, vx: Math.cos(a) * s, vy: 0.25 + R() * 0.6, vz: Math.sin(a) * s, life: 0.45 + R() * 0.3, size: 0.1 + R() * 0.1, grow: 0.45, drag: 3, squash: 0.7 }; });
  }
  /** The fart: a billowing green-gold cloud that rolls outward and lingers, plus a few stink wisps rising. */
  fart(x, y, z) {
    const cols = ['#B7D45A', '#A3C948', '#C9DC78', '#93B63C', '#D8E08A'];
    this.burst(x, y + 0.4, z, 16, (i) => { const a = (i / 16) * TAU + R() * 0.4, s = 1.6 + R() * 1.8; return { color: cols[i % cols.length], vx: Math.cos(a) * s, vy: 0.1 + R() * 0.9, vz: Math.sin(a) * s, life: 1.2 + R() * 0.7, size: 0.26 + R() * 0.16, grow: 0.42, drag: 2.4, shrinkLate: 0.45, squash: 0.82 }; });
    this.burst(x, y + 0.55, z, 7, (i) => ({ color: cols[(i + 2) % cols.length], vx: (R() - 0.5) * 0.9, vy: 0.5 + R() * 0.9, vz: (R() - 0.5) * 0.9, life: 1.5 + R() * 0.6, size: 0.36 + R() * 0.16, grow: 0.3, drag: 2, shrinkLate: 0.5 }));
    this.burst(x, y + 0.9, z, 6, () => ({ color: '#E3EBA2', vx: (R() - 0.5) * 0.5, vy: 1.1 + R() * 0.9, vz: (R() - 0.5) * 0.5, life: 1.4 + R() * 0.6, size: 0.07 + R() * 0.05, grow: 0.2, drag: 0.8, sway: 1.2, shrinkLate: 0.3 }));
    this.ring(x, z, 2.6, '#D8E08A', 0.5, y);
  }
  /** Call along a fart-jump's flight for a putt-putt exhaust trail. */
  fartTrail(x, y, z) {
    this._spawn(x + (R() - 0.5) * 0.15, y + 0.35, z + (R() - 0.5) * 0.15, { color: R() < 0.5 ? '#B7D45A' : '#D0DE80', vy: -0.3, life: 0.6 + R() * 0.3, size: 0.13 + R() * 0.08, grow: 0.5, drag: 1.5, shrinkLate: 0.35 });
  }
  /** Clone bonked: paper confetti + streamers and a white pop. */
  confetti(x, y, z) {
    const cols = ['#4F2683', '#FFC62F', '#FFFFFF', '#FF6FA6', '#6FC3FF', '#7DD957'];
    this.burst(x, y + 0.9, z, 54, (i) => { const a = R() * TAU, s = 1 + R() * 3.6; return { color: cols[i % cols.length], vx: Math.cos(a) * s, vy: 3 + R() * 4.5, vz: Math.sin(a) * s, life: 1.5 + R() * 0.9, size: 0.09 + R() * 0.07, g: 6.5, drag: 1.6, spin: 9 + R() * 8, flat: true, sway: 1.6, bounce: 0.1, shrinkLate: 0.8 }; });
    this.poof(x, y, z, '#FFFDF6');
    this.ring(x, z, 2.2, '#FFFFFF', 0.45, y);
  }
  /** Water: a crown of droplets, a column, and two spreading ripples. */
  splash(x, y, z) {
    this.burst(x, y + 0.08, z, 18, (i) => { const a = (i / 18) * TAU, s = 1.2 + R() * 1.4; return { color: R() < 0.5 ? '#E4F6FF' : '#A9DDF5', vx: Math.cos(a) * s, vy: 2.6 + R() * 2.2, vz: Math.sin(a) * s, life: 0.7 + R() * 0.3, size: 0.05 + R() * 0.045, g: 11, bounce: 0, squash: 1.5 }; });
    this.burst(x, y + 0.1, z, 6, () => ({ color: '#F4FCFF', vx: (R() - 0.5) * 0.5, vy: 3.6 + R() * 2, vz: (R() - 0.5) * 0.5, life: 0.6 + R() * 0.2, size: 0.08 + R() * 0.05, g: 11, bounce: 0, squash: 1.6 }));
    this.ring(x, z, 1.5, '#F0FBFF', 0.7, y + 0.03); this.ring(x, z, 2.6, '#DFF6FF', 1.1, y + 0.03);
  }
  /** Bunker: a spray of sand grains and a puff of fine dust. */
  sand(x, y, z) {
    this.burst(x, y + 0.05, z, 16, () => { const a = R() * TAU, s = 0.5 + R() * 1.9; return { color: R() < 0.5 ? '#F0DEAC' : '#D9C086', vx: Math.cos(a) * s, vy: 1.6 + R() * 2.2, vz: Math.sin(a) * s, life: 0.6 + R() * 0.3, size: 0.04 + R() * 0.04, g: 9.5, bounce: 0.15 }; });
    this.dust(x, y, z, '#EBDDB4', 5);
  }
  /** Twinkles (scoring, golden pin). */
  sparkle(x, y, z, color = '#FFC62F') {
    this.burst(x, y + 0.3, z, 12, (i) => { const a = (i / 12) * TAU + R(), s = 0.5 + R() * 1.3; return { color: i % 3 ? color : '#FFFFFF', vx: Math.cos(a) * s, vy: 1.2 + R() * 2.2, vz: Math.sin(a) * s, life: 0.7 + R() * 0.5, size: 0.07 + R() * 0.05, g: 2, spin: 10, flat: true, shrinkLate: 0.3 }; });
  }
  /** A burst of leaves (ball or body crashing through foliage). */
  leaves(x, y, z, color = '#6FAA50', n = 12) {
    this.burst(x, y, z, n, () => { const a = R() * TAU, s = 0.6 + R() * 1.6; return { color: R() < 0.3 ? '#8EC25E' : color, vx: Math.cos(a) * s, vy: 0.8 + R() * 1.8, vz: Math.sin(a) * s, life: 1.2 + R() * 0.8, size: 0.1 + R() * 0.07, g: 3.2, drag: 1.8, spin: 6 + R() * 6, flat: true, sway: 2, bounce: 0, shrinkLate: 0.75 }; });
  }
  /**
   * Goofy cartoon "blood" for a hit: chunky cherry blobs and droplets pop out, bounce once and shrink away, with a couple
   * of sparkles and a comic splat on the ground (fades in ~6 s; nothing lingers). Deliberately candy-coloured, never gory.
   * opts.amount scales the burst (0.5 = graze, 1 = normal, 2 = big). opts.dirX/dirZ = the direction the hit was travelling
   * (shooter → target, need not be normalised): the spray is thrown that way; leave 0,0 for an even burst.
   */
  cartoonBlood(x, y, z, { amount = 1, dirX = 0, dirZ = 0 } = {}) {
    const am = Math.max(0.25, Math.min(3, amount)), dl = Math.hypot(dirX, dirZ), dx = dl > 1e-4 ? dirX / dl : 0, dz = dl > 1e-4 ? dirZ / dl : 0, push = dl > 1e-4 ? 1 : 0;
    const col = (i) => BLOOD[i % BLOOD.length];
    const vel = (s, bias) => { const a = R() * TAU, k = 1 - 0.45 * push; return [Math.cos(a) * s * k + dx * s * bias * push, Math.sin(a) * s * k + dz * s * bias * push]; };
    // the pop at the point of impact
    this.burst(x, y, z, 3, (i) => { const [vx, vz] = vel(0.5, 0.6); return { color: col(i), vx, vy: 0.4 + R() * 0.5, vz, life: 0.3 + R() * 0.1, size: (0.15 + R() * 0.06) * Math.sqrt(am), grow: 0.25, drag: 4, shrinkLate: 0.35, pop: 0.25 }; });
    // chunky blobs: arc out, bounce once, flatten and vanish
    this.burst(x, y, z, Math.round(8 * am), (i) => { const [vx, vz] = vel(1.3 + R() * 1.7, 1.1); return { color: col(i), vx, vy: 2.4 + R() * 2.2, vz, life: 1.6, size: 0.085 + R() * 0.075, g: 12.5, drag: 0.5, hops: 1, bounce: 0.44, pop: 0.08, shrinkLate: 0.85 }; });
    // little droplets, thrown further
    this.burst(x, y, z, Math.round(12 * am), (i) => { const [vx, vz] = vel(1.8 + R() * 2.6, 1.3); return { color: col(i + 2), vx, vy: 2.8 + R() * 3.0, vz, life: 1.4, size: 0.032 + R() * 0.04, g: 13, drag: 0.4, hops: 1, bounce: 0.38, pop: 0.06, squash: 1.25, shrinkLate: 0.85 }; });
    // a couple of comic sparkles
    this.burst(x, y + 0.1, z, 3 + Math.round(am), (i) => { const [vx, vz] = vel(0.9 + R() * 1.2, 0.5); return { color: i % 2 ? '#FFFFFF' : '#FFE45C', vx, vy: 2 + R() * 2, vz, life: 0.55 + R() * 0.3, size: 0.06 + R() * 0.04, g: 3, spin: 12, flat: true, shrinkLate: 0.3 }; });
    // the splat lands a little beyond the victim
    const reach = 0.45 * push * Math.sqrt(am);
    this.splatDecal(x + dx * reach, z + dz * reach, (0.85 + R() * 0.25) * Math.sqrt(am));
  }
  /**
   * A comic star-burst splat on the ground at the terrain height: pops in, sits, fades out by ~6 s. At most four exist;
   * a fifth recycles the oldest. In tall grass the blades inside the burst are tinted too. Over water it is just a ripple.
   * size ≈ radius in metres.
   */
  splatDecal(x, z, size = 1) {
    if (inWater(x, z)) { this.ring(x, z, size * 1.6, '#FF8FAC', 0.7, heightAt(x, z) + 0.03); return null; }
    let s = this.splats.find((q) => q.t >= SPLAT_LIFE);
    if (!s && this.splats.length < MAX_SPLATS) {
      if (!_splatGeo) { _splatGeo = new THREE.PlaneGeometry(2, 2); _splatGeo.rotateX(-Math.PI / 2); }
      const mat = new THREE.MeshLambertMaterial({ map: splatTexture(), transparent: true, depthWrite: false, opacity: 0, emissive: '#FF2D55', emissiveIntensity: 0.22, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
      const m = new THREE.Mesh(_splatGeo, mat); m.userData.noAO = true; m.renderOrder = 1; m.receiveShadow = true; m.visible = false;
      this.scene.add(m);
      s = { m, t: SPLAT_LIFE, slot: this.splats.length, born: 0 }; this.splats.push(s);
    }
    if (!s) s = this.splats.reduce((a, b) => (a.born < b.born ? a : b));     // all four busy → reuse the oldest
    const h = heightAt(x, z), e = 0.5, nx = -(heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e), nz = -(heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e);
    s.m.position.set(x, h + 0.035, z);
    s.m.quaternion.setFromUnitVectors(_p.set(0, 1, 0), _s.set(nx, 1, nz).normalize());
    s.m.rotateY(R() * TAU);
    s.t = 0; s.size = size; s.born = ++this._splatN; s.m.visible = true;
    const u = STAINS.uStains.value[s.slot]; u.x = x; u.y = z; u.z = size * 0.98; u.w = 0;
    return s.m;
  }
  /** Call along a flying ball's path each frame (only when ball.trailVisible). */
  trail(x, y, z, seconds = 1.5) {
    this._spawn(x, y, z, { color: '#FFFFFF', life: seconds, size: 0.085, drag: 0, shrinkLate: 0.05, pop: 0 });
  }
  /** Ground ring that expands/fades (flag pings, horn radius, landing marks). y defaults to the terrain height. */
  ring(x, z, radius = 2, color = '#FFFFFF', seconds = 1, y = null) {
    const g = new THREE.RingGeometry(0.86, 1, 48); g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, depthWrite: false }));
    m.position.set(x, (y ?? heightAt(x, z)) + 0.07, z); m.scale.setScalar(radius * 0.3); m.userData.noAO = true; m.renderOrder = 3;
    this.scene.add(m);
    this.rings.push({ m, t: 0, max: seconds, radius });
  }
  /** Floating text that pops, rises and fades ("BONK!", "+2 BIRDIE!"). */
  text(x, y, z, str, color = '#FFE31A', seconds = 1.6) {
    const cv = document.createElement('canvas'); cv.width = 512; cv.height = 128;
    const g = cv.getContext('2d');
    g.font = '86px Anton, Impact, "Arial Black", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    g.lineWidth = 18; g.strokeStyle = '#17184A'; g.strokeText(str, 256, 66);
    g.lineWidth = 6; g.strokeStyle = '#FFFFFF'; g.strokeText(str, 256, 66);
    g.fillStyle = color; g.fillText(str, 256, 66);
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, fog: false }));
    sp.scale.set(3.2, 0.8, 1); sp.position.set(x, y, z); sp.renderOrder = 999;
    this.scene.add(sp);
    this.texts.push({ sp, t: 0, max: seconds, y0: y });
  }
  /** Dizzy stars orbiting above an object (e.g. a tagged Medhaj rig.root). */
  stars(object3D, seconds = 3) {
    if (!_starGeo) {
      _starGeo = new THREE.OctahedronGeometry(0.09, 0);
      _starMat = new THREE.MeshBasicMaterial({ color: '#FFE31A' });
    }
    const grp = new THREE.Group();
    for (let i = 0; i < 5; i++) { const s = new THREE.Mesh(_starGeo, _starMat); s.userData.a = (i / 5) * Math.PI * 2; s.userData.noAO = true; grp.add(s); }
    grp.position.y = 1.0;
    object3D.add(grp);
    this.starSets.push({ grp, t: 0, max: seconds });
  }
  _step(pl, dt, t) {
    let any = false;
    for (let i = 0; i < pl.max; i++) {
      const p = pl.p[i];
      if (p.life <= 0) continue;
      any = true;
      p.life -= dt;
      if (p.life <= 0) { pl.mesh.setMatrixAt(i, _m.makeScale(0, 0, 0)); continue; }
      const d = Math.exp(-p.drag * dt);
      p.vx *= d; p.vz *= d; p.vy = p.vy * d - p.g * dt;
      if (p.sway) { p.vx += Math.sin(t * 5 + p.seed) * p.sway * dt; p.vz += Math.cos(t * 4.3 + p.seed * 1.7) * p.sway * dt; }
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.g > 0 && p.vy < 0) {
        const gy = heightAt(p.x, p.z) + 0.03;
        if (p.y < gy) {
          p.y = gy;
          if (p.hops === 0) {
            // out of bounces: stick, flatten into a little dollop and shrink away over a quarter second
            const kNow = 1 - p.life / p.max;
            p.vx = p.vy = p.vz = 0; p.g = 0; p.spin = 0; p.squash = Math.min(p.squash, 0.45);
            if (kNow < 0.95 && p.life > 0.26) { p.life = 0.26; p.max = 0.26 / (1 - kNow); p.shrinkLate = kNow; }
          } else { if (p.hops > 0) p.hops--; p.vy *= -p.bounce; p.vx *= 0.5; p.vz *= 0.5; p.spin *= 0.4; }
        }
      }
      p.rot += p.spin * dt;
      const k = 1 - p.life / p.max; // 0 → 1
      let sc = p.size * (1 + p.grow * k * 3);
      if (p.pop > 0 && k < p.pop) { const u = k / p.pop; sc *= u * (2 - u); }                 // quick ease-in pop
      if (k > p.shrinkLate) { const u = (k - p.shrinkLate) / (1 - p.shrinkLate); sc *= 1 - u * u; }
      _s.set(sc, sc * p.squash, sc);
      _q.setFromEuler(_e.set(p.rot, p.rot * 0.7, p.rot * 0.4));
      pl.mesh.setMatrixAt(i, _m.compose(_p.set(p.x, p.y, p.z), _q, _s));
    }
    if (any) pl.mesh.instanceMatrix.needsUpdate = true;
  }
  update(dt, camera) {
    if (!this.puffs) return;
    this._t = (this._t || 0) + dt;
    this._step(this.puffs, dt, this._t); this._step(this.bits, dt, this._t);
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i]; r.t += dt; const k = r.t / r.max, e = 1 - (1 - Math.min(1, k)) ** 3;
      r.m.scale.setScalar(r.radius * (0.2 + 0.8 * e));
      r.m.material.opacity = 0.85 * (1 - k) * (1 - k * 0.3);
      if (k >= 1) { r.m.removeFromParent(); r.m.geometry.dispose(); r.m.material.dispose(); this.rings.splice(i, 1); }
    }
    for (const s of this.splats) {
      if (s.t >= SPLAT_LIFE) continue;
      s.t += dt;
      const u = Math.min(1, s.t / 0.16), pop = u * (2 - u) * (1 + 0.22 * Math.sin(u * Math.PI));       // squashy pop-in
      const fade = s.t < SPLAT_LIFE * 0.55 ? 1 : Math.max(0, 1 - (s.t - SPLAT_LIFE * 0.55) / (SPLAT_LIFE * 0.45));
      s.m.scale.setScalar(s.size * pop * (0.92 + 0.08 * fade));
      s.m.material.opacity = Math.min(1, s.t / 0.08) * fade * fade * (3 - 2 * fade);
      STAINS.uStains.value[s.slot].w = Math.min(1, s.t / 0.12) * fade;
      if (s.t >= SPLAT_LIFE) { s.m.visible = false; STAINS.uStains.value[s.slot].w = 0; }
    }
    for (let i = this.texts.length - 1; i >= 0; i--) {
      const t = this.texts[i]; t.t += dt; const k = t.t / t.max;
      t.sp.position.y = t.y0 + (1 - (1 - k) ** 2) * 1.3;
      t.sp.material.opacity = k < 0.75 ? 1 : 1 - (k - 0.75) / 0.25;
      // punchy pop-in: overshoot then settle
      const u = Math.min(1, t.t / 0.22), pop = u < 1 ? 0.5 + 0.75 * u * (2 - u) * (1 + 0.25 * Math.sin(u * Math.PI)) : 1.25 - 0.25 * Math.min(1, (t.t - 0.22) / 0.15);
      const d = camera ? Math.max(1, camera.position.distanceTo(t.sp.position) / 9) : 1;
      t.sp.scale.set(3.2 * d * pop, 0.8 * d * pop, 1);
      if (k >= 1) { t.sp.removeFromParent(); t.sp.material.map.dispose(); t.sp.material.dispose(); this.texts.splice(i, 1); }
    }
    for (let i = this.starSets.length - 1; i >= 0; i--) {
      const s = this.starSets[i]; s.t += dt;
      const fade = Math.min(1, (s.max - s.t) / 0.3, s.t / 0.2);
      s.grp.children.forEach((c) => { const a = c.userData.a + s.t * 5; c.position.set(Math.cos(a) * 0.45, 0.12 * Math.sin(s.t * 7 + c.userData.a), Math.sin(a) * 0.45); c.rotation.y += dt * 6; c.scale.setScalar(Math.max(0.01, fade)); });
      if (s.t >= s.max) { s.grp.removeFromParent(); this.starSets.splice(i, 1); }
    }
  }
  dispose() {
    for (const r of this.rings) { r.m.removeFromParent(); r.m.geometry.dispose(); r.m.material.dispose(); }
    this.rings.length = 0;
    for (const t of this.texts) { t.sp.removeFromParent(); t.sp.material.map?.dispose(); t.sp.material.dispose(); }
    this.texts.length = 0;
    for (const s of this.starSets) s.grp.removeFromParent();
    this.starSets.length = 0;
    for (const s of this.splats) { s.m.removeFromParent(); s.m.material.dispose(); STAINS.uStains.value[s.slot].w = 0; }   // texture + geometry are shared
    this.splats.length = 0;
    for (const pl of [this.puffs, this.bits]) {
      if (!pl) continue;
      pl.mesh.removeFromParent(); pl.mesh.geometry.dispose(); pl.mesh.material.dispose(); pl.mesh.dispose?.();
    }
    this.puffs = this.bits = this.mesh = null;
  }
}
