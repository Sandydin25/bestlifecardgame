/* Smiley and friends: one rig for every face on the site.

     <bl-face skin="smiley" data-mood="idle"></bl-face>

   The face is laid out on a ball, so turning the head moves each feature around the curve and past the
   edge. Everything is on springs: a change of mood only moves the targets, so any expression flows out
   of whatever the face was doing. Hops are thrown and fall under gravity, and landings squash. A blink
   covers every change of eye shape, the way it's done in drawn animation.

   data-mood is the lasting mood. react(mood, ms) plays one on top and falls back to it. data-now
   always shows the mood on screen. data-gaze follows the pointer and dozes off when left alone.
   Faces that can't be seen, or are behind an open dialog, cost nothing. data-still holds a pose until
   something makes it react. Small faces with nothing going on are drawn every other frame. With reduced motion they hold still poses. */
(function () {
  'use strict';
  const BL = (window.BL = window.BL || {});
  const NS = 'http://www.w3.org/2000/svg';
  const INK = '#1f1d4f';
  const R = 40, CX = 50, CY = 49, RAD = Math.PI / 180;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ------------------------------------------------------------ who's who */
  const YELLOW = ['#fff59a', '#ffe31a', '#ffca12', '#f48a08'];
  const BLUE = ['#d3e4ff', '#5e97ff', '#2c6df5', '#143f9e'];
  const GOLD = ['#fff8b0', '#ffe13a', '#f2c200', '#b07a00'];
  const ORANGE = ['#ffc29a', '#ff7a33', '#f25405', '#9c2c00'];
  const line = (d, w, c = INK) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const dot = (x, y, r, c, o = 1) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"${o < 1 ? ` opacity="${o}"` : ''}/>`;
  /* Lenses are drawn around 0,0 and ride on the ball exactly where the eyes do, so they can't drift off them.
     The bridge and the arms are drawn fresh each frame between wherever the lenses have got to. */
  const LENS = {
    round: { r: 12, w: 2.8, art: () => `<circle r="12" fill="#fff" fill-opacity=".22" stroke="${INK}" stroke-width="2.800"/><path d="M-7-4.500Q-5.500-7.800-2-8.500" fill="none" stroke="#fff" stroke-width="2.200" stroke-linecap="round" opacity=".85"/>` },
    dark: { solid: true, r: 12.4, w: 3.4, up: -4, art: () => '<path d="M-12.400-7.500Q0-10 12.400-7.500 13 8.500 1 9.500-12 9.500-12.400-7.500Z" fill="#17181c"/><path d="M-8-4.500-3.500 3.500M-3-5 .500 1" stroke="#fff" stroke-width="2.200" stroke-linecap="round" opacity=".5"/>' },
    heart: { solid: true, r: 12, w: 3, up: -3, art: () => '<path d="M0 12C-15 1-15-11-7-11-3.500-11 0-8 0-5 0-8 3.500-11 7-11 15-11 15 1 0 12Z" fill="#ff3d74" stroke="#a80f45" stroke-width="2.200" stroke-linejoin="round"/><path d="M-8.500-4.500Q-8-7.500-5-7.500" fill="none" stroke="#fff" stroke-width="2.400" stroke-linecap="round" opacity=".9"/>' },
  };
  /* Hair and hats. `back` is behind the head and `front` over it, both drawn where they sit on a head at 50,49. */
  const FRECKLES = [[-25, 11], [-20, 14.5], [-28, 16], [25, 11], [20, 14.5], [28, 16]].map(([x, y]) => dot(x, y, 1.5, '#a8440a', 0.7)).join('');
  const DAISY = `<g>${[0, 1, 2, 3, 4, 5, 6].map((i) => `<ellipse cy="-6" rx="3.600" ry="5.400" fill="#fff" stroke="#cfe0c0" stroke-width=".700" transform="rotate(${i * 51.4})"/>`).join('')}<circle r="4" fill="#ffc91c"/><circle cx="-1" cy="-1.200" r="1.300" fill="#fff3a0"/></g>`;
  const QUIFF = { // Sam: combed, parted, every hair in place
    back: '<path d="M22 20C18 6 30-2 40 0 46-12 74-14 84-1 92 8 90 20 84 26Z" fill="#371c7d"/>',
    front: '<path d="M10 41C5 23 14 8 32 7 39-6 66-10 81 1 92 9 94 25 90 41 88 32 83 26 77 23 63 28 45 26 33 17 30 27 19 31 10 41Z" fill="#5a35b0"/><path d="M33 17C30 11 34 4 42 2M77 23C80 17 78 9 71 5" fill="none" stroke="#371c7d" stroke-width="2.200" stroke-linecap="round"/><path d="M43 14C52 19 63 19 71 14M47 4.500C56-1 67-.500 74 5" fill="none" stroke="#a98cf2" stroke-width="3" stroke-linecap="round" opacity=".85"/><path d="M17 24C19 18 22 14.500 27 12.500" fill="none" stroke="#a98cf2" stroke-width="3" stroke-linecap="round" opacity=".7"/>',
  };
  const BUNS = { // Rosie: two buns and a bow
    back: '<circle cx="17" cy="14" r="14.500" fill="#b3165c"/><circle cx="83" cy="14" r="14.500" fill="#b3165c"/><path d="M8.500 11C10 5.500 14 3 18.500 3M74.500 11C76 5.500 80 3 84.500 3" fill="none" stroke="#f277ad" stroke-width="3" stroke-linecap="round"/><path d="M11 18C14 22 20 22 23 18M77 18C80 22 86 22 89 18" fill="none" stroke="#7d0c3e" stroke-width="1.800" stroke-linecap="round" opacity=".6"/>',
    front: '<path d="M10 40C8 18 28 6 50 6S92 18 90 40C88 31 82 25 75 22 70 29 60 29 55 22 50 29 40 29 36 22 30 27 17 28 10 40Z" fill="#b3165c"/><path d="M27 15C38 9.500 58 8.500 70 13" fill="none" stroke="#f277ad" stroke-width="3" stroke-linecap="round" opacity=".85"/><g transform="translate(83 21) rotate(24) scale(.92)"><path d="M-2 0C-9-9-18-8-17 0-18 8-9 9-2 0ZM2 0C9-9 18-8 17 0 18 8 9 9 2 0Z" fill="#ffd91c" stroke="#b97a00" stroke-width="1.300"/><path d="M-13.500-1.500C-13-4.500-10-5-6-2.500M6-2.500C10-5 13-4.500 13.500-1.500" fill="none" stroke="#fff6b8" stroke-width="1.800" stroke-linecap="round"/><rect x="-4.200" y="-4.600" width="8.400" height="9.200" rx="3.800" fill="#f5a800" stroke="#b97a00" stroke-width="1.300"/></g>',
  };
  const SPIKES = { // Max: straight up, like it's always windy
    back: '<path d="M14 34 5 15 19 18 17-1 33 9 40-10 52 5 66-9 69 9 86 0 82 18 96 17 86 34Z" fill="#8c2d00" stroke="#8c2d00" stroke-width="3" stroke-linejoin="round"/><path d="M24 24 23 9 35 17 42 0 52 14 64 1 67 16 78 9 77 24Z" fill="#c74a08" stroke="#c74a08" stroke-width="3" stroke-linejoin="round"/>',
  };
  const CURLS = { // Lou: slept on it. The daisy is still there
    back: [[18, 27, 12], [82, 27, 12], [28, 13, 12]].map(([x, y, r]) => dot(x, y, r, '#2c6b22')).join(''),
    front: `${[[27, 16, 12], [42, 9, 13], [58, 8.5, 13], [73, 15, 12.5], [83, 26, 9.5], [17, 27, 9.5], [36, 19, 9], [50, 18, 10], [64, 19, 9]].map(([x, y, r]) => dot(x, y, r, '#3a8a2c')).join('')}<g fill="none" stroke="#7ccb5a" stroke-width="2.600" stroke-linecap="round" opacity=".9"><path d="M20 13C22 8.500 26 7 30 8M36 4C39-.500 45-1 49 1.500M55 1C60-2 66 0 68 4"/></g><g transform="translate(77 12) rotate(16)">${DAISY}</g>`,
  };
  const SPROUT = { tall: true, front: `${line('M50 14Q49 5 51-1', 3, '#7a4c00')}<path d="M51 0C41 1 36-5 37-12 46-12 52-7 51 0Z" fill="#46aa3c" stroke="#1f6b1c" stroke-width="1.200"/><path d="M51 0C59 2 66-2 67-9 58-11 52-6 51 0Z" fill="#6fd062" stroke="#1f6b1c" stroke-width="1.200"/>` };
  const GRADUATE = { tall: true, front: '<path d="M25 21C26 7 74 7 75 21 62 14 38 14 25 21Z" fill="#23252c"/><path d="M50-10 92 3 50 16 8 3Z" fill="#3b3e48" stroke="#23252c" stroke-width="1.500" stroke-linejoin="round"/><path d="M50 3 83 7V21" fill="none" stroke="#ffd91c" stroke-width="2.400" stroke-linecap="round" stroke-linejoin="round"/><path d="M80 20H86L87.500 30H78.500Z" fill="#ffd91c"/><circle cx="50" cy="3" r="2.600" fill="#ffd91c"/>' };
  const VISOR = { front: '<g transform="translate(0 -5)"><path d="M11 27C19 1 81 1 89 27 70 15 30 15 11 27Z" fill="#17603a"/><path d="M4 32C20 10 80 10 96 32 74 40 26 40 4 32Z" fill="#2fbf71" opacity=".9"/><path d="M4 32C26 40 74 40 96 32" fill="none" stroke="#0f7a43" stroke-width="2" stroke-linecap="round"/><path d="M17 28C34 17 58 16 75 21" fill="none" stroke="#d6ffe7" stroke-width="2.800" stroke-linecap="round" opacity=".85"/></g>' };
  // what Smiley can wear on the board
  const PARTY = { tall: true, front: '<path d="M50-19 71 15Q50 23 29 15Z" fill="#2c6df5" stroke="#173f9e" stroke-width="1.500" stroke-linejoin="round"/><path d="M42.500-6.500 60 3 65.500 6 61-1 46.500-13ZM35 5.500 57 18.500 47 18.900 31.500 11Z" fill="#ff4f93"/><path d="M30 12.500Q50 21 70 12.500" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" stroke-dasharray=".1 6.500"/><g transform="translate(50 -19)"><circle r="6" fill="#ffd91c" stroke="#b97a00" stroke-width="1.300"/><circle cx="-1.800" cy="-2" r="1.800" fill="#fff"/></g>' };
  const TOPHAT = { tall: true, front: '<path d="M30 14 27-17Q50-24 73-17L70 14Q50 21 30 14Z" fill="#2a2c3d"/><path d="M29.300 6 30 14Q50 21 70 14L70.700 6Q50 13 29.300 6Z" fill="#e3263c"/><ellipse cx="50" cy="15.500" rx="36" ry="7.500" fill="#2a2c3d"/><path d="M30.500 13.800Q50 19.500 69.500 13.800 68 12 50 15 32 12 30.500 13.800Z" fill="#14151f"/><path d="M34-13 35.500 3" fill="none" stroke="#fff" stroke-width="3.400" stroke-linecap="round" opacity=".38"/><path d="M18 17.500Q28 21.500 40 22" fill="none" stroke="#fff" stroke-width="1.800" stroke-linecap="round" opacity=".32"/>' };
  const BALLCAP = { front: '<g transform="translate(0 -4)"><path d="M10 33C10 11 28 3 50 3S90 11 90 33C76 25 24 25 10 33Z" fill="#e3263c"/><path d="M50 3C42 9 38 17 37 27M50 3C58 9 62 17 63 27" fill="none" stroke="#a30f25" stroke-width="1.600" opacity=".75"/><path d="M27 29C38 23.500 74 24 91 31 100 35 99 41 90 40 72 33 44 33 28 37 21 37 21 32 27 29Z" fill="#b8142b"/><path d="M34 29.500C48 26.500 72 27.500 88 33" fill="none" stroke="#ff8b98" stroke-width="2" stroke-linecap="round" opacity=".8"/><circle cx="50" cy="3.500" r="3.200" fill="#b8142b"/><path d="M20 20C23 13 29 9.500 34 8" fill="none" stroke="#ff9da8" stroke-width="3" stroke-linecap="round" opacity=".85"/></g>' };
  const CROWN = { tall: true, front: '<path d="M23 17 18-10 35 1 50-17 65 1 82-10 77 17Q50 26 23 17Z" fill="#ffc91c" stroke="#a86a00" stroke-width="2" stroke-linejoin="round"/><path d="M24 11Q50 20 76 11L77 17Q50 26 23 17Z" fill="#f0a500"/><path d="M27 5 25-2M40 3.500 49-9" fill="none" stroke="#fff6b8" stroke-width="2.600" stroke-linecap="round"/><circle cx="50" cy="8" r="4.600" fill="#e3263c" stroke="#a86a00" stroke-width="1.200"/><circle cx="33.500" cy="6.500" r="3.200" fill="#2c6df5" stroke="#a86a00" stroke-width="1.200"/><circle cx="66.500" cy="6.500" r="3.200" fill="#2c6df5" stroke="#a86a00" stroke-width="1.200"/><circle cx="18" cy="-10" r="3.600" fill="#fff0a0" stroke="#a86a00" stroke-width="1.200"/><circle cx="50" cy="-17" r="4" fill="#fff0a0" stroke="#a86a00" stroke-width="1.200"/><circle cx="82" cy="-10" r="3.600" fill="#fff0a0" stroke="#a86a00" stroke-width="1.200"/>' };
  const sweat = (c, lo, hi) => ({ c, lo, hi });
  /* hat: { back, front, tall }. lens: glasses, by shape. band: a sweatband around the head. eye: [degrees apart, size].
     brow: always shown. bounce, pace: how springy and how restless. */
  const SKINS = {
    smiley: { ball: YELLOW },
    dealer: { ball: YELLOW, hat: VISOR, pace: 0.7 },
    // the four friends, nothing alike
    sam: { ball: ['#eadcff', '#b993fb', '#8d5de6', '#52289f'], blush: '#ff8fd0', hat: QUIFF, lens: LENS.round, eye: [19.5, 0.82], brow: 1, bounce: 0.8, pace: 0.8, rest: 'soft' },   // bookish: thinks before everything
    rosie: { ball: ['#fff0f6', '#ffa6cb', '#ff72aa', '#cc2f73'], blush: '#ff3d74', hat: BUNS, lash: true, eye: [18.5, 1.08], bounce: 1.1, pace: 1.1, love: true },                     // all heart
    max: { ball: ['#ffe6c4', '#ffac52', '#ff8420', '#c04a00'], blush: '#e8431c', hat: SPIKES, marks: FRECKLES, band: sweat('#2f62ea', '#1c3f9f', '#9dbbff'), teeth: true, eye: [18, 1.04], bounce: 1.4, pace: 1.6, rest: 'beam' }, // can't sit still
    lou: { ball: ['#f6ffdc', '#c2ee7d', '#8fd957', '#4a9428'], blush: '#ff9a5c', hat: CURLS, sleepy: true, eye: [18, 1.02], bounce: 0.6, pace: 0.45 },                               // half asleep, always kind
    // On Guard's computer players, in blue
    gentle: { ball: BLUE, blush: '#ffa3cf', hat: SPROUT, bounce: 0.75, pace: 0.6 },
    classic: { ball: BLUE, blush: '#ffa3cf', band: sweat('#ffffff', '#c9cedb', '#ff6b7c'), pace: 1 },
    sharp: { ball: BLUE, blush: '#ffa3cf', brow: 1, bounce: 1.1, pace: 1.3, keen: true },
    // Stac-Tac-Toe's, in the color they're playing
    chill: { ball: GOLD, lens: LENS.dark, bounce: 0.6, pace: 0.5 },
    clever: { ball: GOLD, lens: LENS.round, eye: [19.5, 0.85], pace: 1 },
    master: { ball: GOLD, hat: GRADUATE, brow: 1, bounce: 0.8, pace: 0.9, keen: true },
    draw: { ball: GOLD, brow: 1, bounce: 0.6, pace: 0.7, flat: true },
    // Smiley, dressed up for the board
    'smiley-band': { ball: YELLOW, band: sweat('#e3263c', '#a30f25', '#ffb0b8') },
    'smiley-shades': { ball: YELLOW, lens: LENS.dark },
    'smiley-party': { ball: YELLOW, hat: PARTY },
    'smiley-top': { ball: YELLOW, hat: TOPHAT },
    'smiley-hearts': { ball: YELLOW, lens: LENS.heart, love: true },
    'smiley-cap': { ball: YELLOW, hat: BALLCAP },
    'smiley-crown': { ball: YELLOW, hat: CROWN },
  };

  /* ------------------------------------------------------------ drawing parts */
  const star4 = (r, f = 0.42) => { const i = r * f; return `0,${-r} ${i},${-i} ${r},0 ${i},${i} 0,${r} ${-i},${i} ${-r},0 ${-i},${-i}`; };
  const HEART = 'M0 7C-9 0-9-7-4.500-7-2-7 0-5 0-3 0-5 2-7 4.500-7 9-7 9 0 0 7Z';
  const EYES = {
    pill: () => `<rect x="-5" y="-9.500" width="10" height="19" rx="5" fill="${INK}"/><circle cx="-1.200" cy="-4.900" r="2.300" fill="#fff" opacity=".95"/><circle cx="1.500" cy="4.600" r="1.200" fill="#fff" opacity=".4"/>`,
    sleepy: () => `<path d="M-5.600-1.500H5.600V4A5.600 5.600 0 0 1-5.600 4Z" fill="${INK}"/><circle cx="-1.600" cy="1.800" r="1.900" fill="#fff" opacity=".92"/>${line('M-7.600-1.200Q0-4.200 7.600-1.200', 3.4)}`,
    arc: () => line('M-6.500 4Q0-7.500 6.500 4', 4.8),
    shut: () => line('M-6-1Q0 5 6-1', 4.2),
    chev: (side) => line(side < 0 ? 'M-4.500-6 4.500 0-4.500 6' : 'M4.500-6-4.500 0 4.500 6', 4.5),
    star: () => `<polygon points="${star4(10.5)}" fill="${INK}" stroke="${INK}" stroke-width="1.600" stroke-linejoin="round"/><circle cx="-1.800" cy="-2.600" r="1.700" fill="#fff" opacity=".9"/>`,
    heart: () => `<path d="${HEART}" fill="#e3245f" transform="scale(1.250)"/><circle cx="-4.200" cy="-4.500" r="1.600" fill="#fff" opacity=".85"/>`,
    swirl: () => `<g class="turn">${line('M0 0C2-2 4 1 1 3S-6 1-4-3 5-7 7-1 2 9-4 7', 2.7)}</g>`,
  };
  // mouth: half width, dip of the top lip, dip of the bottom lip, waviness, slant, sideways shift
  const MOUTHS = {
    smile: [14, 8, 8, 0, 0, 0], soft: [10, 5, 5, 0, 0, 0], beam: [13.5, 1.6, 17.5, 0, 0, 0], grin: [15, 4, 13, 0, 0, 0],
    small: [4, 1.6, 7, 0, 0, 0], oh: [6, -2, 13, 0, 0, 0], ask: [8.5, 0.5, 11, 0, 0, 0], wave: [10, 1, 1.4, 2.4, 0, 0],
    frown: [10, -5, -5, 0, 0, 0], smirk: [11, 3.5, 3.5, 0, -3.4, 4], flat: [9, 0, 0, 0, 0, 0], hum: [5, 1.5, 1.5, 0, 0, 5], yawn: [8, -5, 17, 0, 0, 0],
  };
  /* brow: [opacity, height, tilt (+ is worried, - is keen), extra lift of the right one] */
  const MOODS = {
    idle: { eyes: 'pill', mouth: 'smile', cheeks: 0.25 },
    thinking: { eyes: 'pill', mouth: 'hum', brow: [0.9, 0, 0, -4], roll: -5 },
    asking: { eyes: 'pill', mouth: 'ask', size: 1.1, cheeks: 0.4, roll: 8, brow: [0.7, -3, 6, 0], pitch: -4 },
    wink: { eyes: 'pill', right: 'arc', mouth: 'grin', cheeks: 0.6, roll: -10, yaw: -8 },
    happy: { eyes: 'arc', mouth: 'beam', cheeks: 0.75, pitch: -5 },
    oops: { eyes: 'chev', mouth: 'wave', brow: [0.5, 1, 14, 0], pitch: 9, roll: -4, squash: 0.94 },
    celebrate: { eyes: 'star', mouth: 'beam', cheeks: 0.8, pitch: -7 },
    gg: { eyes: 'arc', mouth: 'smile', cheeks: 0.75 },
    surprised: { eyes: 'pill', mouth: 'oh', size: 1.28, brow: [0.9, -6, 4, 0], pitch: -5, squash: 1.05 },
    sad: { eyes: 'pill', mouth: 'frown', size: 0.9, brow: [0.9, 1, 17, 0], pitch: 13, squash: 0.95 },
    worried: { eyes: 'pill', mouth: 'wave', brow: [0.9, -2, 15, 0], pitch: 3 },
    smug: { eyes: 'pill', mouth: 'smirk', lid: 0.55, brow: [0.9, 1, -4, -6], roll: 4, cheeks: 0.35 },
    keen: { eyes: 'pill', mouth: 'soft', brow: [1, 2, -13, 0], pitch: 2 },
    love: { eyes: 'heart', mouth: 'beam', cheeks: 0.9, roll: 6 },
    dizzy: { eyes: 'swirl', mouth: 'wave', brow: [0.6, -1, 10, 0], pitch: 4 },
    sleep: { eyes: 'shut', mouth: 'small', pitch: 14, roll: 9, squash: 0.95, cheeks: 0.4 },
  };

  /* ------------------------------------------------------------ springs */
  // name: [stiffness, damping]
  const SPRINGS = {
    yaw: [150, 19], pitch: [150, 19], roll: [120, 13], x: [190, 12], squash: [330, 15], size: [260, 17], lid: [240, 24], float: [40, 12],
    w: [330, 24], top: [330, 24], low: [330, 22], wave: [200, 20], slant: [200, 20], shift: [160, 18],
    bo: [160, 24], by: [260, 19], bt: [240, 18], br: [240, 18], cheeks: [90, 18], crown: [150, 7], knot: [120, 6],
  };
  const NAMES = Object.keys(SPRINGS);

  class Face extends HTMLElement {
    static get observedAttributes() { return ['data-mood', 'skin', 'color']; }
    connectedCallback() {
      if (!this.svg) this.draw();
      faces.add(this);
      this.seen = false;
      if (watcher) watcher.observe(this); else this.seen = true;
      if (calm.matches) this.pose();
      wake();
    }
    disconnectedCallback() { faces.delete(this); if (watcher) watcher.unobserve(this); }
    attributeChangedCallback(name, was, now) {
      if (!this.svg || was === now) return;
      if (name === 'data-mood') { if (!this.over) this.enter(now || 'idle'); } else this.draw();
      wake();
    }

    draw() {
      const s = (this.skin = SKINS[this.getAttribute('skin')] || SKINS.smiley), k = (this.turn = ++serial);
      const ball = this.getAttribute('color') === 'orange' ? ORANGE : s.ball;
      this.innerHTML = `<svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
        <defs><radialGradient id="ff${k}" cx=".37" cy=".26" r=".8"><stop stop-color="${ball[0]}"/><stop offset=".32" stop-color="${ball[1]}"/><stop offset=".74" stop-color="${ball[2]}"/><stop offset="1" stop-color="${ball[3]}"/></radialGradient>
        <radialGradient id="fr${k}" cx=".62" cy=".9" r=".42"><stop stop-color="${ball[0]}" stop-opacity=".55"/><stop offset="1" stop-color="${ball[0]}" stop-opacity="0"/></radialGradient>
        <clipPath id="fc${k}"><circle cx="50" cy="49" r="39.300"/></clipPath></defs>
        <ellipse class="f-shadow" cx="50" cy="94.500" rx="23" ry="3.600" fill="#0a0c2a"/>
        <g class="f-body">${s.band ? `<g class="f-knot"><path d="M0-2C9-7 16-8 23-11L19 1 1 4Z" fill="${s.band.c}"/><path d="M0 1C9 2 16 6 22 9L14 14 0 5Z" fill="${s.band.lo}"/><circle cy="1" r="4.600" fill="${s.band.c}" stroke="${s.band.lo}" stroke-width="1.200"/></g>` : ''}${s.hat && s.hat.back ? `<g class="f-back">${s.hat.back}</g>` : ''}
          <circle cx="50" cy="49" r="40" fill="url(#ff${k})"/><circle cx="50" cy="49" r="40" fill="url(#fr${k})"/>
          <g class="f-gloss" fill="#fff"><ellipse cx="32" cy="25" rx="8.500" ry="4.200" transform="rotate(-34 32 25)" opacity=".7"/><circle cx="22" cy="34" r="2.200" opacity=".6"/></g>
          <g clip-path="url(#fc${k})">
            <ellipse class="f-cl" rx="6.200" ry="3.800" fill="${s.blush || '#ff7d54'}"/><ellipse class="f-cr" rx="6.200" ry="3.800" fill="${s.blush || '#ff7d54'}"/>${s.marks ? `<g class="f-marks">${s.marks}</g>` : ''}
            <g${s.lens && s.lens.solid ? ' display="none"' : ''}><g class="f-el"></g><g class="f-er"></g></g>
            <path class="f-bl" d="M-6 0Q0-2.500 6 0" fill="none" stroke="${INK}" stroke-width="3.600" stroke-linecap="round"/><path class="f-br" d="M-6 0Q0-2.500 6 0" fill="none" stroke="${INK}" stroke-width="3.600" stroke-linecap="round"/>
            <g class="f-mouth"><path class="f-lips" fill="${INK}" stroke="${INK}" stroke-width="4.200" stroke-linejoin="round" stroke-linecap="round"/><path class="f-tongue" fill="#ff7d6b"/>${s.teeth ? '<path class="f-teeth" fill="#fff"/>' : ''}</g>
            ${s.band ? `<path class="f-band" fill="${s.band.c}"/><path class="f-trim" fill="none" stroke="${s.band.hi}" stroke-width="2" opacity=".9"/>` : ''}
          </g>${s.hat && s.hat.front ? `<g class="f-front">${s.hat.front}</g>` : ''}
          ${s.lens ? `<path class="f-frame" fill="none" stroke="${s.lens === LENS.heart ? '#a80f45' : s.lens === LENS.dark ? '#17181c' : INK}" stroke-width="${s.lens.w}" stroke-linecap="round"/><g class="f-ll">${s.lens.art()}</g><g class="f-lr">${s.lens.art()}</g>` : ''}
        </g><g class="f-fx"></g></svg>`;
      this.svg = this.firstElementChild;
      this.el = {};
      for (const n of ['shadow', 'body', 'knot', 'gloss', 'cl', 'cr', 'el', 'er', 'bl', 'br', 'mouth', 'lips', 'tongue', 'teeth', 'marks', 'band', 'trim', 'frame', 'll', 'lr', 'back', 'front', 'fx']) this.el[n] = this.svg.querySelector('.f-' + n);
      this.v = {}; this.d = {}; this.to = {};
      for (const n of NAMES) { this.v[n] = 0; this.d[n] = 0; this.to[n] = 0; }
      this.v.squash = this.v.size = this.v.lid = 1;
      this.h = 0; this.vh = 0; this.ground = 0; this.spin = null; this.bits = [];
      this.open = 1; this.blinkT = null; this.shape = {}; this.pokes = [];
      this.clock = rnd(0, 20); this.nextBlink = rnd(1, 4); this.gx = this.gy = 0; this.gazeUntil = 0;
      this.over = null; this.now = null;
      this.enter(this.dataset.mood || 'idle');
      this.pose();
    }

    /* ---------- moods ---------- */
    enter(name) {
      const m = MOODS[name] || MOODS.idle, was = this.mood;
      if (this.now === name && was) return;
      this.now = name; this.mood = m; this.dataset.now = name;
      this.t = 0; this.beat = 0; this.step = 0;
      this.talk = 0;
      this.setTargets();
      this.want = { l: m.eyes, r: m.right || m.eyes };
      if (calm.matches) { this.pose(); return; }
      if (!this.shape.l) this.swap(); else if (this.want.l !== this.shape.l || this.want.r !== this.shape.r) this.blink(true);
      const b = this.skin.bounce || 1;
      if (name === 'oops') { this.d.x += pick([-1, 1]) * 95; this.d.roll += pick([-1, 1]) * 190; this.d.squash -= 3; }
      else if (name === 'surprised') { this.jump(80 * b); this.d.squash += 3; }
      else if (name === 'wink') this.jump(52 * b);
      else if (name === 'dizzy') { this.spin = { t: 0, len: 1.1, turns: 3 }; this.d.roll += 160; }
      else if (name === 'sad') this.d.squash -= 4;
      else if (name === 'love') { this.jump(60 * b); this.puff('heart', 4); }
      else if (name === 'celebrate') this.puff('star', 6);
      else if (was && was !== m && name === 'idle') this.d.squash += 0.8;
    }
    setTargets() {
      const m = this.mood, s = this.skin, to = this.to, idle = this.now === 'idle';
      const mouth = MOUTHS[idle && (this.dataset.rest || s.rest) ? this.dataset.rest || s.rest : idle && s.flat ? 'flat' : idle && s.keen ? 'soft' : m.mouth];
      [to.w, to.top, to.low, to.wave, to.slant, to.shift] = mouth;
      const brow = m.brow || (s.brow ? [s.keen || s.flat ? 1 : 0.7, s.keen ? 1 : 0, s.keen ? -9 : 0, 0] : [0, -2, 0, 0]);
      [to.bo, to.by, to.bt, to.br] = brow;
      to.yaw = m.yaw || 0; to.pitch = m.pitch || 0; to.roll = m.roll || 0;
      to.x = 0; to.squash = m.squash || 1; to.size = m.size || 1; to.lid = m.lid || (idle && s.flat ? 0.6 : 1);
      to.cheeks = m.cheeks || 0; to.float = idle || this.now === 'gg' || this.now === 'thinking' ? 1 : 0;
    }
    /** play a mood for a moment, then go back to the lasting one */
    react(mood, ms = 1200) {
      this.over = mood;
      this.stirred = performance.now() + ms + 900;
      this.overUntil = performance.now() + ms;
      clearTimeout(this.overT);
      this.overT = setTimeout(() => { this.over = null; this.enter(this.dataset.mood || 'idle'); wake(); }, ms);
      if (this.now === mood) { this.now = null; }
      this.enter(mood);
      wake();
    }
    enterAgain() { const n = this.now; this.now = null; this.enter(n); }
    /** a tap. Keep at it and see. */
    poke() {
      const now = performance.now();
      this.pokes = this.pokes.filter((t) => now - t < 2600).concat(now);
      this.d.squash -= 5;
      if (this.pokes.length >= 5) { this.pokes = []; return this.react('dizzy', 2600); }
      this.react(this.skin.love && this.pokes.length === 2 ? 'love' : ['happy', 'wink', 'surprised', 'celebrate'][(this.pokeN = (this.pokeN || 0) + 1) % 4], this.pokeN % 4 === 3 ? 1900 : 1300);
    }
    /** look towards a point on the page */
    lookAt(px, py, ms = 900) {
      const r = this.getBoundingClientRect();
      if (!r.width) return;
      const x = px - r.left - r.width / 2, y = py - r.top - r.height / 2, far = Math.max(r.width * 1.1, Math.hypot(x, y));
      this.look((x / far) * 30, (y / far) * 24, ms);
    }
    look(yaw, pitch, ms = 900) { this.gx = yaw; this.gy = pitch; this.gazeUntil = performance.now() + ms; wake(); }

    /* ---------- actions ---------- */
    jump(v) { if (this.h <= 0.01) { this.vh = v; this.h = 0.02; } }
    blink(swap) { if (!this.blinkT || swap) this.blinkT = { t: 0, swap: !!swap || !!(this.blinkT && this.blinkT.swap) }; }
    swap() {
      for (const [side, n] of [['l', -1], ['r', 1]]) {
        if (this.shape[side] === this.want[side]) continue;
        this.shape[side] = this.want[side];
        this.el['e' + side].innerHTML = EYES[this.skin.sleepy && this.want[side] === 'pill' ? 'sleepy' : this.want[side]](n) + (this.skin.lash && /pill|arc|shut/.test(this.want[side]) ? line(n < 0 ? 'M-4.600-6.500-10-9.500M-2-9.600-5.500-14.500' : 'M4.600-6.500 10-9.500M2-9.600 5.500-14.500', 2.600) : '');
      }
    }
    puff(kind, n = 1) {
      if (calm.matches) return;
      for (let i = 0; i < n && this.bits.length < 14; i++) {
        const g = document.createElementNS(NS, 'g');
        g.innerHTML = kind === 'star' ? `<polygon points="${star4(rnd(4, 7.5), 0.32)}" fill="#fff8c4"/>` : kind === 'heart' ? `<path d="${HEART}" fill="#ff5d8f"/>`
          : kind === 'drop' ? '<path d="M0-5Q4.600 1.400 4.600 4.200A4.600 4.600 0 0 1-4.600 4.200Q-4.600 1.400 0-5Z" fill="#bfe8ff"/>'
            : kind === 'dust' ? '<ellipse rx="3.400" ry="1.700" fill="#fff" opacity=".34"/>' : `<path d="M-4-4H4L-4 4H4" fill="none" stroke="#fff" stroke-width="2.600" stroke-linecap="round" stroke-linejoin="round"/>`;
        const a = kind === 'star' ? rnd(-2.7, -0.4) : kind === 'heart' ? rnd(-2.2, -0.9) : -1.1, far = kind === 'star' ? rnd(38, 46) : 30;
        const bit = { g, kind, t: -i * 0.05, life: kind === 'star' ? rnd(0.7, 1.1) : kind === 'z' ? 2.2 : kind === 'dust' ? 0.3 : 1.2, spin: rnd(-90, 90), s: 1 };
        if (kind === 'drop') Object.assign(bit, { x: 80, y: 20, vx: 5, vy: 4, g2: 46 });
        else if (kind === 'z') Object.assign(bit, { x: 76, y: 22, vx: 8, vy: -14, g2: 0, spin: 0 });
        else if (kind === 'dust') { const side = i % 2 ? 1 : -1; Object.assign(bit, { x: 50 + side * 24, y: 93, vx: side * rnd(46, 74), vy: -6, g2: 0 }); }
        else Object.assign(bit, { x: 50 + Math.cos(a) * far, y: 47 + Math.sin(a) * far, vx: Math.cos(a) * rnd(14, 34), vy: Math.sin(a) * rnd(14, 34), g2: kind === 'heart' ? -14 : 34 });
        this.el.fx.append(g);
        this.bits.push(bit);
      }
    }

    /* ---------- what each mood keeps doing ---------- */
    live(dt, now) {
      const to = this.to, s = this.skin, pace = s.pace || 1, bounce = s.bounce || 1, grounded = this.h <= 0.01;
      const every = (len) => { this.beat -= dt; if (this.beat > 0) return false; this.beat = len; this.step++; return true; };
      if (this.now === 'idle') {
        if (every(rnd(1.1, 3.4) / pace)) {
          const r = Math.random();
          if (r < 0.52) { to.yaw = rnd(-24, 24); to.pitch = rnd(-10, 6); to.roll = to.yaw * 0.22; if (Math.random() < 0.6) this.blink(); }
          else if (r < 0.8) { to.yaw = to.pitch = to.roll = 0; }
          else if (r < 0.88) { to.roll = pick([-9, 9]); [to.w, to.top, to.low] = MOUTHS.grin; to.low = 8; }
          else if (r < 0.94) { this.jump(38 * bounce); }
          else if (s.love) this.puff('heart', 1);
          else { [to.w, to.top, to.low, , , to.shift] = MOUTHS.hum; to.yaw = 14; to.pitch = -14; }
          if (r < 0.8) { const y = to.yaw, p = to.pitch, ro = to.roll; this.setTargets(); to.yaw = y; to.pitch = p; to.roll = ro; }
        }
      } else if (this.now === 'thinking') {
        if (every(rnd(0.8, 1.35) / pace)) { const side = this.step % 2 ? -1 : 1; to.yaw = side * rnd(14, 24); to.pitch = rnd(-19, -11); to.roll = side * -6; to.shift = side * 5; to.br = side * -5; this.d.squash -= 0.9; if (Math.random() < 0.3) this.blink(); }
      } else if (this.now === 'asking') {
        if (every(rnd(0.08, 0.17))) { const quiet = this.step % 9 > 6; to.low = quiet ? 5 : rnd(4, 14); to.w = quiet ? 8 : rnd(6, 10); if (!quiet) this.d.squash += rnd(-0.5, 0.7); to.yaw = rnd(-4, 4); }
      } else if (this.now === 'happy' || this.now === 'celebrate' || this.now === 'love') {
        const big = this.now === 'celebrate';
        if (grounded) {
          this.ground += dt;
          to.squash = 0.86;                              // crouch, then go
          if (this.ground > (big ? 0.085 : 0.11)) {
            this.ground = 0; this.step++;
            to.squash = 1;
            this.jump((big ? 104 : 84) * bounce * rnd(0.93, 1.06));
            to.roll = (this.step % 2 ? 1 : -1) * (big ? 10 : 7);
            if (big && this.step % 3 === 0) this.spin = { t: 0, len: 0.5, turns: this.step % 2 ? 1 : -1 };
            if (big) this.puff('star', 2);
          }
        }
      } else if (this.now === 'oops') {
        if (every(1.15)) this.puff('drop');
        if (this.t > 0.7) { to.yaw = Math.sin(this.t * 2.2) * 5; to.squash = 0.94 + Math.sin(this.t * 3.1) * 0.012; }
      } else if (this.now === 'gg') {
        const k = this.t % 2.6; to.pitch = k < 0.28 || (k > 0.62 && k < 0.88) ? 17 : -3; to.roll = Math.sin(this.t * 1.7) * 4;
      } else if (this.now === 'worried') {
        if (every(rnd(0.35, 0.8))) { to.yaw = rnd(-20, 20); to.pitch = rnd(-3, 9); if (Math.random() < 0.35) this.blink(); if (Math.random() < 0.18) this.puff('drop'); }
        to.x = Math.sin(this.t * 34) * 0.5;
      } else if (this.now === 'smug') {
        if (every(rnd(1.2, 2.2))) { to.yaw = rnd(-14, 14); to.br = -7; this.d.by -= 30; }
      } else if (this.now === 'keen') {
        if (every(rnd(0.7, 1.5) / pace)) { to.yaw = rnd(-16, 16); this.d.squash -= 1; }
      } else if (this.now === 'sad') {
        if (every(2.4)) { to.yaw = rnd(-10, 10); this.d.squash -= 2.2; this.blink(); }
      } else if (this.now === 'dizzy') {
        to.roll = Math.sin(this.t * 4) * 13; to.x = Math.sin(this.t * 2.6) * 5;
        for (const e of [this.el.el, this.el.er]) { const w = e.querySelector('.turn'); if (w) w.setAttribute('transform', `rotate(${(this.t * 340).toFixed(1)})`); }
      } else if (this.now === 'sleep') {
        const b = Math.sin(this.t * 1.5); to.squash = 0.95 + b * 0.035; to.low = 6 + b * 4; to.w = 3.5 + b;
        if (every(1.7)) this.puff('z');
      }
      if (this.now === 'idle' || this.now === 'thinking') to.squash = 1 + Math.sin(this.clock * 1.75) * 0.016;
      this.nextBlink -= dt;
      if (this.nextBlink < 0) { this.nextBlink = Math.random() < 0.2 ? 0.22 : rnd(1.8, 5.4); if (this.want.l === 'pill') this.blink(); }
      if (now < this.gazeUntil && !/sleep|dizzy|celebrate/.test(this.now)) { this.aim = [this.gx, this.gy]; } else this.aim = null;
    }

    /* ---------- one frame ---------- */
    tick(dt, now) {
      const v = this.v, d = this.d, to = this.to;
      this.t += dt; this.clock += dt;
      this.live(dt, now);
      for (let k = 0; k < 2; k++) {
        const h = dt / 2;
        for (const n of NAMES) {
          const [stiff, damp] = SPRINGS[n];
          let goal = to[n];
          if (this.aim && n === 'yaw') goal = this.aim[0]; else if (this.aim && n === 'pitch') goal = this.aim[1];
          else if (n === 'crown') goal = -v.roll * 0.5 - d.x * 0.1 - d.yaw * 0.06; else if (n === 'knot') goal = -this.vh * 0.16 - d.yaw * 0.08 + Math.sin(this.clock * 2.3) * 4;
          d[n] += ((goal - v[n]) * stiff - d[n] * damp) * h;
          v[n] += d[n] * h;
        }
        if (this.h > 0 || this.vh > 0) {
          this.vh -= 430 * h; this.h += this.vh * h;
          if (this.h <= 0) {
            const hit = -this.vh;
            this.h = 0; this.vh = 0; this.ground = 0;
            d.squash -= hit * 0.046;
            if (hit > 74) this.puff('dust', 2);
          }
        }
      }
      if (this.blinkT) {
        const b = this.blinkT; b.t += dt;
        this.open = b.t < 0.065 ? 1 - b.t / 0.065 : b.t < 0.095 ? 0 : Math.min(1, (b.t - 0.095) / 0.11);
        if (b.swap && b.t >= 0.065) { b.swap = false; this.swap(); }
        if (b.t >= 0.205) { this.blinkT = null; this.open = 1; }
      }
      if (this.spin) { this.spin.t += dt; if (this.spin.t >= this.spin.len) this.spin = null; }
      for (let i = this.bits.length - 1; i >= 0; i--) {
        const b = this.bits[i]; b.t += dt;
        if (b.t > b.life) { b.g.remove(); this.bits.splice(i, 1); continue; }
        if (b.t < 0) { b.g.setAttribute('opacity', 0); continue; }
        b.vy += b.g2 * dt; b.x += b.vx * dt; b.y += b.vy * dt;
        const k = b.t / b.life, s = b.kind === 'dust' ? 1 + k : Math.min(1, k * 5) * (b.kind === 'star' ? 1.15 - k * 0.8 : 1);
        b.g.setAttribute('opacity', (k < 0.6 ? 1 : (1 - k) / 0.4).toFixed(2));
        b.g.setAttribute('transform', `translate(${(b.x + (b.kind === 'z' ? Math.sin(b.t * 3) * 3 : 0)).toFixed(2)} ${b.y.toFixed(2)}) rotate(${(b.spin * b.t).toFixed(1)}) scale(${s.toFixed(3)})`);
      }
      this.paint();
    }
    /** settle on the mood at once, without moving */
    pose() {
      for (const n of NAMES) { this.v[n] = n === 'crown' || n === 'knot' ? 0 : this.to[n]; this.d[n] = 0; }
      this.h = this.vh = 0; this.open = 1; this.spin = null; this.aim = null;
      if (this.want) this.swap();
      this.paint();
    }
    paint() {
      const v = this.v, e = this.el, f = (n) => n.toFixed(2);
      const stretch = clamp(v.squash + (this.h > 0 ? Math.abs(this.vh) * 0.0011 : 0), 0.62, 1.4), wide = 1 / Math.sqrt(stretch);
      const lift = this.h + v.float * (1.7 + Math.sin(this.clock * 1.75) * 1.7);
      const turn = this.spin ? (1 - Math.pow(1 - this.spin.t / this.spin.len, 2)) * 360 * this.spin.turns : 0;
      const yaw = v.yaw + turn, covered = this.skin.band || (this.skin.hat && !this.skin.hat.tall), pitch = covered ? Math.max(-4, v.pitch) : v.pitch; // whatever covers the forehead stays clear of the eyes
      e.body.setAttribute('transform', `translate(${f(v.x)} ${f(-lift)}) rotate(${f(v.roll)} 50 66) translate(50 89) scale(${f(wide)} ${stretch.toFixed(3)}) translate(-50 -89)`);
      const low = Math.max(0.45, 1 - lift / 30);
      e.shadow.setAttribute('transform', `translate(${f(50 + v.x * 0.8)} 94.5) scale(${f(low * wide)} ${f(low)}) translate(-50 -94.5)`);
      e.shadow.setAttribute('opacity', f(0.34 * low));
      e.gloss.setAttribute('transform', `translate(${f(clamp(-v.yaw * 0.05, -2, 2))} ${f(-pitch * 0.04)}) rotate(${f(-v.roll * 0.5)} 50 49)`);
      // put a feature on the ball: a = degrees around, b = degrees down
      const put = (node, a, b, sx = 1, sy = 1, rot = 0) => {
        const A = (a + yaw) * RAD, B = (b + pitch) * RAD, face = Math.cos(A) * Math.cos(B);
        if (face < 0.04) { node.setAttribute('visibility', 'hidden'); return; }
        node.removeAttribute('visibility');
        node.setAttribute('transform', `translate(${f(CX + R * Math.sin(A) * Math.cos(b * RAD))} ${f(CY + R * Math.sin(B))}) rotate(${f(rot)}) scale(${(Math.max(0.06, Math.cos(A)) * sx).toFixed(3)} ${(Math.max(0.1, Math.cos(B)) * sy).toFixed(3)})`);
      };
      const [apart, big] = this.skin.eye || [17.5, 1];
      const eye = (k) => (this.shape[k] === 'pill' ? v.size * v.lid : v.size) * Math.max(0.07, this.open);
      put(e.el, -apart, -8.6, v.size * big, eye('l') * big); put(e.er, apart, -8.6, v.size * big, eye('r') * big);
      const by = -25 + v.by * 1.3;
      put(e.bl, -18, by, 1, 1, -v.bt); put(e.br, 18, by + v.br * 1.3, 1, 1, v.bt);
      const bo = clamp(v.bo, 0, 1).toFixed(2); e.bl.setAttribute('opacity', bo); e.br.setAttribute('opacity', bo);
      put(e.cl, -38, 11); put(e.cr, 38, 11);
      const co = clamp(v.cheeks, 0, 1).toFixed(2); e.cl.setAttribute('opacity', co); e.cr.setAttribute('opacity', co);
      put(e.mouth, v.shift * 1.45, 14.5);
      if (e.marks) put(e.marks, 0, 0);
      if (e.ll) this.glasses(put, apart, yaw, pitch);
      // hair and hats turn with the head: they slide with it, and lean on their own loose spring
      const hx = Math.sin(yaw * RAD) * 6, hy = pitch * 0.17, narrow = 0.86 + 0.14 * Math.abs(Math.cos(yaw * RAD));
      if (e.front) e.front.setAttribute('transform', `translate(${f(hx)} ${f(Math.max(hy, this.skin.hat.tall ? -9 : -1.5))}) rotate(${f(clamp(v.crown, -32, 32) * (this.skin.hat.tall ? 0.6 : 0.22))} 50 ${this.skin.hat.tall ? 14 : 40}) translate(50 0) scale(${f(narrow)} 1) translate(-50 0)`);
      if (e.back) e.back.setAttribute('transform', `translate(${f(-hx * 0.7)} ${f(-hy * 0.6)}) rotate(${f(clamp(v.crown, -32, 32) * 0.35)} 50 49)`);
      if (e.band) { // a ring around the ball, seen from a little below
        const tilt = (pitch - 9) * RAD, ring = (b) => { const out = []; for (let a = -90; a <= 90; a += 15) out.push([CX + (R + 0.4) * Math.sin(a * RAD) * Math.cos(b * RAD), CY + R * (Math.sin(b * RAD) * Math.cos(tilt) + Math.cos(a * RAD) * Math.cos(b * RAD) * Math.sin(tilt))].map(f).join(' ')); return out; };
        e.band.setAttribute('d', `M${ring(-37).join('L')}L${ring(-23).reverse().join('L')}Z`);
        e.trim.setAttribute('d', `M${ring(-30).join('L')}`);
      }
      if (e.knot) e.knot.setAttribute('transform', `translate(${f(84 - Math.abs(Math.sin(yaw * RAD)) * 5)} ${f(29 + pitch * 0.12)}) rotate(${f(clamp(v.knot, -45, 45))})`);
      this.lips();
    }
    /** lenses over the eyes, then the bridge between them and an arm back to each ear */
    glasses(put, apart, yaw, pitch) {
      const e = this.el, lens = this.skin.lens, up = lens.up || 0;
      const at = (a, b) => { const A = (a + yaw) * RAD; return { x: CX + R * Math.sin(A) * Math.cos(b * RAD), y: CY + R * Math.sin((b + pitch) * RAD), c: Math.cos(A) }; };
      put(e.ll, -apart, -8.6 - up * 0.6); put(e.lr, apart, -8.6 - up * 0.6);
      const l = at(-apart, -8.6), r = at(apart, -8.6), y = -2.5 + up * 0.3, parts = [], p = (n) => n.toFixed(2);
      if (l.c > 0.1 && r.c > 0.1) { const x0 = l.x + lens.r * l.c * 0.94, x1 = r.x - lens.r * r.c * 0.94; if (x1 > x0 - 1) parts.push(`M${p(x0)} ${p(l.y + y)}Q${p((x0 + x1) / 2)} ${p(l.y + y - 3)} ${p(x1)} ${p(r.y + y)}`); }
      for (const [q, s] of [[l, -1], [r, 1]]) {
        const from = q.x + s * lens.r * q.c * 0.96, ear = CX + s * 39.2;
        if (q.c > 0.1 && (ear - from) * s > 1.5) parts.push(`M${p(from)} ${p(q.y + y)}L${p(ear)} ${p(q.y + y - 1.5 + pitch * -0.1)}`);
      }
      e.frame.setAttribute('d', parts.join(''));
    }
    lips() {
      const v = this.v, w = Math.max(1, v.w), gap = Math.max(0, v.low - v.top), full = 1 - 0.4 * Math.min(1, gap / 8), N = 14, up = [], down = [], tongue = [];
      const wave = (s) => v.wave * Math.sin(s * 6.6) + v.slant * s;
      const low = (s) => v.top + (v.low - v.top) * Math.pow(1 - s * s, full) - v.top * s * s;
      for (let i = 0; i <= N; i++) {
        const s = (i / N) * 2 - 1, x = (s * w).toFixed(2);
        up.push(`${x} ${(v.top * (1 - s * s) + wave(s)).toFixed(2)}`);
        down.unshift(`${x} ${(low(s) + wave(s)).toFixed(2)}`);
      }
      this.el.lips.setAttribute('d', `M${up.join('L')}${gap > 0.15 ? `L${down.join('L')}Z` : ''}`);
      this.el.lips.setAttribute('fill', gap > 0.15 ? INK : 'none');
      if (this.el.teeth) { // a row of top teeth, once the mouth is open enough
        const row = [];
        if (gap > 5) { for (let i = 0; i <= 10; i++) { const s = ((i / 10) * 2 - 1) * 0.86; row.push([s, v.top * (1 - s * s)]); } }
        this.el.teeth.setAttribute('d', row.length ? `M${row.map(([s, y]) => `${(s * w).toFixed(2)} ${(y + wave(s) - 0.6).toFixed(2)}`).join('L')}L${row.reverse().map(([s, y]) => `${(s * w).toFixed(2)} ${Math.min(y + gap * 0.3, low(s) - 0.4).toFixed(2)}`).join('L')}Z` : '');
      }
      if (gap < 7) { this.el.tongue.setAttribute('d', ''); return; }
      const under = [];
      for (let i = 0; i <= 8; i++) {
        const q = (i / 8) * 2 - 1, s = q * 0.56, x = (s * w).toFixed(2), y = low(s) - 0.4;
        under.push(`${x} ${y.toFixed(2)}`);
        tongue.unshift(`${x} ${(y - gap * 0.4 * (1 - q * q)).toFixed(2)}`);
      }
      this.el.tongue.setAttribute('d', `M${under.join('L')}L${tongue.join('L')}Z`);
    }
  }

  /* ------------------------------------------------------------ one clock for everybody */
  const faces = new Set();
  let front = null, serial = 0, raf = 0, last = 0, frame = 0, dozing = 0;
  const watcher = window.IntersectionObserver ? new IntersectionObserver((list) => { for (const x of list) x.target.seen = x.isIntersecting; wake(); }, { rootMargin: '40px' }) : null;
  const shown = (f) => f.seen && (!f.checkVisibility || f.checkVisibility({ visibilityProperty: true }));
  function wake() { if (!raf && !document.hidden && !calm.matches) { last = 0; raf = requestAnimationFrame(run); } }
  function run(now) {
    if (document.hidden || calm.matches) { raf = 0; return; }
    // raf stays set while we work: a face that looks around mid-frame must not start a second loop
    const dt = last ? Math.min(0.04, (now - last) / 1000) : 0.016;
    last = now; frame++;
    let any = false, waiting = false;
    if (frame % 12 === 1) front = document.querySelector('dialog[open]');
    for (const f of faces) {
      if (!f.seen) continue;
      if ((front && !front.contains(f)) || (f.dataset.still != null && now > (f.stirred || 0))) { waiting = true; continue; }
      if (f.visibleNow == null || frame % 12 === 0) { f.visibleNow = shown(f); f.small = f.offsetWidth <= 100; }
      if (!f.visibleNow) { waiting = true; continue; }
      any = true;
      if (f.hasAttribute('data-gaze')) follow(f, now);
      f.owed = (f.owed || 0) + dt;
      if (f.small && f.now === 'idle' && f.h <= 0.01 && !f.blinkT && (frame + f.turn) % 2) continue;
      f.tick(Math.min(0.04, f.owed), now);
      f.owed = 0;
    }
    raf = any ? requestAnimationFrame(run) : 0;
    if (!any && waiting) { clearTimeout(dozing); dozing = setTimeout(() => { front = document.querySelector('dialog[open]'); for (const f of faces) f.visibleNow = null; wake(); }, 260); }
  }
  // the pointer, for faces that follow it. Left alone for a while, they nod off.
  let px = null, py = 0, moved = performance.now();
  function follow(f, now) {
    if (px != null && now - moved < 1600 && frame % 3 === 0) f.lookAt(px, py, 1500);
    if (f.now === 'idle' && !f.over && now - moved > 26000) { f.over = 'sleep'; f.enter('sleep'); }
    else if (f.now === 'sleep' && now - moved < 400) f.react('surprised', 750);
  }
  const stir = (e) => { moved = performance.now(); if (e.pointerType === 'mouse') { px = e.clientX; py = e.clientY; } };
  for (const type of ['pointermove', 'pointerdown', 'keydown', 'scroll', 'touchstart']) addEventListener(type, stir, { passive: true, capture: true });
  document.addEventListener('visibilitychange', () => { moved = performance.now(); wake(); });
  calm.addEventListener('change', () => { for (const f of faces) f.pose(); wake(); });

  const look = document.createElement('style');
  look.textContent = 'bl-face{display:block;aspect-ratio:1;contain:layout style;-webkit-tap-highlight-color:transparent}bl-face svg{display:block;width:100%;height:100%;overflow:visible}.bl-rival{position:absolute;left:0;top:0;pointer-events:none;visibility:hidden;transition:visibility 0s .4s}.bl-rival.on{visibility:visible;transition:none}.bl-rival>div{transform:var(--rise,translateY(105%));transition:transform .38s cubic-bezier(.5,0,.8,.4)}.bl-rival.on>div{transform:none;transition:transform .7s cubic-bezier(.2,1.500,.4,1) .35s}@media (prefers-reduced-motion:reduce){.bl-rival>div{transition:none!important}}';
  document.head.prepend(look);
  customElements.define('bl-face', Face);
  BL.faceHTML = (skin, mood = 'idle', cls = '', extra = '') => `<bl-face skin="${skin}" class="${cls}" data-mood="${mood}" aria-hidden="true" ${extra}></bl-face>`;
  /** A computer opponent who sits behind the far edge of a game board, just in front of `stage` in the page.
      place() takes the middle of the face; the board, drawn on top, hides whatever is below its edge. */
  BL.rival = (stage) => {
    const el = document.createElement('div');
    el.className = 'bl-rival';
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = '<div><bl-face skin="smiley" data-mood="idle"></bl-face></div>';
    stage.before(el);
    const face = el.querySelector('bl-face');
    let was = '';
    return {
      face,
      get on() { return el.classList.contains('on'); },
      show(on) { el.classList.toggle('on', !!on); },
      as(skin, color) { if (color) face.setAttribute('color', color); else face.removeAttribute('color'); face.setAttribute('skin', skin); },
      place(x, y, size, rise) {
        const key = `translate(${(x - size / 2).toFixed(1)}px, ${(y - size / 2).toFixed(1)}px)`, all = key + size.toFixed(1);
        if (all === was) return;
        was = all;
        el.style.transform = key; el.style.width = `${size.toFixed(1)}px`;
        if (rise) el.style.setProperty('--rise', rise);
      },
      mood(m) { if (face.dataset.mood !== m) face.dataset.mood = m; },
      react(m, ms) { face.react(m, ms); },
      look(x, y, ms) { face.lookAt(x, y, ms); },
    };
  };
  BL.smileyBotHTML = (mood = 'idle', cls = '') => BL.faceHTML('smiley', mood, `smiley-bot ${cls}`.trim());
})();
