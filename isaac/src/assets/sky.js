// MEDHAJ — sky dome: soft gradient, warm sun glow, drifting painterly clouds, horizon haze that matches the fog.
// One draw call, no textures. Built by Claude.
import * as THREE from 'three';

/** Colours shared with the fog/lighting so distant terrain melts into the sky. */
export const SKY = {
  zenith: '#4A93E2',
  mid: '#8CC4F3',
  horizon: '#D6EAF6',
  haze: '#DCEAF0',     // fog colour (a touch warmer than the horizon)
  sun: '#FFF1CF',
  cloudLit: '#FFFFFF',
  cloudShade: '#B4C9E0',
};
export const SUN_DIR = new THREE.Vector3(70, 78, 52).normalize();
/** Light rig shared by the course, the grass (baked slope shading) and the first-person overlay. */
export const LIGHT = { sun: 3.0, sunColor: '#FFE8C2', hemi: 2.05, hemiSky: '#DCEAFF', hemiGround: '#B4C2A2' };

const VERT = /* glsl */`
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position = p.xyww;            // always on the far plane: never clipped by camera.far
  }`;

const FRAG = /* glsl */`
  precision highp float;
  varying vec3 vDir;
  uniform vec3 uZenith, uMid, uHorizon, uHaze, uSunCol, uCloudLit, uCloudShade, uSunDir;
  uniform float uTime, uClouds;
  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm(vec2 p) {
    float a = 0.5, s = 0.0;
    for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + vec2(17.1, 9.2); a *= 0.5; }
    return s;
  }
  float cloudDensity(vec2 uv) {
    float n = fbm(uv) * 0.75 + fbm(uv * 2.7 + 3.1) * 0.25;
    return smoothstep(0.44, 0.68, n);
  }
  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    // gradient: haze at the horizon → soft blue → deeper zenith
    vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.26, h));
    col = mix(col, uZenith, smoothstep(0.2, 0.95, h));
    col = mix(uHaze, col, smoothstep(-0.06, 0.07, h));
    // sun: wide warm glow + soft disk
    float sd = max(dot(d, uSunDir), 0.0);
    col += uSunCol * (pow(sd, 6.0) * 0.16 + pow(sd, 48.0) * 0.32);
    col = mix(col, uSunCol * 1.25, smoothstep(0.9989, 0.9996, sd));
    // clouds on a flat layer overhead, thinning into the haze near the horizon
    if (uClouds > 0.0 && h > 0.015) {
      vec2 uv = d.xz / (h + 0.16) * 1.15 + vec2(uTime * 0.006, uTime * 0.0025);
      float dens = cloudDensity(uv);
      if (dens > 0.001) {
        // cheap self-shadowing: compare with density a step toward the sun
        float toward = cloudDensity(uv + normalize(uSunDir.xz + 1e-4) * 0.11);
        float lit = clamp(0.62 + (dens - toward) * 0.9 + sd * 0.25, 0.0, 1.0);
        vec3 cc = mix(uCloudShade, uCloudLit, lit);
        cc = mix(cc, uSunCol, pow(sd, 10.0) * 0.35);
        float fade = smoothstep(0.015, 0.2, h);
        col = mix(col, cc, dens * fade * 0.94 * uClouds);
      }
    }
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

/**
 * createSky({ clouds = 1 }) → { mesh, uniforms, update(t), dispose() }
 * The dome re-centres on whichever camera renders it.
 */
export function createSky({ clouds = 1, follow = true } = {}) {
  const lin = (hex) => new THREE.Color(hex);
  const uniforms = {
    uZenith: { value: lin(SKY.zenith) }, uMid: { value: lin(SKY.mid) }, uHorizon: { value: lin(SKY.horizon) }, uHaze: { value: lin(SKY.haze) },
    uSunCol: { value: lin(SKY.sun) }, uCloudLit: { value: lin(SKY.cloudLit) }, uCloudShade: { value: lin(SKY.cloudShade) },
    uSunDir: { value: SUN_DIR.clone() }, uTime: { value: 0 }, uClouds: { value: clouds },
  };
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG, side: THREE.BackSide, depthWrite: false, fog: false });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(300, 32, 16), mat);
  mesh.name = 'sky';
  mesh.frustumCulled = false; mesh.renderOrder = -10;
  mesh.userData.noAO = true;
  if (follow) mesh.onBeforeRender = (r, sc, cam) => { mesh.position.setFromMatrixPosition(cam.matrixWorld); mesh.updateMatrixWorld(); };
  return {
    mesh, uniforms,
    update(t) { uniforms.uTime.value = t; },
    dispose() { mesh.geometry.dispose(); mat.dispose(); mesh.removeFromParent(); },
  };
}
