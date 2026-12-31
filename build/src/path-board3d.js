/* The Best Life board in 3D (three.js). Built to js/board3d.js, loaded only when someone opens the board.
   js/progress.js keeps the score, decides what happens, and draws the characters over the top; this shows the rest.

   A tabletop game made of the deck itself: 48 tiles in the twelve sets' colors, and each set's own picture as
   a thick cardboard standee beside its four spaces. The land stays in the deck's indigo, so the only bright
   things on the board are the ones that mean something. A picture stays a blue print until its set is complete.

   Measured in tiles: 1 unit = one space of the road. x is right, z is towards the player, y is up. */
import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh, InstancedMesh, Object3D, Color, Vector2, Vector3, Matrix4,
  BufferGeometry, Float32BufferAttribute, SphereGeometry, CylinderGeometry, BoxGeometry, PlaneGeometry,
  ConeGeometry, LatheGeometry, ExtrudeGeometry, TubeGeometry, IcosahedronGeometry, Shape, CatmullRomCurve3,
  MeshStandardMaterial, MeshPhysicalMaterial, MeshBasicMaterial, ShadowMaterial, DirectionalLight, HemisphereLight,
  PMREMGenerator, CanvasTexture, SRGBColorSpace, NeutralToneMapping, PCFSoftShadowMap, DoubleSide, Raycaster,
} from 'three';

const TAU = Math.PI * 2, HALF = 0.43, STEP = 0.42, SPACES = 48;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); };
const outBack = (t, k = 1.7) => { const x = clamp(t, 0, 1) - 1; return 1 + (k + 1) * x * x * x + k * x * x; };
function dice(seed) { let a = seed; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/* ------------------------------------------------------------ light and paint */
function studio(renderer) {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 128;
  const c = cv.getContext('2d'), sky = c.createLinearGradient(0, 0, 0, 128);
  sky.addColorStop(0, '#a9b6e8'); sky.addColorStop(0.5, '#7f86b8'); sky.addColorStop(0.56, '#6a6580'); sky.addColorStop(1, '#54506b');
  c.fillStyle = sky; c.fillRect(0, 0, 256, 128);
  const box = (x, y, w, h, col, blur) => { c.save(); c.filter = `blur(${blur}px)`; c.fillStyle = col; c.fillRect(x, y, w, h); c.restore(); };
  box(18, 8, 92, 34, '#fffaf0', 4); box(150, 16, 62, 26, '#f3f6ff', 5); box(96, 2, 70, 9, '#ffffff', 3);
  const tex = new CanvasTexture(cv), pm = new PMREMGenerator(renderer);
  tex.colorSpace = SRGBColorSpace;
  tex.mapping = 303; // equirectangular reflection
  const rt = pm.fromEquirectangular(tex);
  tex.dispose(); pm.dispose();
  return rt;
}
const paint = (color, o = {}) => new MeshStandardMaterial(Object.assign({ color, roughness: 0.42, metalness: 0 }, o));
const gloss = (color, o = {}) => new MeshPhysicalMaterial(Object.assign({ color, roughness: 0.34, clearcoat: 0.7, clearcoatRoughness: 0.18 }, o));
const metal = (color, o = {}) => new MeshStandardMaterial(Object.assign({ color, roughness: 0.3, metalness: 0.55, envMapIntensity: 1.7, emissive: color, emissiveIntensity: 0.12 }, o));

function drawn(w, h, draw) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  draw(cv.getContext('2d'), w, h);
  const t = new CanvasTexture(cv);
  t.colorSpace = SRGBColorSpace; t.anisotropy = 8;
  return t;
}

/* ------------------------------------------------------------ small shapes */
const mesh = (geo, mat, x = 0, y = 0, z = 0) => { const m = new Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; return m; };
const ball = (r, mat, x, y, z, n = 32) => mesh(new SphereGeometry(r, n, Math.round(n * 0.7)), mat, x, y, z);
const rod = (r1, r2, h, mat, x, y, z, n = 32) => mesh(new CylinderGeometry(r1, r2, h, n), mat, x, y, z);
const lathe = (pts, mat, n = 48) => { const m = mesh(new LatheGeometry(pts.map(([x, y]) => new Vector2(x, y)), n), mat); m.receiveShadow = mat.side !== DoubleSide; return m; };
/** a flat outline with soft edges, standing up and facing the player */
function cutout(shape, depth, bevel, mat, seg = 5) {
  const g = new ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: seg, curveSegments: 28 });
  g.translate(0, 0, -depth / 2);
  return mesh(g, mat);
}
const tube = (pts, r, mat, closed = false) => mesh(new TubeGeometry(new CatmullRomCurve3(pts.map((p) => new Vector3(...p)), closed), 40, r, 12, closed), mat);
/** soft-cornered box, base at y = 0 */
function block(w, h, d, r, mat) {
  const s = new Shape(), a = w / 2 - r, b = d / 2 - r, bev = Math.min(0.035, h / 3);
  s.moveTo(-a, -b - r + bev); s.lineTo(a, -b - r + bev); s.absarc(a, -b, r - bev, -Math.PI / 2, 0); s.lineTo(a + r - bev, b); s.absarc(a, b, r - bev, 0, Math.PI / 2); s.lineTo(-a, b + r - bev); s.absarc(-a, b, r - bev, Math.PI / 2, Math.PI); s.lineTo(-a - r + bev, -b); s.absarc(-a, -b, r - bev, Math.PI, Math.PI * 1.5);
  const g = new ExtrudeGeometry(s, { depth: h - 2 * bev, bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelSegments: 3, curveSegments: 10 });
  g.rotateX(-Math.PI / 2); g.translate(0, bev, 0);
  return mesh(g, mat);
}
function starShape(r, inner = 0.46) {
  const s = new Shape();
  for (let i = 0; i < 10; i++) { const a = Math.PI / 2 + (i * Math.PI) / 5, q = i % 2 ? r * inner : r; s[i ? 'lineTo' : 'moveTo'](Math.cos(a) * q, Math.sin(a) * q); }
  s.closePath();
  return s;
}

