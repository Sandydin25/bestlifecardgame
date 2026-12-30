/* The Best Life board in 3D (three.js). Built to js/board3d.js, loaded only when someone opens the board.
   js/progress.js keeps the score and decides what happens; this only shows it.

   A tabletop game: land that climbs in terraces, a road of 48 painted tiles, and one landmark for each
   set in the deck. Each one is asleep, in faded colors, until its four cards are collected.

   Measured in tiles: 1 unit = one space of the road. x is right, z is towards the player, y is up. */
import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh, InstancedMesh, Object3D, Color, Vector2, Vector3, Matrix4,
  BufferGeometry, Float32BufferAttribute, SphereGeometry, CylinderGeometry, BoxGeometry, PlaneGeometry, TorusGeometry,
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
function heartShape(k) {
  const s = new Shape();
  s.moveTo(0, -0.5 * k);
  s.bezierCurveTo(-0.22 * k, -0.28 * k, -0.62 * k, -0.02 * k, -0.6 * k, 0.26 * k);
  s.bezierCurveTo(-0.58 * k, 0.56 * k, -0.2 * k, 0.64 * k, 0, 0.32 * k);
  s.bezierCurveTo(0.2 * k, 0.64 * k, 0.58 * k, 0.56 * k, 0.6 * k, 0.26 * k);
  s.bezierCurveTo(0.62 * k, -0.02 * k, 0.22 * k, -0.28 * k, 0, -0.5 * k);
  return s;
}

