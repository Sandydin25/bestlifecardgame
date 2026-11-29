// MEDHAJ — procedural Web Audio synthesizer with spatial stereo panning & distance rolloff.
// Zero external audio files. Safe to call before unlock() (silently no-ops until unlocked).

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.compressor = null;
    this.noiseBuf = null;
    this.muted = false;
    this.volume = 0.85;
    this.listener = { x: 0, y: 1.7, z: 0, yaw: 0 };
    this._iosUnlocked = false;
    this._cartActive = false;

    // Continuous cart engine loop nodes (created once lazily on unlock — never stacked)
    this.cartOsc = null;
    this.cartOsc2 = null;
    this.cartGain = null;
    this.cartPan = null;
    this.cartFilter = null;

    // Rate-limit map so herd spooks / rapid multiplayer events never stack audio clips
    this._lastPlay = Object.create(null);

    if (typeof document !== 'undefined') {
      this._onVisibility = () => {
        if (document.hidden) this.stopLoops();
      };
      document.addEventListener('visibilitychange', this._onVisibility);
    }
  }

  _allow(key, minGapSec) {
    if (!this.ctx) return false;
    const now = this.ctx.currentTime;
    const prev = this._lastPlay[key] ?? -999;
    if (now - prev < minGapSec) return false;
    this._lastPlay[key] = now;
    return true;
  }

  unlock() {
    if (typeof window === 'undefined') return false;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume;

      // Soft limiter prevents clipping if multiple multiplayer SFX fire simultaneously
      if (typeof this.ctx.createDynamicsCompressor === 'function') {
        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -10;
        comp.knee.value = 18;
        comp.ratio.value = 6;
        comp.attack.value = 0.004;
        comp.release.value = 0.14;
        this.master.connect(comp);
        comp.connect(this.ctx.destination);
        this.compressor = comp;
      } else {
        this.master.connect(this.ctx.destination);
      }

      this._buildNoiseBuffer();
      this._initCartLoop();
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    // Play a 1-sample silent buffer once to guarantee iOS Safari unlocks audio on gate tap.
    if (!this._iosUnlocked || this.ctx.state !== 'running') {
      try {
        const buf = this.ctx.createBuffer(1, 1, 22050);
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        src.connect(this.ctx.destination);
        src.start(0);
        if (this.ctx.state === 'running') this._iosUnlocked = true;
      } catch (_) {}
    }

    return true;
  }

  _buildNoiseBuffer() {
    const sr = this.ctx.sampleRate;
    const len = sr * 2;
    const buf = this.ctx.createBuffer(1, len, sr);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;
  }

  _initCartLoop() {
    if (this.cartOsc) return; // Guard: never stack duplicate cart engine oscillators
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;

    osc.type = 'sawtooth';
    osc.frequency.value = 58;
    osc2.type = 'triangle';
    osc2.frequency.value = 116;

    filter.type = 'lowpass';
    filter.frequency.value = 260;
    filter.Q.value = 2.5;

    gain.gain.value = 0;

    osc.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    if (pan) {
      gain.connect(pan);
      pan.connect(this.master);
    } else {
      gain.connect(this.master);
    }

    osc.start();
    osc2.start();

    this.cartOsc = osc;
    this.cartOsc2 = osc2;
    this.cartFilter = filter;
    this.cartGain = gain;
    this.cartPan = pan;
  }

  setMuted(muted) {
    this.muted = !!muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.02);
    }
  }

  isMuted() {
    return this.muted;
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.master && this.ctx && !this.muted) {
      this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
    }
  }

  setListener(x, y, z, yaw) {
    this.listener.x = x;
    this.listener.y = y;
    this.listener.z = z;
    this.listener.yaw = yaw;
  }

  _ready() {
    return this.ctx && this.ctx.state === 'running' && !this.muted;
  }

  // Compute stereo pan (-1 left .. +1 right) and distance gain (0..1) relative to listener.
  _spatial(x, z, maxDist = 90, refDist = 6) {
    if (x == null || z == null) return { pan: 0, atten: 1 };
    const dx = x - this.listener.x;
    const dz = z - this.listener.z;
    const dist = Math.hypot(dx, dz);
    if (dist > maxDist) return { pan: 0, atten: 0 };
    if (dist < 0.001) return { pan: 0, atten: 1 };

    // Forward = (sin yaw, cos yaw), Right = (-cos yaw, sin yaw)
    const rx = -Math.cos(this.listener.yaw);
    const rz = Math.sin(this.listener.yaw);
    const pan = Math.max(-1, Math.min(1, (dx * rx + dz * rz) / dist));

    const norm = Math.max(0, 1 - Math.max(0, dist - refDist) / Math.max(1, maxDist - refDist));
    const atten = norm * norm;
    return { pan, atten };
  }

  // Creates a destination node chain (gain -> panner -> master) for a one-shot sound.
  _chain(gainVal, x, z, maxDist = 90, refDist = 6) {
    const { pan, atten } = this._spatial(x, z, maxDist, refDist);
    const finalGain = gainVal * atten;
    if (finalGain <= 0.002) return null;

    const g = this.ctx.createGain();
    g.gain.value = finalGain;
    if (this.ctx.createStereoPanner) {
      const p = this.ctx.createStereoPanner();
      p.pan.value = pan;
      g.connect(p);
      p.connect(this.master);
    } else {
      g.connect(this.master);
    }
    return g;
  }

  _noise(dest, start, duration, filterType, freq, q = 1, gainPeak = 1) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;

    const flt = ctx.createBiquadFilter();
    flt.type = filterType;
    flt.frequency.setValueAtTime(freq, start);
    flt.Q.setValueAtTime(q, start);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(gainPeak, start + Math.min(0.015, duration * 0.25));
    g.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    src.connect(flt);
    flt.connect(g);
    g.connect(dest);

    src.start(start, Math.random());
    src.stop(start + duration + 0.02);
    return { src, flt, g };
  }

  // ---------------------------------------------------------------- Gameplay SFX

  thwack(x, z, power = 0.8) {
    if (!this._ready() || !this._allow('thwack', 0.09)) return;
    const dest = this._chain(0.55 + power * 0.25, x, z, 110, 10);
    if (!dest) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    // Sharp titanium driver ping
    const o1 = ctx.createOscillator();
    const g1 = ctx.createGain();
    o1.type = 'triangle';
    o1.frequency.setValueAtTime(1650 + power * 450, t);
    o1.frequency.exponentialRampToValueAtTime(340, t + 0.09);
    g1.gain.setValueAtTime(0.9, t);
    g1.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
    o1.connect(g1).connect(dest);
    o1.start(t);
    o1.stop(t + 0.12);

    // Metallic overtone ring
    const o2 = ctx.createOscillator();
    const g2 = ctx.createGain();
    o2.type = 'sine';
    o2.frequency.setValueAtTime(3100 + power * 400, t);
    o2.frequency.exponentialRampToValueAtTime(2400, t + 0.14);
    g2.gain.setValueAtTime(0.28, t);
    g2.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    o2.connect(g2).connect(dest);
    o2.start(t);
    o2.stop(t + 0.16);

    // Crisp contact snap + whoosh
    this._noise(dest, t, 0.055, 'bandpass', 2400, 1.4, 0.75);
  }

  fart(x, z) {
    if (!this._ready() || !this._allow('fart', 0.18)) return;
    const dest = this._chain(0.8, x, z, 95, 8);
    if (!dest) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const dur = 0.42 + Math.random() * 0.16;

    // Comedic brassy sputter oscillator with LFO flutter
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    const base = 78 + Math.random() * 24;
    osc.frequency.setValueAtTime(base * 1.4, t);
    osc.frequency.exponentialRampToValueAtTime(base * 0.72, t + dur * 0.65);
    osc.frequency.exponentialRampToValueAtTime(base * 0.48, t + dur);

    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.type = 'square';
    lfo.frequency.setValueAtTime(26 + Math.random() * 10, t);
    lfo.frequency.linearRampToValueAtTime(14, t + dur);
    lfoGain.gain.setValueAtTime(28, t);
    lfo.connect(lfoGain).connect(osc.frequency);

    const flt = ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(360, t);
    flt.frequency.exponentialRampToValueAtTime(160, t + dur);
    flt.Q.value = 3.2;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, t);
    env.gain.linearRampToValueAtTime(0.95, t + 0.03);
    env.gain.setValueAtTime(0.85, t + dur * 0.6);
    env.gain.exponentialRampToValueAtTime(0.001, t + dur);

    osc.connect(flt).connect(env).connect(dest);
    osc.start(t);
    lfo.start(t);
    osc.stop(t + dur + 0.03);
    lfo.stop(t + dur + 0.03);

    // Puffy air rip layer
    this._noise(dest, t, dur * 0.85, 'bandpass', 520, 2.2, 0.35);
  }

  horseMount(x, z) {
    if (!this._ready() || !this._allow('horseMount', 0.34)) return;
    const dest = this._chain(0.45, x, z, 55, 6);
    if (!dest) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    // Silly mini-pony whinny chirp
    const osc = ctx.createOscillator();
    const lfo = ctx.createOscillator();
    const lfoG = ctx.createGain();
    const flt = ctx.createBiquadFilter();
    const g = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(520, t);
    osc.frequency.linearRampToValueAtTime(760, t + 0.08);
    osc.frequency.exponentialRampToValueAtTime(390, t + 0.34);

    lfo.frequency.value = 22;
    lfoG.gain.value = 45;
    lfo.connect(lfoG).connect(osc.frequency);

    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(1100, t);
    flt.Q.value = 3.5;

    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.6, t + 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.36);

    osc.connect(flt).connect(g).connect(dest);
    osc.start(t);
    lfo.start(t);
    osc.stop(t + 0.38);
    lfo.stop(t + 0.38);
  }

  horseGallop(x, z) {
    if (!this._ready() || !this._allow('horseGallop', 0.19)) return;
    const dest = this._chain(0.24, x, z, 38, 5);
    if (!dest) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    // Tiny coconut-shell hoof clop
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'triangle';
    const f = 220 + Math.random() * 80;
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 0.45, t + 0.055);
    g.gain.setValueAtTime(0.7, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + 0.07);
    this._noise(dest, t, 0.04, 'bandpass', 750, 2.0, 0.3);
  }

  horn(x, z) {
    if (!this._ready() || !this._allow('horn', 0.35)) return;
    const dest = this._chain(0.85, x, z, 130, 18);
    if (!dest) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const dur = 0.95;

    const freqs = [442, 448, 558];
    const flt = ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(1250, t);
    flt.Q.value = 1.6;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, t);
    env.gain.linearRampToValueAtTime(0.8, t + 0.03);
    env.gain.setValueAtTime(0.76, t + dur - 0.14);
    env.gain.exponentialRampToValueAtTime(0.001, t + dur);

    flt.connect(env).connect(dest);

    for (const f of freqs) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(f * 0.96, t);
      o.frequency.linearRampToValueAtTime(f, t + 0.04);
      o.frequency.setValueAtTime(f, t + dur - 0.12);
      o.frequency.linearRampToValueAtTime(f * 0.95, t + dur);
      o.connect(flt);
      o.start(t);
      o.stop(t + dur + 0.03);
    }
  }

  launcher(x, z) {
    if (!this._ready() || !this._allow('launcher', 0.18)) return;
    const dest = this._chain(0.8, x, z, 110, 12);
    if (!dest) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    // Chunky pneumatic THUNK
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(210, t);
    o.frequency.exponentialRampToValueAtTime(48, t + 0.16);
    g.gain.setValueAtTime(1.0, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + 0.2);

    // Air pop
    this._noise(dest, t, 0.12, 'bandpass', 950, 1.2, 0.65);
  }

  projMiss(x, z) {
    if (!this._ready() || !this._allow('projMiss', 0.08)) return;
    const dest = this._chain(0.45, x, z, 75, 10);
    if (!dest) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    // Soft muted turf "thup"
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(125, t);
    o.frequency.exponentialRampToValueAtTime(46, t + 0.08);
    g.gain.setValueAtTime(0.65, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + 0.1);

    this._noise(dest, t, 0.06, 'lowpass', 620, 0.8, 0.32);
  }

  bonk(x, z) {
    if (!this._ready() || !this._allow('bonk', 0.14)) return;
    const dest = this._chain(0.85, x, z, 120, 15);
    if (!dest) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    // Cartoon hollow BONK!
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(280, t);
    o.frequency.exponentialRampToValueAtTime(520, t + 0.045);
    o.frequency.exponentialRampToValueAtTime(180, t + 0.22);
    g.gain.setValueAtTime(1.0, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + 0.26);

    // Dizzy star chimes
    const notes = [1046, 1318, 1568];
    notes.forEach((n, i) => {
      const s = ctx.createOscillator();
      const sg = ctx.createGain();
      s.type = 'sine';
      s.frequency.value = n;
      const st = t + 0.08 + i * 0.065;
      sg.gain.setValueAtTime(0.22, st);
      sg.gain.exponentialRampToValueAtTime(0.001, st + 0.24);
      s.connect(sg).connect(dest);
      s.start(st);
      s.stop(st + 0.26);
    });
  }

  confetti(x, z) {
    if (!this._ready() || !this._allow('confetti', 0.14)) return;
    const dest = this._chain(0.75, x, z, 95, 12);
    if (!dest) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    // Party popper POP
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(380, t);
    o.frequency.exponentialRampToValueAtTime(90, t + 0.07);
    g.gain.setValueAtTime(0.9, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + 0.09);

    // Paper confetti flutter
    this._noise(dest, t + 0.01, 0.24, 'highpass', 2200, 0.9, 0.55);
  }

  splash(x, z) {
    if (!this._ready() || !this._allow('splash', 0.06)) return;
    const dest = this._chain(0.65, x, z, 85, 10);
    if (!dest) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    // Water burst
    const n = this._noise(dest, t, 0.42, 'bandpass', 1100, 1.0, 0.7);
    n.flt.frequency.exponentialRampToValueAtTime(320, t + 0.4);

    // Bloop!
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(340, t + 0.04);
    o.frequency.exponentialRampToValueAtTime(680, t + 0.14);
    g.gain.setValueAtTime(0.35, t + 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    o.connect(g).connect(dest);
    o.start(t + 0.04);
    o.stop(t + 0.2);
  }

  sand(x, z) {
    if (!this._ready() || !this._allow('sand', 0.06)) return;
    const dest = this._chain(0.45, x, z, 65, 8);
    if (!dest) return;
    this._noise(dest, this.ctx.currentTime, 0.22, 'bandpass', 1800, 0.8, 0.55);
  }

  fore(x, z, panicked = false) {
    if (!this._ready() || !this._allow('fore', 0.25)) return;
    const dest = this._chain(0.75, x, z, 115, 14);
    if (!dest) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const dur = panicked ? 0.52 : 0.65;

    // "F" consonant fricative burst
    this._noise(dest, t, 0.08, 'highpass', 3200, 1.0, 0.45);

    // "ORE!" vowel synth through two formant bandpass filters
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    const basePitch = panicked ? 265 : 210;
    osc.frequency.setValueAtTime(basePitch * 1.15, t + 0.05);
    osc.frequency.linearRampToValueAtTime(basePitch * 0.92, t + dur);

    if (panicked) {
      const vib = ctx.createOscillator();
      const vibG = ctx.createGain();
      vib.frequency.value = 16;
      vibG.gain.value = 18;
      vib.connect(vibG).connect(osc.frequency);
      vib.start(t + 0.05);
      vib.stop(t + dur + 0.02);
    }

    const f1 = ctx.createBiquadFilter();
    f1.type = 'bandpass';
    f1.frequency.setValueAtTime(520, t + 0.05);
    f1.frequency.linearRampToValueAtTime(420, t + dur);
    f1.Q.value = 5.5;

    const f2 = ctx.createBiquadFilter();
    f2.type = 'bandpass';
    f2.frequency.setValueAtTime(920, t + 0.05);
    f2.frequency.linearRampToValueAtTime(1250, t + dur);
    f2.Q.value = 6.0;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, t + 0.04);
    env.gain.linearRampToValueAtTime(0.85, t + 0.11);
    env.gain.setValueAtTime(0.75, t + dur - 0.14);
    env.gain.exponentialRampToValueAtTime(0.001, t + dur);

    osc.connect(f1);
    osc.connect(f2);
    f1.connect(env);
    f2.connect(env);
    env.connect(dest);

    osc.start(t + 0.05);
    osc.stop(t + dur + 0.03);
  }

  yips(x, z) {
    this.fore(x, z, true);
  }

  flagPlace(x, z) {
    if (!this._ready()) return;
    const dest = this._chain(0.5, x, z, 50, 8);
    if (!dest) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(190, t);
    o.frequency.exponentialRampToValueAtTime(85, t + 0.08);
    g.gain.setValueAtTime(0.8, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + 0.1);
    this._noise(dest, t + 0.02, 0.1, 'bandpass', 1400, 1.5, 0.35);
  }

  flagPing() {
    if (!this._ready() || !this._allow('flagPing', 0.4)) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    [880, 1320].forEach((freq, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = freq;
      const st = t + i * 0.09;
      g.gain.setValueAtTime(0.22, st);
      g.gain.exponentialRampToValueAtTime(0.001, st + 0.25);
      o.connect(g).connect(this.master);
      o.start(st);
      o.stop(st + 0.27);
    });
  }

  goldenPin() {
    if (!this._ready()) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98];
    notes.forEach((freq, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = i % 2 === 0 ? 'triangle' : 'sine';
      o.frequency.value = freq;
      const st = t + i * 0.075;
      g.gain.setValueAtTime(0.24, st);
      g.gain.exponentialRampToValueAtTime(0.001, st + 0.55);
      o.connect(g).connect(this.master);
      o.start(st);
      o.stop(st + 0.58);
    });
  }

  score(kind = 'green', golden = false) {
    if (!this._ready() || !this._allow('score', 0.18)) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const patterns = {
      green: [523.25, 659.25],
      birdie: [523.25, 659.25, 783.99],
      ace: [523.25, 659.25, 783.99, 1046.5, 1318.5],
    };
    const notes = patterns[kind] || patterns.green;
    notes.forEach((freq, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'triangle';
      o.frequency.value = golden ? freq * 1.25 : freq;
      const st = t + i * 0.085;
      g.gain.setValueAtTime(0.28, st);
      g.gain.exponentialRampToValueAtTime(0.001, st + 0.36);
      o.connect(g).connect(this.master);
      o.start(st);
      o.stop(st + 0.38);
    });
  }

  whistle() {
    if (!this._ready()) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const dur = 0.62;

    const osc = ctx.createOscillator();
    const lfo = ctx.createOscillator();
    const lfoG = ctx.createGain();
    const g = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(2750, t);
    osc.frequency.linearRampToValueAtTime(2920, t + 0.1);
    osc.frequency.setValueAtTime(2880, t + dur - 0.1);
    osc.frequency.linearRampToValueAtTime(2550, t + dur);

    lfo.frequency.value = 34;
    lfoG.gain.value = 110;
    lfo.connect(lfoG).connect(osc.frequency);

    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.25, t + 0.03);
    g.gain.setValueAtTime(0.22, t + dur - 0.12);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);

    osc.connect(g).connect(this.master);
    osc.start(t);
    lfo.start(t);
    osc.stop(t + dur + 0.02);
    lfo.stop(t + dur + 0.02);
  }

  tick(urgent = false) {
    if (!this._ready()) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.value = urgent ? 1320 : 920;
    g.gain.setValueAtTime(urgent ? 0.24 : 0.15, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.065);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.07);
  }

  itchWarn() {
    if (!this._ready()) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    [330, 392].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      const st = t + i * 0.14;
      g.gain.setValueAtTime(0.18, st);
      g.gain.exponentialRampToValueAtTime(0.001, st + 0.18);
      o.connect(g).connect(this.master);
      o.start(st);
      o.stop(st + 0.2);
    });
  }

  uiClick() {
    if (!this._ready() || !this._allow('uiClick', 0.04)) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(640, t);
    o.frequency.exponentialRampToValueAtTime(420, t + 0.04);
    g.gain.setValueAtTime(0.14, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.05);
  }

  uiUnlock() {
    if (!this._ready()) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    [440, 554.37, 659.25].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      const st = t + i * 0.05;
      g.gain.setValueAtTime(0.15, st);
      g.gain.exponentialRampToValueAtTime(0.001, st + 0.35);
      o.connect(g).connect(this.master);
      o.start(st);
      o.stop(st + 0.37);
    });
  }

  // Map-wide Viking Berserker war-horn + primal roar (SPEC §13 / FIXES_R1 §C).
  berserkRoar(x = null, z = null) {
    if (!this._ready() || !this._allow('berserkRoar', 0.8)) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const dur = 1.15;
    // Map-wide audible: blend subtle stereo pan if coordinates given, but keep strong floor gain.
    const sp = x != null && z != null ? this._spatial(x, z, 260, 45) : { pan: 0, atten: 1 };
    const dest = ctx.createGain();
    dest.gain.value = 0.72 * (0.55 + 0.45 * sp.atten);
    if (ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = sp.pan * 0.65;
      dest.connect(p);
      p.connect(this.master);
    } else {
      dest.connect(this.master);
    }

    // Deep Viking war-horn fifth (D2 + A2)
    const freqs = [73.42, 110.0, 146.83];
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(320, t);
    lp.frequency.linearRampToValueAtTime(1100, t + 0.25);
    lp.frequency.exponentialRampToValueAtTime(280, t + dur);
    lp.Q.value = 2.8;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, t);
    env.gain.linearRampToValueAtTime(0.75, t + 0.08);
    env.gain.setValueAtTime(0.68, t + dur - 0.28);
    env.gain.exponentialRampToValueAtTime(0.001, t + dur);
    lp.connect(env).connect(dest);

    for (const f of freqs) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(f * 0.92, t);
      o.frequency.linearRampToValueAtTime(f * 1.03, t + 0.16);
      o.frequency.linearRampToValueAtTime(f * 0.88, t + dur);
      o.connect(lp);
      o.start(t);
      o.stop(t + dur + 0.04);
    }

    // Growling vocal grit noise layer
    const n = this._noise(dest, t + 0.03, dur * 0.88, 'bandpass', 480, 2.2, 0.48);
    n.flt.frequency.linearRampToValueAtTime(290, t + dur);
  }

  // Heavy metallic armor clang when Berserker absorbs first launcher hit.
  berserkArmor(x, z) {
    if (!this._ready() || !this._allow('berserkArmor', 0.2)) return;
    const dest = this._chain(0.8, x, z, 110, 12);
    if (!dest) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    [520, 815, 1340].forEach((freq, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = i === 0 ? 'square' : 'triangle';
      o.frequency.setValueAtTime(freq, t);
      o.frequency.exponentialRampToValueAtTime(freq * 0.84, t + 0.28);
      g.gain.setValueAtTime(0.32 / (i + 1), t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
      o.connect(g).connect(dest);
      o.start(t);
      o.stop(t + 0.32);
    });
  }

  // Heavy tackle thud when Berserker flattens Marshal.
  tackle(x, z) {
    if (!this._ready() || !this._allow('tackle', 0.25)) return;
    const dest = this._chain(0.95, x, z, 120, 15);
    if (!dest) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(160, t);
    o.frequency.exponentialRampToValueAtTime(36, t + 0.28);
    g.gain.setValueAtTime(1.0, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + 0.34);
    this._noise(dest, t, 0.2, 'lowpass', 720, 1.2, 0.75);
  }

  // End-of-round fanfare stinger (played on the 2.5 s winning moment beat).
  roundEnd(medhajsWon = true) {
    if (!this._ready() || !this._allow('roundEnd', 1.0)) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const notes = medhajsWon
      ? [392.0, 523.25, 659.25, 783.99, 1046.5]
      : [440.0, 392.0, 349.23, 523.25];
    notes.forEach((freq, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'triangle';
      o.frequency.value = freq;
      const st = t + i * 0.11;
      g.gain.setValueAtTime(0.26, st);
      g.gain.exponentialRampToValueAtTime(0.001, st + 0.65);
      o.connect(g).connect(this.master);
      o.start(st);
      o.stop(st + 0.68);
    });
  }

  // Continuous cart engine loop update (called per frame; never stacks oscillators).
  updateCartEngine(active, x, z, speed = 0) {
    if (!this.cartGain || !this.ctx) return;
    const t = this.ctx.currentTime;
    if (!active || !this._ready()) {
      if (this._cartActive) {
        this._cartActive = false;
        this.cartGain.gain.setTargetAtTime(0, t, 0.08);
      }
      return;
    }
    this._cartActive = true;
    const { pan, atten } = this._spatial(x, z, 75, 8);
    const rev = Math.min(1, Math.abs(speed) / 8);
    const freq = 48 + rev * 56;
    this.cartOsc.frequency.setTargetAtTime(freq, t, 0.06);
    this.cartOsc2.frequency.setTargetAtTime(freq * 2.02, t, 0.06);
    this.cartFilter.frequency.setTargetAtTime(210 + rev * 380, t, 0.06);
    this.cartGain.gain.setTargetAtTime((0.12 + rev * 0.14) * atten, t, 0.08);
    if (this.cartPan) this.cartPan.pan.setTargetAtTime(pan, t, 0.06);
  }

  stopLoops() {
    this._cartActive = false;
    if (this.cartGain && this.ctx) {
      this.cartGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
    }
  }
}

export default AudioEngine;
