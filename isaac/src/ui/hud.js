// MEDHAJ — High-performance multiplayer HUD: cached DOM refs & dirty-checking (zero per-frame
// querySelector/innerHTML), Marshal variant naming, tee-off illustrated role cards, Viking
// Berserker pips/prompt/minimap/stun overlay, mobile landscape & single-alert priority,
// 8-direction coarsened thwack arcs, eased score popups, end-of-round beat banner.

import CONFIG from '../config.js';
import COURSE from '../assets/courseData.js';
import { aliveReals, angleDiff, yawTo, isHoleActive, requiredHolesMask } from '../sim/world.js';
import {
  normalizeMarshalVariant,
  marshalTitle,
  getMarshalPortraits,
} from './portraits.js';

const ARROWS = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'];
const HOLE_HAZARDS = { 1: 'Bunkers', 2: 'Pond', 3: 'Creek' };
const HOLE_DIRS = { 1: 'NW', 2: 'NE', 3: 'S' };
const ROTATE_DISMISS_KEY = 'medhaj_rotate_hint_dismissed';

function fmtClock(sec) {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export class HudUI {
  constructor(root, { input, audio, onPause, onToggleMute, onRematch, onQuit, onSpectateNext } = {}) {
    this.root = root;
    this.input = input;
    this.audio = audio;
    this.onPause = onPause;
    this.onToggleMute = onToggleMute;
    this.onRematch = onRematch;
    this.onQuit = onQuit;
    this.onSpectateNext = onSpectateNext;

    this.role = 'medhaj'; // 'medhaj' | 'marshal' | 'spectate'
    this.marshalVariant = normalizeMarshalVariant(null);

    // Transient HUD state
    this.captions = [];      // { text, kind, x, z, expiresAt }
    this.dirArcs = [];       // { kind, x, z, startedAt, duration }
    this.toast = null;       // { text, expiresAt }
    this.bonkPopup = null;   // { text, sub, expiresAt }
    this.scorePopup = null;  // { text, sub, golden, expiresAt, id }
    this._scorePopupSeq = 0;
    this._endBeat = null;    // { winner, reason, variant }
    this._lastBonkKey = '';
    this._lastBonkAt = 0;
    this.goldenBannerUntil = 0;
    this.goldenHole = null;
    this.hitMarkerUntil = 0;
    this._rotateDismissed = false;
    try {
      this._rotateDismissed = sessionStorage.getItem(ROTATE_DISMISS_KEY) === '1';
    } catch (_) {}

    // Bound world event listener for automatic "NAME GOT BONKED!" popups
    this._boundWorld = null;
    this._unsubTag = null;

    // Minimap offscreen static course cache & throttled redraw timestamp
    this._minimapStatic = null;
    this._minimapW = 176;
    this._minimapH = 128;
    this._lastMinimapDraw = 0;
    this._minimapActiveKey = '';

    // Cached element refs and dirty-check map (D14)
    this.els = {};
    this._prev = Object.create(null);
  }

  _setText(key, el, val) {
    if (!el || this._prev[key] === val) return;
    this._prev[key] = val;
    el.textContent = val;
  }

  _setHidden(key, el, hide) {
    const b = Boolean(hide);
    if (!el || this._prev[key] === b) return;
    this._prev[key] = b;
    el.classList.toggle('hidden', b);
  }

  _setClass(key, el, cls, on) {
    const b = Boolean(on);
    if (!el || this._prev[key] === b) return;
    this._prev[key] = b;
    el.classList.toggle(cls, b);
  }

  _setStyle(key, el, prop, val) {
    if (!el || this._prev[key] === val) return;
    this._prev[key] = val;
    el.style[prop] = val;
  }

  mount({
    role = 'medhaj',
    isTouch = false,
    spectating = false,
    canSeeSpectateMarkers = false,
    marshalVariant = null,
  } = {}) {
    this._unbindWorld();
    this.role = role;
    this.marshalVariant = normalizeMarshalVariant(marshalVariant);
    this.captions = [];
    this.dirArcs = [];
    this.toast = null;
    this.bonkPopup = null;
    this.scorePopup = null;
    this._endBeat = null;
    this._netBannerText = '';
    this._lastBonkKey = '';
    this._lastBonkAt = 0;
    this.goldenBannerUntil = 0;
    this.goldenHole = null;
    this.hitMarkerUntil = 0;
    this._lastMinimapDraw = 0;
    this._minimapActiveKey = '';
    this._prev = Object.create(null);

    const showRematch = typeof this.onRematch === 'function';
    const portraits = getMarshalPortraits();
    const portraitUrl = portraits?.[this.marshalVariant] || '';
    const mTitle = marshalTitle(this.marshalVariant);

    this.root.classList.remove('hidden', 'role-medhaj', 'role-marshal', 'role-spectate');
    this.root.classList.add(`role-${role}`);
    this.root.innerHTML = `
      <div class="berserk-vignette" id="hud-berserk-vig"></div>
      <div class="splat-vignette" id="hud-splat-vig" aria-hidden="true">
        <svg class="splat-vig-svg" viewBox="0 0 1000 562" preserveAspectRatio="none">
          <g fill="#FF2D55" stroke="#C5123A" stroke-width="5" stroke-linejoin="round">
            <path d="M-18,-18 L176,-12 C156,18 182,42 154,60 C128,76 112,52 94,74 C76,96 98,128 66,134 C38,140 34,104 12,118 L-18,144 Z"/>
            <circle cx="196" cy="44" r="14"/>
            <circle cx="132" cy="108" r="11"/>
            <circle cx="72" cy="166" r="8"/>
            <path d="M1018,-18 L816,-14 C838,20 812,48 844,64 C872,78 892,50 912,76 C932,102 908,134 944,142 C972,148 978,112 1018,136 Z"/>
            <circle cx="792" cy="38" r="13"/>
            <circle cx="868" cy="112" r="10"/>
            <circle cx="944" cy="176" r="8"/>
            <path d="M-18,580 L-18,412 C18,434 42,408 62,438 C82,468 58,488 88,504 C118,520 144,492 166,522 C182,544 162,566 196,580 Z"/>
            <circle cx="94" cy="430" r="13"/>
            <circle cx="194" cy="512" r="10"/>
            <circle cx="44" cy="378" r="8"/>
            <path d="M1018,580 L1018,404 C980,428 954,404 932,436 C912,464 938,486 906,506 C876,524 848,494 824,528 C808,550 826,568 792,580 Z"/>
            <circle cx="904" cy="422" r="14"/>
            <circle cx="798" cy="514" r="11"/>
            <circle cx="956" cy="368" r="8"/>
            <path d="M430,-16 C452,18 474,40 494,20 C514,0 532,36 558,14 C574,0 584,-10 594,-16 Z"/>
            <circle cx="516" cy="48" r="8"/>
          </g>
          <g fill="#FF6B8E" opacity="0.72">
            <ellipse cx="64" cy="46" rx="28" ry="14" transform="rotate(-24 64 46)"/>
            <ellipse cx="932" cy="48" rx="28" ry="14" transform="rotate(24 932 48)"/>
            <ellipse cx="68" cy="518" rx="30" ry="14" transform="rotate(20 68 518)"/>
            <ellipse cx="930" cy="516" rx="30" ry="14" transform="rotate(-20 930 516)"/>
          </g>
          <g fill="#FFFFFF" opacity="0.86">
            <ellipse cx="52" cy="36" rx="14" ry="6" transform="rotate(-28 52 36)"/>
            <circle cx="84" cy="24" r="4.5"/>
            <ellipse cx="942" cy="38" rx="14" ry="6" transform="rotate(26 942 38)"/>
            <circle cx="912" cy="24" r="4.5"/>
            <ellipse cx="56" cy="508" rx="15" ry="6" transform="rotate(22 56 508)"/>
            <circle cx="92" cy="524" r="4.5"/>
            <ellipse cx="940" cy="506" rx="15" ry="6" transform="rotate(-22 940 506)"/>
            <circle cx="904" cy="524" r="4.5"/>
          </g>
        </svg>
      </div>
      <div class="stun-overlay hidden" id="hud-stun-ov">
        <div class="stun-card">
          <div class="stun-stars">★ ★ ★</div>
          <div class="stun-title" id="hud-stun-title">TACKLED! STUNNED</div>
          <div class="stun-sub" id="hud-stun-sub">Rooted · No shooting · Slow look</div>
        </div>
      </div>

      <svg class="dir-arcs-svg" id="hud-arcs" viewBox="0 0 100 100" preserveAspectRatio="none"></svg>

      <div class="zoom-overlay hidden" id="hud-zoom-ov"><div class="zoom-badge">3× BINOCULARS</div></div>
      <div class="crosshair hidden" id="hud-crosshair"><div class="crosshair-dot"></div></div>

      <div class="reveal-marker hidden" id="hud-reveal">
        <div class="reveal-tag" id="hud-reveal-tag">${mTitle}</div>
        <div class="reveal-diamond"></div>
      </div>

      <div class="end-beat-overlay hidden" id="hud-end-beat">
        <div class="end-beat-card" id="hud-end-beat-card">
          <div class="end-beat-kicker">ROUND COMPLETE</div>
          <div class="end-beat-title" id="hud-end-beat-title">MEDHAJS WIN!</div>
          <div class="end-beat-reason" id="hud-end-beat-reason"></div>
        </div>
      </div>

      <div class="hud-top">
        <div class="hud-top-left">
          <div class="hud-pill">
            <div class="hud-clock" id="hud-clock">4:00</div>
          </div>
          <div class="hud-pill">
            <div class="hud-score" id="hud-score"><span id="hud-score-num">0</span> <small id="hud-score-par">/ 8 PAR</small></div>
          </div>
          <div class="hud-golden-tag hidden" id="hud-golden-pill">★ GOLDEN H1 ×2</div>
        </div>

        <div class="hud-top-right">
          <div class="hud-pill hud-role-pill" id="hud-role-stat">
            <div class="hud-shots hidden" id="hud-shots-pips"></div>
            <span class="hud-stat-text" id="hud-stat-text"></span>
          </div>
          <button class="hud-icon-btn" id="hud-mute" title="Toggle Sound">🔊</button>
          <button class="hud-icon-btn" id="hud-pause" title="Menu (Esc)">⏸</button>
        </div>
      </div>

      <div class="rotate-hint hidden" id="hud-rotate-hint">
        <span>↻ Rotate to landscape for best view</span>
        <button type="button" class="rotate-dismiss" id="hud-rotate-close" aria-label="Dismiss">✕</button>
      </div>

      <div class="hud-banner-stack" id="hud-banner-stack">
        <div class="banner-net hidden" id="hud-net-banner">Waiting for host…</div>
        <div class="banner-freeze hidden" id="hud-freeze-banner">FREEZE!</div>
        <div class="banner-berserk hidden" id="hud-berserk-banner">VIKING BERSERKER!</div>
        <div class="bonk-popup hidden" id="hud-bonk-popup">
          <div class="bonk-popup-title" id="hud-bonk-title"></div>
          <div class="bonk-popup-sub hidden" id="hud-bonk-sub"></div>
        </div>
        <div class="score-popup hidden" id="hud-score-popup">
          <div class="score-popup-main" id="hud-score-popup-main"></div>
          <div class="score-popup-sub" id="hud-score-popup-sub"></div>
        </div>
        <div class="banner-golden hidden" id="hud-golden-banner"></div>
        <div class="banner-itch hidden" id="hud-itch-banner">GOLF ITCH! HIT A BALL SOON!</div>
        <div class="banner-teeoff hidden" id="hud-teeoff-banner"></div>
        <div class="banner-toast hidden" id="hud-toast"></div>
      </div>

      <div class="role-card-teeoff hidden" id="hud-role-card">
        <div class="rc-icon" aria-hidden="true">
          <svg viewBox="0 0 64 64" width="44" height="44">
            <circle cx="32" cy="34" r="24" fill="#4F2683" stroke="#FFC62F" stroke-width="3"/>
            <path d="M13 24 C8 14 14 7 21 12 C18 16 17 20 19 24 Z" fill="#FBF6EA"/>
            <path d="M51 24 C56 14 50 7 43 12 C46 16 47 20 45 24 Z" fill="#FBF6EA"/>
            <line x1="35" y1="15" x2="35" y2="48" stroke="#FBF6EA" stroke-width="3" stroke-linecap="round"/>
            <polygon points="35,16 50,22 35,28" fill="#FFE31A"/>
            <circle cx="25" cy="45" r="5" fill="#FFFFFF" stroke="#17184A" stroke-width="1.5"/>
          </svg>
        </div>
        <div class="rc-body">
          <div class="rc-kicker">TEE-OFF · <span id="rc-medhaj-count">8</span>s TO BLEND IN</div>
          <div class="rc-title">YOU ARE A REAL MEDHAJ</div>
          <div class="rc-action" id="rc-medhaj-action">Find a ball → hold E → release toward a flag. Blend in!</div>
          <div class="rc-hint" id="rc-medhaj-hint">WASD move · Shift pony · F fart · Q FORE! · Score every hole → B BERSERK</div>
        </div>
      </div>

      <div class="scorecard-overlay hidden" id="hud-scorecard">
        <div class="scorecard-card">
          <div class="sc-hero-row">
            ${portraitUrl ? `<img class="sc-portrait" id="sc-portrait" src="${portraitUrl}" alt="${mTitle}">` : ''}
            <div class="sc-hero-text">
              <div class="sc-club">19TH HOLE COUNTRY CLUB · MARSHAL BRIEF</div>
              <h2 id="sc-title">${mTitle}</h2>
              <div class="sc-action" id="sc-action">Watch for golfers. You have 4 shots.</div>
            </div>
          </div>
          <table class="sc-table">
            <thead><tr id="sc-head-row"><th>HOLE</th><th>1 (NW)</th><th>2 (NE)</th><th>3 (S)</th><th>TARGET</th></tr></thead>
            <tbody>
              <tr id="sc-par-row"><td>PAR</td><td>3</td><td>3</td><td>3</td><td id="sc-par">12 PTS</td></tr>
              <tr id="sc-haz-row"><td>HAZARD</td><td>Bunkers</td><td>Pond</td><td>Creek</td><td id="sc-reals">3 Medhajs</td></tr>
            </tbody>
          </table>
          <div class="sc-countdown" id="sc-count">8</div>
          <div class="sc-note" id="sc-hint">PC: LMB Fire · RMB 3× Zoom · Space Air Horn · 1 Spotter Flag · E Cart</div>
        </div>
      </div>

      <div class="minimap-wrap hidden" id="hud-minimap-wrap">
        <canvas id="hud-minimap" width="${this._minimapW}" height="${this._minimapH}"></canvas>
        <div class="minimap-label">COURSE MAP · FLAGS</div>
      </div>

      <div class="hud-center-lower">
        <div class="prompt-pill hidden" id="hud-prompt">HOLD [E] TO SWING</div>
        <div class="swing-box hidden" id="hud-swing-box">
          <div class="swing-head">
            <span id="hud-swing-dist">SWING · 8m</span>
            <span class="swing-target" id="hud-swing-target"></span>
          </div>
          <div class="swing-track">
            <div class="swing-green-zone hidden" id="hud-swing-green"></div>
            <div class="swing-fill" id="hud-swing-fill"></div>
            <div class="swing-green-tick hidden" id="hud-swing-tick"></div>
            <div class="swing-cup-pip hidden" id="hud-swing-cup"></div>
          </div>
        </div>
      </div>

      <div class="captions-box" id="hud-captions"></div>

      <div class="hud-bottom" id="hud-bottom">
        <div class="meters-row" id="hud-meters"></div>
        <div class="abilities-row" id="hud-abilities"></div>
      </div>

      <div class="lock-hint" id="hud-lock-hint">Click screen to lock mouse · Esc for menu</div>

      <div class="spectate-bar hidden" id="hud-spectate-bar">
        <div class="spectate-info">
          <div class="spectate-title-row">
            <span class="spectate-tag">SPECTATOR</span>
            <span class="spectate-target" id="hud-spectate-label">SPECTATING</span>
          </div>
          <div class="spectate-hint" id="hud-spectate-hint">${
            canSeeSpectateMarkers
              ? 'Click NEXT or press [Tab] / [Space] to cycle · Real Medhajs marked'
              : 'Joined mid-round · Click NEXT or press [Space] to switch view'
          }</div>
        </div>
        <div class="spectate-btns">
          <button class="btn-primary" id="hud-spec-next">NEXT</button>
          ${showRematch ? '<button class="btn-purple" id="hud-spec-rematch">REMATCH</button>' : ''}
          <button class="btn-secondary" id="hud-spec-menu">LEAVE</button>
        </div>
      </div>

      <div class="touch-layer ${isTouch ? '' : 'hidden'}" id="hud-touch"></div>
    `;

    const q = (id) => this.root.querySelector(id);
    this.els = {
      berserkVig: q('#hud-berserk-vig'),
      splatVig: q('#hud-splat-vig'),
      stunOv: q('#hud-stun-ov'),
      stunTitle: q('#hud-stun-title'),
      stunSub: q('#hud-stun-sub'),
      arcs: q('#hud-arcs'),
      zoomOv: q('#hud-zoom-ov'),
      crosshair: q('#hud-crosshair'),
      reveal: q('#hud-reveal'),
      revealTag: q('#hud-reveal-tag'),
      endBeat: q('#hud-end-beat'),
      endBeatCard: q('#hud-end-beat-card'),
      endBeatTitle: q('#hud-end-beat-title'),
      endBeatReason: q('#hud-end-beat-reason'),
      clock: q('#hud-clock'),
      score: q('#hud-score'),
      scoreNum: q('#hud-score-num'),
      scorePar: q('#hud-score-par'),
      goldenPill: q('#hud-golden-pill'),
      roleStat: q('#hud-role-stat'),
      shotsPips: q('#hud-shots-pips'),
      statText: q('#hud-stat-text'),
      muteBtn: q('#hud-mute'),
      pauseBtn: q('#hud-pause'),
      rotateHint: q('#hud-rotate-hint'),
      rotateClose: q('#hud-rotate-close'),
      netBanner: q('#hud-net-banner'),
      freezeBanner: q('#hud-freeze-banner'),
      berserkBanner: q('#hud-berserk-banner'),
      bonkPopup: q('#hud-bonk-popup'),
      bonkTitle: q('#hud-bonk-title'),
      bonkSub: q('#hud-bonk-sub'),
      scorePopup: q('#hud-score-popup'),
      scorePopupMain: q('#hud-score-popup-main'),
      scorePopupSub: q('#hud-score-popup-sub'),
      goldenBanner: q('#hud-golden-banner'),
      itchBanner: q('#hud-itch-banner'),
      teeoffBanner: q('#hud-teeoff-banner'),
      toast: q('#hud-toast'),
      roleCard: q('#hud-role-card'),
      rcMedhajCount: q('#rc-medhaj-count'),
      rcMedhajAction: q('#rc-medhaj-action'),
      rcMedhajHint: q('#rc-medhaj-hint'),
      scorecard: q('#hud-scorecard'),
      scTitle: q('#sc-title'),
      scAction: q('#sc-action'),
      scHeadRow: q('#sc-head-row'),
      scParRow: q('#sc-par-row'),
      scHazRow: q('#sc-haz-row'),
      scPar: q('#sc-par'),
      scReals: q('#sc-reals'),
      scCount: q('#sc-count'),
      scHint: q('#sc-hint'),
      minimapWrap: q('#hud-minimap-wrap'),
      minimapCanvas: q('#hud-minimap'),
      prompt: q('#hud-prompt'),
      swingBox: q('#hud-swing-box'),
      swingDist: q('#hud-swing-dist'),
      swingTarget: q('#hud-swing-target'),
      swingGreen: q('#hud-swing-green'),
      swingFill: q('#hud-swing-fill'),
      swingTick: q('#hud-swing-tick'),
      swingCup: q('#hud-swing-cup'),
      captions: q('#hud-captions'),
      bottom: q('#hud-bottom'),
      meters: q('#hud-meters'),
      abilities: q('#hud-abilities'),
      lockHint: q('#hud-lock-hint'),
      spectateBar: q('#hud-spectate-bar'),
      spectateLabel: q('#hud-spectate-label'),
      spectateHint: q('#hud-spectate-hint'),
      touch: q('#hud-touch'),
    };

    this.els.muteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onToggleMute?.();
      this.syncMuteIcon();
    });
    this.els.pauseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onPause?.();
    });
    this.els.rotateClose?.addEventListener('click', (e) => {
      e.stopPropagation();
      this._rotateDismissed = true;
      try { sessionStorage.setItem(ROTATE_DISMISS_KEY, '1'); } catch (_) {}
      this._setHidden('rotateHint', this.els.rotateHint, true);
    });
    q('#hud-spec-next')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onSpectateNext?.();
    });
    q('#hud-spec-rematch')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onRematch?.();
    });
    q('#hud-spec-menu')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onQuit?.();
    });

    this.syncMuteIcon();
    this._buildRoleBars();
    this._buildTouchControls();

    if (role === 'marshal') {
      this.els.minimapWrap.classList.remove('hidden');
      this.els.crosshair.classList.remove('hidden');
      this.els.shotsPips.classList.remove('hidden');
      this._buildStaticMinimap();
    }
    if (spectating || role === 'spectate') {
      this.els.spectateBar.classList.remove('hidden');
      this.els.bottom.classList.add('hidden');
    }
  }

  _unbindWorld() {
    if (this._unsubTag) {
      try { this._unsubTag(); } catch (_) {}
      this._unsubTag = null;
    }
    this._boundWorld = null;
  }

  _bindWorld(world) {
    if (!world || world === this._boundWorld) return;
    this._unbindWorld();
    this._boundWorld = world;
    if (world.events && typeof world.events.on === 'function') {
      this._unsubTag = world.events.on('tag', (ev) => {
        if (!ev || !ev.real) return;
        const name = ev.name || ev.target?.name || '';
        this.showBonkPopup(name, {
          disconnected: Boolean(ev.disconnected),
          targetId: ev.targetId ?? ev.target?.id ?? null,
        });
      });
    }
  }

  hide() {
    this._unbindWorld();
    this.root.classList.add('hidden');
    this.root.innerHTML = '';
    this.els = {};
    this._prev = Object.create(null);
  }

  syncMuteIcon() {
    if (!this.els.muteBtn || !this.audio) return;
    const icon = this.audio.isMuted() ? '🔇' : '🔊';
    if (this.els.muteBtn.textContent !== icon) this.els.muteBtn.textContent = icon;
  }

  setTouchVisible(visible) {
    this._setHidden('touchVis', this.els.touch, !visible);
  }

  showToast(text, duration = 2.6) {
    this.toast = { text, expiresAt: performance.now() + duration * 1000 };
  }

  flashBloodSplat() {
    const el = this.els.splatVig;
    if (!el) return;
    el.classList.remove('active');
    void el.offsetWidth;
    el.classList.add('active');
  }

  clearBloodSplat() {
    this.els.splatVig?.classList.remove('active');
  }

  setNetBanner(text) {
    const clean = typeof text === 'string' ? text.trim() : '';
    this._netBannerText = clean;
    if (this.els.netBanner) {
      this._setText('netBannerTxt', this.els.netBanner, clean);
      this._setHidden('netBannerH', this.els.netBanner, !clean);
    }
  }

  showScorePopup({ points = 1, hole = 1, label = 'SCORE!', golden = false, duration = 2.4 } = {}) {
    this._scorePopupSeq++;
    this.scorePopup = {
      id: this._scorePopupSeq,
      main: `+${points} ${label}${golden ? ' ★×2' : ''}`,
      sub: `HOLE ${hole}`,
      golden: Boolean(golden),
      expiresAt: performance.now() + duration * 1000,
    };
  }

  showEndBeat({ winner = 'medhajs', reason = '', marshalVariant = null } = {}) {
    const v = normalizeMarshalVariant(marshalVariant || this.marshalVariant);
    this._endBeat = {
      winner: winner === 'medhajs' ? 'medhajs' : 'marshal',
      reason: String(reason || ''),
      variant: v,
    };
    if (this.els.endBeat && this.els.endBeatTitle && this.els.endBeatCard) {
      const headline = this._endBeat.winner === 'medhajs'
        ? 'MEDHAJS WIN!'
        : `${marshalTitle(v)} WINS!`;
      this.els.endBeatTitle.textContent = headline;
      this.els.endBeatReason.textContent = this._endBeat.reason;
      this.els.endBeatCard.classList.toggle('medhajs', this._endBeat.winner === 'medhajs');
      this.els.endBeatCard.classList.toggle('marshal', this._endBeat.winner === 'marshal');
      this.els.endBeat.classList.remove('hidden');
    }
  }

  showBonkPopup(name, { disconnected = false, targetId = null, duration = 3.2 } = {}) {
    const now = performance.now();
    const clean = typeof name === 'string' ? name.trim() : '';
    const key = `${targetId ?? clean}:${disconnected ? 1 : 0}`;
    if (key === this._lastBonkKey && now - this._lastBonkAt < 450) return;
    this._lastBonkKey = key;
    this._lastBonkAt = now;

    const title = disconnected
      ? (clean ? `${clean.toUpperCase()} LEFT THE COURSE` : 'A MEDHAJ LEFT THE COURSE')
      : (clean ? `${clean.toUpperCase()} GOT BONKED!` : 'A MEDHAJ GOT BONKED!');
    const sub = disconnected
      ? ''
      : (this.role === 'marshal' ? '+1 LAUNCHER SHOT REFUNDED' : 'NOW SPECTATING');

    this.bonkPopup = {
      text: title,
      sub,
      expiresAt: now + duration * 1000,
      startedAt: now,
    };
  }

  showGoldenBanner(holeNum) {
    this.goldenHole = holeNum;
    this.goldenBannerUntil = performance.now() + 4500;
  }

  flashHitMarker() {
    this.hitMarkerUntil = performance.now() + 260;
  }

  addNoiseCue(kind, x, z) {
    const labelMap = {
      thwack: 'THWACK',
      fart: 'FART',
      yips: 'YIPS "FORE!"',
      horn: 'AIR HORN',
      cart: 'GOLF CART',
      fore: 'FORE!',
    };
    const label = labelMap[kind] || String(kind).toUpperCase();
    const now = performance.now();

    if (kind === 'cart') {
      const existing = this.captions.find((c) => c.kind === 'cart');
      if (existing) {
        existing.x = x;
        existing.z = z;
        existing.expiresAt = now + 1400;
        return;
      }
    }

    this.captions.push({ text: label, kind, x, z, expiresAt: now + 2300 });
    if (this.captions.length > 4) this.captions.shift();

    this.dirArcs.push({ kind, x, z, startedAt: now, duration: kind === 'horn' ? 1800 : 1250 });
    if (this.dirArcs.length > 8) this.dirArcs.shift();
  }

  _buildRoleBars() {
    if (this.role === 'spectate') {
      this.els.meters.innerHTML = '';
      this.els.abilities.innerHTML = '';
      return;
    }
    const q = (id) => this.root.querySelector(id);
    if (this.role === 'medhaj') {
      this.els.meters.innerHTML = `
        <div class="meter">
          <div class="meter-label"><span>HORSE STAMINA</span><span id="m-stam-v">100</span></div>
          <div class="meter-track">
            <div class="meter-fill stamina" id="m-stam-f"></div>
            <div class="meter-tick" style="left:${CONFIG.medhaj.horse.mountMin}%"></div>
          </div>
        </div>
        <div class="meter">
          <div class="meter-label"><span>GOLF ITCH</span><span id="m-itch-v">100</span></div>
          <div class="meter-track"><div class="meter-fill itch" id="m-itch-f"></div></div>
        </div>
        <div class="meter berserk-meter" id="m-berserk-box">
          <div class="meter-label"><span>BERSERK</span><span id="m-berserk-status">HOLES</span></div>
          <div class="berserk-pips" id="hud-berserk-pips">
            <span class="hole-pip" data-hole="1" id="bpip-1">1</span>
            <span class="hole-pip" data-hole="2" id="bpip-2">2</span>
            <span class="hole-pip" data-hole="3" id="bpip-3">3</span>
          </div>
        </div>
      `;
      this.els.abilities.innerHTML = `
        <div class="ability-chip ready" id="ab-fart"><span class="key">F</span><span id="ab-fart-t">FART</span></div>
        <div class="ability-chip ready" id="ab-fore"><span class="key">Q</span><span id="ab-fore-t">FORE!</span></div>
        <div class="ability-chip berserk-chip hidden" id="ab-berserk"><span class="key">B</span><span id="ab-berserk-t">BERSERK!</span></div>
        <div class="ability-chip" id="ab-horse"><span class="key">SHIFT</span><span>HORSE</span></div>
        <div class="ability-chip" id="ab-crouch"><span class="key">C</span><span>CROUCH</span></div>
        <div class="ability-chip"><span class="key">1-4</span><span>EMOTE</span></div>
      `;
      Object.assign(this.els, {
        stamV: q('#m-stam-v'),
        stamF: q('#m-stam-f'),
        itchV: q('#m-itch-v'),
        itchF: q('#m-itch-f'),
        berserkBox: q('#m-berserk-box'),
        berserkStatus: q('#m-berserk-status'),
        bpip1: q('#bpip-1'),
        bpip2: q('#bpip-2'),
        bpip3: q('#bpip-3'),
        abFart: q('#ab-fart'),
        abFartT: q('#ab-fart-t'),
        abFore: q('#ab-fore'),
        abForeT: q('#ab-fore-t'),
        abBerserk: q('#ab-berserk'),
        abBerserkT: q('#ab-berserk-t'),
        abHorse: q('#ab-horse'),
        abCrouch: q('#ab-crouch'),
      });
    } else {
      this.els.meters.innerHTML = `
        <div class="meter">
          <div class="meter-label"><span>SPRINT</span><span id="m-sprint-v">100%</span></div>
          <div class="meter-track"><div class="meter-fill sprint" id="m-sprint-f"></div></div>
        </div>
        <div class="meter">
          <div class="meter-label"><span>LAUNCHER</span><span id="m-reload-v">READY</span></div>
          <div class="meter-track"><div class="meter-fill stamina" id="m-reload-f"></div></div>
        </div>
      `;
      this.els.abilities.innerHTML = `
        <div class="ability-chip ready" id="ab-horn"><span class="key">SPACE</span><span id="ab-horn-t">HORN</span></div>
        <div class="ability-chip ready" id="ab-flag"><span class="key">1</span><span id="ab-flag-t">FLAG (2)</span></div>
        <div class="ability-chip" id="ab-cart"><span class="key">E</span><span id="ab-cart-t">CART</span></div>
        <div class="ability-chip" id="ab-zoom"><span class="key">RMB</span><span>3× ZOOM</span></div>
      `;
      Object.assign(this.els, {
        sprintV: q('#m-sprint-v'),
        sprintF: q('#m-sprint-f'),
        reloadV: q('#m-reload-v'),
        reloadF: q('#m-reload-f'),
        abHorn: q('#ab-horn'),
        abHornT: q('#ab-horn-t'),
        abFlag: q('#ab-flag'),
        abFlagT: q('#ab-flag-t'),
        abCart: q('#ab-cart'),
        abCartT: q('#ab-cart-t'),
        abZoom: q('#ab-zoom'),
      });
    }
  }

  _buildTouchControls() {
    const touch = this.els.touch;
    if (!touch) return;
    if (this.role === 'spectate') {
      touch.innerHTML = '';
      return;
    }

    // §D.3: SWING button is positioned inward & up (.tbtn-swing) with open drag-aim room around it.
    // BERSERK button pops in boldly when unlocked (§C / §D.15).
    const buttonsHtml = this.role === 'medhaj'
      ? `
        <button class="tbtn tbtn-berserk hidden" data-t="berserk" id="tb-berserk"><span>BERSERK</span><small>ROAR!</small></button>
        <button class="tbtn fire tbtn-swing" data-t="swing" id="tb-swing"><span>SWING</span><small>HOLD/DRAG</small></button>
        <div class="touch-grid-medhaj">
          <button class="tbtn" data-t="emote" id="tb-emote"><span>EMOTE</span></button>
          <button class="tbtn" data-t="crouch" id="tb-crouch"><span>CROUCH</span></button>
          <button class="tbtn primary" data-t="fore" id="tb-fore"><span>FORE!</span><small id="tb-fore-cd"></small></button>
          <button class="tbtn primary" data-t="fart" id="tb-fart"><span>FART</span><small id="tb-fart-cd"></small></button>
          <button class="tbtn primary" data-t="horse" id="tb-horse"><span>HORSE</span></button>
        </div>
      `
      : `
        <div class="touch-grid-marshal">
          <button class="tbtn" data-t="cart" id="tb-cart"><span id="tb-cart-lbl">CART</span></button>
          <button class="tbtn" data-t="flag" id="tb-flag"><span>FLAG</span><small id="tb-flag-cd">2</small></button>
          <button class="tbtn primary" data-t="zoom" id="tb-zoom"><span>ZOOM</span></button>
          <button class="tbtn primary" data-t="run" id="tb-run"><span>RUN</span></button>
          <button class="tbtn primary" data-t="horn" id="tb-horn"><span>HORN</span><small id="tb-horn-cd"></small></button>
          <button class="tbtn fire" data-t="fire" id="tb-fire"><span>FIRE</span></button>
        </div>
      `;

    touch.innerHTML = `
      <div class="joy-base" id="t-joy"><div class="joy-knob" id="t-knob"></div></div>
      <div class="touch-actions ${this.role === 'medhaj' ? 'touch-medhaj' : 'touch-marshal'}">${buttonsHtml}</div>
    `;

    const q = (id) => touch.querySelector(id);
    Object.assign(this.els, {
      tbFart: q('#tb-fart'),
      tbFartCd: q('#tb-fart-cd'),
      tbFore: q('#tb-fore'),
      tbForeCd: q('#tb-fore-cd'),
      tbBerserk: q('#tb-berserk'),
      tbHorn: q('#tb-horn'),
      tbHornCd: q('#tb-horn-cd'),
      tbFlag: q('#tb-flag'),
      tbFlagCd: q('#tb-flag-cd'),
      tbCart: q('#tb-cart'),
      tbCartLbl: q('#tb-cart-lbl'),
    });

    // Left virtual joystick
    const joy = q('#t-joy');
    const knob = q('#t-knob');
    let joyTouchId = null;

    const updateJoy = (clientX, clientY) => {
      const rect = joy.getBoundingClientRect();
      const maxR = Math.max(28, rect.width * 0.34);
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      let dx = clientX - cx;
      let dy = clientY - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > maxR) {
        dx = (dx / dist) * maxR;
        dy = (dy / dist) * maxR;
      }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      this.input?.setTouchJoystick(dx / maxR, -dy / maxR);
    };

    joy.addEventListener('touchstart', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (joyTouchId !== null) return;
      const t = e.changedTouches[0];
      joyTouchId = t.identifier;
      updateJoy(t.clientX, t.clientY);
    }, { passive: false });

    joy.addEventListener('touchmove', (e) => {
      e.preventDefault();
      e.stopPropagation();
      for (const t of e.changedTouches) {
        if (t.identifier === joyTouchId) {
          updateJoy(t.clientX, t.clientY);
          break;
        }
      }
    }, { passive: false });

    const resetJoy = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === joyTouchId) {
          joyTouchId = null;
          knob.style.transform = 'translate(0px, 0px)';
          this.input?.setTouchJoystick(0, 0);
          break;
        }
      }
    };
    joy.addEventListener('touchend', resetJoy, { passive: true });
    joy.addEventListener('touchcancel', resetJoy, { passive: true });

    // Action buttons (SWING supports BOTH dragging on SWING and concurrent aiming with a second finger on canvas)
    touch.querySelectorAll('[data-t]').forEach((btn) => {
      const act = btn.dataset.t;
      let swingTouchId = null;
      let lastX = 0;
      let lastY = 0;

      btn.addEventListener('touchstart', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (act === 'swing') {
          if (swingTouchId !== null) return;
          const t = e.changedTouches[0];
          swingTouchId = t.identifier;
          lastX = t.clientX;
          lastY = t.clientY;
        }
        this.input?.triggerTouchAction(act, true);
        if (act === 'crouch') {
          btn.classList.toggle('active', Boolean(this.input?.touchHeld?.crouch));
        } else if (act === 'zoom') {
          btn.classList.toggle('active', Boolean(this.input?.touchHeld?.zoom));
        } else {
          btn.classList.add('active');
        }
      }, { passive: false });

      if (act === 'swing') {
        btn.addEventListener('touchmove', (e) => {
          e.preventDefault();
          e.stopPropagation();
          for (const t of e.changedTouches) {
            if (t.identifier === swingTouchId) {
              const dx = t.clientX - lastX;
              const dy = t.clientY - lastY;
              lastX = t.clientX;
              lastY = t.clientY;
              this.input?.touchLookDelta(dx, dy * 0.4);
              break;
            }
          }
        }, { passive: false });
      }

      const endBtn = (e) => {
        if (act === 'swing') {
          for (const t of e.changedTouches) {
            if (t.identifier === swingTouchId) {
              swingTouchId = null;
              btn.classList.remove('active');
              this.input?.triggerTouchAction(act, false);
              break;
            }
          }
        } else {
          this.input?.triggerTouchAction(act, false);
          if (act === 'crouch') {
            btn.classList.toggle('active', Boolean(this.input?.touchHeld?.crouch));
          } else if (act === 'zoom') {
            btn.classList.toggle('active', Boolean(this.input?.touchHeld?.zoom));
          } else {
            btn.classList.remove('active');
          }
        }
      };
      btn.addEventListener('touchend', endBtn, { passive: true });
      btn.addEventListener('touchcancel', endBtn, { passive: true });
    });
  }

  _buildStaticMinimap(activeHoles = null) {
    const w = this._minimapW;
    const h = this._minimapH;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    const B = COURSE.BOUNDS;
    const mx = (x) => ((x - B.minX) / (B.maxX - B.minX)) * w;
    const mz = (z) => ((z - B.minZ) / (B.maxZ - B.minZ)) * h;
    const sx = w / (B.maxX - B.minX);

    ctx.fillStyle = '#2d5a34';
    ctx.fillRect(0, 0, w, h);

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = COURSE.FAIRWAY_WIDTH * sx;
    for (const hole of COURSE.HOLES) {
      const active = !activeHoles || activeHoles.length === 0 || activeHoles.includes(hole.n);
      ctx.strokeStyle = active ? '#539947' : 'rgba(65, 110, 58, 0.35)';
      ctx.beginPath();
      hole.fairway.forEach((p, i) => (i === 0 ? ctx.moveTo(mx(p.x), mz(p.z)) : ctx.lineTo(mx(p.x), mz(p.z))));
      ctx.stroke();
    }

    ctx.strokeStyle = '#2c82c9';
    ctx.lineWidth = Math.max(2.5, COURSE.CREEK.w * sx);
    ctx.beginPath();
    COURSE.CREEK.pts.forEach((p, i) => (i === 0 ? ctx.moveTo(mx(p.x), mz(p.z)) : ctx.lineTo(mx(p.x), mz(p.z))));
    ctx.stroke();

    ctx.fillStyle = '#c49a6c';
    ctx.fillRect(
      mx(COURSE.BRIDGE.x - COURSE.BRIDGE.halfW),
      mz(COURSE.BRIDGE.z - COURSE.BRIDGE.halfL),
      COURSE.BRIDGE.halfW * 2 * sx,
      COURSE.BRIDGE.halfL * 2 * (h / (B.maxZ - B.minZ))
    );

    ctx.fillStyle = '#2c82c9';
    for (const p of COURSE.PONDS) {
      ctx.beginPath();
      ctx.ellipse(mx(p.x), mz(p.z), p.rx * sx, p.rz * (h / (B.maxZ - B.minZ)), 0, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = '#e6d39c';
    for (const b of COURSE.BUNKERS) {
      ctx.beginPath();
      ctx.arc(mx(b.x), mz(b.z), Math.max(2, b.r * sx), 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.strokeStyle = '#18381d';
    ctx.lineWidth = 2;
    for (const hd of COURSE.HEDGES) {
      ctx.beginPath();
      ctx.moveTo(mx(hd.ax), mz(hd.az));
      ctx.lineTo(mx(hd.bx), mz(hd.bz));
      ctx.stroke();
    }

    const ch = COURSE.CLUBHOUSE;
    ctx.fillStyle = '#fbf6ea';
    ctx.strokeStyle = '#17184a';
    ctx.lineWidth = 1.5;
    ctx.fillRect(mx(ch.minX), mz(ch.minZ), (ch.maxX - ch.minX) * sx, (ch.maxZ - ch.minZ) * (h / (B.maxZ - B.minZ)));
    ctx.strokeRect(mx(ch.minX), mz(ch.minZ), (ch.maxX - ch.minX) * sx, (ch.maxZ - ch.minZ) * (h / (B.maxZ - B.minZ)));

    this._minimapStatic = c;
  }

  _drawMinimap(world, now) {
    const canvas = this.els.minimapCanvas;
    if (!canvas) return;

    const activeKey = (world.activeHoles || [1, 2, 3]).join(',');
    if (!this._minimapStatic || activeKey !== this._minimapActiveKey) {
      this._minimapActiveKey = activeKey;
      this._buildStaticMinimap(world.activeHoles);
    }

    if (now - this._lastMinimapDraw < 50) return;
    this._lastMinimapDraw = now;

    const ctx = canvas.getContext('2d');
    const w = this._minimapW;
    const h = this._minimapH;
    const B = COURSE.BOUNDS;
    const mx = (x) => ((x - B.minX) / (B.maxX - B.minX)) * w;
    const mz = (z) => ((z - B.minZ) / (B.maxZ - B.minZ)) * h;
    const sx = w / (B.maxX - B.minX);

    ctx.drawImage(this._minimapStatic, 0, 0);

    // §D.16: Draw ONLY active hole greens on the minimap
    for (const hole of COURSE.HOLES) {
      if (!isHoleActive(world, hole.n)) continue;
      const isGold = world.goldenPin === hole.n;
      ctx.fillStyle = isGold ? '#ffe31a' : '#7ae564';
      ctx.beginPath();
      ctx.arc(mx(hole.green.x), mz(hole.green.z), Math.max(4, hole.green.r * sx), 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = isGold ? '#4F2683' : '#1b4720';
      ctx.lineWidth = isGold ? 2 : 1;
      ctx.stroke();

      ctx.fillStyle = '#17184a';
      ctx.font = 'bold 9px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(hole.n), mx(hole.green.x), mz(hole.green.z));
    }

    for (const cart of world.carts) {
      ctx.save();
      ctx.translate(mx(cart.x), mz(cart.z));
      ctx.fillStyle = '#fbf6ea';
      ctx.strokeStyle = '#17184a';
      ctx.lineWidth = 1;
      ctx.fillRect(-3.5, -2.5, 7, 5);
      ctx.strokeRect(-3.5, -2.5, 7, 5);
      ctx.restore();
    }

    for (const f of world.flags) {
      const fx = mx(f.x);
      const fz = mz(f.z);
      const pinged = f.pingedUntil > world.time;

      ctx.strokeStyle = pinged ? 'rgba(255, 59, 79, 0.85)' : 'rgba(255, 227, 26, 0.38)';
      ctx.lineWidth = pinged ? 1.8 : 1;
      ctx.beginPath();
      ctx.arc(fx, fz, f.radius * sx, 0, Math.PI * 2);
      ctx.stroke();

      if (pinged) {
        const pulse = (now * 0.004) % 1;
        ctx.strokeStyle = `rgba(255, 59, 79, ${1 - pulse})`;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(fx, fz, (4 + pulse * f.radius) * sx, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.fillStyle = pinged ? '#ff3b4f' : '#ffe31a';
      ctx.beginPath();
      ctx.arc(fx, fz, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#17184a';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // §C / §D.15: Show active Viking Berserker on the Marshal's minimap throughout Berserk duration!
    for (const e of world.medhajs) {
      if (e.tagged) continue;
      if (!e.berserk && e.id !== world.activeBerserkerId) continue;
      const bx = mx(e.x);
      const bz = mz(e.z);
      const pulse = (now * 0.0035) % 1;

      // Expanding golden-red threat radar ring
      ctx.strokeStyle = `rgba(255, 198, 47, ${(1 - pulse).toFixed(2)})`;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(bx, bz, 5 + pulse * 14, 0, Math.PI * 2);
      ctx.stroke();

      // Horned gold/purple Viking icon
      ctx.fillStyle = '#FFE31A';
      ctx.strokeStyle = '#4F2683';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(bx, bz, 5.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Tiny horns sticking out the top of the icon
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(bx - 3.5, bz - 3);
      ctx.lineTo(bx - 7.5, bz - 7.5);
      ctx.moveTo(bx + 3.5, bz - 3);
      ctx.lineTo(bx + 7.5, bz - 7.5);
      ctx.stroke();

      ctx.fillStyle = '#17184A';
      ctx.font = 'bold 8px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('B', bx, bz + 0.5);
    }

    const m = world.marshal;
    if (m) {
      const px = mx(m.x);
      const pz = mz(m.z);
      const fx = Math.sin(m.yaw);
      const fz = Math.cos(m.yaw);
      ctx.fillStyle = 'rgba(255, 198, 47, 0.25)';
      ctx.beginPath();
      ctx.moveTo(px, pz);
      const ang = Math.atan2(fz, fx);
      ctx.arc(px, pz, 18, ang - 0.55, ang + 0.55);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#ff6b00';
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(px, pz, 3.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  _syncScorecardTable(world) {
    const active = Array.isArray(world.activeHoles) && world.activeHoles.length > 0
      ? world.activeHoles
      : [1, 2, 3];
    const key = active.join(',');
    if (this._prev.scHolesKey === key) return;
    this._prev.scHolesKey = key;

    if (this.els.scHeadRow) {
      this.els.scHeadRow.innerHTML =
        `<th>HOLE</th>${active.map((n) => `<th>${n} (${HOLE_DIRS[n] || ''})</th>`).join('')}<th>TARGET</th>`;
    }
    if (this.els.scParRow) {
      this.els.scParRow.innerHTML =
        `<td>PAR</td>${active.map(() => '<td>3</td>').join('')}<td id="sc-par">${world.team.par} PTS</td>`;
      this.els.scPar = this.root.querySelector('#sc-par');
      this._prev.scPar = `${world.team.par} PTS`;
    }
    if (this.els.scHazRow) {
      this.els.scHazRow.innerHTML =
        `<td>HAZARD</td>${active.map((n) => `<td>${HOLE_HAZARDS[n] || 'Rough'}</td>`).join('')}<td id="sc-reals">${world.reals} Medhaj${world.reals === 1 ? '' : 's'}</td>`;
      this.els.scReals = this.root.querySelector('#sc-reals');
      this._prev.scReals = `${world.reals} Medhaj${world.reals === 1 ? '' : 's'}`;
    }
  }

  update(world, {
    camYaw = 0,
    listenerX = 0,
    listenerZ = 0,
    nearbyBall = null,
    nearbyCart = null,
    marshalScreenPos = null,
    spectating = false,
    canSeeSpectateMarkers = false,
    spectateName = '',
    spectateMode = '',
    pointerLocked = false,
    isTouch = false,
    marshalVariant = null,
  } = {}) {
    if (!this.els.clock || !world) return;
    this._bindWorld(world);
    const now = performance.now();
    const isSpec = spectating || this.role === 'spectate';
    const isPhone = isTouch || window.innerWidth <= 720 || window.innerHeight <= 500;
    const variant = normalizeMarshalVariant(marshalVariant || world.marshalVariant || this.marshalVariant);
    this.marshalVariant = variant;
    const mTitle = marshalTitle(variant);

    // 1. Clock & Phase (dirty-checked)
    if (world.phase === 'teeoff') {
      const left = Math.max(0, CONFIG.round.teeOffSeconds - world.phaseTime);
      this._setText('clock', this.els.clock, `0:${String(Math.ceil(left)).padStart(2, '0')}`);
      this._setClass('clockTee', this.els.clock, 'teeoff', true);
      this._setClass('clockUrg', this.els.clock, 'urgent', false);
    } else {
      this._setText('clock', this.els.clock, fmtClock(world.clock));
      this._setClass('clockTee', this.els.clock, 'teeoff', false);
      this._setClass('clockUrg', this.els.clock, 'urgent', world.clock <= 10 && world.clock > 0);
    }

    // 2. Team score / Par (zero innerHTML!)
    this._setText('scoreNum', this.els.scoreNum, String(world.team.score));
    this._setText('scorePar', this.els.scorePar, `/ ${world.team.par} PAR`);

    // 3. Golden Pin pill
    const gp = typeof world.goldenPin === 'number' ? world.goldenPin : world.goldenPin?.n ?? null;
    if (gp != null) {
      this._setText('goldenPill', this.els.goldenPill, `★ GOLDEN H${gp} ×2`);
      this._setHidden('goldenPillH', this.els.goldenPill, false);
    } else {
      this._setHidden('goldenPillH', this.els.goldenPill, true);
    }

    // 4. Rotate-to-landscape hint on portrait phones in-game (§D.3)
    const showRotate =
      isTouch &&
      !isSpec &&
      !this._rotateDismissed &&
      world.phase === 'play' &&
      window.innerHeight > window.innerWidth &&
      window.innerWidth <= 600;
    this._setHidden('rotateHint', this.els.rotateHint, !showRotate);

    // 5. Top-right role stat (cached pips; only updates DOM when shots/alive change)
    const alive = aliveReals(world).length;
    const totalReals = Math.max(alive, world.reals || 0);
    if (this.role === 'marshal' && world.marshal) {
      const shots = world.marshal.shots || 0;
      const totalPips = Math.max(world.marshal.startShots || 0, shots);
      const pipKey = `${shots}/${totalPips}`;
      if (this._prev.shotPips !== pipKey && this.els.shotsPips) {
        this._prev.shotPips = pipKey;
        let html = '';
        for (let i = 0; i < totalPips; i++) {
          html += `<span class="shot-pip${i < shots ? '' : ' spent'}"></span>`;
        }
        this.els.shotsPips.innerHTML = html;
      }
      this._setHidden('shotsPipsH', this.els.shotsPips, false);
      this._setText('statText', this.els.statText, `${shots} SHOTS · ${alive} MEDHAJ${alive === 1 ? '' : 'S'} LEFT`);
    } else {
      this._setHidden('shotsPipsH', this.els.shotsPips, true);
      this._setText('statText', this.els.statText, `${alive}/${totalReals} MEDHAJS ALIVE`);
    }

    // 6. Tee-off onboarding role cards (§D.6)
    let wantTeeoffBanner = false;
    if (world.phase === 'teeoff') {
      const left = Math.max(0, Math.ceil(CONFIG.round.teeOffSeconds - world.phaseTime));
      if (this.role === 'marshal') {
        this._syncScorecardTable(world);
        this._setHidden('scorecardH', this.els.scorecard, false);
        this._setHidden('roleCardH', this.els.roleCard, true);
        this._setText('scTitle', this.els.scTitle, mTitle);
        const shotsN = world.marshal?.shots ?? CONFIG.shots(world.reals);
        this._setText('scAction', this.els.scAction, `Watch for golfers. You have ${shotsN} shots. (+1 per real bonk)`);
        this._setText('scPar', this.els.scPar, `${world.team.par} PTS`);
        this._setText('scReals', this.els.scReals, `${world.reals} Medhaj${world.reals === 1 ? '' : 's'}`);
        this._setText('scCount', this.els.scCount, String(left));
        this._setText(
          'scHint',
          this.els.scHint,
          isTouch
            ? 'Touch: Left stick move · Right drag look · Tap FIRE, ZOOM, HORN, FLAG, CART'
            : 'PC: LMB Fire · RMB 3× Zoom · Space Air Horn · 1 Flag · E Cart'
        );
      } else if (!isSpec) {
        this._setHidden('scorecardH', this.els.scorecard, true);
        this._setHidden('roleCardH', this.els.roleCard, false);
        this._setText('rcMedhajCount', this.els.rcMedhajCount, String(left));
        this._setText(
          'rcMedhajAction',
          this.els.rcMedhajAction,
          isTouch
            ? 'Find a ball → hold & drag SWING → release toward a flag. Blend in!'
            : 'Find a ball → hold E → release toward a flag. Blend in!'
        );
        this._setText(
          'rcMedhajHint',
          this.els.rcMedhajHint,
          isTouch
            ? 'Left stick move · Right drag look · Hold HORSE to sprint · Score all holes → BERSERK'
            : 'WASD move · Shift pony · F fart · Q FORE! · Score every hole → B BERSERK'
        );
      } else {
        this._setHidden('scorecardH', this.els.scorecard, true);
        this._setHidden('roleCardH', this.els.roleCard, true);
        wantTeeoffBanner = true;
        this._setText('teeoffTxt', this.els.teeoffBanner, `TEE-OFF — ROUND STARTING (${left}s)`);
      }
    } else {
      this._setHidden('scorecardH', this.els.scorecard, true);
      this._setHidden('roleCardH', this.els.roleCard, true);
    }

    // 7. Lock hint & spectate bar (§D.5)
    this._setHidden('lockHintH', this.els.lockHint, pointerLocked || isTouch || isSpec);
    this._setHidden('specBarH', this.els.spectateBar, !isSpec);
    if (isSpec) {
      const label = spectateName
        ? spectateName
        : (spectateMode === 'free' ? 'SPECTATING' : (alive > 0 ? 'SPECTATING MEDHAJS' : 'SPECTATING COURSE'));
      this._setText('specLabel', this.els.spectateLabel, label);
      const hintTxt = canSeeSpectateMarkers
        ? (isTouch
          ? 'Tap NEXT to cycle targets · Drag to orbit · Real Medhajs marked'
          : 'NEXT or [Space]/[Tab]/[←→] to cycle · Real Medhajs marked')
        : (isTouch
          ? 'Joined mid-round · Tap NEXT to switch cameras · Drag to orbit'
          : 'Joined mid-round · NEXT or [Space]/[Tab]/[←→] to switch cameras');
      this._setText('specHint', this.els.spectateHint, hintTxt);
    }
    this._setHidden('bottomH', this.els.bottom, isSpec);

    // 8. Role-specific HUD (returns alert flags so banner stack can enforce single-alert on phones!)
    let alertState = { freeze: false, berserk: false, itch: false };
    if (this.role === 'medhaj') {
      alertState = this._updateMedhaj(world, { camYaw, nearbyBall, marshalScreenPos, spectating: isSpec, isTouch, now, mTitle });
    } else if (this.role === 'marshal') {
      this._updateMarshal(world, { nearbyCart, isTouch, now });
    } else {
      this._setHidden('promptH', this.els.prompt, true);
      this._setHidden('swingBoxH', this.els.swingBox, true);
      this._setHidden('revealH', this.els.reveal, true);
      this._setStyle('bVigOp', this.els.berserkVig, 'opacity', '0');
    }

    // 9. Banner stack visibility — §D.3: ONLY ONE top alert at a time on phones!
    const wantFreeze = alertState.freeze;
    const wantBerserk = alertState.berserk;
    const wantBonk = Boolean(this.bonkPopup && now < this.bonkPopup.expiresAt);
    const wantScore = Boolean(this.scorePopup && now < this.scorePopup.expiresAt);
    const wantGolden = Boolean(now < this.goldenBannerUntil && this.goldenHole != null);
    const wantItch = alertState.itch;
    const wantToast = Boolean(this.toast && now < this.toast.expiresAt);

    if (wantBonk) {
      this._setText('bonkTitle', this.els.bonkTitle, this.bonkPopup.text);
      this._setText('bonkSub', this.els.bonkSub, this.bonkPopup.sub || '');
      this._setHidden('bonkSubH', this.els.bonkSub, !this.bonkPopup.sub);
    }
    if (wantScore) {
      if (this._prev.scorePopupId !== this.scorePopup.id) {
        this._prev.scorePopupId = this.scorePopup.id;
        this.els.scorePopupMain.textContent = this.scorePopup.main;
        this.els.scorePopupSub.textContent = this.scorePopup.sub;
        this.els.scorePopup.classList.toggle('golden', this.scorePopup.golden);
        // Restart eased spring pop animation on new score
        this.els.scorePopup.classList.remove('pop-anim');
        void this.els.scorePopup.offsetWidth;
        this.els.scorePopup.classList.add('pop-anim');
      }
    }
    if (wantGolden) {
      this._setText('goldenBannerTxt', this.els.goldenBanner, `★ GOLDEN PIN: HOLE ${this.goldenHole} — ×2 POINTS · GOLDEN ACE +6! ★`);
    }
    if (wantToast) {
      this._setText('toastTxt', this.els.toast, this.toast.text);
    }

    const banners = [
      ['freeze', this.els.freezeBanner, wantFreeze],
      ['berserk', this.els.berserkBanner, wantBerserk],
      ['bonk', this.els.bonkPopup, wantBonk],
      ['score', this.els.scorePopup, wantScore],
      ['golden', this.els.goldenBanner, wantGolden],
      ['itch', this.els.itchBanner, wantItch],
      ['teeoff', this.els.teeoffBanner, wantTeeoffBanner],
      ['toast', this.els.toast, wantToast],
    ];
    let phoneShown = false;
    for (const [k, el, want] of banners) {
      let show = want;
      if (isPhone) {
        if (show && !phoneShown) {
          phoneShown = true;
        } else {
          show = false;
        }
      }
      this._setHidden(`ban_${k}`, el, !show);
    }

    // 10. Sound captions & directional screen-edge arcs (§D.9 8-direction coarsened thwack)
    this._updateCaptionsAndArcs(now, listenerX, listenerZ, camYaw);
  }

  _updateMedhaj(world, { camYaw, nearbyBall, marshalScreenPos, spectating, isTouch, now, mTitle }) {
    const h = world.human;
    if (!h || h.type !== 'medhaj') {
      this._setStyle('bVigOp', this.els.berserkVig, 'opacity', '0');
      return { freeze: false, berserk: false, itch: false };
    }

    // Stamina
    const stam = Math.max(0, Math.min(100, h.stamina ?? 100));
    const stamRnd = Math.round(stam);
    this._setText('stamV', this.els.stamV, String(stamRnd));
    this._setStyle('stamW', this.els.stamF, 'width', `${stamRnd}%`);

    // Itch
    const itch = Math.max(0, Math.min(100, h.itch ?? 100));
    const itchSecLeft = Math.ceil((itch / 100) * CONFIG.medhaj.itch.drainSeconds);
    const itchLow = !h.tagged && !h.berserk && world.phase === 'play' && itchSecLeft <= CONFIG.medhaj.itch.warnSeconds;
    this._setText('itchV', this.els.itchV, `${itchSecLeft}s`);
    this._setStyle('itchW', this.els.itchF, 'width', `${Math.round(itch)}%`);
    this._setClass('itchLow', this.els.itchF, 'low', itchLow);
    if (itchLow) {
      this._setText(
        'itchTxt',
        this.els.itchBanner,
        itch <= 1 ? 'THE YIPS! HIT ANY GOLF BALL TO STOP!' : `GOLF ITCH! HIT A BALL IN ${itchSecLeft}s!`
      );
    }

    // §C / §D.15: Private Berserker hole pips ①②③ & unlock status
    const mask = h.holesScored || 0;
    const reqMask = requiredHolesMask(world);
    const pips = [this.els.bpip1, this.els.bpip2, this.els.bpip3];
    for (let i = 0; i < 3; i++) {
      const holeN = i + 1;
      const pip = pips[i];
      if (!pip) continue;
      const active = isHoleActive(world, holeN);
      const scored = (mask & (1 << i)) !== 0;
      this._setHidden(`bpipH_${holeN}`, pip, !active);
      this._setClass(`bpipS_${holeN}`, pip, 'scored', scored);
      this._setClass(`bpipU_${holeN}`, pip, 'used', Boolean(h.berserkUsed));
    }

    const cap = CONFIG.berserk.teamCap(world.reals);
    const unlocked = !h.tagged && !h.berserk && !h.berserkUsed && !h.exhausted && reqMask > 0 && (mask & reqMask) === reqMask;
    const canActivate =
      !spectating &&
      unlocked &&
      world.phase === 'play' &&
      !world.activeBerserkerId &&
      (world.berserkUsedCount || 0) < cap;

    let berserkStatusTxt = 'HOLES';
    if (h.berserk) berserkStatusTxt = 'ACTIVE!';
    else if (h.exhausted) berserkStatusTxt = 'TIRED';
    else if (h.berserkUsed) berserkStatusTxt = 'USED';
    else if (canActivate) berserkStatusTxt = 'READY [B]';
    else if (unlocked) berserkStatusTxt = 'WAIT';
    this._setText('berserkStatus', this.els.berserkStatus, berserkStatusTxt);
    this._setClass('berserkBoxReady', this.els.berserkBox, 'ready', canActivate);
    this._setClass('berserkBoxActive', this.els.berserkBox, 'active', Boolean(h.berserk));

    // Berserk chip (desktop) + touch button
    this._setHidden('abBerserkH', this.els.abBerserk, !canActivate && !h.berserk);
    this._setClass('abBerserkAct', this.els.abBerserk, 'active', Boolean(h.berserk));
    this._setClass('abBerserkRdy', this.els.abBerserk, 'ready', canActivate);
    this._setText('abBerserkT', this.els.abBerserkT, h.berserk ? 'BERSERKING' : 'BERSERK!');
    this._setHidden('tbBerserkH', this.els.tbBerserk, !canActivate);

    // Berserk / Exhausted top banner + golden vignette
    let wantBerserkBanner = false;
    if (!spectating && !h.tagged && h.berserk) {
      wantBerserkBanner = true;
      const roaring = Number.isFinite(h.berserkRoarUntil) && world.time < h.berserkRoarUntil;
      const rem = Math.max(0, (h.berserkUntil || 0) - world.time);
      this._setText(
        'berserkBannerTxt',
        this.els.berserkBanner,
        roaring ? 'VIKING ROAR!!' : `VIKING BERSERKER · ${rem.toFixed(1)}s · TACKLE ${mTitle}!`
      );
      this._setClass('berserkBannerExh', this.els.berserkBanner, 'exhausted', false);
      this._setStyle('bVigOp', this.els.berserkVig, 'opacity', '0.55');
    } else if (!spectating && !h.tagged && h.exhausted) {
      wantBerserkBanner = true;
      const rem = Math.max(0, (h.exhaustedUntil || 0) - world.time);
      this._setText(
        'berserkBannerTxt',
        this.els.berserkBanner,
        `EXHAUSTED · ${rem.toFixed(1)}s — SLOW & VULNERABLE!`
      );
      this._setClass('berserkBannerExh', this.els.berserkBanner, 'exhausted', true);
      this._setStyle('bVigOp', this.els.berserkVig, 'opacity', '0');
    } else {
      this._setStyle('bVigOp', this.els.berserkVig, 'opacity', '0');
    }

    // FREEZE! prompt on Air Horn (removed D4 "THE MARSHAL IS LOOKING YOUR WAY" completely!)
    const hornActive =
      !spectating &&
      !h.tagged &&
      !h.berserk &&
      world.horn &&
      world.time < world.horn.until &&
      Math.hypot(h.x - world.horn.x, h.z - world.horn.z) <= CONFIG.marshal.horn.radius;
    if (hornActive) {
      const graceLeft = Math.max(0, (world.horn.at + CONFIG.medhaj.freezeGrace) - world.time);
      this._setText(
        'freezeTxt',
        this.els.freezeBanner,
        graceLeft > 0 ? `FREEZE! STOP MOVING (${graceLeft.toFixed(1)}s)` : 'HOLD STILL!'
      );
    }

    // Cooldowns (desktop chips + touch buttons — zero innerHTML!)
    const fartCd = Math.max(0, h.fartCd || 0);
    const fartSec = Math.ceil(fartCd);
    const foreCd = Math.max(0, h.foreCd || 0);
    const foreSec = Math.ceil(foreCd);
    const abilitiesBlocked = Boolean(h.berserk || h.exhausted);

    this._setClass('abFartCd', this.els.abFart, 'cd', fartCd > 0.05 || abilitiesBlocked);
    this._setClass('abFartRdy', this.els.abFart, 'ready', fartCd <= 0.05 && !abilitiesBlocked);
    this._setText('abFartT', this.els.abFartT, fartCd > 0.05 ? `FART ${fartSec}s` : 'FART');

    this._setClass('abForeCd', this.els.abFore, 'cd', foreCd > 0.05 || abilitiesBlocked);
    this._setClass('abForeRdy', this.els.abFore, 'ready', foreCd <= 0.05 && !abilitiesBlocked);
    this._setText('abForeT', this.els.abForeT, foreCd > 0.05 ? `FORE! ${foreSec}s` : 'FORE!');

    this._setClass('abHorseAct', this.els.abHorse, 'active', Boolean(h.mounted));
    this._setClass('abCrouchAct', this.els.abCrouch, 'active', h.pose === 'crouch');

    this._setClass('tbFartCd', this.els.tbFart, 'cd', fartCd > 0.05 || abilitiesBlocked);
    this._setText('tbFartCdTxt', this.els.tbFartCd, fartCd > 0.05 ? `${fartSec}s` : '');
    this._setClass('tbForeCd', this.els.tbFore, 'cd', foreCd > 0.05 || abilitiesBlocked);
    this._setText('tbForeCdTxt', this.els.tbForeCd, foreCd > 0.05 ? `${foreSec}s` : '');

    // HOLD E prompt & Swing Power Bar (§D.16 active holes only)
    const sw = h.swing;
    if (!spectating && !h.tagged && sw) {
      this._setHidden('promptH', this.els.prompt, true);
      this._setHidden('swingBoxH', this.els.swingBox, false);

      const sc = CONFIG.medhaj.swing;
      const hold = Math.max(0, sw.hold || 0);
      const power01 = Math.max(0, Math.min(1, (hold - sc.minHold) / (sc.maxHold - sc.minHold)));
      const carryDist = Math.round(sc.minDist + power01 * (sc.maxDist - sc.minDist));

      this._setStyle('swingFillW', this.els.swingFill, 'width', `${(power01 * 100).toFixed(1)}%`);
      this._setText('swingDist', this.els.swingDist, `POWER · ${carryDist}m`);

      const maxAngleRad = (sc.aimAssistDeg * Math.PI) / 180;
      const ox = sw.ball ? sw.ball.x : h.x;
      const oz = sw.ball ? sw.ball.z : h.z;
      let aimedHole = null;
      let bestAng = maxAngleRad;

      for (const hole of COURSE.HOLES) {
        if (!isHoleActive(world, hole.n)) continue;
        const angToCup = Math.abs(angleDiff(camYaw, yawTo(ox, oz, hole.cup.x, hole.cup.z)));
        const angToGreen = Math.abs(angleDiff(camYaw, yawTo(ox, oz, hole.green.x, hole.green.z)));
        const ang = Math.min(angToCup, angToGreen);
        if (ang <= bestAng) {
          bestAng = ang;
          aimedHole = hole;
        }
      }

      if (aimedHole) {
        const greenDist = Math.hypot(aimedHole.green.x - ox, aimedHole.green.z - oz);
        const cupDist = Math.hypot(aimedHole.cup.x - ox, aimedHole.cup.z - oz);
        const toPct = (d) => Math.max(0, Math.min(100, ((d - sc.minDist) / (sc.maxDist - sc.minDist)) * 100));

        const gPct = toPct(greenDist).toFixed(1);
        const cPct = toPct(cupDist).toFixed(1);
        const gLo = toPct(greenDist - aimedHole.green.r);
        const gHi = toPct(greenDist + aimedHole.green.r);

        const isGold = world.goldenPin === aimedHole.n;
        this._setText('swingTgt', this.els.swingTarget, `${isGold ? '★ ' : ''}HOLE ${aimedHole.n} · ${Math.round(cupDist)}m`);
        this._setStyle('swingGL', this.els.swingGreen, 'left', `${gLo.toFixed(1)}%`);
        this._setStyle('swingGW', this.els.swingGreen, 'width', `${Math.max(2, gHi - gLo).toFixed(1)}%`);
        this._setHidden('swingGH', this.els.swingGreen, false);

        this._setStyle('swingTL', this.els.swingTick, 'left', `${gPct}%`);
        this._setHidden('swingTH', this.els.swingTick, false);

        this._setStyle('swingCL', this.els.swingCup, 'left', `${cPct}%`);
        this._setHidden('swingCH', this.els.swingCup, false);
      } else {
        this._setText('swingTgt', this.els.swingTarget, '');
        this._setHidden('swingGH', this.els.swingGreen, true);
        this._setHidden('swingTH', this.els.swingTick, true);
        this._setHidden('swingCH', this.els.swingCup, true);
      }
    } else {
      this._setHidden('swingBoxH', this.els.swingBox, true);
      const swingCd = Math.max(h.swingCd || 0, (h.swingCdUntil || -1) - world.time);
      const canSwing = !spectating && !h.tagged && !abilitiesBlocked && nearbyBall && !h.mounted && !h.airborne;
      if (canSwing && swingCd > 0.1) {
        this._setText('promptTxt', this.els.prompt, `SWING READY IN ${Math.ceil(swingCd)}s`);
        this._setClass('promptBerserk', this.els.prompt, 'berserk-prompt', false);
        this._setHidden('promptH', this.els.prompt, false);
      } else if (canSwing) {
        this._setText('promptTxt', this.els.prompt, isTouch ? 'HOLD & DRAG SWING TO HIT' : 'HOLD [E] TO SWING');
        this._setClass('promptBerserk', this.els.prompt, 'berserk-prompt', false);
        this._setHidden('promptH', this.els.prompt, false);
      } else if (canActivate && !isTouch) {
        this._setText('promptTxt', this.els.prompt, 'PRESS [B] — VIKING BERSERKER READY!');
        this._setClass('promptBerserk', this.els.prompt, 'berserk-prompt', true);
        this._setHidden('promptH', this.els.prompt, false);
      } else {
        this._setHidden('promptH', this.els.prompt, true);
      }
    }

    // Reveal Marshal marker (post-hit 1.5 s reveal; kept per §D.4)
    const revealed =
      world.marshal &&
      world.marshal.revealedUntil > world.time &&
      marshalScreenPos &&
      marshalScreenPos.inFront;

    if (revealed) {
      this._setHidden('revealH', this.els.reveal, false);
      this._setStyle('revealX', this.els.reveal, 'left', `${marshalScreenPos.x.toFixed(1)}px`);
      this._setStyle('revealY', this.els.reveal, 'top', `${marshalScreenPos.y.toFixed(1)}px`);
      const dist = Math.round(Math.hypot(world.marshal.x - h.x, world.marshal.z - h.z));
      this._setText('revealTag', this.els.revealTag, `${mTitle} · ${dist}m`);
    } else {
      this._setHidden('revealH', this.els.reveal, true);
    }

    return {
      freeze: Boolean(hornActive),
      berserk: wantBerserkBanner,
      itch: Boolean(itchLow && !spectating),
    };
  }

  _updateMarshal(world, { nearbyCart, isTouch, now }) {
    const m = world.marshal;
    if (!m) return;

    this._setStyle('bVigOp', this.els.berserkVig, 'opacity', '0');

    // §C / §D.15: Marshal stun overlay (from Berserker tackle)
    const stunned = Number.isFinite(m.stunnedUntil) && world.time < m.stunnedUntil;
    this._setHidden('stunOvH', this.els.stunOv, !stunned);
    if (stunned) {
      const rem = Math.max(0, m.stunnedUntil - world.time);
      this._setText('stunTitle', this.els.stunTitle, `TACKLED! STUNNED ${rem.toFixed(1)}s`);
    }

    const zooming = Boolean(m.zoom) && !m.inCart && !stunned && world.phase === 'play';
    this._setHidden('zoomOvH', this.els.zoomOv, !zooming);
    this._setHidden('crossH', this.els.crosshair, Boolean(m.inCart) || stunned || world.phase === 'teeoff');
    this._setClass('crossHit', this.els.crosshair, 'hit', now < this.hitMarkerUntil);

    const spPct = Math.round(Math.max(0, Math.min(100, ((m.sprintLeft ?? CONFIG.marshal.sprintSeconds) / CONFIG.marshal.sprintSeconds) * 100)));
    this._setText('sprintV', this.els.sprintV, `${spPct}%`);
    this._setStyle('sprintW', this.els.sprintF, 'width', `${spPct}%`);

    const rel = Math.max(0, m.reload || 0);
    const relPct = rel > 0 ? Math.round(Math.max(0, 100 - (rel / CONFIG.marshal.launcher.reload) * 100)) : 100;
    const relTxt = stunned ? 'STUNNED' : (m.inCart ? 'IN CART' : (rel > 0.04 ? `RELOAD ${rel.toFixed(1)}s` : `${m.shots} READY`));
    this._setText('reloadV', this.els.reloadV, relTxt);
    this._setStyle('reloadW', this.els.reloadF, 'width', `${relPct}%`);

    const hornCd = Math.max(0, m.hornCd || 0);
    const hornSec = Math.ceil(hornCd);
    this._setClass('abHornCd', this.els.abHorn, 'cd', hornCd > 0.05 || stunned);
    this._setClass('abHornRdy', this.els.abHorn, 'ready', hornCd <= 0.05 && !stunned);
    this._setText('abHornT', this.els.abHornT, hornCd > 0.05 ? `HORN ${hornSec}s` : 'HORN');

    const replant = Math.max(0, m.flagT || 0);
    const replantSec = Math.ceil(replant);
    const flagsLeft = m.flagsLeft ?? 0;
    this._setText('abFlagT', this.els.abFlagT, replant > 0.05 ? `FLAG ${replantSec}s` : `FLAG (${flagsLeft})`);
    this._setClass('abFlagCd', this.els.abFlag, 'cd', replant > 0.05 || stunned || Boolean(m.inCart));
    this._setClass('abFlagRdy', this.els.abFlag, 'ready', replant <= 0.05 && !stunned && !m.inCart);

    this._setClass('abCartAct', this.els.abCart, 'active', Boolean(m.inCart));
    this._setText('abCartT', this.els.abCartT, m.inCart ? 'EXIT CART' : 'CART');

    this._setClass('abZoomAct', this.els.abZoom, 'active', zooming);

    // Touch labels (zero innerHTML!)
    this._setClass('tbHornCd', this.els.tbHorn, 'cd', hornCd > 0.05 || stunned);
    this._setText('tbHornCdTxt', this.els.tbHornCd, hornCd > 0.05 ? `${hornSec}s` : '');
    this._setClass('tbFlagCd', this.els.tbFlag, 'cd', replant > 0.05 || stunned || Boolean(m.inCart));
    this._setText('tbFlagCdTxt', this.els.tbFlagCd, replant > 0.05 ? `${replantSec}s` : String(flagsLeft));
    this._setClass('tbCartAct', this.els.tbCart, 'active', Boolean(m.inCart));
    this._setText('tbCartLbl', this.els.tbCartLbl, m.inCart ? 'EXIT' : 'CART');

    if (world.phase === 'play' && !stunned) {
      if (m.inCart) {
        this._setText(
          'promptTxt',
          this.els.prompt,
          isTouch ? 'DRIVING CART · TAP EXIT' : 'W/S DRIVE · A/D STEER · [E] EXIT CART'
        );
        this._setHidden('promptH', this.els.prompt, false);
      } else if (nearbyCart) {
        this._setText(
          'promptTxt',
          this.els.prompt,
          isTouch ? 'TAP CART TO DRIVE' : 'PRESS [E] TO DRIVE GOLF CART'
        );
        this._setHidden('promptH', this.els.prompt, false);
      } else {
        this._setHidden('promptH', this.els.prompt, true);
      }
    } else {
      this._setHidden('promptH', this.els.prompt, true);
    }

    this._drawMinimap(world, now);
  }

  _updateCaptionsAndArcs(now, lx, lz, camYaw) {
    if (this.captions.length > 0) {
      this.captions = this.captions.filter((c) => c.expiresAt > now);
    }
    if (this.dirArcs.length > 0) {
      this.dirArcs = this.dirArcs.filter((a) => now - a.startedAt < a.duration);
    }

    const fx = Math.sin(camYaw);
    const fz = Math.cos(camYaw);
    const rx = -Math.cos(camYaw);
    const rz = Math.sin(camYaw);

    let capHtml = '';
    for (let i = 0; i < this.captions.length; i++) {
      const c = this.captions[i];
      const dx = c.x - lx;
      const dz = c.z - lz;
      const dist = Math.hypot(dx, dz);
      let arrow = '•';
      if (dist >= 2.0) {
        const fwdDot = dx * fx + dz * fz;
        const rightDot = dx * rx + dz * rz;
        let ang = Math.atan2(rightDot, fwdDot);
        if (ang < 0) ang += Math.PI * 2;
        const idx = Math.round(ang / (Math.PI / 4)) % 8;
        arrow = ARROWS[idx];
      }
      capHtml += `<div class="caption-item ${c.kind}"><span>${c.text}</span><span>${arrow}</span></div>`;
    }
    if (this._prev.capHtml !== capHtml) {
      this._prev.capHtml = capHtml;
      this.els.captions.innerHTML = capHtml;
    }

    let svg = '';
    if (this.dirArcs.length > 0) {
      const colorMap = {
        thwack: '#ffe31a',
        fart: '#7ee84b',
        yips: '#ff9f1a',
        horn: '#ff3b4f',
        cart: '#70a1ff',
        fore: '#ffc62f',
      };
      const bucket = Math.PI / 4; // §D.9: 8-direction (45°) coarsening for thwack
      for (let i = 0; i < this.dirArcs.length; i++) {
        const a = this.dirArcs[i];
        const dx = a.x - lx;
        const dz = a.z - lz;
        const dist = Math.hypot(dx, dz);
        if (dist < 2.5) continue;

        const fwdDot = dx * fx + dz * fz;
        const rightDot = dx * rx + dz * rz;
        let screenAng = Math.atan2(-fwdDot, rightDot);
        let span = 0.28;
        if (a.kind === 'thwack') {
          screenAng = Math.round(screenAng / bucket) * bucket;
          span = 0.35;
        }
        const t = (now - a.startedAt) / a.duration;
        const alpha = Math.max(0, 1 - t);
        const r = 34;
        const a0 = screenAng - span;
        const a1 = screenAng + span;
        const x0 = 50 + Math.cos(a0) * r;
        const y0 = 50 + Math.sin(a0) * r;
        const x1 = 50 + Math.cos(a1) * r;
        const y1 = 50 + Math.sin(a1) * r;
        const col = colorMap[a.kind] || '#ffe31a';
        svg += `<path d="M ${x0.toFixed(1)} ${y0.toFixed(1)} A ${r} ${r} 0 0 1 ${x1.toFixed(1)} ${y1.toFixed(1)}" fill="none" stroke="${col}" stroke-width="1.35" stroke-linecap="round" opacity="${(alpha * 0.85).toFixed(2)}"/>`;
      }
    }
    if (this._prev.arcSvg !== svg) {
      this._prev.arcSvg = svg;
      this.els.arcs.innerHTML = svg;
    }
  }
}

export default HudUI;
