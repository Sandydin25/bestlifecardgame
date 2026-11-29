// MEDHAJ — Three.js renderer, post-processing, rolling terrain grounding, dedicated first-person
// Marshal POV overlay (fpview.js), networked multiplayer round lifecycle, hero lineup title screen,
// LOD & shadow culling, lie markers, spectate ground-rings/badges, Berserker VFX, juice & audio.

import * as THREE from 'three';
import CONFIG from './config.js';
import COURSE from './assets/courseData.js';
import {
  buildCourse,
  createMedhajRig,
  createMarshalRig,
  createCartRig,
  createBallMesh,
  createSpotterFlag,
  createFirstPersonView,
  createPostFX,
  createLieMarker,
  Fx,
  DEFAULT_MARSHAL,
} from './assets/index.js';
import {
  registerPortraitRenderer,
  clearPortraitCache,
  normalizeMarshalVariant,
  marshalTitle,
  loadMarshalPref,
} from './ui/portraits.js';
import { aliveReals, angleDiff, isHoleActive } from './sim/world.js';
import { nearestLyingBall, predictLanding } from './sim/golf.js';
import { NetHost } from './net/host.js';
import { NetClient } from './net/client.js';

const FIXED_DT = 1 / 60;
const BASE_FOV = 66;
const ZOOM_FOV = BASE_FOV / CONFIG.marshal.zoom;
const END_BEAT_MS = 2500;
const SHADOW_CULL_OUT = 36;
const SHADOW_CULL_IN = 34;
const FAR_LOD_DIST = 70;
const LIE_MARKER_RANGE = 10;

function lerpAngle(a, b, t) {
  return a + angleDiff(a, b) * t;
}

function setObjectCastShadow(root, cast) {
  root.traverse((o) => {
    if (o.isMesh && o.castShadow !== cast) {
      // Skip blob shadows and additive auras
      if (o.material && o.material.transparent && o.material.depthWrite === false) return;
      o.castShadow = cast;
    }
  });
}

function createNameTagSprite(name, isTarget = false) {
  const cv = document.createElement('canvas');
  cv.width = 384;
  cv.height = 96;
  const g = cv.getContext('2d');
  const label = String(name || 'MEDHAJ').toUpperCase().slice(0, 16);

  const padX = 18;
  const padY = 14;
  const w = cv.width - padX * 2;
  const h = cv.height - padY * 2;
  const r = 24;
  g.beginPath();
  g.moveTo(padX + r, padY);
  g.lineTo(padX + w - r, padY);
  g.quadraticCurveTo(padX + w, padY, padX + w, padY + r);
  g.lineTo(padX + w, padY + h - r);
  g.quadraticCurveTo(padX + w, padY + h, padX + w - r, padY + h);
  g.lineTo(padX + r, padY + h);
  g.quadraticCurveTo(padX, padY + h, padX, padY + h - r);
  g.lineTo(padX, padY + r);
  g.quadraticCurveTo(padX, padY, padX + r, padY);
  g.closePath();

  g.fillStyle = isTarget ? 'rgba(79, 38, 131, 0.94)' : 'rgba(23, 24, 74, 0.88)';
  g.fill();
  g.lineWidth = 6;
  g.strokeStyle = isTarget ? '#FFE31A' : '#5EF2FF';
  g.stroke();

  g.font = 'bold 42px "Archivo Black", Anton, Impact, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = isTarget ? '#FFE31A' : '#FBF6EA';
  g.fillText(label, cv.width / 2, cv.height / 2 + 2);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const sp = new THREE.Sprite(mat);
  sp.renderOrder = 998;
  sp.scale.set(2.3, 0.575, 1);
  return { sprite: sp, tex, mat, label, isTarget };
}