/* ------------------------------------------------------------ the landmarks, one per icon in the deck. Each stands on y = 0. */
const INK = '#2a2047';
const LEAN = -0.42; // flat things lean back a little, towards the eye
const faceMat = () => gloss('#ffd21c');
/** eyes, cheeks and a mouth on a clear square, for anything that needs waking up. ink: for dark things, use light */
const looks = {};
const expression = (mood, ink = INK) => looks[mood + ink] || (looks[mood + ink] = drawn(256, 256, (c) => {
  c.translate(128, 128); c.lineCap = c.lineJoin = 'round'; c.fillStyle = 'rgba(255,110,120,.6)';
  for (const s of [-1, 1]) { c.beginPath(); c.ellipse(s * 88, 26, 20, 13, 0, 0, TAU); c.fill(); }
  c.fillStyle = c.strokeStyle = ink;
  if (mood === 'asleep') { c.lineWidth = 13; for (const s of [-1, 1]) { c.beginPath(); c.arc(s * 50, -26, 21, 0.12 * Math.PI, 0.88 * Math.PI); c.stroke(); } c.beginPath(); c.ellipse(0, 42, 10, 13, 0, 0, TAU); c.fill(); return; }
  for (const s of [-1, 1]) { c.beginPath(); c.ellipse(s * 48, -22, 17, 29, 0, 0, TAU); c.fill(); }
  c.beginPath(); c.moveTo(-42, 26); c.quadraticCurveTo(0, 38, 42, 26); c.quadraticCurveTo(36, 82, 0, 82); c.quadraticCurveTo(-36, 82, -42, 26); c.fill();
  c.save(); c.clip(); c.fillStyle = '#ff6a5e'; c.beginPath(); c.ellipse(0, 84, 26, 18, 0, 0, TAU); c.fill(); c.restore();
  c.fillStyle = ink === INK ? '#fff' : INK; for (const s of [-1, 1]) { c.beginPath(); c.arc(s * 48 - 5, -34, 7, 0, TAU); c.fill(); }
}));
const skin = (ink) => { const m = new MeshStandardMaterial({ map: expression('asleep', ink), transparent: true, roughness: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }); m.userData.ink = ink; return m; };
/** a face for a flat front (size across) or wrapped on a ball (r) */
const flatFace = (size, x, y, z, ink) => { const f = mesh(new PlaneGeometry(size, size), skin(ink), x, y, z); f.castShadow = false; f.name = 'face'; f.renderOrder = 2; return f; };
const ballFace = (rad, x, y, z, up = 0.35, ink) => { const f = mesh(new SphereGeometry(rad * 1.012, 24, 18, Math.PI * 0.5 - 0.72, 1.44, Math.PI / 2 - 0.72, 1.44), skin(ink), x, y, z); f.rotation.x = -up; f.castShadow = false; f.name = 'face'; f.renderOrder = 2; return f; };
/** Sam, Rosie, Max, Lou and Smiley, as little figures */
function friend(id) {
  const g = new Group(), [col, blush] = { sam: ['#a374ee'], rosie: ['#ff6ba8'], max: ['#ff8a2b'], lou: ['#86d34f'], smiley: ['#ffd91c'] }[id], R = 0.36, y = R;
  g.add(ball(R, gloss(col, { roughness: 0.25 }), 0, y, 0, 32));
  const f = ballFace(R, 0, y, 0, 0.86); f.material.map = expression(id === 'lou' ? 'asleep' : 'awake'); g.add(f);
  const at = (a, up, d = R) => [Math.sin(a) * Math.cos(up) * d, y + Math.sin(up) * d, Math.cos(a) * Math.cos(up) * d];
  if (id === 'sam') { const m = paint('#231a45'); for (const s of [-1, 1]) { const q = mesh(new TorusGeometry(0.105, 0.017, 10, 28), m, ...at(s * 0.36, 0.72, R * 1.04)); q.lookAt(new Vector3(...at(s * 0.36, 0.72, 4))); g.add(q); } }
  if (id === 'rosie') { const m = gloss('#ffd91c'); for (const s of [-1, 1]) { const b = ball(0.1, m, s * 0.1, y + R + 0.03, 0.05, 18); b.scale.set(1.15, 0.8, 0.6); b.rotation.z = s * 0.35; g.add(b); } g.add(ball(0.05, paint('#f09a00'), 0, y + R + 0.03, 0.08, 14)); }
  if (id === 'max') { const b = mesh(new TorusGeometry(0.245, 0.05, 10, 40), gloss('#2f62ea'), 0, y + 0.265, -0.05); b.rotation.x = Math.PI / 2 - 0.3; g.add(b); }
  if (id === 'lou') { g.add(rod(0.014, 0.014, 0.16, paint('#3f7d22'), 0, y + R + 0.07, 0, 8)); for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU, p = ball(0.055, paint('#ffffff'), Math.cos(a) * 0.075, y + R + 0.18, Math.sin(a) * 0.075, 12); p.scale.y = 0.45; g.add(p); } g.add(ball(0.045, paint('#ffc91c'), 0, y + R + 0.195, 0, 12)); }
  g.userData.id = id;
  return g;
}
const MODELS = {
  medal() {
    const g = new Group(), gold = metal('#ffc52e'), red = paint('#e0303c'), white = paint('#fbf7ef'), blue = paint('#2c57c9');
    for (const s of [-1, 1]) {
      const band = new Group();
      [[-0.1, blue], [0, white], [0.1, red]].forEach(([x, m]) => band.add(mesh(new BoxGeometry(0.1, 0.8, 0.045), m, x, 0, 0)));
      band.position.set(s * 0.2, 1.2, -0.03 * s); band.rotation.z = -s * 0.42; g.add(band);
    }
    const disc = rod(0.5, 0.5, 0.13, gold, 0, 0.56, 0.05, 64); disc.rotation.x = Math.PI / 2; g.add(disc);
    g.add(mesh(new TorusGeometry(0.47, 0.06, 14, 64), gold, 0, 0.56, 0.1));
    g.add(flatFace(0.74, 0, 0.55, 0.125));
    g.scale.setScalar(0.88); g.rotation.x = LEAN;
    return g;
  },
  grin() { const g = new Group(), b = ball(0.62, faceMat(), 0, 0.62, 0, 48); g.add(b, ballFace(0.62, 0, 0.62, 0, 0.55)); return g; },
  books() {
    const g = new Group(), page = paint('#f7efdc', { roughness: 0.8 });
    [['#d8392f', 1.18, 0.27, 0.05, 0], ['#2c6fc4', 1.05, 0.23, -0.12, 0.27], ['#2f9a55', 1.1, 0.25, 0.09, 0.5], ['#f0b429', 0.9, 0.2, -0.2, 0.75]].forEach(([c, w, h, r, y]) => {
      const b = new Group(), cover = gloss(c), d = 0.74;
      b.add(block(w, 0.045, d, 0.05, cover)); const top = block(w, 0.045, d, 0.05, cover); top.position.y = h - 0.045; b.add(top);
      b.add(mesh(new BoxGeometry(w - 0.1, h - 0.06, d - 0.08), page, 0.02, h / 2, 0));
      const spine = rod(h / 2, h / 2, d, cover, -w / 2 + 0.03, h / 2, 0, 20); spine.rotation.x = Math.PI / 2; spine.scale.set(0.5, 1, 1); b.add(spine);
      b.add(mesh(new BoxGeometry(w * 0.42, 0.05, 0.006), metal('#ffd970'), 0.05, h / 2, d / 2 - 0.035));
      b.position.y = y; b.rotation.y = r; g.add(b);
    });
    const f = flatFace(0.68, 0.02, 0.212, 0); f.rotation.x = -Math.PI / 2; g.children[3].add(f);
    return g;
  },
  shoe() {
    const g = new Group(), body = gloss('#2f9be6'), sole = paint('#ffffff', { roughness: 0.5 }), trim = gloss('#ff5338'), dark = paint('#1d3f78', { roughness: 0.8 });
    const s = new Shape(); // heel on the left, toe on the right
    s.moveTo(-0.66, 0.16); s.lineTo(0.66, 0.16); s.bezierCurveTo(0.84, 0.18, 0.82, 0.42, 0.6, 0.47); s.bezierCurveTo(0.38, 0.52, 0.2, 0.64, 0.06, 0.84);
    s.bezierCurveTo(0.0, 0.93, -0.1, 0.93, -0.16, 0.86); s.lineTo(-0.52, 0.72); s.bezierCurveTo(-0.58, 0.7, -0.6, 0.86, -0.68, 0.84); s.bezierCurveTo(-0.76, 0.8, -0.72, 0.4, -0.66, 0.16);
    g.add(cutout(s, 0.24, 0.1, body, 7));
    const hole = ball(0.2, dark, -0.33, 0.8, 0, 24); hole.scale.set(1.12, 0.32, 0.7); hole.rotation.z = 0.36; g.add(hole);
    const u = new Shape(); u.moveTo(-0.72, 0.02); u.lineTo(0.66, 0.02); u.bezierCurveTo(0.92, 0.04, 0.92, 0.2, 0.78, 0.23); u.lineTo(-0.7, 0.2); u.bezierCurveTo(-0.82, 0.16, -0.82, 0.04, -0.72, 0.02);
    g.add(cutout(u, 0.34, 0.06, sole, 4));
    for (let i = 0; i < 4; i++) { const l = tube([[0.0 + i * 0.105, 0.87 - i * 0.105, 0.17], [0.045 + i * 0.105, 0.93 - i * 0.105, 0], [0.0 + i * 0.105, 0.87 - i * 0.105, -0.17]], 0.027, sole); g.add(l); }
    g.add(tube([[-0.56, 0.52, 0.235], [-0.2, 0.33, 0.25], [0.16, 0.42, 0.24], [0.46, 0.56, 0.12]], 0.05, trim));
    g.children.splice(g.children.indexOf(g.children[g.children.length - 1]), 1); // the face goes where the stripe was
    g.add(flatFace(0.52, 0.12, 0.42, 0.235));
    g.scale.setScalar(0.98); g.rotation.set(LEAN, -0.28, 0);
    return g;
  },
  money() {
    const g = new Group(), green = paint('#3fae5a'), dark = paint('#237a3d'), band = paint('#fff3cf'), gold = metal('#ffc52e');
    const face = paint('#ffffff', { map: drawn(512, 256, (c, w, h) => { c.fillStyle = '#58c272'; c.fillRect(0, 0, w, h); c.strokeStyle = '#1f7238'; c.lineWidth = 12; c.strokeRect(20, 20, w - 40, h - 40); c.beginPath(); c.arc(w / 2, h / 2, 78, 0, TAU); c.fillStyle = '#a9e8b6'; c.fill(); c.stroke(); c.fillStyle = '#1f7238'; c.font = '900 128px Arial'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('$', w / 2, h / 2 + 8); }) });
    for (let i = 0; i < 6; i++) { const b = block(1.12, 0.088, 0.6, 0.03, i % 2 ? green : dark); b.position.y = i * 0.088; b.rotation.y = (i % 3 - 1) * 0.03; g.add(b); }
    const top = mesh(new PlaneGeometry(1.06, 0.54), face, 0, 0.5325, 0); top.rotation.x = -Math.PI / 2; top.castShadow = false; g.add(top);
    g.add(mesh(new BoxGeometry(0.2, 0.545, 0.63), band, -0.3, 0.268, 0));
    [[0.62, 0, 0.34, 5], [0.86, 0, 0.06, 3], [0.36, 0, 0.5, 2]].forEach(([x, , z, n]) => { for (let i = 0; i < n; i++) { const c = rod(0.17, 0.17, 0.06, gold, x + (i % 2) * 0.012, 0.03 + i * 0.066, z, 32); g.add(c); } });
    const mf = flatFace(0.5, 0.18, 0.538, 0.0); mf.rotation.x = -Math.PI / 2; g.add(mf);
    const coin = rod(0.24, 0.24, 0.06, gold, 0.1, 0.8, -0.34, 40); coin.rotation.x = Math.PI / 2; coin.name = 'coin'; g.add(coin);
    const st = cutout(starShape(0.13), 0.02, 0.01, metal('#fff0a0')); st.position.set(0.1, 0.8, -0.305); g.add(st);
    g.position.x = -0.12;
    return g;
  },
  mountain() {
    const g = new Group(), r = dice(11), rock = paint('#8a7f8f', { roughness: 0.85, flatShading: true }), rock2 = paint('#a0918f', { roughness: 0.85, flatShading: true }), snow = paint('#ffffff', { roughness: 0.6, flatShading: true });
    const peak = (h, w, x, z, m) => {
      const geo = new ConeGeometry(w, h, 9, 5), p = geo.attributes.position, cap = [];
      const amp = {};
      for (let i = 0; i < p.count; i++) { const y = p.getY(i) / h + 0.5, key = `${p.getX(i).toFixed(2)},${y.toFixed(2)},${p.getZ(i).toFixed(2)}`; if (amp[key] == null) amp[key] = 1 + (r() - 0.5) * 0.42 * (y > 0.98 ? 0 : 1); p.setX(i, p.getX(i) * amp[key]); p.setZ(i, p.getZ(i) * amp[key]); cap.push(y); }
      geo.computeVertexNormals();
      g.add(mesh(geo, m, x, h / 2, z));
      const c = new ConeGeometry(w * 0.41, h * 0.4, 9, 2), q = c.attributes.position;
      for (let i = 0; i < q.count; i++) { const k = q.getY(i) < -h * 0.15 ? 1 + Math.sin(i * 2.4) * 0.1 : 1.04; q.setX(i, q.getX(i) * k); q.setZ(i, q.getZ(i) * k); if (q.getY(i) < -h * 0.15) q.setY(i, q.getY(i) + Math.sin(i * 3.1) * h * 0.05); }
      c.computeVertexNormals(); g.add(mesh(c, snow, x, h * 0.81, z));
    };
    peak(1.35, 0.68, -0.1, 0, rock); peak(0.88, 0.5, 0.46, 0.14, rock2); peak(0.62, 0.4, -0.56, 0.2, rock2);
    const cloud = new Group(), w = paint('#ffffff', { roughness: 0.9 }); [[0, 0, 0.15], [0.17, -0.02, 0.12], [-0.17, -0.03, 0.11], [0.06, 0.08, 0.12]].forEach(([x, y, s]) => cloud.add(ball(s, w, x, y, 0, 18))); cloud.position.set(0.34, 1.12, 0.36); cloud.name = 'cloud'; g.add(cloud);
    const mf = flatFace(0.62, -0.1, 0.52, 0.56, '#ffffff'); mf.rotation.x = -0.5; g.add(mf);
    return g;
  },
  apple() {
    const g = new Group(), red = gloss('#e02a26', { roughness: 0.22 });
    g.add(lathe([[0, 0.1], [0.12, 0.03], [0.26, 0], [0.42, 0.1], [0.55, 0.32], [0.61, 0.58], [0.58, 0.82], [0.46, 0.99], [0.3, 1.05], [0.14, 1.0], [0.03, 0.88], [0, 0.86]], red, 56));
    g.add(tube([[0, 0.86, 0], [0.02, 1.05, 0], [0.09, 1.24, 0]], 0.035, paint('#6b4320')));
    const l = new Shape(); l.moveTo(0, 0); l.bezierCurveTo(0.08, 0.2, 0.3, 0.26, 0.46, 0.18); l.bezierCurveTo(0.38, 0, 0.18, -0.08, 0, 0);
    const leaf = cutout(l, 0.015, 0.015, gloss('#4cb944'), 2); leaf.position.set(0.05, 1.1, 0); leaf.rotation.set(-0.4, 0.2, 0.2); g.add(leaf);
    const f = ballFace(0.6, 0, 0.56, 0, 0.4); g.add(f);
    return g;
  },
  bell() {
    const g = new Group(), brass = metal('#e9a92c', { side: DoubleSide }), wood = paint('#7a4a26', { roughness: 0.7 });
    const swing = new Group(); swing.name = 'swing'; swing.position.y = 1.3;
    const b = lathe([[0.0, 0], [0.12, -0.01], [0.21, -0.07], [0.26, -0.2], [0.29, -0.42], [0.36, -0.62], [0.47, -0.76], [0.49, -0.82], [0.44, -0.84], [0.38, -0.78]], brass, 56); swing.add(b);
    const rim = mesh(new TorusGeometry(0.465, 0.035, 12, 56), brass, 0, -0.8, 0); rim.rotation.x = Math.PI / 2; swing.add(rim);
    const mid = mesh(new TorusGeometry(0.3, 0.018, 10, 48), brass, 0, -0.44, 0); mid.rotation.x = Math.PI / 2; swing.add(mid);
    swing.add(ball(0.1, metal('#8d5c12'), 0, -0.88, 0, 20)); const bf = flatFace(0.58, 0, -0.5, 0.42); bf.rotation.x = -0.34; swing.add(bf); g.add(swing);
    for (const s of [-1, 1]) { const p = block(0.13, 1.42, 0.2, 0.04, wood); p.position.x = s * 0.66; g.add(p); const f = block(0.24, 0.1, 0.46, 0.04, wood); f.position.x = s * 0.66; g.add(f); }
    const yoke = block(1.6, 0.17, 0.24, 0.06, wood); yoke.position.y = 1.34; g.add(yoke);
    return g;
  },
  hugface() {
    const g = new Group();
    [[0.5, 'hug', -0.3, -0.12, 0.1], [0.43, 'hug', 0.42, -0.02, -0.12], [0.28, 'grin', 0.08, 0.5, 0]].forEach(([q, , x, z]) => { g.add(ball(q, faceMat(), x, q, z, 40), ballFace(q, x, q, z, 0.55)); });
    const h = cutout(heartShape(0.36), 0.06, 0.05, gloss('#ff3f63')); h.position.set(0.12, 1.2, 0); h.name = 'heart'; g.add(h);
    return g;
  },
  globe() {
    const g = new Group(), brass = metal('#d9a23a');
    const tex = drawn(1024, 512, (c, w, h) => {
      const s = c.createLinearGradient(0, 0, 0, h); s.addColorStop(0, '#4fb3ea'); s.addColorStop(1, '#1f6fc0'); c.fillStyle = s; c.fillRect(0, 0, w, h);
      c.fillStyle = '#56b949'; c.strokeStyle = '#3d9336'; c.lineWidth = 5; c.lineJoin = 'round';
      // the continents, near enough, as [longitude, latitude]
      [[[-165, 66], [-125, 70], [-85, 72], [-60, 56], [-68, 45], [-80, 30], [-97, 25], [-90, 16], [-80, 8], [-105, 20], [-124, 40], [-135, 58]],
        [[-80, 10], [-60, 9], [-36, -6], [-42, -23], [-58, -36], [-68, -54], [-74, -40], [-71, -18], [-81, -5]],
        [[-10, 36], [10, 37], [32, 31], [43, 12], [51, 11], [40, -4], [39, -20], [26, -34], [18, -33], [12, -8], [8, 5], [-8, 5], [-17, 15]],
        [[-9, 38], [-2, 44], [5, 54], [10, 64], [28, 71], [60, 70], [105, 77], [150, 71], [178, 66], [158, 56], [140, 52], [128, 38], [121, 28], [107, 12], [100, 6], [94, 18], [80, 8], [72, 20], [58, 24], [44, 14], [36, 32], [27, 38], [14, 42]],
        [[114, -22], [130, -12], [142, -11], [153, -27], [146, -39], [130, -32], [115, -34]], [[-52, 60], [-22, 70], [-30, 83], [-60, 80]], [[-180, -74], [180, -74], [180, -90], [-180, -90]]].forEach((poly, i) => {
        if (i === 6 || i === 5) { c.fillStyle = '#f4f8ff'; c.strokeStyle = '#d6e4f5'; } else { c.fillStyle = '#56b949'; c.strokeStyle = '#3d9336'; }
        const P = poly.map(([a, b]) => [((a + 180) / 360) * w, ((90 - b) / 180) * h]);
        c.beginPath(); P.forEach(([x, y], k) => { const n = P[(k + 1) % P.length]; k ? c.quadraticCurveTo(x, y, (x + n[0]) / 2, (y + n[1]) / 2) : c.moveTo((x + n[0]) / 2, (y + n[1]) / 2); }); c.closePath(); c.fill(); c.stroke();
      });
    });
    const spin = new Group(); spin.position.y = 0.92; spin.rotation.z = -0.4;
    const world = ball(0.52, gloss('#ffffff', { map: tex }), 0, 0, 0, 48); world.name = 'spin'; world.rotation.y = -1.0; spin.add(world);
    const gf = ballFace(0.52, 0, 0.92, 0, 0.5); g.add(gf);
    const arc = mesh(new TorusGeometry(0.62, 0.035, 12, 48, Math.PI), brass); arc.rotation.z = -Math.PI / 2; spin.add(arc);
    for (const s of [-1, 1]) spin.add(rod(0.035, 0.035, 0.14, brass, 0, s * 0.57, 0, 14)); g.add(spin);
    g.add(lathe([[0, 0], [0.4, 0], [0.42, 0.05], [0.3, 0.1], [0.08, 0.15], [0.055, 0.3], [0, 0.32]], brass, 40));
    return g;
  },
  heart() { const g = new Group(), h = cutout(heartShape(1.02), 0.2, 0.13, gloss('#ff3f7d', { roughness: 0.2 }), 8); h.position.y = 0.7; g.add(h, flatFace(0.8, 0, 0.78, 0.235)); g.rotation.x = LEAN; return g; },
  bolt() {
    const s = new Shape(); [[0.16, 0.8], [-0.36, -0.06], [-0.04, -0.06], [-0.2, -0.74], [0.38, 0.18], [0.05, 0.18], [0.36, 0.8]].forEach(([x, y], i) => s[i ? 'lineTo' : 'moveTo'](x, y)); s.closePath();
    const g = new Group(), b = cutout(s, 0.16, 0.06, gloss('#ffcf1a', { emissive: '#ff8a00', emissiveIntensity: 0.16 }), 4); b.position.y = 0.88; g.add(b, flatFace(0.5, 0.05, 1.12, 0.145)); g.rotation.x = LEAN; return g;
  },
  pawn() { const g = new Group(), m = gloss('#ffd91c', { roughness: 0.2 }); g.add(lathe([[0, 0], [0.4, 0], [0.43, 0.05], [0.42, 0.13], [0.33, 0.2], [0.22, 0.3], [0.155, 0.5], [0.13, 0.68], [0.23, 0.72], [0.24, 0.77], [0.15, 0.81], [0.14, 0.83]], m, 48)); g.add(ball(0.265, m, 0, 1.02, 0, 36)); const f = ballFace(0.265, 0, 1.02, 0, 0.5); f.material.map = expression('awake'); g.add(f); return g; },
  trophy() {
    const g = new Group(), gold = metal('#ffc52e', { side: DoubleSide }), base = gloss('#3b2a5e');
    g.add(block(0.98, 0.24, 0.98, 0.08, base)); const b2 = block(0.72, 0.2, 0.72, 0.06, base); b2.position.y = 0.24; g.add(b2);
    const plate = mesh(new BoxGeometry(0.44, 0.1, 0.01), gold, 0, 0.12, 0.495); g.add(plate);
    const cup = lathe([[0, 0.44], [0.24, 0.44], [0.26, 0.5], [0.1, 0.58], [0.075, 0.76], [0.14, 0.86], [0.34, 1.0], [0.48, 1.28], [0.52, 1.62], [0.56, 1.66], [0.52, 1.69], [0.47, 1.64], [0.42, 1.3], [0.28, 1.06], [0, 0.98]], gold, 64); g.add(cup);
    for (const s of [-1, 1]) g.add(tube([[s * 0.47, 1.52, 0], [s * 0.76, 1.56, 0], [s * 0.82, 1.32, 0], [s * 0.62, 1.12, 0], [s * 0.4, 1.08, 0]], 0.045, gold));
    const st = cutout(starShape(0.2), 0.03, 0.02, metal('#fff3b0', { roughness: 0.15 })); st.position.set(0, 1.36, 0.5); st.rotation.x = -0.12; g.add(st);
    return g;
  },
};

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
  const halfW = run / 2 + R + HALF + 0.85, front = HALF + 1.05, back = rowZ(rows - 1) - 2 * R - 2.75;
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
export function create(host, { sets, icon, reduced = false, most = 0, onReady } = {}) {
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
  host.append(canvas);

  const env = studio(renderer), scene = new Scene();
  scene.environment = env.texture;
  scene.environmentIntensity = 0.62;
  const camera = new PerspectiveCamera(30, 1, 1, 400);
  scene.add(new HemisphereLight(0xdfe6ff, 0x6a5a78, 0.75));
  const sun = new DirectionalLight(0xfff1da, 2.5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03; sun.shadow.radius = 5;
  scene.add(sun, sun.target);

  const wide = host.clientWidth >= 540, P = plan(wide), world = new Group();
  scene.add(world);
  const midZ = (P.front + P.back) / 2, deep = P.front - P.back;

  /* the board it all stands on */
  const slab = block(P.halfW * 2 + 0.5, 0.46, deep + 0.5, 0.7, gloss('#2b2d7c', { roughness: 0.4 }));
  slab.position.set(0, -0.62, midZ); world.add(slab);
  const lip = block(P.halfW * 2 + 0.24, 0.1, deep + 0.24, 0.6, paint('#fff4d6', { roughness: 0.6 }));
  lip.position.set(0, -0.2, midZ); world.add(lip);
  const table = mesh(new PlaneGeometry(60, 60), new ShadowMaterial({ opacity: 0.42, color: 0x090a30 }), 0, -0.625, midZ);
  table.rotation.x = -Math.PI / 2; table.castShadow = false; world.add(table);

  /* land: one sheet per terrace, each a little further along in the day */
  const LAND = wide ? ['#8fdc5a', '#4fc98a', '#ffcf5c', '#b9a2f7'] : ['#8fdc5a', '#5fcb6a', '#3fc79a', '#ffd15c', '#ffab6e', '#d39cf2', '#9d9bfa'];
  for (let t = 0; t <= P.rows; t++) {
    const s = new Shape(), w = P.halfW, r = 0.52, pts = [];
    for (let i = 0; i <= 60; i++) { const x = lerp(-w, w, i / 60); pts.push([x, t ? P.edge(t, x) : P.front]); }
    // the shape is drawn in x, -z
    if (t) { pts.forEach(([x, z], i) => s[i ? 'lineTo' : 'moveTo'](x, -z)); }
    else { s.moveTo(-w, -P.front + r); s.absarc(-w + r, -P.front + r, r, Math.PI, Math.PI * 1.5); s.lineTo(w - r, -P.front); s.absarc(w - r, -P.front + r, r, -Math.PI / 2, 0); }
    s.lineTo(w, -P.back - r); s.absarc(w - r, -P.back - r, r, 0, Math.PI / 2); s.lineTo(-w + r, -P.back); s.absarc(-w + r, -P.back - r, r, Math.PI / 2, Math.PI);
    s.closePath();
    const bev = 0.05, g = new ExtrudeGeometry(s, { depth: (t ? STEP : 0.16) - bev, bevelEnabled: true, bevelThickness: bev, bevelSize: 0.04, bevelOffset: -0.04, bevelSegments: 3, curveSegments: 12 });
    g.rotateX(-Math.PI / 2);
    const land = new Color(LAND[t]), m = [paint(land, { roughness: 0.92 }), paint(land.clone().lerp(new Color('#5a3a8a'), 0.24), { roughness: 0.9 })];
    const sheet = mesh(g, m, 0, t ? (t - 1) * STEP : -0.16, 0);
    world.add(sheet);
  }

  /* the road */
  const bed = paint('#fff6e2', { roughness: 0.7 });
  for (let r = 0; r < P.rows; r++) world.add(mesh(slice(P, r * P.len, (r + 1) * P.len, HALF + 0.09, 0.045, -0.6, 0.02, 60), bed));
  const load = (src) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });
  const tiles = [], coins = {}, plain = {};
  const MEDAL = { 12: '#d98a4e', 24: '#d3d9e4', 36: '#ffc52e', 48: '#ffc52e' };
  for (let n = 1; n <= SPACES; n++) {
    const set = sets[Math.floor((n - 1) / 4)], pale = new Color(set.bg).lerp(new Color('#ffffff'), 0.46);
    const on = gloss(set.bg, { roughness: 0.3 }), off = plain[set.id] || (plain[set.id] = paint(pale, { roughness: 0.6 }));
    const g = new Group(), body = mesh(slice(P, n - 0.965, n - 0.035, HALF, 0.16, 0, 0.045, 8), off), mid = P.road(n - 0.5);
    g.add(body); world.add(g);
    const slope = (P.road(n - 0.4).y - P.road(n - 0.6).y) / 0.2, dirx = P.road(n - 0.45).x - mid.x, dirz = P.road(n - 0.45).z - mid.z, tilt = new Vector3(dirx, slope * 0.05, dirz).normalize();
    const up = new Vector3().crossVectors(new Vector3(mid.nx, 0, mid.nz), tilt).normalize(); if (up.y < 0) up.negate();
    let mark;
    if (MEDAL[n]) {
      mark = new Group();
      const m = metal(MEDAL[n]); mark.add(rod(0.33, 0.35, 0.09, m, 0, 0.045, 0, 48));
      const st = cutout(starShape(0.2), 0.03, 0.015, metal('#fff6d8', { roughness: 0.2 })); st.rotation.x = -Math.PI / 2; st.position.y = 0.105; mark.add(st); coins[n] = mark;
    } else {
      mark = mesh(new PlaneGeometry(0.52, 0.52).rotateX(-Math.PI / 2), new MeshStandardMaterial({ transparent: true, opacity: 0.5, roughness: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
      mark.castShadow = false; mark.visible = false;
    }
    mark.position.set(mid.x, mid.y, mid.z).addScaledVector(up, 0.163);
    mark.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), up);
    g.add(mark);
    tiles[n] = { g, body, on, off, mark, up, dip: 0, vd: 0, lit: false, set };
  }
  // each set's own icon is printed on its tiles
  const printed = Promise.all(sets.map((set, k) => load(icon(set.icon)).then((img) => {
    if (!img) return;
    const map = drawn(192, 192, (c, w, h) => { c.fillStyle = 'rgba(255,255,255,.96)'; c.beginPath(); c.arc(w / 2, h / 2, 92, 0, TAU); c.fill(); c.drawImage(img, 30, 30, 132, 132); });
    for (let i = 1; i <= 4; i++) { const t = tiles[k * 4 + i]; if (!MEDAL[k * 4 + i]) { t.mark.material.map = map; t.mark.material.needsUpdate = true; t.mark.visible = true; } }
  })));

  const start = new Group(), sp = P.road(-0.62);
  start.add(rod(0.62, 0.66, 0.16, gloss('#ffffff'), 0, 0.08, 0, 56));
  const startTop = mesh(new PlaneGeometry(1.16, 1.16).rotateX(-Math.PI / 2), new MeshStandardMaterial({ transparent: true, roughness: 0.5 }), 0, 0.163, 0);
  startTop.castShadow = false; start.add(startTop); start.position.set(sp.x, 0, sp.z); world.add(start);
  const words = (text, size, color, w, h, font = 'Anton, Impact, sans-serif') => drawn(w, h, (c) => { c.fillStyle = color; c.font = `400 ${size}px ${font}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(text, w / 2, h / 2 + size * 0.05); });

  /* landmarks */
  const naps = new Map(), drowsy = (m) => { if (!naps.has(m)) { const d = m.clone(); const q = d.color.getHSL({}); d.color.setHSL(q.h, q.s, q.l + (0.84 - q.l) * 0.36); if (d.emissive) d.emissiveIntensity *= 0.4; naps.set(m, d); } return naps.get(m); };
  const hits = [];
  const sites = P.sites.map((s, k) => {
    const set = sets[k], g = new Group(), model = MODELS[set.icon](), base = rod(0.8, 0.86, 0.13, paint(set.bg), 0, 0.065, 0, 56), size = wide ? 1.0 : 0.95;
    g.position.set(s.x, s.y, s.z);
    const stand = new Group(); stand.position.y = 0.13; stand.scale.setScalar(size); stand.add(model);
    const baseOff = plain[set.id], baseOn = gloss(set.bg);
    g.add(base, stand);
    const pips = [0, 1, 2, 3].map((i) => { const a = Math.PI * (0.5 + (i - 1.5) * 0.17), p = ball(0.062, paint('#cfc6bd'), Math.cos(a) * -0.73, 0.14, Math.sin(a) * 0.73, 16); g.add(p); return p; });
    const sign = mesh(new PlaneGeometry(1.5, 0.3), new MeshBasicMaterial({ transparent: true, depthWrite: false }), 0, 0.0, 1.02);
    sign.castShadow = sign.receiveShadow = false;
    const parts = [];
    const faces = [];
    model.traverse((o) => { if (o.name === 'face') faces.push(o); else if (o.isMesh) parts.push([o, o.material, drowsy(o.material)]); });
    const hit = mesh(new CylinderGeometry(0.9, 0.9, 2, 12), new MeshBasicMaterial({ visible: false }), 0, 0.9, 0); hit.castShadow = false; hit.userData.k = k; g.add(hit); hits.push(hit);
    world.add(g);
    const named = {}; model.traverse((o) => { if (o.name) named[o.name] = o; });
    return { g, stand, model, faces, base, baseOn, baseOff, pips, sign, parts, named, icon: set.icon, rest: model.rotation.clone(), set, size, built: null, some: -1, act: null, pop: null };
  });

  /* the Hall of Fame */
  const hall = new Group(), stone = paint('#fff6e4', { roughness: 0.6 }), dais = paint('#ffd23f', { roughness: 0.5 });
  [[4.5, 0.16, 2.6], [3.9, 0.16, 2.2]].forEach(([w, h, d], i) => { const b = block(w, h, d, 0.2, i ? dais : stone); b.position.y = i * 0.16; hall.add(b); });
  const cup = MODELS.trophy(), cupParts = []; cup.position.set(0, 0.32, -0.45); cup.scale.setScalar(1.08); cup.traverse((o) => { if (o.isMesh) cupParts.push([o, o.material]); }); hall.add(cup);
  for (const x of [-1.55, -1.02, 1.02, 1.55]) { const c = new Group(); c.add(rod(0.1, 0.115, 1.15, stone, 0, 0.62, 0, 24)); const a = block(0.32, 0.08, 0.32, 0.03, stone); c.add(a); const t = block(0.32, 0.08, 0.32, 0.03, stone); t.position.y = 1.18; c.add(t); c.add(ball(0.12, metal('#ffc52e'), 0, 1.38, 0, 20)); c.position.set(x, 0.32, -0.6); hall.add(c); }
  const hallSign = mesh(new PlaneGeometry(3.5, 0.55), new MeshStandardMaterial({ transparent: true, roughness: 0.6 }), 0, 0.0, 0.93); hallSign.castShadow = false;
  hall.position.set(P.fame.x, P.fame.y, P.fame.z); world.add(hall);
  { // stepping stones from the last space to the plaza
    const a = P.road(SPACES), b = { x: Math.sign(a.x) * 2.25, z: P.fame.z + 0.35 }, n = Math.max(1, Math.round(Math.hypot(a.x - b.x, a.z - b.z) / 0.62));
    for (let i = 0; i < n; i++) { const t = (i + 0.6) / n; world.add(rod(0.24, 0.27, 0.1, stone, lerp(a.x, b.x, t), P.fame.y + 0.05, lerp(a.z, b.z, t) + Math.sin(t * 3) * -0.1, 28)); }
  }

  const pals = [];
  /* growing things, kept off the road and out of the landmarks' way */
  {
    const r = dice(wide ? 23 : 31), spots = [], roadPts = Array.from({ length: 260 }, (_, i) => P.road(-1.4 + (i / 259) * (SPACES + 1.4)));
    const clear = (x, z, d) => roadPts.every((p) => Math.hypot(p.x - x, p.z - z) > HALF + 0.1 + d) && P.sites.every((s) => Math.hypot(s.x - x, s.z - z) > 0.92 + d && !(Math.abs(s.x - x) < 0.7 && z > s.z && z < s.z + 1.3)) && !(Math.abs(x - P.fame.x) < 2.3 + d && Math.abs(z - P.fame.z) < 1.5 + d) && spots.every((q) => Math.hypot(q[0] - x, q[1] - z) > (d + q[2]) * 0.95);
    const level = (x, z, d) => { const h = P.height(x, z); return [[d, 0], [-d, 0], [0, d], [0, -d]].every(([a, b]) => P.height(x + a, z + b) === h) ? h : null; };
    // Lou, Rosie and Max wait by the medals; Sam reads near the start; Smiley has the best seat
    [['lou', 12], ['rosie', 24], ['max', 36], ['sam', 3]].forEach(([id, n]) => {
      const p = P.road(n - 0.5); let best = null;
      for (let i = 0; i < 900; i++) { const a = r() * TAU, d = 0.86 + r() * 1.9, x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d; if (Math.abs(x) > P.halfW - 0.5 || z > P.front - 0.42 || z < P.back + 0.4) continue; const y = level(x, z, 0.36); if (y == null || !clear(x, z, 0.34)) continue; if (!best || d < best[3]) best = [x, y, z, d]; }
      if (!best) return;
      const f = friend(id); f.position.set(best[0], best[1], best[2]); f.scale.setScalar(1.12); world.add(f); spots.push([best[0], best[2], 0.42]); pals.push({ g: f, y: best[1], id, n, v: 0, h: 0, k: 1, vk: 0 });
    });
    const trees = [], bushes = [], flowers = [], stones = [];
    for (let i = 0; i < 5200; i++) {
      const kind = i < 2600 ? trees : i < 3600 ? bushes : i < 4000 ? stones : flowers, d = kind === trees ? 0.27 + r() * 0.1 : kind === bushes ? 0.17 : 0.09, m = 0.32;
      if (kind.length >= (kind === trees ? 24 : kind === bushes ? 16 : kind === stones ? 0 : 22)) continue;
      const x = lerp(-P.halfW + m, P.halfW - m, r()), z = lerp(P.back + m, P.front - m, r()), y = level(x, z, d + 0.04);
      if (y == null || !clear(x, z, d)) continue;
      spots.push([x, z, d]); kind.push([x, y, z, d, r(), Math.round(y / STEP)]);
    }
    const o = new Object3D(), many = (geo, mat, list, put, tint) => { const im = new InstancedMesh(geo, mat, list.length); list.forEach((t, i) => { put(o, t, i); o.updateMatrix(); im.setMatrixAt(i, o.matrix); if (tint) im.setColorAt(i, new Color(tint(t, i))); }); im.castShadow = true; im.receiveShadow = true; world.add(im); return im; };
    const leaf = paint('#ffffff', { roughness: 0.75 }), GREEN = ['#3f9e4a', '#57b14c', '#2f8f5b', '#6dbb45'], FALL = ['#f0a030', '#e8743b', '#5aa858', '#f3c13a'], DUSK = ['#7d6fd6', '#a57be0', '#5f7fd8', '#d77fc4'];
    const pal = (t) => { const k = t[5] / P.rows, list = k < 0.45 ? GREEN : k < 0.72 ? FALL : DUSK; return list[Math.floor(t[4] * list.length)]; };
    const round = trees.filter((t) => t[4] < 0.6), pine = trees.filter((t) => t[4] >= 0.6);
    many(new CylinderGeometry(0.035, 0.05, 0.3, 8), paint('#8a5a34', { roughness: 0.9 }), trees, (q, t) => { q.position.set(t[0], t[1] + 0.13, t[2]); q.rotation.set(0, 0, 0); q.scale.setScalar(1); });
    const blob = new IcosahedronGeometry(1, 3);
    [[0, 0.44, 0, 1], [0.5, 0.36, 0.25, 0.68], [-0.5, 0.38, 0.1, 0.62], [0.05, 0.68, -0.05, 0.66]].forEach(([dx, dy, dz, k]) => many(blob, leaf, round, (q, t) => { q.position.set(t[0] + dx * t[3], t[1] + dy * (0.75 + t[3]), t[2] + dz * t[3]); q.scale.setScalar(t[3] * k); q.rotation.set(0, t[4] * 6, 0); }, pal));
    [[0.3, 1.0], [0.5, 0.78], [0.68, 0.52]].forEach(([y, k]) => many(new ConeGeometry(1, 1.25, 14), leaf, pine, (q, t) => { q.position.set(t[0], t[1] + y * 1.02, t[2]); q.scale.set(t[3] * k * 0.98, t[3] * 0.95, t[3] * k * 0.98); }, pal));
    [[0, 0.07, 0, 1], [0.8, 0.05, 0.2, 0.72], [-0.75, 0.05, 0.1, 0.66]].forEach(([dx, dy, dz, k]) => many(blob, leaf, bushes, (q, t) => { q.position.set(t[0] + dx * 0.12, t[1] + dy, t[2] + dz * 0.12); q.scale.set(0.13 * k, 0.115 * k, 0.13 * k); }, pal));
    const bloom = ['#ffffff', '#ffe04a', '#ff7fa8', '#ff9d3c', '#b98cff'];
    many(new SphereGeometry(0.075, 12, 8), paint('#ffffff', { roughness: 0.6 }), flowers, (q, t) => { q.position.set(t[0], t[1] + 0.045, t[2]); q.scale.set(1, 0.7, 1); q.rotation.set(0, 0, 0); }, (t) => bloom[Math.floor(t[4] * bloom.length)]);
  }

  { const f = friend('smiley'); f.position.set(1.62, P.fame.y + 0.32, P.fame.z + 0.1); f.scale.setScalar(1.3); world.add(f); pals.push({ g: f, y: P.fame.y + 0.32, id: 'smiley', n: 48, v: 0, h: 0, k: 1, vk: 0 }); }
  /** a little jump. They squash when they land. */
  const cheer = (p, v = 3.2) => { if (!reduced && p.h <= 0) { p.v = v; p.h = 0.001; wake(1300); } };
  /* the player's piece */
  const man = new Group(), figure = new Group(); man.add(figure); world.add(man);
  let pieceId = null;
  function piece(id, base) {
    if (id === pieceId) return;
    pieceId = id;
    figure.clear();
    const m = MODELS[id]();
    if (id === 'pawn') m.scale.setScalar(0.92);
    else { m.scale.multiplyScalar(0.66); m.position.set(m.position.x * 0.66, 0.15, 0); const b = rod(0.42, 0.46, 0.15, gloss(base), 0, 0.075, 0, 48); figure.add(b); }
    figure.add(m); wake(400);
  }

  /* ------------------------------------------------------------ the camera: the whole board, as wide as the space allows */
  let W = 0, H = 0, focal = 0, aim = new Vector3(), dist = 0, drift = [0, 0], driftTo = [0, 0], push = 0, pushTo = 0;
  const PITCH = 0.85, box = [];
  for (const x of [-1, 1]) { box.push([x * (P.halfW + 0.25), -0.6, P.front + 0.25], [x * (P.halfW + 0.25), -0.6, P.back - 0.25], [x * P.halfW, P.fame.y + (0.2), P.back]); }
  box.push([0, P.fame.y + 2.75, P.fame.z - 0.45], [1.55, P.fame.y + 1.95, P.fame.z - 0.6]);
  function look() {
    const yaw = drift[0] * 0.05, pitch = PITCH + drift[1] * 0.025, d = dist * (1 - push * 0.05);
    camera.position.set(aim.x + Math.sin(yaw) * Math.cos(pitch) * d, aim.y + Math.sin(pitch) * d, aim.z + Math.cos(yaw) * Math.cos(pitch) * d);
    camera.lookAt(aim);
  }
  const v = new Vector3(), toPx = (x, y, z) => { v.set(x, y, z).project(camera); return [((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H]; };
  /** as wide as `width`, or narrower if that keeps the whole board within `most` pixels of height */
  function resize(width, most) {
    fit(width);
    if (most && H > most) fit(width * Math.max(0.72, most / H));
    return H;
  }
  function fit(width) {
    W = Math.max(200, Math.floor(width));
    focal = W * 2.5;
    H = Math.round(W * 1.5);
    aim.set(0, P.rows * STEP * 0.45, midZ - 0.2);
    const spread = () => { camera.clearViewOffset(); camera.aspect = W / H; camera.fov = (2 * Math.atan(H / 2 / focal) * 180) / Math.PI; camera.updateProjectionMatrix(); look(); camera.updateMatrixWorld(); return box.map((b) => toPx(...b)); };
    let lo = 8, hi = 160;
    for (let i = 0; i < 24; i++) { dist = (lo + hi) / 2; const xs = spread().map((p) => p[0]); const pad = Math.max(6, W * 0.018); if (Math.max(...xs) > W - pad || Math.min(...xs) < pad) lo = dist; else hi = dist; }
    const ys = spread().map((p) => p[1]), top = Math.min(...ys) - 14, tall = Math.ceil(Math.max(...ys) - top + 20), full = H;
    camera.setViewOffset(W, full, 0, top, W, tall);
    H = tall;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(W, H, false);
    canvas.style.width = `${W}px`; canvas.style.height = `${H}px`;
    look(); camera.updateMatrixWorld();
    // names stay readable however far away their landmark is
    sites.forEach((q) => { const a = toPx(q.g.position.x - 0.5, q.g.position.y, q.g.position.z + 1), b = toPx(q.g.position.x + 0.5, q.g.position.y, q.g.position.z + 1); q.sign.scale.setScalar(clamp(12.5 / ((b[0] - a[0]) * 0.18), 1, 1.75)); });
    const c = sun.shadow.camera, half = Math.max(P.halfW, deep / 2) + 1.4;
    sun.target.position.set(0, 0, midZ); sun.position.set(-7.5, 17, midZ + 7.5);
    c.left = -half; c.right = half; c.top = half; c.bottom = -half; c.near = 4; c.far = 40; c.updateProjectionMatrix();
    renderer.shadowMap.needsUpdate = true;
    wake(200);
    return H;
  }

  /* ------------------------------------------------------------ state */
  let enter = null;
  function light(n, on, soft) {
    const t = tiles[n];
    if (t.lit === on) return;
    t.lit = on; t.body.material = on ? t.on : t.off;
    if (t.mark.isMesh) t.mark.material.opacity = on ? 1 : 0.55;
    if (soft) t.vd = -2.4;
  }
  function build(k, have, soft) {
    const s = sites[k], done = have === 4;
    if (s.some !== have) { s.some = have; s.pips.forEach((p, i) => { p.material.color.set(i < have ? '#ffd91c' : '#cfc6bd'); }); }
    if (s.built === done) return;
    s.built = done;
    s.parts.forEach(([o, m, nap]) => { o.material = done ? m : nap; });
    s.faces.forEach((f) => { f.material.map = expression(done ? 'awake' : 'asleep', f.material.userData.ink); });
    s.base.material = done ? s.baseOn : s.baseOff;
    if (soft && done) { s.pop = performance.now(); burst(s); }
  }
  /** p points: which tiles are lit and which landmarks are painted */
  function settle(space, all, soft) {
    for (let n = 1; n <= SPACES; n++) light(n, all || n <= space, soft && n === space);
    for (let k = 0; k < 12; k++) build(k, all ? 4 : clamp(space - k * 4, 0, 4), soft);
    cupParts.forEach(([o, m]) => { o.material = all ? m : drowsy(m); });
    wake(soft ? 900 : 200);
  }
  const foot = (n) => { const p = P.road(n ? n - 0.5 : -0.62); return { x: p.x, y: p.z, h: p.y + (n && MEDAL[n] ? 0.29 : 0.163), n }; };
  let at = foot(0);
  function stand(p, z, s, lean = 0) {
    at = p;
    man.position.set(p.x, p.h + z / 30, p.y);
    const k = (wide ? 0.92 : 0.86);
    figure.scale.set(k / Math.sqrt(s), k * s, k / Math.sqrt(s));
    figure.rotation.z = (-lean * Math.PI) / 180;
    wake(120);
  }
  const hitTile = (n) => { if (tiles[n]) { tiles[n].vd = -3.4; wake(900); } pals.forEach((p) => { if (p.n === n) { cheer(p, 4.4); setTimeout(() => cheer(p, 3.6), 800); } else if (Math.abs(p.n - n) < 4) cheer(p, 2.4); }); if (MEDAL[n]) pals.forEach((p, i) => setTimeout(() => cheer(p, 3.8), 150 + i * 90)); };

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
    medal: [1.5, (s, t) => { s.model.rotation.y = smooth(t) * TAU; }], grin: [1.1, (s, t) => { const j = Math.abs(Math.sin(t * TAU)) * (1 - t * 0.5); s.model.position.y = j * 0.5; s.model.scale.set(1 - j * 0.05, 1 + j * 0.08, 1 - j * 0.05); s.model.rotation.z = wave(t, 1) * 0.3; }],
    books: [1.0, (s, t) => { s.model.children.forEach((b, i) => { b.position.y = [0, 0.27, 0.5, 0.75][i] + Math.max(0, Math.sin(clamp(t * 1.5 - i * 0.12, 0, 1) * Math.PI)) * 0.13 * (i + 1); }); }],
    shoe: [1.2, (s, t) => { const j = Math.abs(Math.sin(t * TAU * 1.5)) * (1 - t); s.model.position.set(Math.sin(t * Math.PI) * 0.22, j * 0.34, 0); s.model.rotation.z = wave(t, 1.5) * 0.35; }],
    money: [1.3, (s, t) => { const c = s.named.coin; c.position.y = 0.8 + Math.sin(t * Math.PI) * 0.7; c.rotation.z = smooth(t) * TAU * 2; const st = s.model.children[s.model.children.length - 1]; st.visible = t >= 1 || t <= 0; }],
    mountain: [1.8, (s, t) => { s.named.cloud.position.x = 0.34 + Math.sin(t * TAU) * -0.5; }], apple: [1.2, (s, t) => { s.model.rotation.z = wave(t, 2) * 0.32; }], bell: [1.9, (s, t) => { s.named.swing.rotation.z = wave(t, 3.5) * 0.62; }],
    hugface: [1.4, (s, t) => { const b = 1 + Math.abs(Math.sin(t * TAU)) * 0.35 * (1 - t); s.named.heart.scale.setScalar(b); s.named.heart.position.y = 1.2 + Math.sin(t * Math.PI) * 0.2; s.model.rotation.z = wave(t, 1.5) * 0.09; }], globe: [2.0, (s, t) => { s.named.spin.rotation.y = -1.0 + smooth(t) * TAU; }],
    heart: [1.2, (s, t) => { s.model.scale.setScalar(1 + Math.max(0, Math.sin(t * TAU * 2)) * 0.2 * (1 - t * 0.6)); }], bolt: [0.9, (s, t) => { s.model.position.y = Math.abs(Math.sin(t * TAU)) * 0.3 * (1 - t); s.model.children[0].material.emissiveIntensity = 0.16 + Math.max(0, Math.sin(t * TAU * 3)) * 0.9 * (1 - t); }],
  };
  function perform(k) { const s = sites[k]; if (!s || !s.built || s.act != null || reduced) return; s.act = 0; wake(2200); }

  /* ------------------------------------------------------------ frames, only while something is moving */
  let raf = 0, until = 0, last = 0, dead = false;
  function wake(ms) { until = Math.max(until, performance.now() + ms); if (!raf && !dead) { last = 0; raf = requestAnimationFrame(frame); } }
  const o = new Object3D();
  function frame(now) {
    raf = 0;
    if (dead) return;
    const dt = last ? Math.min(0.04, (now - last) / 1000) : 0.016;
    last = now;
    let busy = now < until;
    for (let n = 1; n <= SPACES; n++) {
      const t = tiles[n];
      if (t.dip || t.vd) { for (let i = 0; i < 2; i++) { t.vd += (-t.dip * 420 - t.vd * 15) * (dt / 2); t.dip += t.vd * (dt / 2); } if (Math.abs(t.dip) < 0.0006 && Math.abs(t.vd) < 0.02) t.dip = t.vd = 0; else busy = true; }
      let y = t.dip;
      if (enter != null) { const q = clamp((now - enter - 180 - n * 13) / 420, 0, 1); y += (1 - outBack(q, 1.5)) * 1.5; t.g.visible = q > 0; if (q < 1) busy = true; }
      t.g.position.y = y;
    }
    sites.forEach((s, k) => {
      let g = 1;
      if (enter != null) { const q = clamp((now - enter - 360 - k * 55) / 520, 0, 1); g = Math.max(0.001, outBack(q, 2.2)); if (q < 1) busy = true; }
      if (s.pop != null) { const q = (now - s.pop) / 700; if (q >= 1) s.pop = null; else { busy = true; g *= q < 0.16 ? 1 - (q / 0.16) * 0.4 : 0.6 + 0.4 * outBack((q - 0.16) / 0.84, 4.2); } }
      s.stand.scale.setScalar(s.size * g);
      if (s.act != null) { const [len, fn] = ACTS[s.icon]; s.act = Math.min(1, s.act + dt / len); fn(s, s.act); busy = true; if (s.act >= 1) { s.model.rotation.copy(s.rest); s.act = null; } }
    });
    pals.forEach((p, i) => {
      if (p.h > 0) { p.v -= 13 * dt; p.h += p.v * dt; if (p.h <= 0) { p.h = 0; p.vk = p.v * 0.9; p.v = 0; } busy = true; }
      if (p.vk || p.k !== 1) { p.vk += ((1 - p.k) * 330 - p.vk * 13) * dt; p.k += p.vk * dt; if (Math.abs(p.k - 1) < 0.002 && Math.abs(p.vk) < 0.03) { p.k = 1; p.vk = 0; } else busy = true; }
      const s = (p.id === 'smiley' ? 1.3 : 1.12) * (enter != null ? Math.max(0.001, outBack(clamp((now - enter - 950 - i * 70) / 420, 0, 1), 2.4)) : 1);
      p.g.position.y = p.y + p.h; p.g.scale.set(s / Math.sqrt(p.k), s * p.k, s / Math.sqrt(p.k));
      const to = clamp(Math.atan2(man.position.x - p.g.position.x, 7), -0.55, 0.55); // they watch your piece
      p.g.rotation.y += (to - p.g.rotation.y) * Math.min(1, dt * 6);
    });
    if (enter != null) { const q = clamp((now - enter - 900) / 600, 0, 1); cup.scale.setScalar(1.08 * Math.max(0.001, outBack(q, 2))); man.scale.setScalar(Math.max(0.001, outBack(clamp((now - enter - 700) / 420, 0, 1), 2.4))); if (now - enter > 1700) { enter = null; man.scale.setScalar(1); } busy = true; }
    for (let i = 0; i < 2; i++) { drift[i] += (driftTo[i] - drift[i]) * Math.min(1, dt * 5); if (Math.abs(driftTo[i] - drift[i]) > 0.002) busy = true; }
    push += (pushTo - push) * Math.min(1, dt * 4); if (Math.abs(pushTo - push) > 0.003) busy = true;
    for (let i = bits.length - 1; i >= 0; i--) { const b = bits[i]; b.t += dt; if (b.t > 1) { bits.splice(i, 1); continue; } b.vy -= 7.5 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt; }
    sparks.count = bits.length;
    bits.forEach((b, i) => { o.position.set(b.x, b.y, b.z); o.scale.setScalar((1 - b.t) * 1.3); o.rotation.set(b.t * 6, b.t * 4, 0); o.updateMatrix(); sparks.setMatrixAt(i, o.matrix); sparks.setColorAt(i, b.c); });
    if (bits.length) { busy = true; sparks.instanceMatrix.needsUpdate = true; if (sparks.instanceColor) sparks.instanceColor.needsUpdate = true; }
    look();
    renderer.shadowMap.needsUpdate = true;
    renderer.render(scene, camera);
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
  const spot = (n, up = 0) => { const f = foot(n), [x, y] = toPx(f.x, f.h + up, f.y); return { x, y }; };

  // lettering waits for the deck's own typeface
  const lettered = (document.fonts ? Promise.race([Promise.all([document.fonts.load("400 60px 'Anton'"), document.fonts.load("800 60px 'Archivo'")]), new Promise((r) => setTimeout(r, 900))]).catch(() => {}) : Promise.resolve()).then(() => {
    startTop.material.map = words('START', 92, '#23246a', 256, 256); startTop.material.needsUpdate = true;
    hallSign.material.map = words('HALL OF FAME', 104, '#23246a', 820, 128); hallSign.material.needsUpdate = true;
    hallSign.rotation.x = -Math.PI / 2 + 0.0; hallSign.position.set(0, 0.325, 0.66); hall.add(hallSign);
    sites.forEach((s) => {
      s.sign.material.map = drawn(480, 96, (c, w, h) => { c.font = "800 58px 'Archivo', sans-serif"; const t = s.set.name[0] + s.set.name.slice(1).toLowerCase(), tw = c.measureText(t).width + 56; c.fillStyle = '#fffaf0'; c.beginPath(); c.roundRect((w - tw) / 2, 8, tw, h - 16, 40); c.fill(); c.fillStyle = '#23246a'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(t, w / 2, h / 2 + 4); });
      s.sign.rotation.x = -PITCH * 0.72; s.sign.position.set(0, 0.2, 1.0); s.sign.renderOrder = 3; s.g.add(s.sign);
    });
  });
  const ready = Promise.all([printed, lettered]).then(() => { renderer.compile(scene, camera); wake(200); if (onReady) onReady(); });

  resize(host.clientWidth, most);
  stand(at, 0, 1);
  return {
    canvas, resize, wide, settle, stand, foot, spot, piece, pick, perform, ready, hit: hitTile, chatter() { cheer(pals[Math.floor(Math.random() * pals.length)], 1.8 + Math.random()); },
    get width() { return W; }, get height() { return H; },
    built: () => sites.map((s, k) => (s.built ? k : -1)).filter((k) => k >= 0), lit: () => tiles.filter((t) => t && t.lit).length,
    enter() { if (reduced) return; enter = performance.now(); tiles.forEach((t) => { if (t) t.g.visible = false; }); wake(1900); },
    /** the camera leans a little with the pointer, and closer while the piece is moving */
    drift(x, y) { if (reduced) return; driftTo = [x, y]; wake(100); }, near(on) { if (reduced) return; pushTo = on ? 1 : 0; wake(600); },
    dispose() { dead = true; cancelAnimationFrame(raf); naps.forEach((m) => m.dispose()); scene.traverse((q) => { if (q.geometry) q.geometry.dispose(); const m = q.material; if (m) (Array.isArray(m) ? m : [m]).forEach((k) => { if (k.map) k.map.dispose(); k.dispose(); }); }); env.dispose(); renderer.dispose(); renderer.forceContextLoss(); canvas.remove(); },
  };
}
