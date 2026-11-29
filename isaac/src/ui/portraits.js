// MEDHAJ — Marshal variant helpers & offscreen 3D rig portrait renderer (ISAAC / COLTIN).
// Renders portraits directly from createMarshalRig({ variant }) using the shared WebGLRenderer
// via a temporary supersampled WebGLRenderTarget (zero extra WebGL contexts).

import * as THREE from 'three';
import {
  createMarshalRig,
  MARSHAL_VARIANTS,
  DEFAULT_MARSHAL,
} from '../assets/index.js';

export const MARSHAL_PREF_KEY = 'medhaj_marshal_pref_v1';

let _renderer = null;
let _portraitCache = null;

// Precomputed linear-to-sRGB 8-bit LUT for accurate RenderTarget pixel readback.
const SRGB_LUT = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  SRGB_LUT[i] = Math.max(0, Math.min(255, Math.round(s * 255)));
}

export function normalizeMarshalVariant(v) {
  const key = String(v || '').trim().toLowerCase();
  return MARSHAL_VARIANTS[key] ? key : DEFAULT_MARSHAL;
}

export function marshalVariantInfo(v) {
  return MARSHAL_VARIANTS[normalizeMarshalVariant(v)];
}

export function marshalTitle(v) {
  const info = marshalVariantInfo(v);
  return `MARSHAL ${info.name}`;
}

export function loadMarshalPref() {
  try {
    const saved = localStorage.getItem(MARSHAL_PREF_KEY);
    if (saved) return normalizeMarshalVariant(saved);
  } catch (_) {}
  return DEFAULT_MARSHAL;
}

export function saveMarshalPref(v) {
  const clean = normalizeMarshalVariant(v);
  try {
    localStorage.setItem(MARSHAL_PREF_KEY, clean);
  } catch (_) {}
  return clean;
}

export function registerPortraitRenderer(renderer) {
  _renderer = renderer || null;
}

function renderOnePortrait(renderer, variant) {
  const SRC = 320;
  const OUT = 160;
  const rt = new THREE.WebGLRenderTarget(SRC, SRC, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: true,
    stencilBuffer: false,
  });

  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(34, 1, 0.1, 20);
  cam.position.set(0, 1.38, 1.62);
  cam.lookAt(0, 1.26, 0);

  const hemi = new THREE.HemisphereLight('#EAF6FF', '#6A9A45', 1.25);
  scene.add(hemi);
  const key = new THREE.DirectionalLight('#FFE4B5', 2.4);
  key.position.set(1.8, 2.6, 2.2);
  scene.add(key);
  const rim = new THREE.DirectionalLight('#9AC8FF', 0.8);
  rim.position.set(-2.0, 1.5, -1.2);
  scene.add(rim);

  const rig = createMarshalRig({ variant });
  rig.root.position.set(0, 0, 0);
  rig.root.rotation.y = variant === 'coltin' ? -0.26 : 0.26;
  rig.setPose('idle');
  rig.update(0.016);
  if (rig.shadow) rig.shadow.visible = false;
  scene.add(rig.root);

  // Save renderer state
  const prevTarget = renderer.getRenderTarget();
  const prevClearColor = new THREE.Color();
  renderer.getClearColor(prevClearColor);
  const prevClearAlpha = renderer.getClearAlpha();
  const prevAutoClear = renderer.autoClear;
  const prevShadowEnabled = renderer.shadowMap.enabled;

  const pixels = new Uint8Array(SRC * SRC * 4);
  try {
    renderer.shadowMap.enabled = false;
    renderer.autoClear = true;
    renderer.setRenderTarget(rt);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, false);
    renderer.render(scene, cam);
    renderer.readRenderTargetPixels(rt, 0, 0, SRC, SRC, pixels);
  } finally {
    renderer.setRenderTarget(prevTarget);
    renderer.setClearColor(prevClearColor, prevClearAlpha);
    renderer.autoClear = prevAutoClear;
    renderer.shadowMap.enabled = prevShadowEnabled;
    rig.dispose?.();
    rt.dispose();
  }

  // Flip Y and convert linear RT pixels -> sRGB onto an offscreen canvas
  const srcCv = document.createElement('canvas');
  srcCv.width = SRC;
  srcCv.height = SRC;
  const srcCtx = srcCv.getContext('2d');
  const img = srcCtx.createImageData(SRC, SRC);
  const dst = img.data;
  for (let y = 0; y < SRC; y++) {
    const srcRow = (SRC - 1 - y) * SRC * 4;
    const dstRow = y * SRC * 4;
    for (let x = 0; x < SRC * 4; x += 4) {
      const a = pixels[srcRow + x + 3];
      if (a > 0) {
        dst[dstRow + x] = SRGB_LUT[pixels[srcRow + x]];
        dst[dstRow + x + 1] = SRGB_LUT[pixels[srcRow + x + 1]];
        dst[dstRow + x + 2] = SRGB_LUT[pixels[srcRow + x + 2]];
        dst[dstRow + x + 3] = a;
      }
    }
  }
  srcCtx.putImageData(img, 0, 0);

  // Composite over a sunny golf-course sky backdrop at final size (2x supersampled AA)
  const outCv = document.createElement('canvas');
  outCv.width = OUT;
  outCv.height = OUT;
  const g = outCv.getContext('2d');

  const grad = g.createLinearGradient(0, 0, 0, OUT);
  if (variant === 'coltin') {
    grad.addColorStop(0, '#5AA8F0');
    grad.addColorStop(0.68, '#C8E6FF');
    grad.addColorStop(0.7, '#6DB84E');
    grad.addColorStop(1, '#4C8B35');
  } else {
    grad.addColorStop(0, '#3D84DE');
    grad.addColorStop(0.68, '#B8DFFF');
    grad.addColorStop(0.7, '#63AE45');
    grad.addColorStop(1, '#437D2E');
  }
  g.fillStyle = grad;
  g.fillRect(0, 0, OUT, OUT);

  // Subtle sunlit halo behind character head
  const halo = g.createRadialGradient(OUT * 0.5, OUT * 0.42, 8, OUT * 0.5, OUT * 0.42, OUT * 0.48);
  halo.addColorStop(0, 'rgba(255, 243, 200, 0.42)');
  halo.addColorStop(1, 'rgba(255, 243, 200, 0)');
  g.fillStyle = halo;
  g.fillRect(0, 0, OUT, OUT);

  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(srcCv, 0, 0, OUT, OUT);

  return outCv.toDataURL('image/png');
}

export function getMarshalPortraits(renderer = _renderer) {
  if (_portraitCache) return _portraitCache;
  if (!renderer || typeof document === 'undefined') return null;
  try {
    _portraitCache = {
      isaac: renderOnePortrait(renderer, 'isaac'),
      coltin: renderOnePortrait(renderer, 'coltin'),
    };
    return _portraitCache;
  } catch (err) {
    console.warn('[portraits] failed to render Marshal rig portraits:', err);
    return null;
  }
}

export function clearPortraitCache() {
  _portraitCache = null;
}