// D5: Ground ring + floating name badge ONLY (replaces the old translucent yellow cylinder tube).
function createSpectateOverlay(name, isTarget) {
  const group = new THREE.Group();
  const color = isTarget ? '#FFE31A' : '#5EF2FF';

  const ringGeo = new THREE.RingGeometry(0.5, 0.72, 28);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: isTarget ? 0.92 : 0.78,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.y = 0.08;
  ring.renderOrder = 990;
  group.add(ring);

  const innerGeo = new THREE.RingGeometry(0.32, 0.39, 24);
  innerGeo.rotateX(-Math.PI / 2);
  const innerMat = new THREE.MeshBasicMaterial({
    color: isTarget ? '#FFC62F' : '#B8FAFF',
    transparent: true,
    opacity: isTarget ? 0.6 : 0.45,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const innerRing = new THREE.Mesh(innerGeo, innerMat);
  innerRing.position.y = 0.09;
  innerRing.renderOrder = 991;
  group.add(innerRing);

  const tag = createNameTagSprite(name, isTarget);
  tag.sprite.position.y = 2.38;
  group.add(tag.sprite);

  return {
    group,
    ring,
    ringGeo,
    ringMat,
    innerRing,
    innerGeo,
    innerMat,
    tag,
    name,
    isTarget,
  };
}

function disposeSpectateOverlay(ov) {
  if (!ov) return;
  ov.group.removeFromParent();
  ov.ringGeo.dispose();
  ov.ringMat.dispose();
  ov.innerGeo?.dispose();
  ov.innerMat?.dispose();
  ov.tag.tex.dispose();
  ov.tag.mat.dispose();
}

export class Game {
  constructor(canvas, { input, audio, hud, settings, callbacks } = {}) {
    this.canvas = canvas;
    this.input = input;
    this.audio = audio;
    this.hud = hud;
    this.cb = callbacks || {}; // { onHumanTagged, onRoundEnd }

    const defaultQuality = input?.isTouchDevice ? 'low' : 'high';
    this.settings = {
      roundMinutes: 4,
      helmet: true,
      cartoonBlood: true,
      graphics: defaultQuality,
      sound: true,
      sensitivity: 1.0,
      ...(settings || {}),
    };

    // Renderer (buildCourse configures toneMapping & shadowMap; do not override them here)
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this._updatePixelRatio();

    // Scene & Camera
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(BASE_FOV, window.innerWidth / Math.max(1, window.innerHeight), 0.1, 600);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);

    // §F.1: Build static course BEFORE creating any rigs so setAssetQuality is active
    this.course = buildCourse(this.scene, this.renderer, { quality: this.settings.graphics });
    registerPortraitRenderer(this.renderer);

    // §F.1: Post-processing pipeline (High: GTAO + bloom + grade; Low: direct pass-through)
    this.post = createPostFX(this.renderer, this.scene, this.camera, { quality: this.course.quality });

    // §G: Dedicated first-person Marshal overlay view (created per round with marshalVariant)
    this.fpView = null;
    this._prevFpYaw = null;
    this._prevFpPitch = null;
    this.marshalVariant = DEFAULT_MARSHAL;

    // §D.13: Title hero lineup (Medhaj, horse rider, Marshal Isaac, Marshal Coltin on course)
    this.attractGroup = null;
    this._attractRigs = [];
    this._buildAttractLineup();

    // Dynamic round container & FX container
    this.roundGroup = new THREE.Group();
    this.scene.add(this.roundGroup);

    this.fxGroup = new THREE.Group();
    this.scene.add(this.fxGroup);
    this.fx = new Fx(this.fxGroup);
    if (!this.fx.p && this.fx.puffs?.p) this.fx.p = this.fx.puffs.p; // compat alias for n2_net.mjs

    // Private 3D landing preview marker (Medhaj only)
    this.landingMarker = this._createLandingMarker();
    this.landingMarker.visible = false;
    this.scene.add(this.landingMarker);

    // Networked round state
    this.netHost = null;
    this.netClient = null;
    this.netSession = null;
    this.netTransport = null;
    this.netRound = null;
    this.myUid = null;
    this.world = null;

    this.mode = 'attract'; // 'attract' | 'playing' | 'spectate' | 'ending' | 'ended'
    this.paused = false;
    this.spectateTargetId = null;
    this.canSeeSpectateMarkers = false; // §D.5: true ONLY for players who were in the round and got tagged
    this._appliedGoldenPin = null;
    this._appliedActiveHolesKey = '';

    // Entity render maps
    this.medhajRigs = new Map();      // id -> { rig, prev, castsShadow, lodSlot, missedDt, dustCd, wasBerserk }
    this.spectateOverlays = new Map(); // id -> overlay
    this.marshalRig = null;
    this.marshalRigVariant = null;
    this._marshalCastsShadow = true;
    this._wasMarshalStunned = false;
    this.marshalPrev = { x: 0, z: 0, yaw: 0 };
    this.cartRigs = new Map();        // id -> { rig, prev, castsShadow }
    this.ballMeshes = new Map();      // id -> { mesh, prev, trailT }
    this.lieMarkers = new Map();      // id -> Mesh (§D.11 Medhaj-only <=10m pulsing lie marker)
    this.projMeshes = new Map();      // id -> { mesh, prev }
    this.flagMeshes = new Map();      // id -> Object3D

    // Per-round stats & timers
    this.stats = this._emptyStats();
    this._accum = 0;
    this._clockSecPrev = null;
    this._playStartTime = 0;
    this._gallopTimer = 0;
    this._bobPhase = 0;
    this._prevCartYaw = null;
    this._lastCartSteer = 0;
    this._smoothCartSteer = 0;
    this._humanTaggedNotified = false;
    this._taggedTimer = null;
    this._endBeatTimer = null;
    this._endBeatFinalStats = null;
    this._endBeatStart = 0;
    this._endBeatFocus = new THREE.Vector3();
    this._hitStopT = 0;
    this._globalDustAt = 0;
    this._lastHornAnimAt = 0;
    this._lastFlagAnimAt = 0;
    this._lastTackleFxAt = 0;
    this._recentProjHits = [];
    this._unsubs = [];

    // Camera shake & recoil punch (§D.12)
    this._shake = { mag: 0, time: 0, dur: 0.2, pitchKick: 0 };

    // Performance & culling scratch containers (zero per-frame allocations)
    this._frameCount = 0;
    this._frustum = new THREE.Frustum();
    this._projScreenMat = new THREE.Matrix4();
    this._cullSphere = new THREE.Sphere();
    this._projVec = new THREE.Vector3();
    this._projCamRight = new THREE.Vector3();
    this._projCamUp = new THREE.Vector3();
    this._projCamFwd = new THREE.Vector3();
    this._camDir = new THREE.Vector3();
    this._sunDirWorld = new THREE.Vector3(70, 78, 52).normalize();
    this._sunDirLocal = new THREE.Vector3();
    this._camQuatInv = new THREE.Quaternion();
    this._activeMedhajIds = new Set();
    this._activeCartIds = new Set();
    this._activeBallIds = new Set();
    this._activeProjIds = new Set();
    this._activeFlagIds = new Set();
    this._activeSpecIds = new Set();
    this._stepControls = { medhaj: null, marshal: null };
    this._revealScreenPos = { x: 0, y: 0, inFront: false };
    this._hudState = {
      camYaw: 0,
      listenerX: 0,
      listenerZ: 0,
      nearbyBall: null,
      nearbyCart: null,
      marshalScreenPos: null,
      spectating: false,
      canSeeSpectateMarkers: false,
      spectateName: '',
      pointerLocked: false,
      isTouch: false,
      marshalVariant: DEFAULT_MARSHAL,
    };

    // Telemetry for QA / visual benchmarking
    this.renderStats = {
      quality: this.course.quality,
      sceneCalls: 0,
      totalCalls: 0,
      overlayCalls: 0,
      triangles: 0,
      frameMs: 16.6,
    };

    // RAF loop
    this._raf = 0;
    this._lastFrame = performance.now();
    this._elapsed = 0;

    this._onResize = () => this.resize();
    this._onSpectateKey = (e) => {
      if (this.mode !== 'spectate' || this.paused) return;
      const tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space' || e.code === 'Tab' || e.code === 'ArrowRight') {
        e.preventDefault();
        this.cycleSpectateTarget(1);
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        this.cycleSpectateTarget(-1);
      }
    };

    window.addEventListener('resize', this._onResize);
    window.addEventListener('keydown', this._onSpectateKey);
    this.resize();
    this._loop(this._lastFrame);
  }

  _emptyStats() {
    return {
      shotsFired: 0,
      clonesBonked: 0,
      realsTagged: 0,
      fartsRipped: 0,
      elapsedPlay: 0,
    };
  }

  _addShake(mag, dur = 0.22, pitchKick = 0) {
    if (mag >= this._shake.mag) {
      this._shake.mag = mag;
      this._shake.time = dur;
      this._shake.dur = Math.max(0.05, dur);
    }
    if (pitchKick) {
      this._shake.pitchKick = Math.min(0.14, this._shake.pitchKick + pitchKick);
    }
  }

  // Lift Fx ground rings onto terrain heightAt(x, z) + 0.08 so they never clip under hills.
  _fxRing(x, z, radius = 2, color = '#FFFFFF', seconds = 1) {
    this.fx.ring(x, z, radius, color, seconds);
    const list = this.fx.rings;
    if (list && list.length > 0) {
      list[list.length - 1].m.position.y = COURSE.heightAt(x, z) + 0.08;
    }
  }

  _buildAttractLineup() {
    this._disposeAttractLineup();
    const grp = new THREE.Group();
    grp.name = 'titleHeroLineup';

    const high = this.course.quality === 'high';
    const placeRig = (rig, x, z, yaw, pose, opts = {}) => {
      const y = COURSE.heightAt(x, z);
      rig.root.position.set(x, y, z);
      rig.root.rotation.y = yaw;
      if (opts.mounted) rig.setMounted?.(true);
      rig.setPose?.(pose, opts.poseOpts || {});
      rig.update?.(0.016);
      setObjectCastShadow(rig.root, high);
      grp.add(rig.root);
      return rig;
    };

    // Staggered sunny hero lineup in front of the "MEDHAJ GOLF CLUB" clubhouse on Hole 3 tee lawn
    const medhajFoot = placeRig(
      createMedhajRig({ helmet: this.settings.helmet }),
      -2.15, 16.3, 0.30, 'clap'
    );
    const medhajRider = placeRig(
      createMedhajRig({ helmet: this.settings.helmet }),
      -0.75, 16.95, 0.14, 'ride', { mounted: true, poseOpts: { speed: 4.0 } }
    );
    const isaac = placeRig(
      createMarshalRig({ variant: 'isaac' }),
      0.85, 16.9, -0.14, 'aim'
    );
    const coltin = placeRig(
      createMarshalRig({ variant: 'coltin' }),
      2.25, 16.25, -0.30, 'idle'
    );

    const heroCart = createCartRig();
    const cx = -5.5;
    const cz = 14.3;
    heroCart.root.position.set(cx, COURSE.heightAt(cx, cz), cz);
    heroCart.root.rotation.y = 0.62;
    setObjectCastShadow(heroCart.root, high);
    grp.add(heroCart.root);

    const teeBall = createBallMesh();
    teeBall.position.set(0.0, COURSE.heightAt(0, 18.2) + 0.07, 18.2);
    grp.add(teeBall);

    this._attractRigs = [
      { rig: medhajFoot, kind: 'medhaj' },
      { rig: medhajRider, kind: 'medhaj' },
      { rig: isaac, kind: 'marshal' },
      { rig: coltin, kind: 'marshal' },
      { rig: heroCart, kind: 'cart' },
    ];
    this.attractGroup = grp;
    this.attractGroup.visible = this.mode === 'attract';
    this.scene.add(grp);
  }

  _disposeAttractLineup() {
    if (!this.attractGroup) return;
    for (const item of this._attractRigs) {
      item.rig.dispose?.();
    }
    this._attractRigs = [];
    this.attractGroup.removeFromParent();
    this.attractGroup = null;
  }

  _disposeFPView() {
    if (!this.fpView) return;
    this.fpView.dispose?.();
    this.fpView = null;
    this._prevFpYaw = null;
    this._prevFpPitch = null;
  }

  _buildFPView(variant) {
    this._disposeFPView();
    this.fpView = createFirstPersonView({
      variant: normalizeMarshalVariant(variant),
      environment: this.scene?.environment || null,
    });
    this._prevFpYaw = null;
    this._prevFpPitch = null;
    this._syncFPAspect(window.innerWidth, window.innerHeight);
  }

  // fpview.js automatically fits fov, scale & anchor across 16:9 desktop, 844x390 landscape, and 390x844 portrait.
  _syncFPAspect(w, h) {
    if (!this.fpView) return;
    this.fpView.setAspect(Math.max(0.25, w / Math.max(1, h)));
  }

  _shouldRenderFP() {
    return Boolean(
      this.fpView &&
      this.world &&
      this.world.humanRole === 'marshal' &&
      (this.mode === 'playing' || this.mode === 'ending') &&
      this.world.phase !== 'teeoff'
    );
  }

  _updatePixelRatio() {
    const cap = this.input?.isTouchDevice ? 1.5 : 2;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cap));
  }

  resize() {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this._updatePixelRatio();
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.post?.setSize?.(w, h);
    this._syncFPAspect(w, h);
  }

  applySettings(settings) {
    this.settings = { ...this.settings, ...settings };
    this.input?.setSensitivity(this.settings.sensitivity);
    this.audio?.setMuted(!this.settings.sound);
    this.hud?.syncMuteIcon();
    if (this.settings.cartoonBlood === false) {
      this.hud?.clearBloodSplat?.();
    }
    for (const entry of this.medhajRigs.values()) {
      entry.rig.setHelmet?.(this.settings.helmet);
    }
    for (const item of this._attractRigs) {
      if (item.kind === 'medhaj') item.rig.setHelmet?.(this.settings.helmet);
    }
    const wantQuality = this.settings.graphics === 'high' || this.settings.graphics === 'low'
      ? this.settings.graphics
      : this.course?.quality;
    if (wantQuality && this.course && wantQuality !== this.course.quality) {
      this._rebuildCourse(wantQuality);
    }
  }

  _rebuildCourse(quality) {
    const prevGolden = this.world?.goldenPin ?? null;
    // §F.1: dispose course AND postFX cleanly before rebuilding
    this.post?.dispose?.();
    this.post = null;
    this.course?.dispose?.();
    clearPortraitCache();

    this.course = buildCourse(this.scene, this.renderer, { quality });
    this.post = createPostFX(this.renderer, this.scene, this.camera, { quality: this.course.quality });
    this.post.setSize(Math.max(1, window.innerWidth), Math.max(1, window.innerHeight));
    this.renderStats.quality = this.course.quality;

    this._appliedGoldenPin = null;
    this._appliedActiveHolesKey = '';
    if (prevGolden != null) {
      this.course.setGoldenPin(prevGolden);
      this._appliedGoldenPin = prevGolden;
    }
    if (this.world?.activeHoles) {
      this._syncActiveHoles(this.world.activeHoles);
    }

    // Rebuild attract lineup & active FP view so their materials match the new quality
    this._buildAttractLineup();
    if (this.fpView) {
      this._buildFPView(this.marshalVariant);
    }

    // Recompile shaders & update shadow flags on surviving rigs
    const high = this.course.quality === 'high';
    for (const entry of this.medhajRigs.values()) {
      entry.castsShadow = high;
      setObjectCastShadow(entry.rig.root, high);
    }
    if (this.marshalRig) {
      this._marshalCastsShadow = high;
      setObjectCastShadow(this.marshalRig.root, high);
    }
    for (const entry of this.cartRigs.values()) {
      entry.castsShadow = high;
      setObjectCastShadow(entry.rig.root, high);
    }

    const seen = new Set();
    this.scene.traverse((obj) => {
      if (!obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m && !seen.has(m)) {
          seen.add(m);
          m.needsUpdate = true;
        }
      }
    });
  }

  _syncActiveHoles(activeHoles) {
    const list = Array.isArray(activeHoles) && activeHoles.length > 0
      ? activeHoles
      : COURSE.HOLES.map((h) => h.n);
    const key = list.join(',');
    if (key === this._appliedActiveHolesKey) return;
    this._appliedActiveHolesKey = key;
    for (const h of COURSE.HOLES) {
      this.course.setHoleActive?.(h.n, list.includes(h.n));
    }
  }

  _createLandingMarker() {
    const grp = new THREE.Group();

    const ringGeo = new THREE.RingGeometry(0.55, 0.85, 28);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#FFC62F',
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.08;
    grp.add(ring);

    const dotGeo = new THREE.CircleGeometry(0.24, 18);
    dotGeo.rotateX(-Math.PI / 2);
    const dotMat = new THREE.MeshBasicMaterial({
      color: '#4F2683',
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    const dot = new THREE.Mesh(dotGeo, dotMat);
    dot.position.y = 0.09;
    grp.add(dot);

    const arcDots = [];
    const arcGeo = new THREE.SphereGeometry(0.11, 6, 5);
    const arcMat = new THREE.MeshBasicMaterial({
      color: '#FFFFFF',
      transparent: true,
      opacity: 0.72,
    });
    const arcGroup = new THREE.Group();
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(arcGeo, arcMat);
      arcGroup.add(m);
      arcDots.push(m);
    }
    this.scene.add(arcGroup);
    grp.userData.ring = ring;
    grp.userData.arcGroup = arcGroup;
    grp.userData.arcDots = arcDots;
    arcGroup.visible = false;
    return grp;
  }

  _clearSpectateOverlays() {
    for (const ov of this.spectateOverlays.values()) {
      disposeSpectateOverlay(ov);
    }
    this.spectateOverlays.clear();
  }

  _clearLieMarkers() {
    for (const marker of this.lieMarkers.values()) {
      marker.removeFromParent();
      marker.material?.dispose?.();
    }
    this.lieMarkers.clear();
  }

  _clearRound() {
    if (this._taggedTimer !== null) {
      clearTimeout(this._taggedTimer);
      this._taggedTimer = null;
    }
    if (this._endBeatTimer !== null) {
      clearTimeout(this._endBeatTimer);
      this._endBeatTimer = null;
    }
    this._endBeatFinalStats = null;

    for (const unsub of this._unsubs) unsub();
    this._unsubs = [];

    if (this.netClient) {
      this.netClient.stop();
      this.netClient = null;
    }
    if (this.netHost) {
      this.netHost.stop();
      this.netHost = null;
    }
    this.netSession = null;
    this.netTransport = null;
    this.netRound = null;
    this.myUid = null;

    this._clearSpectateOverlays();
    this._clearLieMarkers();
    this._disposeFPView();

    for (const entry of this.medhajRigs.values()) entry.rig.dispose?.();
    this.medhajRigs.clear();
    if (this.marshalRig) {
      this.marshalRig.dispose?.();
      this.marshalRig = null;
      this.marshalRigVariant = null;
    }
    for (const entry of this.cartRigs.values()) entry.rig.dispose?.();
    this.cartRigs.clear();
    for (const entry of this.ballMeshes.values()) entry.mesh.removeFromParent();
    this.ballMeshes.clear();
    for (const entry of this.projMeshes.values()) entry.mesh.removeFromParent();
    this.projMeshes.clear();
    for (const obj of this.flagMeshes.values()) obj.removeFromParent();
    this.flagMeshes.clear();
    this.roundGroup.clear();

    if (this.fx) {
      this.fx.dispose?.();
    }
    this.fxGroup.clear();
    this.fx = new Fx(this.fxGroup);
    if (!this.fx.p && this.fx.puffs?.p) this.fx.p = this.fx.puffs.p; // compat alias for n2_net.mjs

    this.course.setGoldenPin(null);
    this._appliedGoldenPin = null;
    this._appliedActiveHolesKey = '';
    for (const h of COURSE.HOLES) this.course.setHoleActive?.(h.n, true);

    this.landingMarker.visible = false;
    this.landingMarker.userData.arcGroup.visible = false;
    this.audio?.stopLoops();
    this.input?.setStunned?.(false);

    this.world = null;
    this.spectateTargetId = null;
    this.canSeeSpectateMarkers = false;
    this._prevCartYaw = null;
    this._lastCartSteer = 0;
    this._smoothCartSteer = 0;
    this._wasMarshalStunned = false;
    this._humanTaggedNotified = false;
    this._clockSecPrev = null;
    this._hitStopT = 0;
    this._lastTackleFxAt = 0;
    this._recentProjHits.length = 0;
    this.hud?.clearBloodSplat?.();
    this._shake.mag = 0;
    this._shake.time = 0;
    this._shake.pitchKick = 0;
  }

  enterAttract() {
    this._clearRound();
    this.mode = 'attract';
    this.paused = false;
    this.input.setActive(false);
    this.input.exitPointerLock(true);
    this.camera.fov = BASE_FOV;
    this.camera.updateProjectionMatrix();
    if (this.attractGroup) this.attractGroup.visible = true;
  }

  /**
   * Start an online multiplayer round (SPEC_MULTIPLAYER §3–5).
   */
  startNetRound({ session = null, transport, round, myUid = null } = {}) {
    if (!transport) throw new Error('startNetRound requires transport');
    if (!round) throw new Error('startNetRound requires round');

    this._clearRound();
    if (this.attractGroup) this.attractGroup.visible = false;
    this.paused = false;
    this._accum = 0;
    this.stats = this._emptyStats();
    this._humanTaggedNotified = false;
    this.canSeeSpectateMarkers = false;

    const uid = myUid ?? session?.uid ?? transport.uid ?? null;
    const isHost = Boolean(
      session?.isHost ??
      transport.isHost ??
      (session?.hostUid && uid && session.hostUid === uid)
    );

    const playerNames = {};
    if (session?.players) {
      for (const [pUid, info] of Object.entries(session.players)) {
        if (info?.name) playerNames[pUid] = info.name;
      }
    }
    if (round.names && typeof round.names === 'object') {
      Object.assign(playerNames, round.names);
    }

    // §D.1: Resolve Marshal character variant from round meta (or Marshal player pref)
    const marshalPlayerPref = round.marshalUid ? session?.players?.[round.marshalUid]?.marshal : null;
    const rawVariant =
      round.marshalVariant ||
      session?.meta?.round?.marshalVariant ||
      marshalPlayerPref ||
      (uid && round.marshalUid === uid ? loadMarshalPref() : DEFAULT_MARSHAL);
    this.marshalVariant = normalizeMarshalVariant(rawVariant);

    this.netSession = session;
    this.netTransport = transport;
    this.netRound = round;
    this.myUid = uid;

    if (isHost) {
      this.netHost = new NetHost({
        transport,
        session,
        round,
        playerNames,
      });
    }

    this.netClient = new NetClient({
      transport,
      session,
      round,
      myUid: uid,
      localHost: this.netHost,
      playerNames,
    });
    this.world = this.netClient.world;
    this.world.marshalVariant = this.marshalVariant;
    this._playStartTime = CONFIG.round.teeOffSeconds;
    this._clockSecPrev = Math.ceil(this.world.clock);

    // §D.16: Hide inactive hole flags in small rooms
    this._syncActiveHoles(this.world.activeHoles);

    const role = this.world.humanRole; // 'marshal' | 'medhaj' | 'spectate'
    this.mode = role === 'spectate' ? 'spectate' : 'playing';

    // §G: Dedicated first-person overlay for Marshal (replaces old launcher viewmodel)
    if (role === 'marshal') {
      this._buildFPView(this.marshalVariant);
    }

    this._bindWorldEvents();

    if (this.netHost) this.netHost.start();
    this.netClient.start();

    this.input.setRole(role);
    if (role === 'marshal') {
      this.input.setAngles(COURSE.MARSHAL_START.yaw, 0);
    } else if (this.world.human) {
      this.input.setAngles(this.world.human.yaw, -0.22);
    } else {
      this.input.setAngles(0, -0.28);
    }
    this.input.setActive(true);

    this.camera.fov = BASE_FOV;
    this.camera.updateProjectionMatrix();
    this.post?.setCamera?.(this.camera);

    this._syncEntities(0, 1);

    this.hud.mount({
      role: role === 'spectate' ? 'medhaj' : role,
      practice: false,
      isTouch: this.input.isTouchDevice,
      multiplayer: true,
      spectating: role === 'spectate',
      canSeeSpectateMarkers: false,
      marshalVariant: this.marshalVariant,
    });

    if (role === 'spectate') {
      this.cycleSpectateTarget(1);
      this.hud.showToast('SPECTATING ROUND IN PROGRESS — [SPACE] TO SWITCH', 3.4);
    }
  }

  endNetRound() {
    this.enterAttract();
  }

  setPaused(paused) {
    this.paused = !!paused;
    if (this.paused) {
      this.input.setActive(false);
      this.input.exitPointerLock(true);
      this.audio?.stopLoops();
    } else if (this.mode === 'playing' || this.mode === 'spectate') {
      this.input.setActive(true);
      this._lastFrame = performance.now();
    }
  }

  startSpectating() {
    if (!this.world || this.mode === 'ended' || this.mode === 'ending') return;
    // §D.5: Only players who were actually in the round and got tagged see real-Medhaj rings/badges
    if (this.world.human && this.world.human.type === 'medhaj' && this.world.human.tagged) {
      this.canSeeSpectateMarkers = true;
    }
    this.mode = 'spectate';
    this.paused = false;
    this.input.setRole('spectate');
    this.input.setActive(true);
    this.input.exitPointerLock(true);
    this.cycleSpectateTarget(1);
  }

  cycleSpectateTarget(dir = 1) {
    if (!this.world) return;
    const alive = aliveReals(this.world);
    if (alive.length === 0) {
      this.spectateTargetId = null;
      return;
    }
    const idx = alive.findIndex((m) => m.id === this.spectateTargetId);
    const step = dir < 0 ? -1 : 1;
    const nextIdx = idx < 0 ? 0 : (idx + step + alive.length) % alive.length;
    this.spectateTargetId = alive[nextIdx].id;
  }

  _getPlayerDisplayName(uid, fallback = 'MEDHAJ') {
    if (!uid) return fallback;
    const fromClient = this.netClient?.getPlayerName?.(uid);
    if (fromClient && fromClient !== 'Player') return fromClient;
    const fromSession = this.netSession?.getPlayerName?.(uid);
    if (fromSession && fromSession !== 'Player') return fromSession;
    return fallback;
  }

  _triggerHornAnim() {
    const now = performance.now();
    if (now - this._lastHornAnimAt < 300) return;
    this._lastHornAnimAt = now;
    this.fpView?.horn();
  }

  _triggerFlagAnim() {
    const now = performance.now();
    if (now - this._lastFlagAnimAt < 300) return;
    this._lastFlagAnimAt = now;
    this.fpView?.flag();
  }

  _recordProjHit(x, z) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
    const now = performance.now();
    this._recentProjHits.push({ x, z, at: now });
    while (this._recentProjHits.length > 0 && now - this._recentProjHits[0].at > 600) {
      this._recentProjHits.shift();
    }
    // Stop matching visual projectile on remote clients so it doesn't ghost past the tagged player
    const w = this.world;
    if (w && w.humanRole !== 'marshal' && w.projectiles && w.projectiles.length > 0) {
      let best = null;
      let bestD = 8.5;
      for (const p of w.projectiles) {
        if (p.dead) continue;
        const d = Math.hypot(p.x - x, p.z - z);
        if (d < bestD) { bestD = d; best = p; }
      }
      if (best) {
        best.dead = true;
        return { vx: best.vx || 0, vz: best.vz || 0 };
      }
    }
    return null;
  }

  _shotDirTo(x, z, projVel = null) {
    if (projVel && Math.hypot(projVel.vx, projVel.vz) > 1e-3) {
      return { dirX: projVel.vx, dirZ: projVel.vz };
    }
    const mar = this.world?.marshal;
    if (mar && Number.isFinite(mar.x) && Number.isFinite(mar.z)) {
      return { dirX: x - mar.x, dirZ: z - mar.z };
    }
    return { dirX: 0, dirZ: 0 };
  }

  _triggerBloodHit(x, y, z, { amount = 1, dirX = 0, dirZ = 0, fallback = 'confetti' } = {}) {
    const gy = COURSE.heightAt(x, z);
    if (this.settings.cartoonBlood === false) {
      if (fallback === 'poof' || fallback === 'confetti') {
        this.fx.poof(x, gy + 0.35, z, '#FFFDF6');
      }
      return false;
    }
    if (typeof this.fx?.cartoonBlood === 'function') {
      this.fx.cartoonBlood(x, y, z, { amount, dirX, dirZ });
      return true;
    }
    if (fallback === 'confetti') {
      this.fx.confetti(x, gy, z);
    } else if (fallback === 'poof') {
      this.fx.poof(x, gy + 0.35, z, '#FFFDF6');
    }
    return false;
  }

  _wasRecentProjHit(x, z) {
    const now = performance.now();
    for (let i = this._recentProjHits.length - 1; i >= 0; i--) {
      const h = this._recentProjHits[i];
      if (now - h.at > 400) break;
      if (Math.hypot(h.x - x, h.z - z) <= 3.5) return true;
    }
    return false;
  }

  _bindWorldEvents() {
    const ev = this.world.events;
    const on = (name, fn) => this._unsubs.push(ev.on(name, fn));
    const mTitle = () => marshalTitle(this.marshalVariant);

    on('phase', ({ phase }) => {
      if (phase === 'play') {
        this._playStartTime = this.world.time;
        this.audio?.whistle();
        if (this.world.humanRole === 'marshal') {
          this.input.setAngles(0, 0);
          this.hud.showToast(`TEE-OFF OVER — HUNT THE REAL MEDHAJS!`, 3.2);
        } else if (this.mode === 'playing') {
          this.hud.showToast(`${mTitle()} IS ON THE LOOSE!`, 3.0);
        }
      }
    });

    on('goldenPin', ({ hole }) => {
      const holeNum = typeof hole === 'number' ? hole : hole?.n;
      this.course.setGoldenPin(holeNum);
      this._appliedGoldenPin = holeNum;
      this.audio?.goldenPin();
      this.hud.showGoldenBanner(holeNum);
      const hObj = COURSE.HOLES.find((h) => h.n === holeNum);
      if (hObj) {
        const gy = COURSE.heightAt(hObj.cup.x, hObj.cup.z);
        this.fx.sparkle(hObj.cup.x, gy + 1.2, hObj.cup.z, '#FFE31A');
      }
    });

    on('ballHit', ({ x, z, power }) => {
      this.audio?.thwack(x, z, power ?? 0.7);
      const gy = COURSE.heightAt(x, z);
      this.fx.poof(x, gy + 0.05, z, '#FFFFFF');
    });

    on('ballLand', ({ surface, x, z }) => {
      const gy = COURSE.heightAt(x, z);
      if (surface === 'water') {
        this.audio?.splash(x, z);
        this.fx.splash(x, gy, z);
      } else if (surface === 'bunker') {
        this.audio?.sand(x, z);
        this.fx.sand(x, gy, z);
      } else {
        this.fx.poof(x, gy, z, '#F6F3EC');
      }
    });

    on('score', ({ points, hole, ball, kind, golden }) => {
      this.audio?.score(kind, golden);
      const labels = { green: 'GREEN!', birdie: 'BIRDIE!', ace: 'HOLE IN ONE!' };
      const lbl = labels[kind] || 'SCORE!';
      const bx = ball?.x ?? 0;
      const bz = ball?.z ?? 0;
      const gy = COURSE.heightAt(bx, bz);
      const txt = `+${points} ${lbl}${golden ? ' ★×2' : ''}`;
      this.fx.text(bx, gy + 1.9, bz, txt, golden ? '#FFE31A' : '#FFC62F', 2.0);
      this.fx.sparkle(bx, gy + 0.3, bz, golden ? '#FFE31A' : '#FFC62F');
      if (typeof this.hud.showScorePopup === 'function') {
        this.hud.showScorePopup({ points, hole, label: lbl, golden: Boolean(golden) });
      } else {
        this.hud.showToast(`HOLE ${hole}: ${txt}`, 2.8);
      }
    });

    on('ballSunk', ({ ball, hole }) => {
      const hObj = COURSE.HOLES.find((h) => h.n === hole);
      const x = ball?.x ?? hObj?.cup.x ?? 0;
      const z = ball?.z ?? hObj?.cup.z ?? 0;
      const gy = COURSE.heightAt(x, z);
      this.fx.sparkle(x, gy + 0.5, z, '#FFE31A');
      this._fxRing(x, z, 2.2, '#FFE31A', 1.1);
    });

    on('fart', ({ entity, x, z }) => {
      this.stats.fartsRipped++;
      this.audio?.fart(x, z);
      const gy = COURSE.heightAt(x, z);
      this.fx.fart(x, gy + (entity?.y || 0), z);
      // §D.12: Subtle camera jolt when farting locally or right next to camera
      const dist = Math.hypot(x - this.camera.position.x, z - this.camera.position.z);
      if (entity === this.world.human || dist < 12) {
        this._addShake(entity === this.world.human ? 0.085 : 0.05, 0.18);
      }
    });

    on('yips', ({ x, z }) => {
      this.audio?.yips(x, z);
      const gy = COURSE.heightAt(x, z);
      this.fx.text(x, gy + 2.1, z, 'FORE!! (YIPS)', '#FF9F1A', 1.5);
    });

    on('itchWarning', ({ entity }) => {
      if (entity === this.world.human) {
        this.audio?.itchWarn();
        this.hud.showToast('GOLF ITCH! HIT ANY BALL WITHIN 10s!', 2.6);
      }
    });

    on('mount', ({ entity }) => {
      if (!entity) return;
      this.audio?.horseMount(entity.x, entity.z);
      const gy = COURSE.heightAt(entity.x, entity.z);
      this.fx.poof(entity.x, gy + 0.3, entity.z, '#FFC62F');
    });

    on('dismount', ({ entity, bucked }) => {
      if (!entity) return;
      const gy = COURSE.heightAt(entity.x, entity.z);
      this.fx.poof(entity.x, gy + 0.3, entity.z, bucked ? '#FF4757' : '#FFFFFF');
      if (bucked && entity === this.world.human) {
        this.hud.showToast('AIR HORN BUCKED YOU OFF YOUR PONY!', 2.4);
      }
    });

    on('fore', ({ x, z }) => {
      this.audio?.fore(x, z);
      // §D.8: 20 m ring and text shown ONLY to Medhaj players; Marshal just hears it with direction
      if (this.world.humanRole !== 'marshal') {
        const gy = COURSE.heightAt(x, z);
        this._fxRing(x, z, CONFIG.medhaj.fore.radius, '#FFC62F', 0.9);
        this.fx.text(x, gy + 2.1, z, 'FORE!', '#FFE31A', 1.4);
      } else {
        this.hud.addNoiseCue('fore', x, z);
      }
    });

    on('horn', ({ x, z, radius }) => {
      this.audio?.horn(x, z);
      this._fxRing(x, z, radius || CONFIG.marshal.horn.radius, '#FF3B4F', 1.1);
      if (this.world.humanRole === 'marshal') {
        this._triggerHornAnim();
      }
      // §D.12: Subtle rumble shake on air horn
      const dist = Math.hypot(x - this.camera.position.x, z - this.camera.position.z);
      if (dist < 42) {
        const k = Math.max(0.25, 1 - dist / 42);
        this._addShake(0.11 * k, 0.28);
      }
    });

    on('shot', ({ projectile }) => {
      this.stats.shotsFired++;
      if (projectile) this.audio?.launcher(projectile.x, projectile.z);
      if (this.world.humanRole === 'marshal') {
        this.fpView?.fire();
        // §D.12: Crisp recoil punch on launcher fire
        this._addShake(0.085, 0.14, 0.032);
      }
    });

    on('shotMiss', ({ projectile, x, y, z } = {}) => {
      if (!Number.isFinite(x) || !Number.isFinite(z)) return;
      if (this._wasRecentProjHit(x, z)) return;
      const gy = COURSE.heightAt(x, z);
      const iy = Number.isFinite(y) ? Math.max(gy + 0.05, y) : gy + 0.05;

      // Finish the final trail segment right into the landing spot
      if (projectile && this.projMeshes.has(projectile.id)) {
        const entry = this.projMeshes.get(projectile.id);
        if (entry?.lastVis) {
          const sdx = x - entry.lastVis.x;
          const sdy = iy - entry.lastVis.y;
          const sdz = z - entry.lastVis.z;
          const segLen = Math.hypot(sdx, sdy, sdz);
          const steps = Math.max(1, Math.min(3, Math.ceil(segLen / 0.35)));
          for (let i = 1; i <= steps; i++) {
            const f = i / steps;
            const tx = entry.lastVis.x + sdx * f;
            const ty = entry.lastVis.y + sdy * f;
            const tz = entry.lastVis.z + sdz * f;
            this.fx.trail(tx, Math.max(COURSE.heightAt(tx, tz) + 0.06, ty), tz, 0.42);
          }
        }
      }

      if (COURSE.inWater(x, z) && iy - gy < 1.2) {
        this.fx.splash(x, gy, z);
        this.audio?.splash(x, z);
      } else if (iy - gy < 1.35) {
        const surf = COURSE.surfaceAt(x, z);
        if (surf === 'bunker') {
          this.fx.sand(x, gy, z);
          this._fxRing(x, z, 1.55, '#F0DEAC', 0.72);
        } else {
          // Soft "thup" turf puff + subtle ground ring on a miss
          this.fx.dust(x, gy, z, '#F6F2E4', 9);
          this._fxRing(x, z, 1.75, '#FBF6EA', 0.78);
        }
        this.audio?.projMiss(x, z);
      } else {
        // Elevated impact (tree trunk, foliage, clubhouse wall)
        this.fx.dust(x, iy - 0.08, z, '#F5F2E8', 6);
        this.audio?.projMiss(x, z);
      }
    });

    on('tag', ({ target, real, x, z, uid, name, disconnected }) => {
      const projVel = !disconnected ? this._recordProjHit(x, z) : null;
      const { dirX, dirZ } = !disconnected ? this._shotDirTo(x, z, projVel) : { dirX: 0, dirZ: 0 };
      const gy = COURSE.heightAt(x, z);
      const liftY = target?.y || 0;
      if (real) {
        const displayName = (name && name !== 'Player')
          ? name
          : this._getPlayerDisplayName(uid || target?.uid, 'MEDHAJ');
        const upperName = displayName.toUpperCase();

        const isMe = Boolean(
          target && (target === this.world.human || (this.myUid && (uid === this.myUid || target.uid === this.myUid)))
        );

        if (!disconnected) {
          this.stats.realsTagged++;
          this.audio?.bonk(x, z);
          this.fx.text(x, gy + 2.2, z, `BONK! ${upperName}`, '#FFE31A', 2.2);
          this.fx.sparkle(x, gy + 1.2, z, '#FFE31A');
          this._triggerBloodHit(x, gy + liftY + 1.15, z, { amount: 1.4, dirX, dirZ, fallback: 'confetti' });

          const entry = target ? this.medhajRigs.get(target.id) : null;
          if (entry) this.fx.stars(entry.rig.root, 6);

          // §D.12: 60 ms hit-stop + punchy camera shake on BONK
          const dist = Math.hypot(x - this.camera.position.x, z - this.camera.position.z);
          if (this.world.humanRole === 'marshal' || isMe || dist < 32) {
            this._hitStopT = 0.06;
            this._addShake(isMe ? 0.28 : 0.22, 0.32);
          }
        }

        const popupText = disconnected
          ? `${upperName} LEFT THE GAME!`
          : `${upperName} GOT BONKED!`;

        if (typeof this.hud.showBonkPopup === 'function') {
          this.hud.showBonkPopup(displayName, { disconnected, targetId: target?.id ?? null });
        } else {
          this.hud.showToast(popupText, 3.2);
        }
        if (this.world.humanRole === 'marshal' && !disconnected) {
          this.hud.flashHitMarker();
        }

        if (isMe && !this._humanTaggedNotified) {
          this._humanTaggedNotified = true;
          this.canSeeSpectateMarkers = true; // §D.5: Tagged players earn spectate rings/badges
          const taggedWorld = this.world;
          this.input.setActive(false);
          this.input.exitPointerLock(true);
          this._taggedTimer = setTimeout(() => {
            this._taggedTimer = null;
            if (!this.world || this.world !== taggedWorld || this.world.phase === 'ended' || this.mode === 'ending') return;
            this.startSpectating();
            this.cb.onHumanTagged?.({
              name: displayName,
              aliveTeammates: aliveReals(this.world).length,
              score: this.world.team.score,
              par: this.world.team.par,
              autoSpectating: true,
            });
          }, 260);
        }
      } else {
        this.stats.clonesBonked++;
        this.audio?.confetti(x, z);
        this.fx.confetti(x, gy, z);
        this._triggerBloodHit(x, gy + liftY + 1.1, z, { amount: 1.0, dirX, dirZ, fallback: 'none' });
        // §D.12: Shockwave ring on clone poof
        this._fxRing(x, z, 3.4, '#FFE31A', 0.55);
        this.fx.text(x, gy + 2.0, z, 'CLONE!', '#FF6FA6', 1.5);
        if (this.world.humanRole === 'marshal') {
          this.hud.flashHitMarker();
          this._addShake(0.09, 0.14);
          this.hud.showToast('POOF! THAT WAS A CLONE — SHOT WASTED!', 2.4);
        }
      }
    });

    on('flagPlaced', ({ flag }) => {
      this.audio?.flagPlace(flag.x, flag.z);
      this._fxRing(flag.x, flag.z, 2.4, '#FFE31A', 0.8);
      if (this.world.humanRole === 'marshal') {
        this._triggerFlagAnim();
      }
    });

    on('flagPing', ({ flag }) => {
      this._fxRing(flag.x, flag.z, 3.0, '#FF3B4F', 1.0);
      if (this.world.humanRole === 'marshal') {
        this.audio?.flagPing();
        this.hud.showToast('SPOTTER FLAG PING! CHECK MINIMAP', 2.4);
      }
    });

    on('cartEnter', () => this.audio?.uiClick());
    on('cartExit', () => this.audio?.uiClick());

    on('reveal', () => {
      if (this.world.humanRole === 'medhaj' && this.mode === 'playing') {
        const sec = CONFIG.medhaj.swing.revealMarshalSeconds;
        this.hud.showToast(`${mTitle()} REVEALED FOR ${sec}s!`, 2.0);
      }
    });

    // Note: main.js displays #net-status-banner for hostStalled and reason-specific toasts for swingRejected.
    on('swingRejected', () => {
      if (this.world.humanRole === 'medhaj' && this.mode === 'playing') {
        this.audio?.uiClick();
      }
    });

    // §C / §D.15: Viking Berserker events
    const onBerserkRoar = ({ entity, x, z } = {}) => {
      const bx = Number.isFinite(x) ? x : (entity?.x ?? 0);
      const bz = Number.isFinite(z) ? z : (entity?.z ?? 0);
      const gy = COURSE.heightAt(bx, bz);
      this.audio?.berserkRoar(bx, bz);
      this._fxRing(bx, bz, 6.0, '#FFC62F', 1.1);
      this.fx.sparkle(bx, gy + 1.4, bz, '#FFC62F');
      this.fx.text(bx, gy + 2.8, bz, 'BERSERK!', '#FFE31A', 2.2);
      this._addShake(0.14, 0.35);
      this.hud.showToast(
        this.world.humanRole === 'marshal'
          ? 'VIKING BERSERKER! CHECK MINIMAP — RUN OR HORN!'
          : 'VIKING BERSERKER UNLEASHED!',
        3.2
      );
    };
    on('berserk', onBerserkRoar);
    on('berserkStart', onBerserkRoar);
    on('berserkRoar', onBerserkRoar);

    const onBerserkArmor = ({ entity, x, z, kx, kz } = {}) => {
      const bx = Number.isFinite(x) ? x : (entity?.x ?? 0);
      const bz = Number.isFinite(z) ? z : (entity?.z ?? 0);
      const projVel = this._recordProjHit(bx, bz);
      const dir = Number.isFinite(kx) && Number.isFinite(kz) && Math.hypot(kx, kz) > 1e-3
        ? { dirX: kx, dirZ: kz }
        : this._shotDirTo(bx, bz, projVel);
      const gy = COURSE.heightAt(bx, bz);
      this.audio?.berserkArmor(bx, bz);
      this._fxRing(bx, bz, 3.0, '#FFC62F', 0.6);
      this.fx.sparkle(bx, gy + 1.3, bz, '#FFC62F');
      this._triggerBloodHit(bx, gy + (entity?.y || 0) + 1.55, bz, { amount: 0.6, dirX: dir.dirX, dirZ: dir.dirZ, fallback: 'poof' });
      this.fx.text(bx, gy + 2.5, bz, 'ARMOR HIT!', '#FFC62F', 1.6);
      this._addShake(0.15, 0.22);
      if (this.world.humanRole === 'marshal') {
        this.hud.flashHitMarker();
        this.hud.showToast('BERSERKER ARMOR BROKEN! SHOT REFUNDED — HIT AGAIN!', 2.6);
      }
    };
    on('berserkArmor', onBerserkArmor);
    on('armorHit', onBerserkArmor);

    const onTackle = ({ entity, marshal: mar, x, z } = {}) => {
      const tx = Number.isFinite(x) ? x : (mar?.x ?? this.world.marshal?.x ?? 0);
      const tz = Number.isFinite(z) ? z : (mar?.z ?? this.world.marshal?.z ?? 0);
      const gy = COURSE.heightAt(tx, tz);
      const attacker = entity || this.world.medhajs?.find((e) => e.berserk) || null;
      const dirX = attacker && Number.isFinite(attacker.x) ? tx - attacker.x : 0;
      const dirZ = attacker && Number.isFinite(attacker.z) ? tz - attacker.z : 0;
      this._lastTackleFxAt = performance.now();
      this.audio?.tackle(tx, tz);
      this._fxRing(tx, tz, 4.2, '#FF3B4F', 0.85);
      this._triggerBloodHit(tx, gy + 1.15, tz, { amount: 1.0, dirX, dirZ, fallback: 'poof' });
      this.fx.text(tx, gy + 2.4, tz, 'TACKLED!', '#FF3B4F', 2.0);
      if (this.marshalRig && this.marshalRig.root.visible) {
        this.fx.stars(this.marshalRig.root, CONFIG.berserk.marshalStunSeconds);
      }
      this._addShake(this.world.humanRole === 'marshal' ? 0.34 : 0.16, 0.42);
      if (this.world.humanRole === 'marshal') {
        if (this.settings.cartoonBlood !== false) {
          this.hud?.flashBloodSplat?.();
        }
        this.hud.showToast('TACKLED BY BERSERKER! STUNNED & -1 SHOT!', 2.6);
      } else {
        this.hud.showToast(`${mTitle()} GOT TACKLED!`, 2.6);
      }
    };
    on('berserkTackle', onTackle);
    on('tackle', onTackle);
    on('marshalStun', onTackle);

    on('noise', ({ kind, x, z }) => {
      const rangeMap = { thwack: 125, horn: 135, yips: 120, fart: 95, cart: 75, fore: 115 };
      const maxD = rangeMap[kind] ?? 110;
      const w = this.world;
      const lx = w?.humanRole === 'medhaj' && w.human ? w.human.x
        : w?.humanRole === 'marshal' && w.marshal ? w.marshal.x
        : this.camera.position.x;
      const lz = w?.humanRole === 'medhaj' && w.human ? w.human.z
        : w?.humanRole === 'marshal' && w.marshal ? w.marshal.z
        : this.camera.position.z;
      if (Math.hypot(x - lx, z - lz) <= maxD) {
        this.hud.addNoiseCue(kind, x, z);
      }
    });

    on('end', ({ result, stats: hostStats }) => {
      if (this.mode === 'ending' || this.mode === 'ended') return;

      // §D.7: Hold 2.5 s on the winning moment (slow-mo + banner) before results
      this.mode = 'ending';
      this._endBeatStart = performance.now();
      this.input.setActive(false);
      this.input.exitPointerLock(true);
      this.audio?.stopLoops();
      this._clearSpectateOverlays();

      const medhajsWon = result?.winner === 'medhajs';
      this.audio?.roundEnd(medhajsWon);
      this._addShake(0.14, 0.3);

      // Anchor slow-mo end camera focus around current action
      const focusEnt = this.world.human || this.world.marshal;
      if (focusEnt) {
        const fy = COURSE.heightAt(focusEnt.x, focusEnt.z);
        this._endBeatFocus.set(focusEnt.x, fy + 1.4, focusEnt.z);
      } else {
        this._endBeatFocus.copy(this.camera.position);
      }

      this.stats.elapsedPlay = Math.max(0, this.world.time - this._playStartTime);

      const players = hostStats?.players || this._buildFallbackPlayerStats();
      const finalStats = {
        ...(hostStats || {}),
        result,
        roundN: hostStats?.roundN ?? this.netRound?.n ?? 1,
        myUid: this.myUid,
        humanRole: this.world.humanRole,
        marshalVariant: hostStats?.marshalVariant || this.marshalVariant,
        teamScore: hostStats?.teamScore ?? this.world.team.score,
        par: hostStats?.par ?? this.world.team.par,
        elapsedPlay: hostStats?.elapsedPlay ?? this.stats.elapsedPlay,
        shotsFired: hostStats?.shotsFired ?? this.stats.shotsFired,
        shotsLeft: hostStats?.shotsLeft ?? (this.world.marshal ? this.world.marshal.shots : 0),
        clonesBonked: hostStats?.clonesBonked ?? this.stats.clonesBonked,
        realsTagged: hostStats?.realsTagged ?? this.stats.realsTagged,
        totalReals: hostStats?.totalReals ?? this.world.reals,
        fartsRipped: hostStats?.fartsRipped ?? this.stats.fartsRipped,
        players,
      };
      this._endBeatFinalStats = finalStats;

      this.hud.showEndBeat?.({
        winner: medhajsWon ? 'medhajs' : 'marshal',
        reason: result?.reason || '',
        marshalVariant: this.marshalVariant,
      });

      const endingWorld = this.world;
      const finishEndBeat = () => {
        this._endBeatTimer = null;
        if (!this.world || this.world !== endingWorld) return;
        this.mode = 'ended';
        if (typeof this.cb.onRoundEnd === 'function') {
          this.cb.onRoundEnd(finalStats);
        } else if (this.netHost && this.netSession?.endRound && this.netSession.phase === 'playing') {
          this.netSession.endRound(finalStats).catch(() => {});
        }
      };

      this._endBeatTimer = setTimeout(finishEndBeat, END_BEAT_MS);
    });
  }

  _buildFallbackPlayerStats() {
    const out = {};
    const round = this.netRound;
    if (!round) return out;
    if (round.marshalUid) {
      out[round.marshalUid] = {
        uid: round.marshalUid,
        name: this._getPlayerDisplayName(round.marshalUid, 'Marshal'),
        points: 0,
        farts: 0,
        tags: this.stats.realsTagged,
        bonks: this.stats.realsTagged,
        cloneBonks: this.stats.clonesBonked,
        clonesBonked: this.stats.clonesBonked,
        wasMarshal: true,
        tagged: false,
      };
    }
    for (const uid of round.medhajUids || []) {
      const ent = this.world?.net?.entityByUid?.get(uid);
      out[uid] = {
        uid,
        name: this._getPlayerDisplayName(uid, 'Medhaj'),
        points: ent?.points || 0,
        farts: 0,
        tags: 0,
        bonks: 0,
        cloneBonks: 0,
        clonesBonked: 0,
        wasMarshal: false,
        tagged: Boolean(ent?.tagged),
      };
    }
    return out;
  }

  _snapshotPrevs() {
    const w = this.world;
    if (!w) return;
    if (w.human && w.human.type === 'medhaj') {
      const e = this.medhajRigs.get(w.human.id);
      if (e) {
        e.prev.x = w.human.x;
        e.prev.y = w.human.y;
        e.prev.z = w.human.z;
        e.prev.yaw = w.human.yaw;
      }
    }
    if (w.marshal && w.marshal.controller === 'human') {
      this.marshalPrev.x = w.marshal.x;
      this.marshalPrev.z = w.marshal.z;
      this.marshalPrev.yaw = w.marshal.yaw;
      if (w.marshal.inCart) {
        const ce = this.cartRigs.get(w.marshal.inCart.id);
        if (ce) {
          ce.prev.x = w.marshal.inCart.x;
          ce.prev.z = w.marshal.inCart.z;
          ce.prev.yaw = w.marshal.inCart.yaw;
        }
      }
    }
    for (const p of w.projectiles) {
      const e = this.projMeshes.get(p.id);
      if (e) { e.prev.x = p.x; e.prev.y = p.y; e.prev.z = p.z; }
    }
  }

  _updateFrustum() {
    this.camera.updateMatrixWorld();
    this._projScreenMat.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    this._frustum.setFromProjectionMatrix(this._projScreenMat);
  }

  _syncEntities(dt, alpha = 1) {
    const w = this.world;
    if (!w) return;

    this._updateFrustum();
    const camX = this.camera.position.x;
    const camZ = this.camera.position.z;
    const high = this.course.quality === 'high';
    const frame = this._frameCount;
    const nowMs = performance.now();

    // 1. Medhajs (clones + remote humans + local human)
    const activeMedhajIds = this._activeMedhajIds;
    activeMedhajIds.clear();
    for (const m of w.medhajs) {
      activeMedhajIds.add(m.id);
      let entry = this.medhajRigs.get(m.id);
      if (!entry) {
        const rig = createMedhajRig({ helmet: this.settings.helmet });
        setObjectCastShadow(rig.root, high);
        this.roundGroup.add(rig.root);
        entry = {
          rig,
          prev: { x: m.x, y: m.y, z: m.z, yaw: m.yaw },
          castsShadow: high,
          lodSlot: m.id & 3,
          missedDt: 0,
          dustCd: 0,
          wasBerserk: false,
        };
        this.medhajRigs.set(m.id, entry);
      }

      const a = m.controller === 'human' ? alpha : 1;
      const rx = entry.prev.x + (m.x - entry.prev.x) * a;
      const ry = entry.prev.y + (m.y - entry.prev.y) * a;
      const rz = entry.prev.z + (m.z - entry.prev.z) * a;
      const ryaw = lerpAngle(entry.prev.yaw, m.yaw, a);

      if (m.controller !== 'human') {
        entry.prev.x = m.x;
        entry.prev.y = m.y;
        entry.prev.z = m.z;
        entry.prev.yaw = m.yaw;
      }

      // §F.1: Every rig sits on terrain heightAt(x, z), jumps added via setLift(y)
      const gy = COURSE.heightAt(rx, rz);
      entry.rig.root.position.set(rx, gy, rz);
      entry.rig.root.rotation.y = ryaw;
      entry.rig.setLift(ry);
      entry.rig.setMounted(m.mounted);

      // §C / §D.15: Berserker aura & exhausted slump fallback
      const isBerserk = Boolean(m.berserk && !m.tagged);
      entry.rig.setBerserk?.(isBerserk);
      if (isBerserk && !entry.wasBerserk) {
        this.audio?.berserkRoar(rx, rz);
        this._fxRing(rx, rz, 5.5, '#FFC62F', 1.0);
        this.fx.sparkle(rx, gy + 1.4, rz, '#FFC62F');
      }
      entry.wasBerserk = isBerserk;

      let pose = m.pose;
      if (m.exhausted && !m.tagged && !isBerserk && (!pose || pose === 'idle' || pose === 'walk')) {
        pose = 'exhausted';
      }
      entry.rig.setPose(pose, m.poseOpts);

      // §D.14: Distance-based shadow culling (>35 m) and off-screen / far (>70 m) rig update throttling
      const dist = Math.hypot(rx - camX, rz - camZ);
      if (high) {
        const wantShadow = dist < (entry.castsShadow ? SHADOW_CULL_OUT : SHADOW_CULL_IN);
        if (wantShadow !== entry.castsShadow) {
          entry.castsShadow = wantShadow;
          setObjectCastShadow(entry.rig.root, wantShadow);
        }
      }
      if (entry.rig.shadow) {
        entry.rig.shadow.visible = dist < 58;
      }

      const isLocal = m.controller === 'human';
      const cullR = isBerserk ? 3.2 : 2.2;
      this._cullSphere.center.set(rx, gy + 1.0, rz);
      this._cullSphere.radius = cullR;
      const inView = isLocal || this._frustum.intersectsSphere(this._cullSphere);

      if (dt > 0) {
        if (!inView) {
          entry.missedDt = Math.min(0.1, entry.missedDt + dt);
        } else if (!isLocal && dist > FAR_LOD_DIST && ((frame + entry.lodSlot) & 3) !== 0) {
          entry.missedDt = Math.min(0.1, entry.missedDt + dt);
        } else {
          entry.rig.update(Math.min(0.1, dt + entry.missedDt));
          entry.missedDt = 0;
        }
      } else if (isLocal) {
        entry.rig.update(0);
      }

      // §D.12: Dust puffs from horse hooves while riding (tan color, rate-limited)
      if (!this.paused && dt > 0 && m.mounted && !m.airborne && (m.speed || 0) > 2.2 && dist < 55 && inView) {
        entry.dustCd -= dt;
        if (entry.dustCd <= 0 && nowMs - this._globalDustAt >= 75) {
          entry.dustCd = 0.28;
          this._globalDustAt = nowMs;
          const bx = rx - Math.sin(ryaw) * 0.38;
          const bz = rz - Math.cos(ryaw) * 0.38;
          const by = COURSE.heightAt(bx, bz);
          if (typeof this.fx.dust === 'function') {
            this.fx.dust(bx, by, bz, '#D9C59A', 5);
          } else {
            this.fx.poof(bx, by + 0.04, bz, '#C9B182');
          }
        }
      }
    }
    for (const [id, entry] of this.medhajRigs) {
      if (!activeMedhajIds.has(id)) {
        entry.rig.dispose?.();
        this.medhajRigs.delete(id);
        const ov = this.spectateOverlays.get(id);
        if (ov) {
          disposeSpectateOverlay(ov);
          this.spectateOverlays.delete(id);
        }
      }
    }

    // 2. Marshal 3rd-person rig (§D.1 variant from meta.round.marshalVariant, §F.1 terrain heightAt)
    if (w.marshal) {
      if (!this.marshalRig || this.marshalRigVariant !== this.marshalVariant) {
        if (this.marshalRig) this.marshalRig.dispose?.();
        this.marshalRig = createMarshalRig({ variant: this.marshalVariant });
        this.marshalRigVariant = this.marshalVariant;
        this._marshalCastsShadow = high;
        setObjectCastShadow(this.marshalRig.root, high);
        this.roundGroup.add(this.marshalRig.root);
        this.marshalPrev.x = w.marshal.x;
        this.marshalPrev.z = w.marshal.z;
        this.marshalPrev.yaw = w.marshal.yaw;
      }
      const m = w.marshal;
      const stunned = Number.isFinite(m.stunnedUntil) && w.time < m.stunnedUntil;
      if (stunned && !this._wasMarshalStunned) {
        this.audio?.tackle(m.x, m.z);
        if (this.marshalRig.root.visible) {
          this.fx.stars(this.marshalRig.root, Math.max(0.5, m.stunnedUntil - w.time));
        }
        if (nowMs - this._lastTackleFxAt > 800) {
          this._lastTackleFxAt = nowMs;
          const attacker = w.medhajs?.find((e) => e.berserk) || null;
          const dirX = attacker && Number.isFinite(attacker.x) ? m.x - attacker.x : 0;
          const dirZ = attacker && Number.isFinite(attacker.z) ? m.z - attacker.z : 0;
          this._triggerBloodHit(m.x, COURSE.heightAt(m.x, m.z) + 1.15, m.z, { amount: 1.0, dirX, dirZ, fallback: 'poof' });
          if (w.humanRole === 'marshal' && this.settings.cartoonBlood !== false) {
            this.hud?.flashBloodSplat?.();
          }
        }
        if (w.humanRole === 'marshal') {
          this._addShake(0.32, 0.4);
        }
      }
      this._wasMarshalStunned = stunned;

      const showBody = w.humanRole !== 'marshal';
      this.marshalRig.root.visible = showBody;
      if (showBody) {
        const gy = COURSE.heightAt(m.x, m.z);
        this.marshalRig.root.position.set(m.x, gy, m.z);
        this.marshalRig.root.rotation.y = m.yaw;
        this.marshalRig.setPose(stunned ? 'stunned' : m.pose, m.poseOpts);
        if (high) {
          const dist = Math.hypot(m.x - camX, m.z - camZ);
          const wantShadow = dist < (this._marshalCastsShadow ? SHADOW_CULL_OUT : SHADOW_CULL_IN);
          if (wantShadow !== this._marshalCastsShadow) {
            this._marshalCastsShadow = wantShadow;
            setObjectCastShadow(this.marshalRig.root, wantShadow);
          }
        }
        this.marshalRig.update(dt);
      }
    }

    // 3. Golf Carts (§F.1 terrain heightAt + gentle slope pitch/roll)
    const activeCartIds = this._activeCartIds;
    activeCartIds.clear();
    const localDrivenCart = w.humanRole === 'marshal' && w.marshal ? w.marshal.inCart : null;
    let loudestCart = null;
    let loudestScore = 0;
    for (const c of w.carts) {
      activeCartIds.add(c.id);
      let entry = this.cartRigs.get(c.id);
      if (!entry) {
        const rig = createCartRig();
        setObjectCastShadow(rig.root, high);
        this.roundGroup.add(rig.root);
        entry = { rig, prev: { x: c.x, z: c.z, yaw: c.yaw }, castsShadow: high };
        this.cartRigs.set(c.id, entry);
      }
      const a = c === localDrivenCart ? alpha : 1;
      const rx = entry.prev.x + (c.x - entry.prev.x) * a;
      const rz = entry.prev.z + (c.z - entry.prev.z) * a;
      const ryaw = lerpAngle(entry.prev.yaw, c.yaw, a);
      if (a === 1) {
        entry.prev.x = c.x;
        entry.prev.z = c.z;
        entry.prev.yaw = c.yaw;
      }
      const gy = COURSE.heightAt(rx, rz);
      entry.rig.root.position.set(rx, gy, rz);

      // Pitch & roll slightly to terrain slope
      const fx = Math.sin(ryaw);
      const fz = Math.cos(ryaw);
      const hFront = COURSE.heightAt(rx + fx * 1.0, rz + fz * 1.0);
      const hBack = COURSE.heightAt(rx - fx * 1.0, rz - fz * 1.0);
      const hLeft = COURSE.heightAt(rx + fz * 0.65, rz - fx * 0.65);
      const hRight = COURSE.heightAt(rx - fz * 0.65, rz + fx * 0.65);
      const slopePitch = Math.max(-0.28, Math.min(0.28, Math.atan2(hBack - hFront, 2.0)));
      const slopeRoll = Math.max(-0.24, Math.min(0.24, Math.atan2(hLeft - hRight, 1.3)));
      entry.rig.root.rotation.order = 'YXZ';
      entry.rig.root.rotation.set(slopePitch, ryaw, slopeRoll);

      if (high) {
        const dist = Math.hypot(rx - camX, rz - camZ);
        const wantShadow = dist < (entry.castsShadow ? SHADOW_CULL_OUT : SHADOW_CULL_IN);
        if (wantShadow !== entry.castsShadow) {
          entry.castsShadow = wantShadow;
          setObjectCastShadow(entry.rig.root, wantShadow);
        }
      }

      entry.rig.update(dt, c.speed || 0);

      if (c.driver !== null || Math.abs(c.speed) > 0.3) {
        const d = Math.hypot(c.x - camX, c.z - camZ);
        const sc = (1 + Math.abs(c.speed)) / (1 + d * 0.1);
        if (sc > loudestScore) {
          loudestScore = sc;
          loudestCart = c;
        }
      }
    }
    for (const [id, entry] of this.cartRigs) {
      if (!activeCartIds.has(id)) {
        entry.rig.dispose?.();
        this.cartRigs.delete(id);
      }
    }

    if (loudestCart && !this.paused && this.mode !== 'ending') {
      this.audio?.updateCartEngine(true, loudestCart.x, loudestCart.z, loudestCart.speed);
    } else {
      this.audio?.updateCartEngine(false, 0, 0, 0);
    }

    // 4. Golf Balls + Trail FX + Medhaj-only Lie Markers (§D.11, §F.1)
    const activeBallIds = this._activeBallIds;
    activeBallIds.clear();
    const showLieMarkers =
      this.mode === 'playing' &&
      w.humanRole === 'medhaj' &&
      Boolean(w.human && !w.human.tagged);
    const hx = w.human?.x ?? 0;
    const hz = w.human?.z ?? 0;

    for (const b of w.balls) {
      activeBallIds.add(b.id);
      let entry = this.ballMeshes.get(b.id);
      if (!entry) {
        const mesh = createBallMesh();
        this.roundGroup.add(mesh);
        entry = { mesh, prev: { x: b.x, y: b.y, z: b.z }, trailT: 0 };
        this.ballMeshes.set(b.id, entry);
      }
      entry.mesh.visible = b.state !== 'gone';
      const rx = b.x;
      const rz = b.z;
      const gy = COURSE.heightAt(rx, rz);
      const ballY = b.state === 'lie' ? gy + 0.07 : Math.max(gy + 0.07, (b.y || 0) + 0.07);
      entry.mesh.position.set(rx, ballY, rz);

      if (b.trailVisible && (b.state === 'flight' || b.state === 'roll') && dt > 0) {
        entry.trailT += dt;
        if (entry.trailT >= 0.03) {
          entry.trailT = 0;
          this.fx.trail(rx, Math.max(gy + 0.08, ballY), rz, CONFIG.ball.trailFadeSeconds);
        }
      }

      // §D.11: Lie marker under lying balls, visible ONLY to Medhaj within 10 m, pulsing
      if (showLieMarkers && b.state === 'lie') {
        const dH = Math.hypot(rx - hx, rz - hz);
        if (dH <= LIE_MARKER_RANGE) {
          let marker = this.lieMarkers.get(b.id);
          if (!marker) {
            marker = createLieMarker();
            this.roundGroup.add(marker);
            this.lieMarkers.set(b.id, marker);
          }
          marker.visible = true;
          const surf = COURSE.surfaceAt(rx, rz);
          const liftY = surf === 'rough' ? 0.12 : 0.055;
          marker.position.set(rx, gy + liftY, rz);
          // Match hill slope so the ring never clips into terrain on mounds
          const sx = (COURSE.heightAt(rx + 0.25, rz) - COURSE.heightAt(rx - 0.25, rz)) / 0.5;
          const sz = (COURSE.heightAt(rx, rz + 0.25) - COURSE.heightAt(rx, rz - 0.25)) / 0.5;
          marker.rotation.set(Math.atan(sz), 0, -Math.atan(sx));
          const pulse = 1.42 + Math.sin(this._elapsed * 4.8 + b.id * 1.1) * 0.22;
          marker.scale.setScalar(pulse);
          const distFade = dH <= 6.5 ? 1 : Math.max(0, 1 - (dH - 6.5) / (LIE_MARKER_RANGE - 6.5));
          marker.material.opacity = (0.64 + 0.24 * Math.sin(this._elapsed * 4.8 + b.id * 1.1)) * distFade;
        } else {
          const marker = this.lieMarkers.get(b.id);
          if (marker) marker.visible = false;
        }
      } else {
        const marker = this.lieMarkers.get(b.id);
        if (marker) marker.visible = false;
      }
    }
    for (const [id, entry] of this.ballMeshes) {
      if (!activeBallIds.has(id)) {
        this.roundGroup.remove(entry.mesh);
        this.ballMeshes.delete(id);
      }
    }
    for (const [id, marker] of this.lieMarkers) {
      if (!activeBallIds.has(id)) {
        marker.removeFromParent();
        marker.material?.dispose?.();
        this.lieMarkers.delete(id);
      }
    }

    // 5. Marshal Launcher Projectiles (bright white ball, smooth fading trail, FP muzzle-to-parabola blend)
    const activeProjIds = this._activeProjIds;
    activeProjIds.clear();
    const camY = this.camera.position.y;
    const isMarshalOwner = w.humanRole === 'marshal';
    for (const p of w.projectiles) {
      if (p.dead) continue;
      activeProjIds.add(p.id);
      let entry = this.projMeshes.get(p.id);
      if (!entry) {
        const mesh = createBallMesh();
        mesh.frustumCulled = false;
        mesh.scale.setScalar(1.75);
        this.roundGroup.add(mesh);

        // For the Marshal's own shot in first person, visually emerge from the lower-right launcher muzzle
        // and ease smoothly onto the exact physics parabola so the drop reads clearly from frame 1.
        let muzzleOff = null;
        let blendDur = 0.22;
        if (isMarshalOwner && this.mode === 'playing' && (!w.marshal || p.ownerId === w.marshal.id || p.ownerId == null)) {
          const zoomed = Boolean(w.marshal?.zoom);
          this._projCamRight.setFromMatrixColumn(this.camera.matrixWorld, 0).normalize();
          this._projCamUp.setFromMatrixColumn(this.camera.matrixWorld, 1).normalize();
          this._projCamFwd.setFromMatrixColumn(this.camera.matrixWorld, 2).negate().normalize();
          const rOff = zoomed ? 0 : 0.34;
          const uOff = zoomed ? -0.10 : -0.18;
          const fOff = zoomed ? 0.50 : 0.50;
          blendDur = zoomed ? 0.16 : 0.22;
          muzzleOff = {
            x: this._projCamRight.x * rOff + this._projCamUp.x * uOff + this._projCamFwd.x * fOff,
            y: this._projCamRight.y * rOff + this._projCamUp.y * uOff + this._projCamFwd.y * fOff,
            z: this._projCamRight.z * rOff + this._projCamUp.z * uOff + this._projCamFwd.z * fOff,
          };
        }

        entry = {
          mesh,
          prev: { x: p.x, y: p.y, z: p.z },
          age: 0,
          muzzleOff,
          blendDur,
          lastVis: null,
        };
        this.projMeshes.set(p.id, entry);
      }

      if (dt > 0) entry.age += dt;
      const a = isMarshalOwner ? alpha : 1;
      const rx = entry.prev.x + (p.x - entry.prev.x) * a;
      const ry = entry.prev.y + (p.y - entry.prev.y) * a;
      const rz = entry.prev.z + (p.z - entry.prev.z) * a;
      if (!isMarshalOwner) {
        entry.prev.x = p.x;
        entry.prev.y = p.y;
        entry.prev.z = p.z;
      }

      let vx = rx;
      let vy = ry;
      let vz = rz;
      if (entry.muzzleOff && entry.age < entry.blendDur) {
        const u = 1 - entry.age / entry.blendDur;
        const k = u * u;
        vx += entry.muzzleOff.x * k;
        vy += entry.muzzleOff.y * k;
        vz += entry.muzzleOff.z * k;
      }
      const minY = COURSE.heightAt(vx, vz) + 0.08;
      vy = Math.max(minY, vy);
      entry.mesh.position.set(vx, vy, vz);

      // Distance-adaptive scale keeps the white ball crisp at the muzzle and clearly readable at 40-80 m
      const camDist = Math.hypot(vx - camX, vy - camY, vz - camZ);
      entry.mesh.scale.setScalar(Math.min(3.2, 1.55 + camDist * 0.03));

      // Short fading white trail interpolated smoothly along the path every frame for every player.
      // For Marshal's own shot, skip the first ~3.2 m right in front of the lens so puffs never clutter the crosshair
      // (fpView already renders the muzzle puff/ring at the barrel tip).
      const allowTrail = !entry.muzzleOff || camDist > 3.2;
      if (dt > 0) {
        if (!entry.lastVis) {
          if (allowTrail) this.fx.trail(vx, vy, vz, 0.42);
          entry.lastVis = { x: vx, y: vy, z: vz };
        } else {
          if (allowTrail) {
            const sdx = vx - entry.lastVis.x;
            const sdy = vy - entry.lastVis.y;
            const sdz = vz - entry.lastVis.z;
            const segLen = Math.hypot(sdx, sdy, sdz);
            const steps = Math.max(1, Math.min(8, Math.ceil(segLen / 0.34)));
            for (let i = 1; i <= steps; i++) {
              const f = i / steps;
              const tx = entry.lastVis.x + sdx * f;
              const ty = entry.lastVis.y + sdy * f;
              const tz = entry.lastVis.z + sdz * f;
              if (entry.muzzleOff && Math.hypot(tx - camX, ty - camY, tz - camZ) <= 3.2) continue;
              this.fx.trail(tx, Math.max(COURSE.heightAt(tx, tz) + 0.06, ty), tz, 0.42);
            }
          }
          entry.lastVis.x = vx;
          entry.lastVis.y = vy;
          entry.lastVis.z = vz;
        }
      } else if (!entry.lastVis) {
        entry.lastVis = { x: vx, y: vy, z: vz };
      }
    }
    for (const [id, entry] of this.projMeshes) {
      if (!activeProjIds.has(id)) {
        this.roundGroup.remove(entry.mesh);
        this.projMeshes.delete(id);
      }
    }

    // 6. Spotter Flags (§F.1 terrain heightAt)
    const activeFlagIds = this._activeFlagIds;
    activeFlagIds.clear();
    for (const f of w.flags) {
      activeFlagIds.add(f.id);
      let obj = this.flagMeshes.get(f.id);
      if (!obj) {
        obj = createSpotterFlag();
        setObjectCastShadow(obj, high);
        this.roundGroup.add(obj);
        this.flagMeshes.set(f.id, obj);
      }
      obj.position.set(f.x, COURSE.heightAt(f.x, f.z), f.z);
      const pinged = f.pingedUntil > w.time;
      const fm = obj.userData.flagMesh;
      if (fm) {
        fm.rotation.z = pinged ? Math.sin(this._elapsed * 22) * 0.28 : Math.sin(this._elapsed * 2.5 + f.id) * 0.04;
      }
    }
    for (const [id, obj] of this.flagMeshes) {
      if (!activeFlagIds.has(id)) {
        this.roundGroup.remove(obj);
        this.flagMeshes.delete(id);
      }
    }

    // Horse gallop hoof audio for nearest moving rider
    if (!this.paused && dt > 0) {
      this._gallopTimer -= dt;
      if (this._gallopTimer <= 0) {
        let bestRider = null;
        let bestD = 34;
        for (const m of w.medhajs) {
          if (!m.mounted || m.airborne || m.speed < 2.2) continue;
          const d = Math.hypot(m.x - camX, m.z - camZ);
          if (d < bestD) { bestD = d; bestRider = m; }
        }
        if (bestRider) {
          this.audio?.horseGallop(bestRider.x, bestRider.z);
          this._gallopTimer = 0.22;
        }
      }
    }
  }

  /**
   * §D.5: Spectate ground-rings + name badges over alive real Medhajs.
   * Shown ONLY to players who were in the round and got tagged (anti-wallhack for mid-round joiners).
   */
  _syncSpectateOverlays() {
    if (this.mode !== 'spectate' || !this.world || !this.canSeeSpectateMarkers) {
      if (this.spectateOverlays.size > 0) this._clearSpectateOverlays();
      return;
    }

    const activeSpecIds = this._activeSpecIds;
    activeSpecIds.clear();
    const alive = aliveReals(this.world);
    const pulse = 1 + Math.sin(this._elapsed * 5.0) * 0.08;

    for (let i = 0; i < alive.length; i++) {
      const m = alive[i];
      activeSpecIds.add(m.id);
      const isTarget = m.id === this.spectateTargetId;
      const name = this._getPlayerDisplayName(m.uid, `MEDHAJ #${i + 1}`);
      let ov = this.spectateOverlays.get(m.id);

      if (!ov || ov.name !== name || ov.isTarget !== isTarget) {
        if (ov) disposeSpectateOverlay(ov);
        ov = createSpectateOverlay(name, isTarget);
        this.roundGroup.add(ov.group);
        this.spectateOverlays.set(m.id, ov);
      }

      const rigEntry = this.medhajRigs.get(m.id);
      const px = rigEntry ? rigEntry.rig.root.position.x : m.x;
      const pz = rigEntry ? rigEntry.rig.root.position.z : m.z;
      const gy = COURSE.heightAt(px, pz);
      const lift = m.y || 0;
      const headOffset = m.berserk ? 3.35 : 2.38;

      ov.group.position.set(px, gy, pz);
      ov.ring.scale.setScalar(pulse * (m.berserk ? 1.45 : 1));
      if (ov.innerRing) ov.innerRing.scale.setScalar((2 - pulse) * (m.berserk ? 1.45 : 1));
      ov.tag.sprite.position.y = lift + headOffset;

      const dist = this.camera.position.distanceTo(ov.group.position);
      const tagScale = Math.max(0.85, Math.min(2.6, dist / 10));
      ov.tag.sprite.scale.set(2.3 * tagScale, 0.575 * tagScale, 1);
    }

    for (const [id, ov] of this.spectateOverlays) {
      if (!activeSpecIds.has(id)) {
        disposeSpectateOverlay(ov);
        this.spectateOverlays.delete(id);
      }
    }
  }

  _updateLandingPreview() {
    const w = this.world;
    const h = w?.human;
    const arcGroup = this.landingMarker.userData.arcGroup;
    const show =
      this.mode === 'playing' &&
      w &&
      w.humanRole === 'medhaj' &&
      h &&
      !h.tagged &&
      h.swing;

    if (!show) {
      this.landingMarker.visible = false;
      arcGroup.visible = false;
      return;
    }

    const sc = CONFIG.medhaj.swing;
    const hold = Math.max(0, h.swing.hold || 0);
    const power01 = Math.max(0, Math.min(1, (hold - sc.minHold) / (sc.maxHold - sc.minHold)));
    const ox = h.swing.ball ? h.swing.ball.x : h.x;
    const oz = h.swing.ball ? h.swing.ball.z : h.z;
    const oy = COURSE.heightAt(ox, oz);
    const aimYaw = this.input.yaw;

    const land = predictLanding(power01, aimYaw, ox, oz);
    const landY = COURSE.heightAt(land.x, land.z);
    this.landingMarker.position.set(land.x, landY, land.z);
    this.landingMarker.visible = true;
    const pulse = 1 + Math.sin(this._elapsed * 8) * 0.08;
    this.landingMarker.userData.ring.scale.setScalar(pulse);

    const carry = Math.hypot(land.x - ox, land.z - oz);
    const launchRad = (CONFIG.ball.launchAngleDeg * Math.PI) / 180;
    const apex = (carry * Math.tan(launchRad)) * 0.25;
    const dots = this.landingMarker.userData.arcDots;
    arcGroup.visible = true;
    for (let i = 0; i < dots.length; i++) {
      const t = (i + 1) / (dots.length + 1);
      const px = ox + (land.x - ox) * t;
      const pz = oz + (land.z - oz) * t;
      const baseLine = oy + (landY - oy) * t;
      const py = Math.max(COURSE.heightAt(px, pz) + 0.14, baseLine + 0.1 + 4 * apex * t * (1 - t));
      dots[i].position.set(px, py, pz);
    }
  }

  _applyCameraShake(dt) {
    let sx = 0;
    let sy = 0;
    let roll = 0;
    let pitchKick = this._shake.pitchKick;
    if (this._shake.time > 0) {
      this._shake.time = Math.max(0, this._shake.time - dt);
      const k = this._shake.time / this._shake.dur;
      const amp = this._shake.mag * k * k;
      sx = Math.sin(this._elapsed * 61.3) * amp;
      sy = Math.cos(this._elapsed * 73.7) * amp * 0.85;
      roll = Math.sin(this._elapsed * 47.1) * amp * 0.22;
      if (this._shake.time <= 0) this._shake.mag = 0;
    }
    if (this._shake.pitchKick > 0.0005) {
      this._shake.pitchKick *= Math.exp(-dt * 14);
    } else {
      this._shake.pitchKick = 0;
    }
    return { sx, sy, roll, pitchKick };
  }

  _updateCamera(dt, alpha = 1) {
    const shake = this._applyCameraShake(dt);

    // §D.13: Hero lineup camera for Title / Lobby attract mode
    if (this.mode === 'attract' || !this.world) {
      if (this.attractGroup) {
        this.attractGroup.visible = true;
        for (const item of this._attractRigs) {
          if (item.kind === 'cart') item.rig.update?.(dt, 0);
          else item.rig.update?.(dt);
        }
      }
      const swayX = Math.sin(this._elapsed * 0.35) * 0.65;
      const swayY = Math.sin(this._elapsed * 0.5) * 0.08;
      this.camera.position.set(swayX, 2.05 + swayY, 22.8);
      this.camera.lookAt(0, 1.38, 15.2);
      if (Math.abs(this.camera.fov - 52) > 0.1) {
        this.camera.fov = 52;
        this.camera.updateProjectionMatrix();
      }
      this.course.setShadowFocus?.(0, 16);
      return;
    }

    if (this.attractGroup) this.attractGroup.visible = false;
    const w = this.world;

    // 1. Marshal first-person camera (§F.1 eye = 1.7 + heightAt, §G fpView)
    if (w.humanRole === 'marshal' && w.marshal && (this.mode === 'playing' || this.mode === 'ending')) {
      const m = w.marshal;
      const stunned = Number.isFinite(m.stunnedUntil) && w.time < m.stunnedUntil;
      this.input.setStunned?.(stunned);

      // Sync cart turn smoothly into Marshal camera yaw while driving (mouse look stays independent)
      if (m.inCart && m.cartT <= 0) {
        if (this._prevCartYaw !== null) {
          const dYaw = angleDiff(this._prevCartYaw, m.inCart.yaw);
          if (Math.abs(dYaw) > 1e-5) {
            this.input.yaw += dYaw;
          }
        }
        this._prevCartYaw = m.inCart.yaw;
      } else {
        this._prevCartYaw = null;
      }

      const rx = this.marshalPrev.x + (m.x - this.marshalPrev.x) * alpha;
      const rz = this.marshalPrev.z + (m.z - this.marshalPrev.z) * alpha;
      const groundY = COURSE.heightAt(rx, rz);

      let yaw = this.input.yaw;
      let pitch = this.input.pitch;
      let eyeY = groundY + (m.inCart ? 1.48 : CONFIG.marshal.eyeHeight);
      let focusX = rx;
      let focusZ = rz;

      if (w.phase === 'teeoff') {
        yaw = COURSE.MARSHAL_START.yaw;
        pitch = 0.08;
        focusX = COURSE.MARSHAL_START.x;
        focusZ = COURSE.MARSHAL_START.z;
        const startGroundY = COURSE.heightAt(focusX, focusZ);
        this.camera.position.set(focusX, startGroundY + CONFIG.marshal.eyeHeight, focusZ);
      } else {
        if (!m.inCart && m.speed > 0.3) {
          this._bobPhase += dt * (m.sprinting ? 12 : 8);
          eyeY += Math.sin(this._bobPhase) * (m.sprinting ? 0.055 : 0.032);
        }
        if (stunned) {
          // Subtle dizzy head sway while tackled
          eyeY -= 0.22;
          shake.roll += Math.sin(this._elapsed * 6.5) * 0.07;
        }
        this.camera.position.set(rx + shake.sx * 0.35, eyeY + shake.sy * 0.35, rz);
      }

      // SPEC facing convention: forward = (sin yaw, cos yaw). Three camera looks down -Z, so rotY = yaw + PI.
      this.camera.rotation.set(
        Math.max(-1.35, Math.min(1.35, pitch + shake.pitchKick)),
        yaw + Math.PI,
        shake.roll,
        'YXZ'
      );

      const targetFov = m.zoom && !m.inCart && w.phase === 'play' ? ZOOM_FOV : BASE_FOV;
      if (Math.abs(this.camera.fov - targetFov) > 0.05) {
        this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 14);
        this.camera.updateProjectionMatrix();
      }

      // §G: Update dedicated first-person POV hands/launcher/horn/wheel (with look sway)
      if (this.fpView && w.phase !== 'teeoff') {
        const safeDt = Math.max(0.001, dt);
        const steerTarget = m.inCart ? this._lastCartSteer : 0;
        this._smoothCartSteer += (steerTarget - this._smoothCartSteer) * (1 - Math.exp(-safeDt * 10));
        const lookDX = this._prevFpYaw !== null ? angleDiff(this._prevFpYaw, yaw) / safeDt : 0;
        const lookDY = this._prevFpPitch !== null ? (pitch - this._prevFpPitch) / safeDt : 0;
        this._prevFpYaw = yaw;
        this._prevFpPitch = pitch;

        this._camQuatInv.copy(this.camera.quaternion).invert();
        this._sunDirLocal.copy(this._sunDirWorld).applyQuaternion(this._camQuatInv);
        if (this._sunDirLocal.z < 0.15) this._sunDirLocal.z = 0.15;
        this.fpView.setSunDirection(this._sunDirLocal);
        this.fpView.update(dt, {
          speed: m.speed || 0,
          sprinting: Boolean(m.sprinting),
          zoom: Boolean(m.zoom && !m.inCart && w.phase === 'play'),
          driving: Boolean(m.inCart),
          steer: this._smoothCartSteer,
          stunned,
          shotsLeft: m.shots ?? 0,
          lookDX,
          lookDY,
        });
      }

      this.course.setShadowFocus?.(focusX, focusZ);
      this.audio?.setListener(this.camera.position.x, eyeY, this.camera.position.z, yaw);
      return;
    }

    // 2. Medhaj 3rd-person orbit camera (or Spectate / Ending camera)
    let target = w.human;
    if (this.mode === 'spectate' || !target) {
      const alive = aliveReals(w);
      target = alive.find((e) => e.id === this.spectateTargetId) || alive[0] || w.human || w.marshal;
      if (target && target.type === 'medhaj') this.spectateTargetId = target.id;
    }
    if (!target) {
      this.course.setShadowFocus?.(0, 0);
      return;
    }

    const entry = target.type === 'medhaj' ? this.medhajRigs.get(target.id) : null;
    const isOwned = target.controller === 'human';
    const tx = entry && isOwned ? entry.prev.x + (target.x - entry.prev.x) * alpha : target.x;
    const lift = entry && isOwned ? entry.prev.y + (target.y - entry.prev.y) * alpha : (target.y || 0);
    const tz = entry && isOwned ? entry.prev.z + (target.z - entry.prev.z) * alpha : target.z;
    const tGround = COURSE.heightAt(tx, tz);
    const isBerserk = Boolean(target.berserk && !target.tagged);
    const ty = tGround + lift + (isBerserk ? 2.05 : 1.45);

    let yaw = this.input.yaw;
    const pitch = this.input.pitch;
    const dist = this.input.orbitDist + (isBerserk ? 1.8 : 0);

    // Subtle slow dramatic pan during 2.5 s end-of-round beat
    if (this.mode === 'ending') {
      const beatSec = (performance.now() - this._endBeatStart) * 0.001;
      yaw += beatSec * 0.25;
    }

    const cp = Math.cos(pitch);
    const fx = Math.sin(yaw) * cp;
    const fy = Math.sin(pitch);
    const fz = Math.cos(yaw) * cp;

    const camX = tx - fx * dist + shake.sx;
    const camZ = tz - fz * dist;

    // §F.1: 3rd-person camera never goes under terrain (check endpoint + 2 mid-samples)
    const camGround = COURSE.heightAt(camX, camZ);
    const mid1Ground = COURSE.heightAt(tx - fx * dist * 0.65, tz - fz * dist * 0.65);
    const mid2Ground = COURSE.heightAt(tx - fx * dist * 0.35, tz - fz * dist * 0.35);
    const minCamY = Math.max(camGround + 0.68, mid1Ground + 0.55, mid2Ground + 0.45);
    const camY = Math.max(minCamY, ty - fy * dist + 0.55) + shake.sy;

    const lookX = tx + fx * 3;
    const lookZ = tz + fz * 3;
    const lookY = Math.max(COURSE.heightAt(lookX, lookZ) + 0.4, ty + fy * 2.2);

    this.camera.position.set(camX, camY, camZ);
    this.camera.lookAt(lookX, lookY, lookZ);
    if (Math.abs(shake.roll) > 0.0005) {
      this.camera.rotation.z += shake.roll;
    }

    if (Math.abs(this.camera.fov - BASE_FOV) > 0.05) {
      this.camera.fov = BASE_FOV;
      this.camera.updateProjectionMatrix();
    }

    this.course.setShadowFocus?.(tx, tz);
    this.audio?.setListener(tx, ty, tz, yaw);
  }

  _projectMarshalForReveal() {
    const w = this.world;
    if (!w || w.humanRole !== 'medhaj' || this.mode !== 'playing' || !w.marshal) return null;
    if (w.marshal.revealedUntil <= w.time) return null;

    const gy = COURSE.heightAt(w.marshal.x, w.marshal.z);
    const v = this._projVec.set(w.marshal.x, gy + 2.25, w.marshal.z);
    v.project(this.camera);
    const inFront = v.z >= -1 && v.z <= 1;
    const x = (v.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-v.y * 0.5 + 0.5) * window.innerHeight;
    const out = this._revealScreenPos;
    out.x = Math.max(24, Math.min(window.innerWidth - 24, x));
    out.y = Math.max(54, Math.min(window.innerHeight - 24, y));
    out.inFront = inFront;
    return out;
  }

  _updateHud() {
    const w = this.world;
    if (!w || this.mode === 'attract') return;

    let nearbyBall = null;
    let nearbyCart = null;
    let lx = this.camera.position.x;
    let lz = this.camera.position.z;

    if (w.humanRole === 'medhaj' && w.human && this.mode === 'playing') {
      lx = w.human.x;
      lz = w.human.z;
      if (!w.human.tagged && !w.human.swing && !w.human.berserk && !w.human.exhausted) {
        nearbyBall = nearestLyingBall(w, w.human.x, w.human.z, CONFIG.medhaj.swing.range);
      }
    } else if (w.humanRole === 'marshal' && w.marshal) {
      lx = w.marshal.x;
      lz = w.marshal.z;
      if (!w.marshal.inCart) {
        let bestD = CONFIG.marshal.cart.interactRange;
        for (const c of w.carts) {
          if (c.driver !== null) continue;
          const d = Math.hypot(c.x - w.marshal.x, c.z - w.marshal.z);
          if (d <= bestD) { bestD = d; nearbyCart = c; }
        }
      }
    }

    let spectateName = '';
    if (this.mode === 'spectate') {
      const alive = aliveReals(w);
      const idx = alive.findIndex((m) => m.id === this.spectateTargetId);
      if (idx >= 0) {
        const target = alive[idx];
        const pName = this.canSeeSpectateMarkers
          ? this._getPlayerDisplayName(target.uid, `MEDHAJ #${idx + 1}`).toUpperCase()
          : `MEDHAJ #${idx + 1}`;
        spectateName = `SPECTATING ${pName} (${idx + 1}/${alive.length})`;
      } else {
        spectateName = 'SPECTATING';
      }
    }

    this.hud.setTouchVisible(this.input.isTouchDevice && this.mode === 'playing' && !this.paused);
    const hs = this._hudState;
    hs.camYaw = this.input.yaw;
    hs.listenerX = lx;
    hs.listenerZ = lz;
    hs.nearbyBall = nearbyBall;
    hs.nearbyCart = nearbyCart;
    hs.marshalScreenPos = this._projectMarshalForReveal();
    hs.spectating = this.mode === 'spectate';
    hs.canSeeSpectateMarkers = this.canSeeSpectateMarkers;
    hs.spectateName = spectateName;
    hs.pointerLocked = this.input.pointerLocked;
    hs.isTouch = this.input.isTouchDevice;
    hs.marshalVariant = this.marshalVariant;
    this.hud.update(w, hs);
  }

  _renderFrame(visDt) {
    const r = this.renderer;
    const prevAutoReset = r.info.autoReset;
    r.info.autoReset = false;
    r.info.reset();

    if (this.post) {
      this.post.render(visDt);
    } else {
      r.render(this.scene, this.camera);
    }

    const callsAfterWorld = r.info.render.calls;
    const trisAfterWorld = r.info.render.triangles;
    let overlayCalls = 0;

    if (this._shouldRenderFP()) {
      r.info.reset();
      if (this.post && typeof this.post.renderOverlay === 'function') {
        this.post.renderOverlay(this.fpView.scene, this.fpView.camera);
      } else {
        this.fpView.render(r);
      }
      overlayCalls = r.info.render.calls;
    }

    r.info.autoReset = prevAutoReset;

    // On High, EffectComposer runs RenderPass + GTAO + Bloom + Output + Grade; report both total & approximate scene calls
    this.renderStats.totalCalls = callsAfterWorld + overlayCalls;
    this.renderStats.overlayCalls = overlayCalls;
    this.renderStats.sceneCalls = callsAfterWorld;
    this.renderStats.triangles = trisAfterWorld;
  }

  _loop = (now) => {
    this._raf = requestAnimationFrame(this._loop);

    const frameStart = performance.now();
    const dtRaw = Math.min(0.1, Math.max(0, (now - this._lastFrame) / 1000));
    this._lastFrame = now;
    this._elapsed += dtRaw;
    this._frameCount++;

    // §D.12: 60 ms BONK hit-stop freezes visual dt briefly without stalling multiplayer net pump
    let visDt = dtRaw;
    if (this._hitStopT > 0) {
      this._hitStopT = Math.max(0, this._hitStopT - dtRaw);
      visDt = 0;
    } else if (this.mode === 'ending') {
      // §D.7: Slow-motion winning moment beat
      visDt = dtRaw * 0.22;
    }

    this.course.update(visDt, this._elapsed);

    if (this.netHost) {
      this.netHost.pump(now);
    }

    if (this.netClient && this.world && (this.mode === 'playing' || this.mode === 'spectate')) {
      this._accum += dtRaw;
      let steps = 0;
      const controls = this._stepControls;
      while (this._accum >= FIXED_DT && steps < 6) {
        this._snapshotPrevs();
        controls.medhaj = !this.paused && this.mode === 'playing' && this.world.humanRole === 'medhaj'
          ? this.input.consumeMedhaj()
          : null;
        controls.marshal = !this.paused && this.mode === 'playing' && this.world.humanRole === 'marshal'
          ? this.input.consumeMarshal()
          : null;

        if (controls.marshal) {
          this._lastCartSteer = controls.marshal.cartSteer || 0;
          if (controls.marshal.horn && this.world.phase === 'play' && (this.world.marshal?.hornCd ?? 0) <= 0.05) {
            this._triggerHornAnim();
          }
          if (controls.marshal.flag && this.world.phase === 'play' && !this.world.marshal?.inCart && (this.world.marshal?.flagT ?? 0) <= 0.05) {
            this._triggerFlagAnim();
          }
        }

        this.netClient.stepOwner(FIXED_DT, controls);
        this._accum -= FIXED_DT;
        steps++;

        if (this.world.phase === 'play') {
          const sec = Math.ceil(this.world.clock);
          if (sec !== this._clockSecPrev) {
            if (sec <= 10 && sec >= 1) this.audio?.tick(sec <= 3);
            this._clockSecPrev = sec;
          }
        }
      }

      this.netClient.interpolate(visDt);

      if (this.world.goldenPin !== this._appliedGoldenPin) {
        this._appliedGoldenPin = this.world.goldenPin;
        this.course.setGoldenPin(this._appliedGoldenPin);
      }
      if (this.world.activeHoles) {
        this._syncActiveHoles(this.world.activeHoles);
      }

      const alpha = Math.max(0, Math.min(1, this._accum / FIXED_DT));
      this._updateCamera(visDt, alpha);
      this._syncEntities(visDt, alpha);
      this._syncSpectateOverlays();
      this._updateLandingPreview();
      this.fx.update(visDt, this.camera);
      this._updateHud();
    } else if (this.mode === 'ending' && this.world) {
      // Keep slow-mo visuals & banner alive during 2.5 s end beat
      this._updateCamera(visDt, 1);
      this._syncEntities(visDt, 1);
      this.fx.update(visDt, this.camera);
      this._updateHud();
    } else {
      this._updateCamera(visDt, 1);
      this.fx.update(visDt, this.camera);
    }

    this._renderFrame(visDt);

    const frameEnd = performance.now();
    const ms = frameEnd - frameStart;
    this.renderStats.frameMs = this.renderStats.frameMs * 0.9 + ms * 0.1;
  };

  dispose() {
    cancelAnimationFrame(this._raf);
    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('keydown', this._onSpectateKey);
    this._clearRound();
    this._disposeAttractLineup();
    this.fx?.dispose?.();
    this.post?.dispose?.();
    this.course?.dispose?.();
    this.landingMarker?.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
    const arcGroup = this.landingMarker?.userData?.arcGroup;
    if (arcGroup) {
      const disposed = new Set();
      arcGroup.traverse((o) => {
        if (o.geometry && !disposed.has(o.geometry)) { disposed.add(o.geometry); o.geometry.dispose(); }
        if (o.material && !disposed.has(o.material)) { disposed.add(o.material); o.material.dispose(); }
      });
      arcGroup.removeFromParent();
    }
    this.landingMarker?.removeFromParent();
    this.renderer.dispose();
  }
}

export default Game;
