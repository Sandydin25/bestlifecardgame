/* Master Maze — procedural Web Audio sound effects (no external audio files).
 * Synthesises a heavy steel marble rolling on a 1972 orange acrylic board: continuous
 * speed-reactive rumble, tray/rail/marble impacts, cup drop settle, vibraphone score
 * chimes, 70s analog brass fanfares, subtle UI/odometer ticks, and haptic feedback.
 * Exposes window.MMSound; persists mute state under localStorage['mm-sound'].
 */
(function (root) {
  'use strict';

  var STORAGE_KEY = 'mm-sound';
  var MASTER_GAIN = 0.8;
  var ROLL_TC = 0.04;
  var HIT_MIN_INTERVAL_MS = 28;
  var HIT_MIN_STRENGTH = 0.03;
  var TICK_MIN_INTERVAL_MS = 30;

  var ctx = null;
  var master = null;
  var compressor = null;
  var rollBuffer = null;
  var burstBuffer = null;
  var rumble = null;

  var enabled = readEnabled();
  var unlocked = false;
  var suspended = false;
  var kicked = false;
  var lastHitMs = -1000;
  var lastTickMs = -1000;

  function noop() {}

  function getNavigator() {
    if (root && root.navigator) return root.navigator;
    if (typeof navigator !== 'undefined') return navigator;
    return null;
  }

  function readEnabled() {
    try {
      if (root && root.localStorage) {
        return root.localStorage.getItem(STORAGE_KEY) !== 'off';
      }
    } catch (e) {}
    return true;
  }

  function writeEnabled(val) {
    try {
      if (root && root.localStorage) {
        root.localStorage.setItem(STORAGE_KEY, val ? 'on' : 'off');
      }
    } catch (e) {}
  }

  function nowMs() {
    try {
      if (root && root.performance && typeof root.performance.now === 'function') {
        return root.performance.now();
      }
    } catch (e) {}
    return Date.now();
  }

  function clamp(v, lo, hi) {
    if (typeof v !== 'number' || !isFinite(v)) return lo;
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function clamp01(v) {
    return clamp(v, 0, 1);
  }

  function midiToHz(m) {
    return 440 * Math.pow(2, (m - 69) / 12);
  }

  function pitchVar() {
    return 0.96 + Math.random() * 0.08;
  }

  function getAudioContextCtor() {
    if (!root) return null;
    return root.AudioContext || root.webkitAudioContext || null;
  }

  function safeDisconnect(node) {
    if (!node || typeof node.disconnect !== 'function') return;
    try {
      node.disconnect();
    } catch (e) {}
  }

  function cleanupOnEnded(source, nodes) {
    if (!source) return;
    var list = nodes ? nodes.slice() : [];
    list.push(source);
    source.onended = function () {
      for (var i = 0; i < list.length; i++) {
        safeDisconnect(list[i]);
      }
      source.onended = null;
    };
  }

  function safeResume(c) {
    if (!c || typeof c.resume !== 'function') return;
    try {
      var p = c.resume();
      if (p && typeof p.catch === 'function') p.catch(noop);
    } catch (e) {}
  }

  function safeSuspend(c) {
    if (!c || typeof c.suspend !== 'function') return;
    try {
      var p = c.suspend();
      if (p && typeof p.catch === 'function') p.catch(noop);
    } catch (e) {}
  }

  function buildRollBuffer(c) {
    var sr = c.sampleRate || 44100;
    var len = Math.max(1, Math.floor(sr * 2.0));
    var buf = c.createBuffer(1, len, sr);
    var data = buf.getChannelData(0);
    var brown = 0;
    var sum = 0;
    var peak = 0;
    var i;

    for (i = 0; i < len; i++) {
      var white = Math.random() * 2 - 1;
      brown = (brown + 0.055 * white) / 1.055;
      var sample = brown * 2.8 + white * 0.18;
      data[i] = sample;
      sum += sample;
    }

    var mean = sum / len;
    for (i = 0; i < len; i++) {
      data[i] -= mean;
      var a = Math.abs(data[i]);
      if (a > peak) peak = a;
    }

    if (peak > 0) {
      var scale = 0.85 / peak;
      for (i = 0; i < len; i++) {
        data[i] *= scale;
      }
    }

    // Crossfade the loop seam so 2 s wraparound is click-free.
    var fade = Math.min(Math.floor(sr * 0.04), Math.floor(len / 4));
    for (i = 0; i < fade; i++) {
      var t = i / fade;
      var tailIdx = len - fade + i;
      data[tailIdx] = data[tailIdx] * (1 - t) + data[i] * t;
    }

    return buf;
  }

  function buildBurstBuffer(c) {
    var sr = c.sampleRate || 44100;
    var len = Math.max(1, Math.floor(sr * 0.25));
    var buf = c.createBuffer(1, len, sr);
    var data = buf.getChannelData(0);
    for (var i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  function ensureRumble() {
    if (!ctx || !master || !rollBuffer || rumble) return;
    try {
      var now = ctx.currentTime;
      var src = ctx.createBufferSource();
      src.buffer = rollBuffer;
      src.loop = true;

      var lowFilter = ctx.createBiquadFilter();
      lowFilter.type = 'bandpass';
      lowFilter.frequency.setValueAtTime(90, now);
      lowFilter.Q.setValueAtTime(0.9, now);

      var lowGain = ctx.createGain();
      lowGain.gain.setValueAtTime(0, now);

      var highFilter = ctx.createBiquadFilter();
      highFilter.type = 'bandpass';
      highFilter.frequency.setValueAtTime(1600, now);
      highFilter.Q.setValueAtTime(1.4, now);

      var highGain = ctx.createGain();
      highGain.gain.setValueAtTime(0, now);

      var gritFilter = ctx.createBiquadFilter();
      gritFilter.type = 'bandpass';
      gritFilter.frequency.setValueAtTime(3200, now);
      gritFilter.Q.setValueAtTime(3.2, now);

      var gritGain = ctx.createGain();
      gritGain.gain.setValueAtTime(0, now);

      var bus = ctx.createGain();
      bus.gain.setValueAtTime(1.0, now);

      var lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(2, now);

      var lfoDepth = ctx.createGain();
      lfoDepth.gain.setValueAtTime(0, now);

      src.connect(lowFilter);
      lowFilter.connect(lowGain);
      lowGain.connect(bus);

      src.connect(highFilter);
      highFilter.connect(highGain);
      highGain.connect(bus);

      src.connect(gritFilter);
      gritFilter.connect(gritGain);
      gritGain.connect(bus);

      lfo.connect(lfoDepth);
      lfoDepth.connect(bus.gain);

      bus.connect(master);

      src.start(now);
      lfo.start(now);

      rumble = {
        src: src,
        lfo: lfo,
        lfoDepth: lfoDepth,
        lowFilter: lowFilter,
        lowGain: lowGain,
        highFilter: highFilter,
        highGain: highGain,
        gritFilter: gritFilter,
        gritGain: gritGain,
        bus: bus
      };
    } catch (e) {
      rumble = null;
    }
  }

  function fadeRumble(tc) {
    if (!ctx || !rumble) return;
    var now = ctx.currentTime;
    var tau = tc || 0.02;
    rumble.lowGain.gain.setTargetAtTime(0, now, tau);
    rumble.highGain.gain.setTargetAtTime(0, now, tau);
    rumble.gritGain.gain.setTargetAtTime(0, now, tau);
    rumble.lfoDepth.gain.setTargetAtTime(0, now, tau);
  }

  function stopRumble() {
    if (!ctx || !rumble) return;
    var r = rumble;
    rumble = null;
    var now = ctx.currentTime;
    var stopAt = now + 0.05;
    try {
      r.lowGain.gain.setTargetAtTime(0, now, 0.012);
      r.highGain.gain.setTargetAtTime(0, now, 0.012);
      r.gritGain.gain.setTargetAtTime(0, now, 0.012);
      r.lfoDepth.gain.setTargetAtTime(0, now, 0.012);
    } catch (e) {}

    cleanupOnEnded(r.src, [
      r.lowFilter,
      r.lowGain,
      r.highFilter,
      r.highGain,
      r.gritFilter,
      r.gritGain,
      r.bus
    ]);
    cleanupOnEnded(r.lfo, [r.lfoDepth]);

    try { r.src.stop(stopAt); } catch (e) {
      safeDisconnect(r.src);
      safeDisconnect(r.lowFilter);
      safeDisconnect(r.lowGain);
      safeDisconnect(r.highFilter);
      safeDisconnect(r.highGain);
      safeDisconnect(r.gritFilter);
      safeDisconnect(r.gritGain);
      safeDisconnect(r.bus);
    }
    try { r.lfo.stop(stopAt); } catch (e) {
      safeDisconnect(r.lfo);
      safeDisconnect(r.lfoDepth);
    }
  }

  function initContext() {
    if (ctx) return ctx;
    var AC = getAudioContextCtor();
    if (!AC) return null;

    try {
      var nav = getNavigator();
      if (nav && nav.audioSession) {
        nav.audioSession.type = 'ambient';
      }
    } catch (e) {}

    try {
      ctx = new AC();
    } catch (e) {
      ctx = null;
      return null;
    }

    master = ctx.createGain();
    master.gain.setValueAtTime(enabled ? MASTER_GAIN : 0, ctx.currentTime);

    if (typeof ctx.createDynamicsCompressor === 'function') {
      compressor = ctx.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-8, ctx.currentTime);
      compressor.knee.setValueAtTime(12, ctx.currentTime);
      compressor.ratio.setValueAtTime(5, ctx.currentTime);
      compressor.attack.setValueAtTime(0.003, ctx.currentTime);
      compressor.release.setValueAtTime(0.12, ctx.currentTime);
      master.connect(compressor);
      compressor.connect(ctx.destination);
    } else {
      master.connect(ctx.destination);
    }

    rollBuffer = buildRollBuffer(ctx);
    burstBuffer = buildBurstBuffer(ctx);

    if (enabled) {
      /* rumble starts lazily in roll() once a marble actually moves (keeps the audio thread idle on menus) */
    }

    return ctx;
  }

  function playSilentKick(c) {
    try {
      var src = c.createBufferSource();
      src.buffer = c.createBuffer(1, 1, 22050);
      src.connect(c.destination);
      cleanupOnEnded(src);
      src.start(0);
      src.stop(c.currentTime + 0.01);
    } catch (e) {}
  }

  function isReady() {
    if (!enabled || !unlocked || suspended || !ctx) return false;
    if (ctx.state === 'closed') return false;
    return true;
  }

  function playNoiseBurst(startTime, dur, filterType, freq, q, gainVal, offset) {
    var src = ctx.createBufferSource();
    src.buffer = burstBuffer;

    var filt = ctx.createBiquadFilter();
    filt.type = filterType;
    filt.frequency.setValueAtTime(freq, startTime);
    if (q !== undefined && q !== null) {
      filt.Q.setValueAtTime(q, startTime);
    }

    var g = ctx.createGain();
    var peak = Math.max(0.0002, gainVal);
    g.gain.setValueAtTime(0.0001, startTime);
    g.gain.linearRampToValueAtTime(peak, startTime + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

    src.connect(filt);
    filt.connect(g);
    g.connect(master);

    cleanupOnEnded(src, [filt, g]);
    var maxOff = Math.max(0, (burstBuffer.duration || 0.25) - dur - 0.02);
    var off = offset !== undefined ? Math.min(offset, maxOff) : Math.random() * maxOff;
    src.start(startTime, Math.max(0, off));
    src.stop(startTime + dur + 0.015);
  }

  function playSinePing(startTime, dur, startFreq, endFreq, gainVal, attack) {
    var osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(startFreq, startTime);
    if (endFreq && endFreq !== startFreq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + dur);
    }

    var g = ctx.createGain();
    var atk = attack || 0.002;
    var peak = Math.max(0.0002, gainVal);
    g.gain.setValueAtTime(0.0001, startTime);
    g.gain.linearRampToValueAtTime(peak, startTime + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

    osc.connect(g);
    g.connect(master);

    cleanupOnEnded(osc, [g]);
    osc.start(startTime);
    osc.stop(startTime + dur + 0.02);
  }

  function playBell(freq, startTime, dur, gainVal, brightness) {
    var bright = brightness || 1.0;
    var partials = [
      { ratio: 1, weight: 1.0, decayScale: 1.0 },
      { ratio: 2, weight: 0.18 * bright, decayScale: 0.52 },
      { ratio: 4, weight: 0.065 * bright, decayScale: 0.28 }
    ];

    for (var i = 0; i < partials.length; i++) {
      var p = partials[i];
      var f = freq * p.ratio;
      if (f > 14000) continue;
      var pDur = Math.max(0.08, dur * p.decayScale);
      var peak = Math.max(0.0002, gainVal * p.weight);

      var osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, startTime);

      var g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, startTime);
      g.gain.linearRampToValueAtTime(peak, startTime + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, startTime + pDur);

      osc.connect(g);
      g.connect(master);

      cleanupOnEnded(osc, [g]);
      osc.start(startTime);
      osc.stop(startTime + pDur + 0.025);
    }
  }

  function playBrassNote(freq, startTime, dur, vol, peakCutoff, slideToFreq) {
    var detunes = [-7, 7];
    var lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    var startCut = Math.max(260, Math.min(freq * 1.5, peakCutoff * 0.45));
    var peakCut = Math.max(startCut + 120, peakCutoff);
    var endCut = Math.max(240, peakCut * 0.48);

    lp.frequency.setValueAtTime(startCut, startTime);
    lp.frequency.exponentialRampToValueAtTime(peakCut, startTime + Math.min(0.05, dur * 0.25));
    lp.frequency.exponentialRampToValueAtTime(endCut, startTime + dur);
    lp.Q.setValueAtTime(1.6, startTime);

    var g = ctx.createGain();
    var atk = Math.min(0.022, dur * 0.2);
    var rel = Math.min(0.14, dur * 0.32);
    var holdEnd = Math.max(startTime + atk + 0.005, startTime + dur - rel);
    var peak = Math.max(0.0002, vol);

    g.gain.setValueAtTime(0.0001, startTime);
    g.gain.linearRampToValueAtTime(peak, startTime + atk);
    g.gain.setValueAtTime(peak * 0.92, holdEnd);
    g.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

    lp.connect(g);
    g.connect(master);

    var stopAt = startTime + dur + 0.03;
    for (var i = 0; i < detunes.length; i++) {
      var osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, startTime);
      if (slideToFreq && slideToFreq !== freq) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideToFreq), startTime + dur);
      }
      if (osc.detune && typeof osc.detune.setValueAtTime === 'function') {
        osc.detune.setValueAtTime(detunes[i], startTime);
      }
      osc.connect(lp);
      // Last oscillator cleans up the shared filter and gain node.
      cleanupOnEnded(osc, i === detunes.length - 1 ? [lp, g] : null);
      osc.start(startTime);
      osc.stop(stopAt);
    }
  }

  function playBrassChord(midis, startTime, dur, totalVol, peakCutoff) {
    var perVoice = totalVol / Math.sqrt(Math.max(1, midis.length));
    for (var i = 0; i < midis.length; i++) {
      playBrassNote(midiToHz(midis[i]), startTime, dur, perVoice, peakCutoff);
    }
  }

  var MMSound = {
    unlock: function () {
      try {
        unlocked = true;
        suspended = false;
        if (!enabled) return;

        var c = initContext();
        if (!c) return;

        if (c.state !== 'running') {
          safeResume(c);
          playSilentKick(c);
          kicked = true;
        } else if (!kicked) {
          playSilentKick(c);
          kicked = true;
        }
        if (master) {
          master.gain.setTargetAtTime(MASTER_GAIN, c.currentTime, 0.015);
        }
        /* rumble starts lazily in roll() once a marble actually moves (keeps the audio thread idle on menus) */
      } catch (e) {}
    },

    setEnabled: function (bool) {
      try {
        var next = !!bool;
        enabled = next;
        writeEnabled(next);

        if (!next) {
          if (ctx && master) {
            var now = ctx.currentTime;
            if (typeof master.gain.cancelScheduledValues === 'function') {
              master.gain.cancelScheduledValues(now);
            }
            master.gain.setTargetAtTime(0, now, 0.015);
            stopRumble();
          }
          return;
        }

        if (unlocked && !suspended) {
          var c = initContext();
          if (!c) return;
          if (c.state !== 'running') {
            safeResume(c);
          }
          if (master) {
            var t = c.currentTime;
            if (typeof master.gain.cancelScheduledValues === 'function') {
              master.gain.cancelScheduledValues(t);
            }
            master.gain.setTargetAtTime(MASTER_GAIN, t, 0.02);
          }
          /* rumble starts lazily in roll() once a marble actually moves (keeps the audio thread idle on menus) */
        }
      } catch (e) {}
    },

    isEnabled: function () {
      try {
        return !!enabled;
      } catch (e) {
        return false;
      }
    },

    roll: function (speed01, grit) {
      try {
        if (!isReady()) return;
        var s = clamp01(speed01);
        var g = grit === undefined ? 0 : clamp01(grit);

        if (!rumble) {
          if (s <= 0.004) return;
          ensureRumble();
          if (!rumble) return;
        }

        var now = ctx.currentTime;
        if (s <= 0.004) {
          rumble.lowGain.gain.setTargetAtTime(0, now, ROLL_TC);
          rumble.highGain.gain.setTargetAtTime(0, now, ROLL_TC);
          rumble.gritGain.gain.setTargetAtTime(0, now, ROLL_TC);
          rumble.lfoDepth.gain.setTargetAtTime(0, now, ROLL_TC);
          return;
        }

        var lowFreq = 90 + 330 * s;
        var lowAmp = Math.pow(s, 0.8) * 0.22;

        var highFreq = 1600 + 1600 * s;
        var highAmp = s * s * 0.075;

        var gritFreq = 3200 + 1600 * s;
        var gritAmp = g * Math.pow(s, 0.6) * 0.055;

        var lfoRate = 2 + 20 * s;
        var lfoMod = 0.14 * Math.min(1, s * 2.5);

        rumble.lowFilter.frequency.setTargetAtTime(lowFreq, now, ROLL_TC);
        rumble.lowGain.gain.setTargetAtTime(lowAmp, now, ROLL_TC);

        rumble.highFilter.frequency.setTargetAtTime(highFreq, now, ROLL_TC);
        rumble.highGain.gain.setTargetAtTime(highAmp, now, ROLL_TC);

        rumble.gritFilter.frequency.setTargetAtTime(gritFreq, now, ROLL_TC);
        rumble.gritGain.gain.setTargetAtTime(gritAmp, now, ROLL_TC);

        rumble.lfo.frequency.setTargetAtTime(lfoRate, now, ROLL_TC);
        rumble.lfoDepth.gain.setTargetAtTime(lfoMod, now, ROLL_TC);
      } catch (e) {}
    },

    hit: function (strength01, kind) {
      try {
        if (!isReady()) return;
        var s = clamp01(strength01);
        if (s < HIT_MIN_STRENGTH) return;

        var tMs = nowMs();
        if (tMs - lastHitMs < HIT_MIN_INTERVAL_MS) return;
        lastHitMs = tMs;

        var t = ctx.currentTime + 0.002;
        var amp = Math.pow(s, 0.7);
        var pv = pitchVar();
        var bright = 0.82 + 0.32 * s;
        var k = kind === 'rail' || kind === 'marble' ? kind : 'wall';

        if (k === 'rail') {
          playNoiseBurst(t, 0.036, 'bandpass', 2600 * pv * bright, 4.0, amp * 0.27);
          playSinePing(t, 0.032, 3400 * pv, 3300 * pv, amp * 0.085, 0.001);
        } else if (k === 'marble') {
          playSinePing(t, 0.052, 3100 * pv, 3060 * pv, amp * 0.145, 0.001);
          playSinePing(t, 0.044, 4700 * pv, 4640 * pv, amp * 0.095, 0.001);
          playNoiseBurst(t, 0.018, 'bandpass', 4200 * pv * bright, 2.2, amp * 0.21);
        } else {
          // 'wall': outer tray plastic dull thump + low noise burst
          playNoiseBurst(t, 0.062, 'bandpass', 900 * pv * bright, 1.5, amp * 0.30);
          playSinePing(t, 0.064, 142 * pv, 96 * pv, amp * 0.24, 0.002);
        }
      } catch (e) {}
    },

    spawn: function () {
      try {
        if (!isReady()) return;
        var t = ctx.currentTime + 0.005;
        var dur = 0.35;

        var src = ctx.createBufferSource();
        src.buffer = rollBuffer;
        src.loop = true;

        var lowBp = ctx.createBiquadFilter();
        lowBp.type = 'bandpass';
        lowBp.frequency.setValueAtTime(140, t);
        lowBp.frequency.exponentialRampToValueAtTime(370, t + 0.20);
        lowBp.frequency.exponentialRampToValueAtTime(210, t + dur);
        lowBp.Q.setValueAtTime(1.05, t);

        var lowG = ctx.createGain();
        lowG.gain.setValueAtTime(0.0001, t);
        lowG.gain.linearRampToValueAtTime(0.24, t + 0.15);
        lowG.gain.exponentialRampToValueAtTime(0.0001, t + dur);

        var hiBp = ctx.createBiquadFilter();
        hiBp.type = 'bandpass';
        hiBp.frequency.setValueAtTime(1800, t);
        hiBp.frequency.exponentialRampToValueAtTime(2600, t + 0.22);
        hiBp.Q.setValueAtTime(1.5, t);

        var hiG = ctx.createGain();
        hiG.gain.setValueAtTime(0.0001, t);
        hiG.gain.linearRampToValueAtTime(0.045, t + 0.17);
        hiG.gain.exponentialRampToValueAtTime(0.0001, t + dur);

        src.connect(lowBp);
        lowBp.connect(lowG);
        lowG.connect(master);

        src.connect(hiBp);
        hiBp.connect(hiG);
        hiG.connect(master);

        cleanupOnEnded(src, [lowBp, lowG, hiBp, hiG]);
        src.start(t, Math.random() * 1.2);
        src.stop(t + dur + 0.02);

        // Soft settle tick as the marble exits the chute onto the board.
        playNoiseBurst(t + 0.30, 0.028, 'bandpass', 1250 * pitchVar(), 2.0, 0.11);
      } catch (e) {}
    },

    drop: function () {
      try {
        if (!isReady()) return;
        var t = ctx.currentTime + 0.003;
        var pv = pitchVar();

        // Part 1: hard bright acrylic click transient
        playNoiseBurst(t, 0.022, 'bandpass', 3200 * pv, 2.5, 0.29);
        playSinePing(t, 0.024, 2950 * pv, 2750 * pv, 0.085, 0.001);

        // Part 2: low damped cup body thunk (~90 Hz -> 60 Hz)
        playSinePing(t + 0.007, 0.13, 92 * pv, 58 * pv, 0.36, 0.003);
        playSinePing(t + 0.007, 0.065, 184 * pv, 118 * pv, 0.09, 0.002);

        // Quick decaying settle rattle ticks (~70, 130, 175 ms)
        var settles = [
          { delay: 0.070, gain: 0.16, freq: 2700, body: 150 },
          { delay: 0.130, gain: 0.095, freq: 2900, body: 140 },
          { delay: 0.175, gain: 0.05, freq: 3100, body: 132 }
        ];
        for (var i = 0; i < settles.length; i++) {
          var s = settles[i];
          var jitter = (Math.random() - 0.5) * 0.006;
          var st = t + s.delay + jitter;
          var spv = pitchVar();
          playNoiseBurst(st, 0.020, 'bandpass', s.freq * spv, 3.6, s.gain);
          playSinePing(st, 0.028, s.body * spv, s.body * 0.72 * spv, s.gain * 0.42, 0.001);
        }
      } catch (e) {}
    },

    score: function (points, maxPts) {
      try {
        if (!isReady()) return;
        var fin = maxPts > 0 ? maxPts : 25;
        var pts = Math.round(clamp(points, 1, fin));
        var ratio = pts / fin;
        var t = ctx.currentTime + 0.05;
        var notes;
        var step;
        var dur;
        var bright;
        var vol = 0.165;

        if (pts >= fin) {
          notes = [72, 76, 79, 84];
          step = 0.068;
          dur = 1.15;
          bright = 1.5;
          vol = 0.175;
        } else if (ratio >= 0.76) {
          notes = [72, 76, 79, 84];
          step = 0.075;
          dur = 0.95;
          bright = 1.2;
        } else if (ratio >= 0.52) {
          notes = [72, 76, 79];
          step = 0.082;
          dur = 0.85;
          bright = 1.1;
        } else if (ratio >= 0.28) {
          notes = [72, 79];
          step = 0.092;
          dur = 0.75;
          bright = 1.0;
        } else {
          notes = [72, 76];
          step = 0.096;
          dur = 0.65;
          bright = 0.9;
        }

        for (var i = 0; i < notes.length; i++) {
          playBell(midiToHz(notes[i]), t + i * step, dur, vol, bright);
        }

        // Extra high-octave sparkle for the top 25-point cup.
        if (pts >= 25) {
          var sparkles = [88, 91, 96];
          for (var j = 0; j < sparkles.length; j++) {
            playBell(midiToHz(sparkles[j]), t + 0.26 + j * 0.065, 1.1, 0.085, 1.6);
          }
        }
      } catch (e) {}
    },

    offPath: function () {
      try {
        if (!isReady()) return;
        var t = ctx.currentTime + 0.02;
        var steps = [
          { start: 0.00, dur: 0.15, f0: 329.63, f1: 311.13, vol: 0.18 },
          { start: 0.145, dur: 0.26, f0: 261.63, f1: 246.94, vol: 0.17 }
        ];

        for (var i = 0; i < steps.length; i++) {
          var st = steps[i];
          var ts = t + st.start;
          var osc = ctx.createOscillator();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(st.f0, ts);
          osc.frequency.exponentialRampToValueAtTime(st.f1, ts + st.dur);

          var lp = ctx.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.setValueAtTime(860, ts);
          lp.Q.setValueAtTime(0.7, ts);

          var g = ctx.createGain();
          g.gain.setValueAtTime(0.0001, ts);
          g.gain.linearRampToValueAtTime(st.vol, ts + 0.016);
          g.gain.exponentialRampToValueAtTime(0.0001, ts + st.dur);

          osc.connect(lp);
          lp.connect(g);
          g.connect(master);

          cleanupOnEnded(osc, [lp, g]);
          osc.start(ts);
          osc.stop(ts + st.dur + 0.02);
        }
      } catch (e) {}
    },

    fanfare: function (tier) {
      try {
        if (!isReady()) return;
        var tr = Math.round(clamp(tier, 0, 5));
        var t = ctx.currentTime + 0.02;

        if (tr === 0) {
          // Comic deflating "wah-wah" descending pair (~1.25 s)
          playBrassNote(midiToHz(58), t, 0.42, 0.22, 1350, midiToHz(57));
          playBrassNote(midiToHz(57), t + 0.46, 0.78, 0.22, 1100, midiToHz(52));
          playBrassNote(midiToHz(45), t + 0.46, 0.78, 0.11, 520, midiToHz(40));
          return;
        }

        if (tr === 1) {
          // Short cheerful 70s stab (~1.25 s)
          playBrassNote(midiToHz(67), t, 0.17, 0.20, 2100);
          playBrassChord([60, 64, 67, 72], t + 0.20, 1.02, 0.26, 2300);
          return;
        }

        if (tr === 2) {
          // Upbeat 3-step game-show sting (~1.45 s)
          playBrassNote(midiToHz(60), t + 0.00, 0.13, 0.19, 2100);
          playBrassNote(midiToHz(64), t + 0.14, 0.13, 0.20, 2250);
          playBrassNote(midiToHz(67), t + 0.28, 0.14, 0.21, 2400);
          playBrassChord([60, 64, 67, 72], t + 0.45, 1.00, 0.28, 2550);
          return;
        }

        if (tr === 3) {
          // Classic 70s TV prize fanfare (~1.75 s)
          playBrassNote(midiToHz(67), t + 0.00, 0.12, 0.19, 2300);
          playBrassNote(midiToHz(67), t + 0.13, 0.12, 0.20, 2400);
          playBrassNote(midiToHz(69), t + 0.26, 0.13, 0.21, 2500);
          playBrassNote(midiToHz(71), t + 0.40, 0.14, 0.22, 2650);
          playBrassChord([55, 60, 64, 67, 72], t + 0.56, 1.18, 0.30, 2800);
          playBell(midiToHz(84), t + 0.58, 1.05, 0.10, 1.3);
          playBell(midiToHz(91), t + 0.68, 1.00, 0.075, 1.3);
          return;
        }

        if (tr === 4) {
          // Big triumphant game-show fanfare (~2.05 s)
          playBrassNote(midiToHz(60), t + 0.00, 0.11, 0.19, 2300);
          playBrassNote(midiToHz(64), t + 0.12, 0.11, 0.20, 2450);
          playBrassNote(midiToHz(67), t + 0.24, 0.12, 0.21, 2600);
          playBrassNote(midiToHz(69), t + 0.38, 0.14, 0.22, 2750);
          playBrassChord([55, 59, 62, 67], t + 0.55, 0.24, 0.27, 2700);
          playBrassChord([48, 60, 64, 67, 72, 76], t + 0.84, 1.20, 0.32, 3050);
          playBell(midiToHz(79), t + 0.86, 1.00, 0.085, 1.35);
          playBell(midiToHz(84), t + 0.94, 1.05, 0.09, 1.4);
          playBell(midiToHz(88), t + 1.02, 1.05, 0.075, 1.4);
          return;
        }

        // Tier 5: grand 'impossible' top award (~2.38 s)
        playBrassNote(midiToHz(60), t + 0.00, 0.10, 0.19, 2400);
        playBrassNote(midiToHz(64), t + 0.11, 0.10, 0.20, 2550);
        playBrassNote(midiToHz(67), t + 0.22, 0.10, 0.21, 2700);
        playBrassNote(midiToHz(72), t + 0.33, 0.13, 0.22, 2900);
        playBrassNote(midiToHz(71), t + 0.48, 0.11, 0.21, 2800);
        playBrassNote(midiToHz(72), t + 0.60, 0.12, 0.23, 3000);
        playBrassChord([53, 60, 65, 69], t + 0.75, 0.20, 0.28, 2850);
        playBrassChord([55, 62, 67, 71], t + 0.98, 0.20, 0.29, 3000);
        playBrassChord([48, 55, 60, 64, 67, 72, 74, 76], t + 1.22, 1.15, 0.34, 3300);

        var finaleBells = [79, 84, 88, 91, 96];
        for (var k = 0; k < finaleBells.length; k++) {
          playBell(midiToHz(finaleBells[k]), t + 1.24 + k * 0.075, 1.10, 0.08, 1.5);
        }
      } catch (e) {}
    },

    click: function () {
      try {
        if (!isReady()) return;
        var t = ctx.currentTime + 0.001;
        playNoiseBurst(t, 0.013, 'bandpass', 1800, 3.0, 0.09);
        playSinePing(t, 0.011, 1800, 1550, 0.04, 0.001);
      } catch (e) {}
    },

    tick: function () {
      try {
        if (!isReady()) return;
        var tMs = nowMs();
        if (tMs - lastTickMs < TICK_MIN_INTERVAL_MS) return;
        lastTickMs = tMs;

        var t = ctx.currentTime + 0.001;
        var pv = 0.97 + Math.random() * 0.06;
        playNoiseBurst(t, 0.008, 'bandpass', 2400 * pv, 4.5, 0.055);
        playSinePing(t, 0.007, 2200 * pv, 1950 * pv, 0.028, 0.001);
      } catch (e) {}
    },

    haptic: function (pattern) {
      try {
        var nav = getNavigator();
        if (nav && typeof nav.vibrate === 'function') {
          nav.vibrate(pattern === undefined ? 10 : pattern);
        }
      } catch (e) {}
    },

    suspend: function () {
      try {
        suspended = true;
        if (!ctx) return;
        fadeRumble(0.015);
        safeSuspend(ctx);
      } catch (e) {}
    },

    resume: function () {
      try {
        suspended = false;
        if (!enabled || !unlocked) return;
        var c = initContext();
        if (!c) return;
        if (c.state !== 'running') {
          safeResume(c);
        }
        if (master) {
          master.gain.setTargetAtTime(MASTER_GAIN, c.currentTime, 0.02);
        }
        /* rumble starts lazily in roll() once a marble actually moves (keeps the audio thread idle on menus) */
      } catch (e) {}
    }
  };

  if (root) {
    root.MMSound = MMSound;
  }
})(typeof window !== 'undefined' ? window : this);
