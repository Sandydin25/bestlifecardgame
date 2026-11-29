// MEDHAJ — post-processing pipeline (High quality only): ambient occlusion, soft bloom, filmic grade + vignette.
// Usage in game.js:  const post = createPostFX(renderer, scene, camera, { quality });
//   every frame: post.render(dt)  (instead of renderer.render)   on resize: post.setSize(w, h)
//   switch camera (e.g. first-person ↔ spectate): post.setCamera(cam)
// Objects flagged `userData.noAO = true` (grass, leaves, water, sky, glows) are left out of the AO depth pass:
// they are vertex-animated or see-through, and would otherwise smear dark halos.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uSat: { value: 1.0 }, uContrast: { value: 1.06 }, uWarm: { value: 0.022 }, uLift: { value: 0.012 },
    uVibrance: { value: 0.12 }, uVignette: { value: 0.26 }, uAspect: { value: 1.6 },
  },
  vertexShader: /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float uSat, uContrast, uWarm, uLift, uVibrance, uVignette, uAspect; varying vec2 vUv;
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      float l = dot(c.rgb, vec3(0.299, 0.587, 0.114));
      // vibrance: lift muted colours, leave already-saturated greens alone (keeps the scene lush, never neon)
      float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
      float satNow = mx - mn;
      float chroma = mx > 1e-4 ? satNow / mx : 0.0;                 // HSV saturation
      c.rgb = mix(vec3(l), c.rgb, uSat + uVibrance * (1.0 - chroma) - 0.22 * smoothstep(0.55, 1.0, chroma));
      // gentle S-curve around mid grey + a touch of lift so shadows stay airy
      c.rgb = (c.rgb - 0.5) * uContrast + 0.5 + uLift;
      // warm highlights, cool shadows
      c.rgb += vec3(uWarm, uWarm * 0.45, -uWarm * 0.7) * (l - 0.35) * 2.0;
      vec2 d = (vUv - 0.5) * vec2(uAspect, 1.0);
      c.rgb *= 1.0 - uVignette * smoothstep(0.5, 1.2, length(d));
      gl_FragColor = vec4(clamp(c.rgb, 0.0, 1.0), c.a);
    }`,
};

function overlay(renderer) {
  return (oScene, oCam) => { const ac = renderer.autoClear; renderer.autoClear = false; renderer.clearDepth(); renderer.render(oScene, oCam); renderer.autoClear = ac; };
}

/**
 * opts.quality 'high' | 'low'.
 * Optional speed/quality knobs (all have sensible defaults; game.js does not need to pass any):
 *   ao, bloom        – switch either effect off
 *   maxPixelRatio    – cap for the internal render resolution (default 1.25). The canvas keeps the renderer's own pixel
 *                      ratio; on retina screens the scene is rendered at ≤1.25× with 4× MSAA and upscaled. For this soft
 *                      style that is very close to native, and it is what keeps High at 60 fps on a retina MacBook.
 *                      Pass 2 for an "ultra" setting on fast GPUs.
 *   aoScale          – AO resolution relative to the internal resolution (default 0.5–0.7)
 *   samples          – MSAA samples of the scene buffer (default 4)
 */
export function createPostFX(renderer, scene, camera, { quality = 'high', ao: useAO = true, bloom: useBloom = true, aoScale = null, maxPixelRatio = 1.25, samples = 4 } = {}) {
  if (quality !== 'high') {
    return { enabled: false, render() { renderer.render(scene, camera); }, renderOverlay: overlay(renderer), setSize() {}, setCamera(c) { camera = c; }, dispose() {} };
  }
  const size = renderer.getSize(new THREE.Vector2());
  const ipr = () => Math.min(renderer.getPixelRatio(), maxPixelRatio);
  const pr = ipr();
  const rt = new THREE.WebGLRenderTarget(Math.round(size.x * pr), Math.round(size.y * pr), { type: THREE.HalfFloatType, samples });
  const composer = new EffectComposer(renderer, rt);
  // EffectComposer takes a custom target's size as CSS pixels: normalise so passes are not sized pr² too large
  composer._width = size.x; composer._height = size.y; composer._pixelRatio = pr;
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);
  // AO runs below full resolution: it is a soft effect, and this keeps it cheap on retina displays
  const scaleFor = (p) => aoScale ?? (p >= 1.5 ? 0.5 : 0.7);
  let ao = null;
  if (useAO) {
    ao = new GTAOPass(scene, camera, size.x, size.y);
    ao.output = GTAOPass.OUTPUT.Default;
    ao.blendIntensity = 0.9;
    ao.updateGtaoMaterial({ radius: 0.75, distanceExponent: 1.5, thickness: 1.1, scale: 1.05, samples: 8, distanceFallOff: 1.0, screenSpaceRadius: false });
    ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 5, radiusExponent: 1, rings: 2, samples: 8 });
    ao._overrideVisibility = function () {
      const cache = this._visibilityCache;
      this.scene.traverse((o) => { if (o.visible && (o.isPoints || o.isLine || o.isSprite || o.userData.noAO)) { o.visible = false; cache.push(o); } });
    };
    composer.addPass(ao);
  }
  let bloom = null;
  // threshold is in linear HDR: only sun glints, water sparkle and the brightest sky/whites bleed, softly
  if (useBloom) { bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.16, 0.65, 1.22); composer.addPass(bloom); }
  composer.addPass(new OutputPass());
  const grade = new ShaderPass(GradeShader);
  grade.uniforms.uAspect.value = size.x / Math.max(1, size.y);
  composer.addPass(grade);
  const sizeAO = (w, h) => { if (!ao) return; const p = ipr(), k = scaleFor(p); ao.setSize(Math.max(2, Math.round(w * p * k)), Math.max(2, Math.round(h * p * k))); };
  composer.setSize(size.x, size.y);
  sizeAO(size.x, size.y);
  return {
    enabled: true, composer, ao, bloom, grade,
    render(dt) { composer.render(dt); },
    /** Draw an overlay scene (first-person hands) on top, after post-processing. */
    renderOverlay: overlay(renderer),
    setSize(w, h) { composer.setPixelRatio(ipr()); composer.setSize(w, h); sizeAO(w, h); grade.uniforms.uAspect.value = w / Math.max(1, h); },
    setCamera(c) { camera = c; renderPass.camera = c; if (ao) ao.camera = c; },
    dispose() { ao?.dispose?.(); bloom?.dispose?.(); grade.dispose?.(); composer.dispose?.(); rt.dispose(); },
  };
}
