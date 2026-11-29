// MEDHAJ — stylized living water: deep-to-shallow gradient, sky sheen, drifting light streaks, sun glitter and
// a breathing foam line at the shore. One material shared by the pond and the creek. Built by Claude.
import * as THREE from 'three';
import C from './courseData.js';
import { SKY, SUN_DIR } from './sky.js';

const VERT = /* glsl */`
  varying vec3 vWorld; varying float vShore;
  #include <common>
  #include <fog_pars_vertex>
  void main() {
    vShore = uv.x;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;
const FRAG = /* glsl */`
  precision highp float;
  varying vec3 vWorld; varying float vShore;
  uniform float uTime; uniform vec3 uDeep, uShallow, uFoam, uSky, uSunDir, uSunCol;
  #include <common>
  #include <fog_pars_fragment>
  float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
  }
  void main() {
    vec2 p = vWorld.xz;
    float t = uTime;
    // two drifting noise layers → soft ripple field
    float n1 = vnoise(p * 0.9 + vec2(t * 0.22, t * 0.13)), n2 = vnoise(p * 2.3 - vec2(t * 0.17, t * 0.26));
    float rip = n1 * 0.65 + n2 * 0.35;
    vec2 e = vec2(0.18, 0.0);
    float rx = vnoise((p + e.xy) * 0.9 + vec2(t * 0.22, t * 0.13)) - n1, rz = vnoise((p + e.yx) * 0.9 + vec2(t * 0.22, t * 0.13)) - n1;
    vec3 N = normalize(vec3(-rx * 1.6, 1.0, -rz * 1.6));
    vec3 V = normalize(cameraPosition - vWorld);
    // body colour: deep centre → bright shallows
    vec3 col = mix(uDeep, uShallow, smoothstep(0.35, 0.97, vShore + (rip - 0.5) * 0.12));
    // painterly light streaks drifting across the surface
    float streak = smoothstep(0.62, 0.7, vnoise(vec2(p.x * 0.55 + t * 0.12, p.y * 2.4 - t * 0.08)) * 0.7 + n2 * 0.3);
    col += vec3(0.10, 0.16, 0.16) * streak;
    // sky sheen at grazing angles
    float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
    col = mix(col, uSky, clamp(fres, 0.0, 1.0) * 0.6);
    // sun: soft glare + twinkling glitter
    vec3 Hh = normalize(V + uSunDir);
    float nh = max(dot(N, Hh), 0.0);
    col += uSunCol * pow(nh, 220.0) * 0.9;
    vec2 cell = floor(p * 9.0);
    float tw = pow(max(sin(t * 3.1 + hash21(cell) * 40.0), 0.0), 24.0) * step(0.72, hash21(cell + 7.7));
    col += uSunCol * tw * pow(nh, 14.0) * 1.6;
    // foam: a wobbly bright line that breathes at the shore + a thinner second ring
    float wob = (vnoise(p * 1.7 + t * 0.2) - 0.5) * 0.07;
    float breathe = 0.018 * sin(t * 1.25 + p.x * 0.3 + p.y * 0.2);
    float foam = smoothstep(0.93 + breathe, 0.975 + breathe, vShore + wob);
    float foam2 = smoothstep(0.84, 0.86, vShore + wob * 1.6 + breathe) * (1.0 - smoothstep(0.875, 0.895, vShore + wob * 1.6 + breathe));
    col = mix(col, uFoam, clamp(foam * 0.9 + foam2 * 0.45, 0.0, 1.0));
    float alpha = mix(0.86, 0.97, smoothstep(0.2, 0.9, 1.0 - vShore));
    alpha = max(alpha, foam);
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

/** createWater() → { group, update(t), dispose() }. Surface sits a few centimetres above the painted bed. */
export function createWater({ y = 0.07 } = {}) {
  const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
    uTime: { value: 0 },
    uDeep: { value: new THREE.Color('#1F6FB5') }, uShallow: { value: new THREE.Color('#5CC8D8') }, uFoam: { value: new THREE.Color('#F4FCFF') },
    uSky: { value: new THREE.Color(SKY.mid) }, uSunDir: { value: SUN_DIR.clone() }, uSunCol: { value: new THREE.Color('#FFF6DC') },
  }]);
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG, transparent: true, fog: true, depthWrite: false });
  const group = new THREE.Group(); group.name = 'water';
  const geos = [];
  for (const p of C.PONDS) {
    // disc with uv.x = 0 at the centre → 1 at the shore
    const rings = 5, seg = 44, pos = [], uv = [], idx = [];
    pos.push(0, 0, 0); uv.push(0, 0);
    for (let r = 1; r <= rings; r++) for (let s = 0; s < seg; s++) { const a = (s / seg) * Math.PI * 2, k = r / rings; pos.push(Math.cos(a) * p.rx * k, 0, Math.sin(a) * p.rz * k); uv.push(k, 0); }
    for (let s = 0; s < seg; s++) idx.push(0, 1 + ((s + 1) % seg), 1 + s);
    for (let r = 1; r < rings; r++) for (let s = 0; s < seg; s++) {
      const a = 1 + (r - 1) * seg + s, b = 1 + (r - 1) * seg + ((s + 1) % seg), c = a + seg, d = b + seg;
      idx.push(a, b, c, b, d, c);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
    const m = new THREE.Mesh(g, mat); m.position.set(p.x, y, p.z); group.add(m); geos.push(g);
  }
  { // creek ribbon: 5 verts across so the foam hugs both banks
    const pts = C.CREEK.pts, w = C.CREEK.w / 2, dense = [];
    for (let i = 0; i < pts.length - 1; i++) for (let k = 0; k < 10; k++) { const t = k / 10; dense.push({ x: pts[i].x + (pts[i + 1].x - pts[i].x) * t, z: pts[i].z + (pts[i + 1].z - pts[i].z) * t }); }
    dense.push(pts[pts.length - 1]);
    const pos = [], uv = [], idx = [], across = [-1, -0.6, 0, 0.6, 1];
    dense.forEach((p, i) => {
      const a = dense[Math.max(0, i - 1)], b = dense[Math.min(dense.length - 1, i + 1)];
      const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1, nx = -dz / l, nz = dx / l;
      for (const k of across) { pos.push(p.x + nx * w * k, 0, p.z + nz * w * k); uv.push(Math.abs(k), 0); }
      if (i < dense.length - 1) for (let k = 0; k < 4; k++) { const o = i * 5 + k; idx.push(o, o + 1, o + 5, o + 1, o + 6, o + 5); }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
    const m = new THREE.Mesh(g, mat); m.position.y = y; group.add(m); geos.push(g);
  }
  group.traverse((o) => { o.userData.noAO = true; o.renderOrder = 2; });
  return {
    group, material: mat, uniforms,
    update(t) { uniforms.uTime.value = t; },
    dispose() { for (const g of geos) g.dispose(); mat.dispose(); group.removeFromParent(); },
  };
}