/* ------------------------------------------------------------ the pieces */
/** the trophy at the end of the road */
function trophy() {
  const g = new Group(), gold = metal('#ffc52e', { side: DoubleSide }), base = gloss('#2a1f66');
  g.add(block(0.98, 0.24, 0.98, 0.08, base)); const b2 = block(0.72, 0.2, 0.72, 0.06, base); b2.position.y = 0.24; g.add(b2);
  g.add(mesh(new BoxGeometry(0.44, 0.1, 0.01), gold, 0, 0.12, 0.495));
  g.add(lathe([[0, 0.44], [0.24, 0.44], [0.26, 0.5], [0.1, 0.58], [0.075, 0.76], [0.14, 0.86], [0.34, 1.0], [0.48, 1.28], [0.52, 1.62], [0.56, 1.66], [0.52, 1.69], [0.47, 1.64], [0.42, 1.3], [0.28, 1.06], [0, 0.98]], gold, 64));
  for (const s of [-1, 1]) g.add(tube([[s * 0.47, 1.52, 0], [s * 0.76, 1.56, 0], [s * 0.82, 1.32, 0], [s * 0.62, 1.12, 0], [s * 0.4, 1.08, 0]], 0.045, gold));
  const st = cutout(starShape(0.2), 0.03, 0.02, metal('#fff3b0', { roughness: 0.15 })); st.position.set(0, 1.36, 0.5); st.rotation.x = -0.12; g.add(st);
  return g;
}
/* A standee: the card's picture with a white border, on cardboard. The thickness is real: a stack of cut sheets. */
const LAYERS = 9, THICK = 0.15;
const SHEET = new PlaneGeometry(1, 1);
const CARD_ON = new Color('#eadfc6'), CARD_OFF = new Color('#4346b4');
function standee(size) {
  const g = new Group(), front = new MeshStandardMaterial({ alphaTest: 0.5, alphaToCoverage: true, roughness: 0.5, envMapIntensity: 0.6 }), core = new MeshStandardMaterial({ alphaTest: 0.5, alphaToCoverage: true, roughness: 0.8, color: CARD_OFF, side: DoubleSide });
  const stack = new InstancedMesh(SHEET, core, LAYERS), q = new Object3D(); // all the sheets in one go
  for (let i = 0; i < LAYERS; i++) { q.position.set(0, size / 2, -THICK * (i + 1) / LAYERS); q.scale.setScalar(size); q.updateMatrix(); stack.setMatrixAt(i, q.matrix); }
  stack.castShadow = stack.receiveShadow = true; stack.frustumCulled = false; g.add(stack);
  const f = mesh(SHEET, front, 0, size / 2, 0.004); f.scale.setScalar(size); f.castShadow = false; g.add(f);
  const back = mesh(SHEET, front, 0, size / 2, -THICK - 0.004); back.scale.setScalar(size); back.rotation.y = Math.PI; back.castShadow = false; g.add(back);
  g.visible = false;
  return { g, front, core };
}
function sticker(img) {
  const N = 384, pad = 30, edge = 13, shape = document.createElement('canvas');
  shape.width = shape.height = N;
  const q = shape.getContext('2d');
  q.drawImage(img, pad, pad, N - 2 * pad, N - 2 * pad); q.globalCompositeOperation = 'source-in'; q.fillStyle = '#fff'; q.fillRect(0, 0, N, N);
  const outline = (c) => { for (let a = 0; a < 40; a++) c.drawImage(shape, Math.cos((a / 40) * TAU) * edge, Math.sin((a / 40) * TAU) * edge); };
  const draw = (c) => c.drawImage(img, pad, pad, N - 2 * pad, N - 2 * pad);
  // before it's earned: the same picture as a blueprint
  const plan = document.createElement('canvas'); plan.width = plan.height = N;
  const b = plan.getContext('2d'); b.drawImage(shape, 0, 0); b.globalCompositeOperation = 'source-atop'; b.filter = 'grayscale(1) contrast(.62) brightness(1.4)'; draw(b); b.filter = 'none'; b.globalCompositeOperation = 'multiply'; b.fillStyle = '#9da3ff'; b.fillRect(0, 0, N, N); b.globalCompositeOperation = 'destination-in'; b.drawImage(shape, 0, 0);
  const tinted = document.createElement('canvas'); tinted.width = tinted.height = N;
  const e = tinted.getContext('2d'); outline(e); e.globalCompositeOperation = 'source-in'; e.fillStyle = '#e1e4ff'; e.fillRect(0, 0, N, N); e.globalCompositeOperation = 'source-over'; e.drawImage(plan, 0, 0);
  return { art: drawn(N, N, (c) => { outline(c); draw(c); }), dim: drawn(N, N, (c) => c.drawImage(tinted, 0, 0)), cut: drawn(N, N, outline) };
}
/** a soft round shadow, for things drawn over the board */
let blobTex = null;
const blob = (r) => { blobTex = blobTex || drawn(128, 128, (c) => { const g = c.createRadialGradient(64, 64, 4, 64, 64, 62); g.addColorStop(0, 'rgba(8,8,40,.75)'); g.addColorStop(0.5, 'rgba(8,8,40,.42)'); g.addColorStop(1, 'rgba(8,8,40,0)'); c.fillStyle = g; c.fillRect(0, 0, 128, 128); }); const m = new Mesh(new PlaneGeometry(r * 2, r * 2).rotateX(-Math.PI / 2), new MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 })); m.renderOrder = 2; return m; };

/* ------------------------------------------------------------ the lie of the land */
function plan(wide) {
  const per = wide ? 16 : 8, rows = SPACES / per, R = wide ? 1.56 : 1.32, turn = Math.PI * R, run = per - turn, len = per;
  const x0 = -run / 2, x1 = run / 2, rowZ = (r) => -r * 2 * R;
  /** the middle of the road, s spaces from the start */
  const road = (s) => {
    if (s < 0) return { x: x0 + s, y: 0, z: 0, nx: 0, nz: -1 };
    const r = Math.min(rows - 1, Math.floor(s / len)), d = s - r * len, dir = r % 2 ? -1 : 1;
    if (d <= run) return { x: (dir > 0 ? x0 : x1) + dir * d, y: r * STEP, z: rowZ(r), nx: 0, nz: -1 };
    const a = (d - run) / R;
    return { x: (dir > 0 ? x1 : x0) + dir * Math.sin(a) * R, y: (r + smooth((d - run) / turn)) * STEP, z: rowZ(r) - R + Math.cos(a) * R, nx: -dir * Math.sin(a), nz: -Math.cos(a) };
  };
  const halfW = run / 2 + R + HALF + 0.85, front = HALF + 1.0, back = rowZ(rows - 1) - 2 * R - 2.75;
  /** where terrace r (1 up) begins. It draws back around the road's climb so the ramp stays in the open. */
  const edge = (r, x) => {
    const dir = (r - 1) % 2 ? -1 : 1, near = rowZ(r - 1) - HALF - 0.26, far = rowZ(r) + HALF + 0.24;
    const t = smooth((dir * x - (run / 2 - 0.62)) / 0.95);
    return lerp(near, far, t) + Math.sin(x * 1.7 + r * 2.1) * 0.05;
  };
  const height = (x, z) => { let h = 0; for (let r = 1; r <= rows; r++) if (z < edge(r, x)) h = r; return h * STEP; };
  const spots = wide ? [-0.385, -0.115, 0.145, 0.405] : [-0.32, 0.34];
  const sites = Array.from({ length: 12 }, (_, k) => {
    const n = per / 4, r = Math.floor(k / n), i = k % n, dir = r % 2 ? -1 : 1, wx = run + (wide ? 1.6 : 0.9);
    return { x: dir * (spots[i] * wx - (wide ? 0.2 : 0.12)), z: rowZ(r) - R - 0.02, y: Math.min(rows, r + 1) * STEP };
  });
  return { per, rows, R, run, len, road, halfW, front, back, edge, height, sites, rowZ, fame: { x: 0, z: rowZ(rows - 1) - 2 * R - 1.15, y: rows * STEP } };
}

/** a slice of the road from a to b: soft top edges, solid sides down to `floor` */
function slice(P, a, b, half, top, floor, bevel, cuts) {
  const rings = [[0, floor], [0, top - bevel], [bevel * 0.3, top - bevel * 0.3], [bevel, top]], pos = [], idx = [], N = 2 * (cuts + 1);
  const at = (s, off, y) => { const p = P.road(s); return [p.x + p.nx * off, p.y + y, p.z + p.nz * off]; };
  for (const [inset, y] of rings) {
    for (let k = 0; k <= cuts; k++) pos.push(...at(lerp(a + inset, b - inset, k / cuts), -(half - inset), y));
    for (let k = cuts; k >= 0; k--) pos.push(...at(lerp(a + inset, b - inset, k / cuts), half - inset, y));
  }
  for (let r = 0; r < 3; r++) for (let i = 0; i < N; i++) { const j = (i + 1) % N, p = r * N + i, q = r * N + j; idx.push(p, q, p + N, q, q + N, p + N); }
  const t = pos.length / 3; // the top has its own points, so it stays flat
  for (let i = 0; i < N; i++) pos.push(pos[(3 * N + i) * 3], pos[(3 * N + i) * 3 + 1], pos[(3 * N + i) * 3 + 2]);
  for (let k = 0; k < cuts; k++) { const o = t + k, o2 = t + k + 1, i1 = t + N - 1 - k, i2 = t + N - 2 - k; idx.push(o, o2, i1, o2, i2, i1); }
  // the road doubles back, so every other row runs the other way: keep its faces outward
  if (Math.floor((a + 0.01) / P.len) % 2) for (let i = 0; i < idx.length; i += 3) { const q = idx[i]; idx[i] = idx[i + 1]; idx[i + 1] = q; }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/* ------------------------------------------------------------ putting it together */
/** Building it all takes a few hundred milliseconds, so it's done a few at a time between frames, right up to
    handing every shape and picture to the graphics chip. Nothing on the page stutters, and once this resolves
    the first real frame is as quick as any other. */
export async function create({ sets, icon, width, most = 0, reduced = false, budget = () => 5 }) {
  let since = performance.now();
  const breathe = async (force) => {
    if (!force && performance.now() - since < budget()) return;
    await new Promise((r) => { const t = setTimeout(r, 60); requestAnimationFrame(() => { clearTimeout(t); setTimeout(r); }); }); // a hidden page draws no frames
    since = performance.now();
  };
  const canvas = document.createElement('canvas');
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  canvas.className = 'blp-gl';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Board with 48 spaces from Start to the Hall of Fame');

  const api = { onframe: null };
  let dead = false, shade = true;
  await breathe();
  const env = studio(renderer), scene = new Scene();
  scene.environment = env.texture;
  scene.environmentIntensity = 0.7;
  const camera = new PerspectiveCamera(30, 1, 1, 400);
  scene.add(new HemisphereLight(0xe6e8ff, 0x4a3f9a, 0.9));
  const sun = new DirectionalLight(0xfff0d8, 2.7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03; sun.shadow.radius = 5;
  scene.add(sun, sun.target);

  await breathe(true);
  const wide = width >= 540, P = plan(wide), world = new Group();
  scene.add(world);
  const midZ = (P.front + P.back) / 2, deep = P.front - P.back;

  /* the board it all stands on */
  const slab = block(P.halfW * 2 + 0.62, 0.5, deep + 0.62, 0.72, gloss('#f2b200', { roughness: 0.35 }));
  slab.position.set(0, -0.68, midZ); world.add(slab);
  const lip = block(P.halfW * 2 + 0.3, 0.12, deep + 0.3, 0.62, gloss('#ffd91c', { roughness: 0.3 }));
  lip.position.set(0, -0.22, midZ); world.add(lip);
  const table = mesh(new PlaneGeometry(60, 60), new ShadowMaterial({ opacity: 0.5, color: 0x070826 }), 0, -0.685, midZ);
  table.rotation.x = -Math.PI / 2; table.castShadow = false; world.add(table);

  await breathe();
  /* the land: indigo, a step lighter with every terrace. Its light and shade are painted on. */
  const LOW = new Color('#2f33a0'), HIGH = new Color('#7466ea'), tone = (t) => LOW.clone().lerp(HIGH, t / P.rows), hex = (c) => `#${c.getHexString()}`;
  const outlines = [];
  for (let t = 0; t <= P.rows; t++) outlines.push(Array.from({ length: 81 }, (_, i) => { const x = lerp(-P.halfW, P.halfW, i / 80); return [x, t ? P.edge(t, x) : P.front]; }));
  const ground = (() => {
    const px = wide ? 2048 / (P.halfW * 2) : 2048 / deep, w = Math.round(P.halfW * 2 * px), h = Math.round(deep * px), X = (x) => (x + P.halfW) * px, Z = (z) => (z - P.back) * px;
    return drawn(w, h, (c) => {
      const r = dice(5);
      outlines.forEach((line, t) => {
        c.save(); c.beginPath(); c.moveTo(0, 0); line.forEach(([x, z]) => c.lineTo(X(x), Z(z))); c.lineTo(w, 0); c.closePath(); c.clip();
        const near = Z(line[40][1]), g = c.createLinearGradient(0, near, 0, near - 3.4 * px);
        g.addColorStop(0, hex(tone(t).lerp(new Color('#9a92ff'), 0.2))); g.addColorStop(0.35, hex(tone(t))); g.addColorStop(1, hex(tone(t).lerp(new Color('#1d1c78'), 0.34)));
        c.fillStyle = g; c.fillRect(0, 0, w, h);
        c.restore();
      });
      // the deck's own scatter of stars and dots, tone on tone
      for (let i = 0; i < (wide ? 210 : 230); i++) {
        const x = r() * w, y = r() * h, k = px * (0.07 + r() * 0.1), turn = r();
        c.save(); c.translate(x, y); c.rotate(turn * 0.5); c.globalAlpha = 0.09 + r() * 0.09; c.fillStyle = '#cfcaff'; c.beginPath();
        if (r() < 0.55) for (let q = 0; q < 8; q++) { const a = (q * Math.PI) / 4, d = q % 2 ? k * 0.36 : k * 1.25; c.lineTo(Math.cos(a) * d, Math.sin(a) * d); } else c.arc(0, 0, k * 0.55, 0, TAU);
        c.fill(); c.restore();
      }
      // a pool of each set's color around its picture
      P.sites.forEach((q, k) => { const g = c.createRadialGradient(X(q.x), Z(q.z), px * 0.5, X(q.x), Z(q.z), px * 1.75), col = new Color(sets[k].bg).lerp(new Color('#ffffff'), 0.12); const [R1, G1, B1] = [col.r, col.g, col.b].map((v) => Math.round(255 * Math.pow(v, 1 / 2.2))); g.addColorStop(0, `rgba(${R1},${G1},${B1},.8)`); g.addColorStop(0.45, `rgba(${R1},${G1},${B1},.34)`); g.addColorStop(1, `rgba(${R1},${G1},${B1},0)`); c.fillStyle = g; c.fillRect(0, 0, w, h); });
      // soft shade where the road and the standees meet the ground
      c.filter = `blur(${Math.round(px * 0.11)}px)`; c.strokeStyle = 'rgba(14,12,70,.5)'; c.lineWidth = px * (2 * HALF + 0.42); c.lineJoin = c.lineCap = 'round'; c.beginPath();
      for (let i = 0; i <= 400; i++) { const q = P.road((i / 400) * SPACES); c.lineTo(X(q.x), Z(q.z) + px * 0.05); } c.stroke();
      c.fillStyle = 'rgba(14,12,70,.55)'; P.sites.forEach((q) => { c.beginPath(); c.ellipse(X(q.x), Z(q.z) + px * 0.08, px * 0.98, px * 0.94, 0, 0, TAU); c.fill(); });
      c.filter = 'none';
    });
  })();
  for (let t = 0; t <= P.rows; t++) {
    const s = new Shape(), w = P.halfW, r = 0.52, pts = outlines[t];
    // the shape is drawn in x, -z
    if (t) { pts.forEach(([x, z], i) => s[i ? 'lineTo' : 'moveTo'](x, -z)); }
    else { s.moveTo(-w, -P.front + r); s.absarc(-w + r, -P.front + r, r, Math.PI, Math.PI * 1.5); s.lineTo(w - r, -P.front); s.absarc(w - r, -P.front + r, r, -Math.PI / 2, 0); }
    s.lineTo(w, -P.back - r); s.absarc(w - r, -P.back - r, r, 0, Math.PI / 2); s.lineTo(-w + r, -P.back); s.absarc(-w + r, -P.back - r, r, Math.PI / 2, Math.PI);
    s.closePath();
    const bev = 0.05, g = new ExtrudeGeometry(s, { depth: (t ? STEP : 0.16) - bev, bevelEnabled: true, bevelThickness: bev, bevelSize: 0.04, bevelOffset: -0.04, bevelSegments: 3, curveSegments: 12 });
    g.rotateX(-Math.PI / 2);
    const at = g.attributes.position, uv = g.attributes.uv;
    for (let i = 0; i < at.count; i++) uv.setXY(i, (at.getX(i) + P.halfW) / (2 * P.halfW), 1 - (at.getZ(i) - P.back) / deep);
    world.add(mesh(g, [paint('#ffffff', { map: ground, roughness: 0.85 }), paint(tone(t).lerp(new Color('#1a1870'), 0.3), { roughness: 0.6 })], 0, t ? (t - 1) * STEP : -0.16, 0));
  }
  await breathe();
  /* a string of little lamps along the lip of every terrace */
  {
    const list = [];
    for (let t = 1; t <= P.rows; t++) for (let x = -P.halfW + 0.35; x < P.halfW - 0.2; x += 0.62) { const z = P.edge(t, x) - 0.1; if (Array.from({ length: 200 }, (_, i) => P.road((i / 199) * SPACES)).every((p) => Math.hypot(p.x - x, p.z - z) > HALF + 0.2)) list.push([x, t * STEP + 0.05, z]); }
    const lamps = new InstancedMesh(new SphereGeometry(0.058, 14, 10), new MeshStandardMaterial({ color: '#ffe9a0', emissive: '#ffc02e', emissiveIntensity: 0.9, roughness: 0.4 }), list.length), q = new Object3D();
    list.forEach((p, i) => { q.position.set(...p); q.updateMatrix(); lamps.setMatrixAt(i, q.matrix); });
    world.add(lamps);
  }

  await breathe();
  /* the road */
  const bed = gloss('#fff4d2', { roughness: 0.5 });
  for (let r = 0; r < P.rows; r++) world.add(mesh(slice(P, r * P.len, (r + 1) * P.len, HALF + 0.09, 0.045, -0.6, 0.02, 60), bed));
  const load = (src) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });
  const tiles = [], coins = {}, plain = {};
  const MEDAL = { 12: '#d98a4e', 24: '#d3d9e4', 36: '#ffc52e', 48: '#ffc52e' };
  for (let n = 1; n <= SPACES; n++) {
    const set = sets[Math.floor((n - 1) / 4)], rich = new Color(set.bg).offsetHSL(0, 0.06, -0.035);
    const on = gloss(rich, { roughness: 0.42, clearcoat: 0.45, envMapIntensity: 0.45 }), off = plain[set.id] || (plain[set.id] = gloss(rich.clone().lerp(new Color('#2a2888'), 0.17), { roughness: 0.62, clearcoat: 0.12, envMapIntensity: 0.4 }));
    const g = new Group(), body = mesh(slice(P, n - 0.965, n - 0.035, HALF, 0.16, 0, 0.045, 8), off), mid = P.road(n - 0.5);
    g.add(body); world.add(g);
    const slope = (P.road(n - 0.4).y - P.road(n - 0.6).y) / 0.2, dirx = P.road(n - 0.45).x - mid.x, dirz = P.road(n - 0.45).z - mid.z, tilt = new Vector3(dirx, slope * 0.05, dirz).normalize();
    const up = new Vector3().crossVectors(new Vector3(mid.nx, 0, mid.nz), tilt).normalize(); if (up.y < 0) up.negate();
    let mark;
    if (MEDAL[n]) {
      mark = new Group();
      const m = metal(MEDAL[n]); mark.add(rod(0.39, 0.4, 0.03, paint(set.shade), 0, 0.012, 0, 48)); mark.add(rod(0.33, 0.35, 0.09, m, 0, 0.045, 0, 48));
      const st = cutout(starShape(0.2), 0.03, 0.015, metal('#fff6d8', { roughness: 0.2 })); st.rotation.x = -Math.PI / 2; st.position.y = 0.105; mark.add(st); coins[n] = mark;
    } else {
      mark = mesh(new PlaneGeometry(0.56, 0.56).rotateX(-Math.PI / 2), new MeshStandardMaterial({ transparent: true, roughness: 0.55, envMapIntensity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
      mark.castShadow = false; mark.visible = false; mark.renderOrder = 1;
    }
    mark.position.set(mid.x, mid.y, mid.z).addScaledVector(up, 0.163);
    mark.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), up);
    g.add(mark);
    tiles[n] = { g, body, on, off, mark, up, dip: 0, vd: 0, lit: false, set };
    await breathe();
  }
  // each set's own icon is printed on its tiles
  const pictures = sets.map((set) => load(icon(set.icon)));
  for (let k = 0; k < sets.length; k++) {
    const set = sets[k], img = await pictures[k];
    if (!img) continue;
    // a coin with the picture once you've been there; a pale stamp of it until then
    const coin = drawn(192, 192, (c, w, h) => { c.fillStyle = set.shade; c.beginPath(); c.arc(w / 2, h / 2 + 3, 92, 0, TAU); c.fill(); c.fillStyle = '#fff'; c.beginPath(); c.arc(w / 2, h / 2 - 2, 90, 0, TAU); c.fill(); c.drawImage(img, 28, 26, 136, 136); });
    const stamp = drawn(192, 192, (c, w, h) => { c.drawImage(img, 36, 36, 120, 120); c.globalCompositeOperation = 'source-in'; c.fillStyle = 'rgba(255,255,255,.34)'; c.fillRect(0, 0, w, h); });
    for (let i = 1; i <= 4; i++) { const t = tiles[k * 4 + i]; if (!MEDAL[k * 4 + i]) { t.coin = coin; t.stamp = stamp; t.mark.material.map = t.lit ? coin : stamp; t.mark.material.needsUpdate = true; t.mark.visible = true; } }
    await breathe();
  }

  const start = new Group(), sp = P.road(-0.62);
  start.add(rod(0.74, 0.78, 0.1, gloss('#fff4d2'), 0, 0.05, 0, 56), rod(0.6, 0.64, 0.18, gloss('#ffd91c', { roughness: 0.25 }), 0, 0.09, 0, 56));
  const startTop = mesh(new PlaneGeometry(1.1, 1.1).rotateX(-Math.PI / 2), new MeshStandardMaterial({ transparent: true, roughness: 0.5 }), 0, 0.183, 0);
  startTop.castShadow = false; start.add(startTop); start.position.set(sp.x, 0, sp.z); world.add(start);
  const words = (text, size, color, w, h, font = 'Anton, Impact, sans-serif') => drawn(w, h, (c) => { c.fillStyle = color; c.font = `400 ${size}px ${font}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(text, w / 2, h / 2 + size * 0.05); });

  /* the twelve sets' pictures */
  const PIP_ON = new Color('#ffd91c'), PIP_OFF = new Color('#23226e'), spot3 = new Object3D(), pips = new InstancedMesh(new SphereGeometry(0.07, 14, 10), paint('#ffffff'), 48); // one light per card, all twelve sets together
  pips.frustumCulled = false; world.add(pips);
  const hits = [], SIZE = wide ? 1.72 : 1.6;
  const sites = P.sites.map((s, k) => {
    const set = sets[k], g = new Group(), model = new Group(), card = standee(SIZE);
    g.position.set(s.x, s.y, s.z);
    model.add(card.g); card.g.position.y = -SIZE * 0.07; model.rotation.x = -0.4; model.position.z = 0.12;
    const stand = new Group(); stand.position.y = 0.2; stand.add(model);
    const baseOn = gloss(set.bg, { roughness: 0.35, envMapIntensity: 0.5 }), baseOff = plain[set.id], base = rod(0.74, 0.8, 0.14, baseOff, 0, 0.13, 0, 56), rimOn = metal('#ffc52e'), rimOff = gloss('#8f8ff2', { roughness: 0.5, clearcoat: 0.2 }), rim = rod(0.86, 0.9, 0.08, rimOff, 0, 0.04, 0, 56);
    g.add(rim, base, stand);
    for (let i = 0; i < 4; i++) { const a = Math.PI * (0.5 + (i - 1.5) * 0.16); spot3.position.set(s.x + Math.cos(a) * -0.62, s.y + 0.2, s.z + Math.sin(a) * 0.62); spot3.updateMatrix(); pips.setMatrixAt(k * 4 + i, spot3.matrix); pips.setColorAt(k * 4 + i, PIP_OFF); }
    const sign = mesh(new PlaneGeometry(1.5, 0.3), new MeshBasicMaterial({ transparent: true, depthWrite: false }), 0, 0.0, 1.02);
    sign.castShadow = sign.receiveShadow = false;
    const hit = mesh(new CylinderGeometry(0.9, 0.9, 2, 12), new MeshBasicMaterial({ visible: false }), 0, 0.9, 0); hit.castShadow = false; hit.userData.k = k; g.add(hit); hits.push(hit);
    world.add(g);
    return { g, stand, model, card, base, baseOn, baseOff, rim, rimOn, rimOff, sign, icon: set.icon, set, size: 1, built: null, some: -1, act: null, pop: null, aside: 0 };
  });

  for (let k = 0; k < sites.length; k++) {
    const img = await pictures[k], { card } = sites[k];
    if (!img) continue;
    Object.assign(card, sticker(img));
    card.core.map = card.cut; card.front.map = card.dim; card.g.visible = true;
    await breathe();
  }

  /* the Hall of Fame */
  const hall = new Group(), stone = gloss('#fff4d8', { roughness: 0.45 }), dais = gloss('#ffd21f', { roughness: 0.3 });
  [[4.5, 0.16, 2.6], [3.9, 0.16, 2.2]].forEach(([w, h, d], i) => { const b = block(w, h, d, 0.2, i ? dais : stone); b.position.y = i * 0.16; hall.add(b); });
  const cup = trophy(); cup.position.set(0, 0.32, -0.45); cup.scale.setScalar(1.08); hall.add(cup);
  for (const x of [-1.55, -1.02, 1.02, 1.55]) { const c = new Group(); c.add(rod(0.1, 0.115, 1.15, stone, 0, 0.62, 0, 24)); const a = block(0.32, 0.08, 0.32, 0.03, stone); c.add(a); const t = block(0.32, 0.08, 0.32, 0.03, stone); t.position.y = 1.18; c.add(t); c.add(ball(0.12, metal('#ffc52e'), 0, 1.38, 0, 20)); c.position.set(x, 0.32, -0.6); hall.add(c); }
  const hallSign = mesh(new PlaneGeometry(3.5, 0.55), new MeshStandardMaterial({ transparent: true, roughness: 0.6 }), 0, 0.0, 0.93); hallSign.castShadow = false;
  hall.position.set(P.fame.x, P.fame.y, P.fame.z); world.add(hall);
  { // stepping stones from the last space to the plaza
    const a = P.road(SPACES), b = { x: Math.sign(a.x) * 2.25, z: P.fame.z + 0.35 }, n = Math.max(1, Math.round(Math.hypot(a.x - b.x, a.z - b.z) / 0.62));
    for (let i = 0; i < n; i++) { const t = (i + 0.6) / n; world.add(rod(0.24, 0.27, 0.1, stone, lerp(a.x, b.x, t), P.fame.y + 0.05, lerp(a.z, b.z, t) + Math.sin(t * 3) * -0.1, 28)); }
  }

  await breathe();
  /* The characters are drawn over the board by js/progress.js. This keeps their places and their shadows. */
  const pals = [];
  {
    const path = P.road(SPACES), offStart = (x, z) => Math.hypot(x - P.road(-0.62).x, z) > 1.15, offPath = (x, z) => !(z > P.back && Math.abs(z - (path.z + P.fame.z) / 2) < 1.1 && x * Math.sign(path.x) > 1.8 && Math.abs(x) < Math.abs(path.x) + 0.5);
    const r = dice(wide ? 23 : 31), spots = [], roadPts = Array.from({ length: 260 }, (_, i) => P.road(-1.4 + (i / 259) * (SPACES + 1.4)));
    const clear = (x, z, d) => roadPts.every((p) => Math.hypot(p.x - x, p.z - z) > HALF + 0.1 + d) && P.sites.every((s) => Math.hypot(s.x - x, s.z - z) > 0.92 + d + (d === 0.33 ? 0.17 : 0) && !(Math.abs(s.x - x) < 0.72 + d && z > s.z - 1.9 && z < s.z + 1.3)) && !(Math.abs(x - P.fame.x) < 2.3 + d && Math.abs(z - P.fame.z) < 1.5 + d) && spots.every((q) => Math.hypot(q[0] - x, q[1] - z) > (d + q[2]) * 0.95);
    const open = (x, z) => roadPts.every((p) => Math.abs(p.x - x) > 0.95 || p.z > z || p.z < z - 1.75);
    const level = (x, z, d) => { const h = P.height(x, z); return [[d, 0], [-d, 0], [0, d], [0, -d]].every(([a, b]) => P.height(x + a, z + b) === h) ? h : null; };
    // Lou, Rosie and Max wait by the medals; Sam is near the start
    [['lou', 12], ['rosie', 24], ['max', 36], ['sam', 3]].forEach(([id, n]) => {
      const p = P.road(n - 0.5); let best = null;
      for (let i = 0; i < 6000; i++) { const a = r() * TAU, d = 0.86 + r() * 3.6, x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d; if (Math.abs(x) > P.halfW - 0.55 || z > P.front - 0.36 || z < P.back + 0.7) continue; if (best && d >= best[3]) continue; const y = level(x, z, 0.34); if (y == null || !open(x, z) || !clear(x, z, 0.33)) continue; best = [x, y, z, d]; }
      if (!best) return;
      const sh = blob(0.44); sh.position.set(best[0], best[1] + 0.012, best[2]); world.add(sh);
      spots.push([best[0], best[2], 0.75]); pals.push({ id, n, at: { x: best[0], y: best[2], h: best[1] } });
    });
    await breathe();
    // trees in the land's own colors, so they add depth and not noise
    const trees = [], stars = [];
    for (let i = 0; i < 4200; i++) {
      const kind = i < 3200 ? trees : stars, d = kind === trees ? 0.24 + r() * 0.12 : 0.13, m = 0.3;
      if (kind.length >= (kind === trees ? 20 : 10)) continue;
      const x = lerp(-P.halfW + m, P.halfW - m, r()), z = lerp(P.back + m, P.front - m, r()), y = level(x, z, d + 0.04);
      if (y == null || !clear(x, z, d) || !offPath(x, z) || !offStart(x, z)) continue;
      spots.push([x, z, d]); kind.push([x, y, z, d, r(), Math.round(y / STEP)]);
    }
    const o = new Object3D(), many = (geo, mat, list, put, tint) => { const im = new InstancedMesh(geo, mat, list.length); list.forEach((t, i) => { put(o, t, i); o.updateMatrix(); im.setMatrixAt(i, o.matrix); if (tint) im.setColorAt(i, new Color(tint(t, i))); }); im.castShadow = true; im.receiveShadow = true; world.add(im); return im; };
    const leaf = gloss('#ffffff', { roughness: 0.5, clearcoat: 0.25 }), pal = (t) => tone(t[5]).lerp(new Color(['#8f8bff', '#5f7bff', '#a77bf5'][Math.floor(t[4] * 3)]), 0.55);
    many(new CylinderGeometry(0.035, 0.05, 0.3, 8), paint('#231f6b', { roughness: 0.9 }), trees, (q, t) => { q.position.set(t[0], t[1] + 0.13, t[2]); q.rotation.set(0, 0, 0); q.scale.setScalar(1); });
    [[0.34, 1.0], [0.56, 0.78], [0.76, 0.52]].forEach(([y, k]) => many(new ConeGeometry(1, 1.25, 20), leaf, trees, (q, t) => { q.position.set(t[0], t[1] + y * 1.02, t[2]); q.scale.set(t[3] * k * 0.98, t[3] * 0.95, t[3] * k * 0.98); }, pal));
    const s4 = new Shape(); for (let q = 0; q < 8; q++) { const a = (q * Math.PI) / 4 + Math.PI / 2, d = q % 2 ? 0.055 : 0.2; s4[q ? 'lineTo' : 'moveTo'](Math.cos(a) * d, Math.sin(a) * d); } s4.closePath();
    const sg = new ExtrudeGeometry(s4, { depth: 0.04, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.02, bevelSegments: 2 });
    many(sg, metal('#ffc52e'), stars, (q, t) => { q.position.set(t[0], t[1] + 0.22, t[2]); q.scale.setScalar(0.8 + t[4] * 0.5); q.rotation.set(-0.45, (t[4] - 0.5) * 0.8, (t[4] - 0.5) * 0.5); });
  }
  const manShade = blob(0.52); world.add(manShade);

  /* ------------------------------------------------------------ the camera: the whole board, as wide as the space allows */
  let W = 0, H = 0, full = 0, crop = 0, focal = 0, aim = new Vector3(), dist = 0, drift = [0, 0], driftTo = [0, 0], push = 0, pushTo = 0;
  const mid = { x: 0, y: 0, set: false };
  let sharp = 1;
  const PITCH = 0.85, box = [];
  for (const x of [-1, 1]) { box.push([x * (P.halfW + 0.25), -0.6, P.front + 0.25], [x * (P.halfW + 0.25), -0.6, P.back - 0.25], [x * P.halfW, P.fame.y + (0.2), P.back]); }
  box.push([0, P.fame.y + 2.75, P.fame.z - 0.45], [1.55, P.fame.y + 1.95, P.fame.z - 0.6]);
  function look() {
    const yaw = drift[0] * 0.05, pitch = PITCH + drift[1] * 0.025, d = dist;
    camera.position.set(aim.x + Math.sin(yaw) * Math.cos(pitch) * d, aim.y + Math.sin(pitch) * d, aim.z + Math.cos(yaw) * Math.cos(pitch) * d);
    camera.lookAt(aim);
  }
  const v = new Vector3(), toPx = (x, y, z) => { v.set(x, y, z).project(camera); return [((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H]; };
  /** what part of the picture to show: all of it, or a closer look around the piece, never past the edges */
  function zoom(dt) {
    camera.setViewOffset(W, full, 0, crop, W, H); camera.updateMatrixWorld();
    const [x, y] = toPx(at.x, at.h + 0.5, at.y);
    if (!mid.set) { mid.x = x; mid.y = y; mid.set = true; } else { const k = Math.min(1, dt * 7); mid.x += (x - mid.x) * k; mid.y += (y - mid.y) * k; }
    if (push < 0.002) return;
    const z = 1 + smooth(push) * (wide ? 0.9 : 0.45), w = W / z, h = H / z;
    camera.setViewOffset(W, full, clamp(mid.x - w / 2, 0, W - w), crop + clamp(mid.y - h / 2, 0, H - h), w, h);
  }
  /** as wide as `width`, or narrower if that keeps the whole board within `most` pixels of height */
  let fitted = '';
  function resize(width, most) {
    const key = `${Math.floor(width)} ${most} ${window.devicePixelRatio}`;
    if (key === fitted) return H;
    fitted = key;
    // the picture always fills the panel, so nothing is cut off when the camera moves in; the board fits inside it
    fit(width, 0, 0);
    if (most) fit(width, H > most ? width * (1 - Math.max(0.72, most / H)) / 2 : 0, most);
    return H;
  }
  function fit(width, side, least) {
    W = Math.max(200, Math.floor(width));
    focal = W * 2.5;
    H = Math.round(W * 1.5);
    aim.set(0, P.rows * STEP * 0.45, midZ - 0.2);
    const spread = () => { camera.clearViewOffset(); camera.aspect = W / H; camera.fov = (2 * Math.atan(H / 2 / focal) * 180) / Math.PI; camera.updateProjectionMatrix(); look(); camera.updateMatrixWorld(); return box.map((b) => toPx(...b)); };
    let lo = 8, hi = 160;
    for (let i = 0; i < 24; i++) { dist = (lo + hi) / 2; const xs = spread().map((p) => p[0]); const pad = Math.max(6, W * 0.018) + side; if (Math.max(...xs) > W - pad || Math.min(...xs) < pad) lo = dist; else hi = dist; }
    const ys = spread().map((p) => p[1]), high = Math.min(...ys) - 14, need = Math.ceil(Math.max(...ys) - high + 20), tall = Math.max(need, Math.floor(least)), top = high - (tall - need) / 2;
    full = H; crop = top; H = tall; mid.set = false;
    camera.setViewOffset(W, full, 0, crop, W, H);
    renderer.setPixelRatio(sharp = Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(W, H, false);
    canvas.style.width = `${W}px`; canvas.style.height = `${H}px`;
    look(); camera.updateMatrixWorld();
    // names stay readable however far away their landmark is
    sites.forEach((q) => { const a = toPx(q.g.position.x - 0.5, q.g.position.y, q.g.position.z + 1), b = toPx(q.g.position.x + 0.5, q.g.position.y, q.g.position.z + 1); q.sign.scale.setScalar(clamp(12.5 / ((b[0] - a[0]) * 0.18), 1, 1.75)); });
    const c = sun.shadow.camera, half = Math.max(P.halfW, deep / 2) + 1.4;
    sun.target.position.set(0, 0, midZ); sun.position.set(-7.5, 17, midZ + 7.5);
    c.left = -half; c.right = half; c.top = half; c.bottom = -half; c.near = 4; c.far = 40; c.updateProjectionMatrix();
    shade = true;
    wake(200);
    return H;
  }

  /* ------------------------------------------------------------ state */
  let enter = null;
  function light(n, on, soft) {
    const t = tiles[n];
    if (t.lit === on) return;
    t.lit = on; t.body.material = on ? t.on : t.off;
    if (t.coin) { t.mark.material.map = on ? t.coin : t.stamp; if (soft) t.pop = performance.now(); }
    if (soft) t.vd = -2.4;
  }
  function build(k, have, soft) {
    const s = sites[k], done = have === 4;
    if (s.some !== have) { s.some = have; for (let i = 0; i < 4; i++) pips.setColorAt(k * 4 + i, i < have ? PIP_ON : PIP_OFF); pips.instanceColor.needsUpdate = true; }
    if (s.built === done) return;
    s.built = done;
    if (s.card.art) s.card.front.map = done ? s.card.art : s.card.dim; s.card.core.color.copy(done ? CARD_ON : CARD_OFF);
    s.base.material = done ? s.baseOn : s.baseOff; s.rim.material = done ? s.rimOn : s.rimOff;
    if (soft && done) { s.pop = performance.now(); burst(s); }
  }
  /** p points: which tiles are lit and which landmarks are painted */
  function settle(space, all, soft) {
    for (let n = 1; n <= SPACES; n++) light(n, all || n <= space, soft && n === space);
    for (let k = 0; k < 12; k++) build(k, all ? 4 : clamp(space - k * 4, 0, 4), soft);
    wake(soft ? 900 : 200);
  }
  const foot = (n) => { const p = P.road(n ? n - 0.5 : -0.62); return { x: p.x, y: p.z, h: p.y + (n && MEDAL[n] ? 0.29 : 0.163), n }; };
  let at = foot(0);
  /** the piece is over p, z above it: its shadow, and what the camera follows */
  function stand(p, z) {
    at = p;
    manShade.position.set(p.x, p.h + 0.02, p.y); manShade.scale.setScalar(Math.max(0.45, 1 - z / 90)); manShade.material.opacity = Math.max(0.3, 1 - z / 70);
    // a name the piece would cover moves out from under it
    if (z < 1) sites.forEach((s) => { const dx = s.g.position.x - p.x, dz = p.y - (s.g.position.z + 0.86), reach = 0.52 + (s.half || 0.5) * s.sign.scale.x; s.aside = dz > -0.25 && dz < 1.12 && Math.abs(dx) < reach ? (dx < 0 ? -1 : 1) * (reach - Math.abs(dx)) : 0; });
    wake(120);
  }
  /** where something standing at p, z pixels-ish up, is on the canvas, and how many pixels a unit is there */
  function px(p, z = 0) { const [x, y] = toPx(p.x, p.h + z / 30, p.y); v.set(p.x, p.h, p.y).applyMatrix4(camera.matrixWorldInverse); return { x, y, k: (focal / -v.z) * (W / camera.view.width) }; }
  const hitTile = (n) => { if (tiles[n]) { tiles[n].vd = -3.4; wake(900); } };

  /* sparks when something is finished */
  const sparks = new InstancedMesh(new IcosahedronGeometry(0.06, 0), new MeshBasicMaterial({ color: '#ffffff' }), 60), bits = [];
  sparks.count = 0; sparks.frustumCulled = false; world.add(sparks);
  function burst(s) {
    if (reduced) return;
    const cols = ['#ffe31a', '#ffffff', s.set.bg];
    for (let i = 0; i < 30; i++) { const a = Math.random() * TAU, q = 1 + Math.random() * 1.6; bits.push({ x: s.g.position.x, y: s.g.position.y + 0.5, z: s.g.position.z, vx: Math.cos(a) * q, vy: 2.6 + Math.random() * 2.6, vz: Math.sin(a) * q, t: 0, c: new Color(cols[i % 3]) }); }
    if (bits.length > 60) bits.splice(0, bits.length - 60);
  }

  /* how each finished landmark moves */
  const wave = (t, turns) => Math.sin(t * TAU * turns) * (1 - t);
  const ACTS = {
    medal: [1.5, (m, t) => { m.rotation.y = smooth(t) * TAU; }], globe: [1.7, (m, t) => { m.rotation.y = smooth(t) * TAU; }],
    grin: [1.1, (m, t) => { const j = Math.abs(Math.sin(t * TAU)) * (1 - t * 0.5); m.position.y = j * 0.5; m.scale.set(1 - j * 0.05, 1 + j * 0.08, 1); m.rotation.z = wave(t, 1) * 0.3; }],
    books: [1.0, (m, t) => { const j = Math.sin(t * Math.PI * 3) * (1 - t); m.scale.set(1 - j * 0.1, 1 + j * 0.16, 1); m.rotation.z = j * 0.06; }],
    shoe: [1.2, (m, t) => { const j = Math.abs(Math.sin(t * TAU * 1.5)) * (1 - t); m.position.x = Math.sin(t * Math.PI) * 0.2; m.position.y = j * 0.34; m.rotation.z = wave(t, 1.5) * 0.35; }],
    money: [1.5, (m, t) => { m.position.y = Math.sin(t * Math.PI) * 0.55; m.scale.x = 1 - Math.abs(Math.sin(t * TAU * 2)) * 0.2 * (1 - t * t); }],
    mountain: [1.0, (m, t) => { const j = Math.sin(t * Math.PI * 3) * (1 - t); m.scale.set(1 - j * 0.07, 1 + j * 0.18, 1); }],
    apple: [1.2, (m, t) => { m.rotation.z = wave(t, 2) * 0.32; }], bell: [1.7, (m, t) => { m.rotation.z = wave(t, 3.5) * 0.4; }], hugface: [1.4, (m, t) => { m.rotation.z = wave(t, 1.5) * 0.2; m.scale.setScalar(1 + Math.sin(t * Math.PI) * 0.1); }],
    heart: [1.2, (m, t) => { m.scale.setScalar(1 + Math.max(0, Math.sin(t * TAU * 2)) * 0.2 * (1 - t * 0.6)); }], bolt: [0.9, (m, t) => { m.position.y = Math.abs(Math.sin(t * TAU)) * 0.34 * (1 - t); m.rotation.z = wave(t, 3) * 0.2; }],
  };
  function perform(k) { const s = sites[k]; if (!s || !s.built || s.act != null || reduced) return; s.act = 0; wake(100); }

  /* ------------------------------------------------------------ frames, only while something is moving */
  let raf = 0, until = 0, last = 0, live = false, slow = 0, odd = false;
  function wake(ms) { if (!live) return; until = Math.max(until, performance.now() + ms); if (!raf && !dead) { last = 0; raf = requestAnimationFrame(frame); } }
  const o = new Object3D();
  function frame(now) {
    raf = 0;
    if (dead) return;
    const dt = last ? Math.min(0.04, (now - last) / 1000) : 0.016;
    last = now;
    let busy = now < until;
    // a machine that can't keep up gets a slightly softer picture rather than a jerky one
    if (last && dt > 0.024 && dt < 0.04 + 1e-9) slow += 1; else slow = Math.max(0, slow - 0.5);
    if (slow > 14 && sharp > 1) { slow = 0; sharp = Math.max(1, sharp * 0.75); renderer.setPixelRatio(sharp); }
    for (let n = 1; n <= SPACES; n++) {
      const t = tiles[n];
      if (t.dip || t.vd) { for (let i = 0; i < 2; i++) { t.vd += (-t.dip * 420 - t.vd * 15) * (dt / 2); t.dip += t.vd * (dt / 2); } if (Math.abs(t.dip) < 0.0006 && Math.abs(t.vd) < 0.02) t.dip = t.vd = 0; else busy = true; }
      let y = t.dip;
      if (enter != null) { const q = clamp((now - enter - 180 - n * 13) / 420, 0, 1); y += (1 - outBack(q, 1.5)) * 1.5; t.g.visible = q > 0; if (q < 1) busy = true; }
      if (t.g.position.y !== y) { t.g.position.y = y; shade = true; }
      if (t.pop) { const q = (now - t.pop) / 420; t.mark.scale.setScalar(q >= 1 ? 1 : Math.max(0.01, outBack(q, 3))); if (q >= 1) t.pop = 0; else busy = true; }
    }
    sites.forEach((s, k) => {
      let g = 1;
      if (enter != null) { const q = clamp((now - enter - 360 - k * 55) / 520, 0, 1); g = Math.max(0.001, outBack(q, 2.2)); if (q < 1) busy = true; }
      if (s.pop != null) { const q = (now - s.pop) / 700; if (q >= 1) s.pop = null; else { busy = shade = true; g *= q < 0.16 ? 1 - (q / 0.16) * 0.4 : 0.6 + 0.4 * outBack((q - 0.16) / 0.84, 4.2); } }
      s.stand.scale.setScalar(s.size * g);
      if (Math.abs(s.aside - s.sign.position.x) > 0.004) { s.sign.position.x += (s.aside - s.sign.position.x) * Math.min(1, dt * 9); busy = true; }
      if (s.act != null) { const [len, fn] = ACTS[s.icon]; s.act = Math.min(1, s.act + dt / len); fn(s.model, s.act); busy = shade = true; if (s.act >= 1) { s.model.rotation.set(-0.4, 0, 0); s.model.position.set(0, 0, 0.12); s.model.scale.setScalar(1); s.act = null; } }
    });
    if (enter != null) { const q = clamp((now - enter - 900) / 600, 0, 1); cup.scale.setScalar(1.08 * Math.max(0.001, outBack(q, 2))); if (now - enter > 1700) enter = null; busy = shade = true; }
    for (let i = 0; i < 2; i++) { drift[i] += (driftTo[i] - drift[i]) * Math.min(1, dt * 5); if (Math.abs(driftTo[i] - drift[i]) > 0.002) busy = true; }
    push += (pushTo - push) * Math.min(1, dt * 2.6); if (Math.abs(pushTo - push) > 0.003) busy = true; else push = pushTo;
    for (let i = bits.length - 1; i >= 0; i--) { const b = bits[i]; b.t += dt; if (b.t > 1) { bits.splice(i, 1); continue; } b.vy -= 7.5 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt; }
    sparks.count = bits.length;
    bits.forEach((b, i) => { o.position.set(b.x, b.y, b.z); o.scale.setScalar((1 - b.t) * 1.3); o.rotation.set(b.t * 6, b.t * 4, 0); o.updateMatrix(); sparks.setMatrixAt(i, o.matrix); sparks.setColorAt(i, b.c); });
    if (bits.length) { busy = true; sparks.instanceMatrix.needsUpdate = true; if (sparks.instanceColor) sparks.instanceColor.needsUpdate = true; }
    look(); zoom(dt); camera.updateMatrixWorld();
    // the shadows only change when something on the board moves, and every other frame is plenty while it does
    if (shade && (odd = !odd || !busy)) { renderer.shadowMap.needsUpdate = true; shade = false; }
    renderer.render(scene, camera);
    if (api.onframe) api.onframe();
    if (busy) raf = requestAnimationFrame(frame); else last = 0;
  }

  const ray = new Raycaster(), ndc = new Vector2();
  function pick(px, py) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((px - r.left) / r.width) * 2 - 1, 1 - ((py - r.top) / r.height) * 2);
    ray.setFromCamera(ndc, camera);
    const h = ray.intersectObjects(hits)[0];
    return h ? h.object.userData.k : null;
  }
  /** where a space is on the canvas, in pixels. up: how far above the tile */
  const spot = (n) => px(foot(n));

  // lettering waits for the deck's own typeface
  const lettered = (document.fonts ? Promise.race([Promise.all([document.fonts.load("400 60px 'Anton'"), document.fonts.load("800 60px 'Archivo'")]), new Promise((r) => setTimeout(r, 900))]).catch(() => {}) : Promise.resolve()).then(() => {
    startTop.material.map = words('START', 88, '#23246a', 256, 256); startTop.material.needsUpdate = true;
    hallSign.material.map = words('HALL OF FAME', 104, '#23246a', 820, 128); hallSign.material.needsUpdate = true;
    hallSign.rotation.x = -Math.PI / 2 + 0.0; hallSign.position.set(0, 0.325, 0.66); hall.add(hallSign);
    sites.forEach((s) => {
      s.sign.material.map = drawn(480, 96, (c, w, h) => { c.font = "800 58px 'Archivo', sans-serif"; const t = s.set.name[0] + s.set.name.slice(1).toLowerCase(), tw = c.measureText(t).width + 56; s.half = (tw / 480) * 0.75; c.fillStyle = '#fffaf0'; c.beginPath(); c.roundRect((w - tw) / 2, 8, tw, h - 16, 40); c.fill(); c.fillStyle = '#23246a'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(t, w / 2, h / 2 + 4); });
      s.sign.rotation.x = -PITCH * 0.72; s.sign.position.set(0, 0.3, 0.86); s.sign.renderOrder = 3; s.g.add(s.sign);
    });
  });
  await lettered; await breathe(true);
  resize(width, most); await breathe(true);
  stand(at, 0, 1);
  // hand everything over ahead of time: programs, then pictures, then shapes a few at a time into a corner nobody sees
  look(); camera.updateMatrixWorld();
  await renderer.compileAsync(scene, camera); await breathe(true);
  const seen = new Set();
  scene.traverse((o) => { for (const m of [].concat(o.material || [])) if (m.map) seen.add(m.map); });
  sites.forEach((q) => { if (q.card.art) seen.add(q.card.art); });
  for (const t of tiles) if (t && t.coin) { seen.add(t.coin); seen.add(t.stamp); }
  for (const t of seen) { renderer.initTexture(t); await breathe(); }
  const parts = world.children.slice(), shown = parts.map((o) => o.visible);
  parts.forEach((o) => { o.visible = false; });
  renderer.setViewport(0, 0, 4, 4);
  for (let i = 0; i < parts.length; i += 4) {
    for (let k = i; k < i + 4 && k < parts.length; k++) parts[k].visible = shown[k];
    renderer.shadowMap.needsUpdate = true;
    renderer.render(scene, camera);
    for (let k = i; k < i + 4 && k < parts.length; k++) parts[k].visible = false;
    await breathe();
  }
  parts.forEach((o, k) => { o.visible = shown[k]; });
  renderer.setViewport(0, 0, W, H);
  live = true;

  Object.assign(api, {
    canvas, resize, wide, settle, stand, foot, spot, px, pals, pick, perform, hit: hitTile,
    get width() { return W; }, get height() { return H; },
    built: () => sites.map((s, k) => (s.built ? k : -1)).filter((k) => k >= 0), lit: () => tiles.filter((t) => t && t.lit).length,
    enter() { if (reduced) return; enter = performance.now(); tiles.forEach((t) => { if (t) t.g.visible = false; }); wake(1900); },
    /** the camera leans a little with the pointer, and closer while the piece is moving */
    drift(x, y) { if (reduced) return; driftTo = [x, y]; wake(100); }, near(on) { if (reduced) return; pushTo = on ? 1 : 0; wake(600); },
    dispose() { dead = true; cancelAnimationFrame(raf); blobTex = null; scene.traverse((q) => { if (q.geometry) q.geometry.dispose(); const m = q.material; if (m) (Array.isArray(m) ? m : [m]).forEach((k) => { if (k.map) k.map.dispose(); k.dispose(); }); }); sites.forEach((q) => { if (q.card.art) { q.card.art.dispose(); q.card.dim.dispose(); } }); env.dispose(); renderer.dispose(); renderer.forceContextLoss(); canvas.remove(); },
  });
  return api;
}
