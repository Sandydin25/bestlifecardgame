// MEDHAJ — Online multiplayer title screen (framed for live 3D hero lineup), How to Play,
// Settings, Pause, Tagged, and fallback End card.

import { marshalTitle } from './portraits.js';

const SETTINGS_KEY = 'medhaj_settings_v1';

// §D.2: Auto-low ONLY for touch-primary phones/tablets ((pointer: coarse) and (hover: none));
// never penalize touch-screen desktops/laptops with maxTouchPoints > 0.
function defaultGraphics() {
  if (typeof window === 'undefined') return 'high';
  const coarseNoHover =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse) and (hover: none)').matches;
  return coarseNoHover ? 'low' : 'high';
}

export const DEFAULT_SETTINGS = {
  graphics: defaultGraphics(),
  sound: true,
  sensitivity: 1.0,
  helmet: true,
  cartoonBlood: true,
};

export function loadSettings() {
  const defGfx = defaultGraphics();
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS, graphics: defGfx };
    const parsed = JSON.parse(raw);
    return {
      graphics: parsed.graphics === 'high' || parsed.graphics === 'low' ? parsed.graphics : defGfx,
      sound: typeof parsed.sound === 'boolean' ? parsed.sound : DEFAULT_SETTINGS.sound,
      sensitivity: clampNum(parsed.sensitivity, 0.3, 2.5, DEFAULT_SETTINGS.sensitivity),
      helmet: typeof parsed.helmet === 'boolean' ? parsed.helmet : DEFAULT_SETTINGS.helmet,
      cartoonBlood: typeof parsed.cartoonBlood === 'boolean' ? parsed.cartoonBlood : DEFAULT_SETTINGS.cartoonBlood,
    };
  } catch (_) {
    return { ...DEFAULT_SETTINGS, graphics: defGfx };
  }
}

export function saveSettings(s) {
  try {
    const clean = {
      graphics: s.graphics === 'high' || s.graphics === 'low' ? s.graphics : defaultGraphics(),
      sound: typeof s.sound === 'boolean' ? s.sound : DEFAULT_SETTINGS.sound,
      sensitivity: clampNum(s.sensitivity, 0.3, 2.5, DEFAULT_SETTINGS.sensitivity),
      helmet: typeof s.helmet === 'boolean' ? s.helmet : DEFAULT_SETTINGS.helmet,
      cartoonBlood: typeof s.cartoonBlood === 'boolean' ? s.cartoonBlood : DEFAULT_SETTINGS.cartoonBlood,
    };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(clean));
  } catch (_) {}
}

function clampNum(v, min, max, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

function formatTime(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export class MenuUI {
  constructor(root, callbacks = {}) {
    this.root = root;
    this.cb = callbacks || {};
    this.settings = loadSettings();
    this.mode = 'none'; // 'none' | 'title' | 'howto' | 'settings' | 'pause' | 'tagged' | 'end'
    this._returnTo = 'title';
  }

  hide() {
    this.mode = 'none';
    this.root.classList.add('hidden');
    this.root.innerHTML = '';
  }

  showTitle() {
    this.mode = 'title';
    this.root.classList.remove('hidden');
    // §D.13: Top logo + bottom action bar leave a clean window in the middle for the live 4-hero lineup
    this.root.innerHTML = `
      <div class="screen title-backdrop">
        <div class="title-wrap">
          <div class="title-hero-top">
            <div class="title-eyebrow">ONLINE MULTIPLAYER · 2–10 PLAYERS · MARSHAL ISAAC &amp; COLTIN VS MEDHAJ</div>
            <h1 class="title-logo">MEDHAJ</h1>
            <p class="title-sub">One human Marshal with a ball launcher. Everyone else hides among lifelike Medhaj clones and secretly plays golf to reach Par.</p>
          </div>

          <div class="title-hero-bottom">
            <div class="title-role-grid">
              <button class="btn btn-role btn-medhaj" data-act="create">
                <span class="btn-title">CREATE GAME</span>
                <span class="btn-sub">Host a room · Share 4-letter code · 2–10 players</span>
              </button>
              <button class="btn btn-role btn-marshal" data-act="join">
                <span class="btn-title">JOIN GAME</span>
                <span class="btn-sub">Enter a room code · Jump into the course</span>
              </button>
            </div>

            <div class="title-util-row">
              <button class="btn btn-secondary" data-act="howto">HOW TO PLAY</button>
              <button class="btn btn-secondary" data-act="settings">SETTINGS</button>
            </div>
          </div>
        </div>
      </div>
    `;

    this._wire({
      create: () => this.cb.onCreate?.(),
      join: () => this.cb.onJoin?.(),
      howto: () => {
        this._returnTo = 'title';
        if (this.cb.onHowTo) this.cb.onHowTo();
        else this.showHowTo();
      },
      settings: () => {
        this._returnTo = 'title';
        if (this.cb.onSettings) this.cb.onSettings();
        else this.showSettings();
      },
    });
  }

  showHowTo() {
    this.mode = 'howto';
    this.root.classList.remove('hidden');
    this.root.innerHTML = `
      <div class="screen dim-backdrop">
        <div class="panel htp-panel">
          <div class="panel-header">
            <h2>HOW TO PLAY</h2>
            <button class="icon-close" data-act="close" aria-label="Close">✕</button>
          </div>

          <div class="htp-grid">
            <div class="role-card marshal">
              <h3>MARSHAL ISAAC / COLTIN (1 HUNTER)</h3>
              <ul>
                <li><strong>Pick your look in the lobby:</strong> play as <strong>MARSHAL ISAAC</strong> or <strong>MARSHAL COLTIN</strong> when it's your turn to hunt. Wait out the 8 s Tee-Off facing the clubhouse wall while real Medhajs scatter.</li>
                <li><strong>Spot human tells:</strong> clones never fart, freeze on your Air Horn, and their fake shanks never raise the team score.</li>
                <li><strong>Make shots count:</strong> tagging a real Medhaj refunds <strong>+1 shot</strong>; bonking a clone wastes ammo and scatters nearby clones on ponies. Plant Spotter Flags (<strong>1</strong>) and drive Golf Carts (<strong>E</strong> — W/S drive, A/D steer).</li>
              </ul>
            </div>

            <div class="role-card medhaj">
              <h3>MEDHAJ (1–9 HIDERS)</h3>
              <ul>
                <li><strong>Blend into the crowd:</strong> real teammates are <em>not</em> marked — everyone looks identical to the clones, so move smoothly, crouch on hills, and act natural.</li>
                <li><strong>Secretly reach Par:</strong> sink golf shots before time runs out (or survive until the Marshal runs dry). Score on every active hole to unlock <strong>Viking Berserker</strong>!</li>
                <li><strong>Bonked = Spectator:</strong> tagged players spectate surviving teammates with ground rings &amp; name badges until next round.</li>
              </ul>
            </div>
          </div>

          <div class="controls-box">
            <div><strong>Medhaj (PC):</strong> WASD move · Mouse orbit · Shift (hold) Mini Horse · C crouch · 1–4 emotes · E (hold &amp; release) Swing · F Fart Jump · Q FORE! · B Viking Berserker · Esc menu</div>
            <div style="margin-top:5px"><strong>Marshal (PC):</strong> WASD move (W/S &amp; A/D in Cart) · Shift sprint · Mouse look · LMB Fire · RMB (hold) 3× Binoculars · Space Air Horn · 1 Spotter Flag · E Cart · Esc menu</div>
            <div style="margin-top:5px"><strong>Spectator:</strong> NEXT button or Space / Tab / ← → to switch targets · Mouse drag to orbit · Scroll to zoom</div>
            <div style="margin-top:5px"><strong>Touch:</strong> Left joystick · Drag right side to look · Hold &amp; drag SWING to aim (or aim with second finger) · Tap/hold role buttons</div>
          </div>

          <div class="rules-grid">
            <div class="rule-card">
              <h4>GOLF</h4>
              <ul>
                <li>Hold <strong>E</strong> (or drag <strong>SWING</strong>) within 1.5 m of a ball (6 s cooldown) for 0.35–1.25 s to aim 8–60 m with a private landing preview.</li>
                <li>Green <strong>+1</strong>, within 2 m of cup <strong>+2 Birdie</strong>, cup-in <strong>+3 Ace</strong>. At 1:00 left the <strong>Golden Pin</strong> doubles points (golden ace <strong>+6</strong>) and gives the Marshal <strong>+1 shot</strong>.</li>
                <li>Every real hit grants <strong>+25 stamina</strong>, refills Itch, and reveals the Marshal for <strong>1.5 s</strong>; observers only see the trail after 7 m.</li>
              </ul>
            </div>

            <div class="rule-card">
              <h4>VIKING BERSERKER</h4>
              <ul>
                <li>Score personally on <strong>every active hole</strong> (watch your private ①②③ pips) to unlock <strong>B / BERSERK</strong> (once per round).</li>
                <li><strong>1 s roar</strong> scatters clones, then <strong>10 s</strong> as a 1.6× glowing Viking (6 m/s) shown on the Marshal's minimap. First shot bounces off armor (shot refunded); tackling stuns the Marshal 2.5 s &amp; strips −1 shot!</li>
                <li>Counterplay: Sprint (6.5) or Cart (8) outrun him; Air Horn within 18 m roots him 1.5 s. Afterwards: <strong>8 s Exhausted</strong> slump.</li>
              </ul>
            </div>

            <div class="rule-card">
              <h4>GOLF ITCH</h4>
              <ul>
                <li>Drains 100→0 in <strong>75 s flat</strong> (staggered 50–75 s start); a private warning appears 10 s before empty.</li>
                <li>Hitting <em>any</em> real golf ball — even a quick decoy shank — refills your Itch back to 100.</li>
                <li>At 0 you get <strong>THE YIPS</strong>: an involuntary loud spasm-swing and "FORE!" yell every 6 s that leaks your direction.</li>
              </ul>
            </div>

            <div class="rule-card">
              <h4>FART JUMP</h4>
              <ul>
                <li>Press <strong>F</strong> (18 s cooldown) to blast ~5 m up and ~8 m forward in a loud green cloud.</li>
                <li>Vaults right over hedges and bushes; ripping one while mounted on a pony launches <strong>1.6× farther</strong>.</li>
                <li>Huge human tell: clones never fart, and clones within 10 m stop and stare straight at the spot.</li>
              </ul>
            </div>

            <div class="rule-card">
              <h4>MINI HORSE</h4>
              <ul>
                <li>Hold <strong>Shift / HORSE</strong> (0.25 s, needs ≥25 stamina) to gallop at <strong>9 m/s</strong> — clearly faster than the Marshal on foot.</li>
                <li>Stamina drains at 20/s (5 s ride) and regens at 15/s after 1 s; spooked clones ride horses too.</li>
                <li>The Marshal's <strong>Air Horn</strong> bucks every rider off their pony within 18 m.</li>
              </ul>
            </div>

            <div class="rule-card">
              <h4>FORE!</h4>
              <ul>
                <li>Press <strong>Q / FORE!</strong> (28 s cooldown) to shout across a <strong>20 m</strong> radius.</li>
                <li>Nearby clones (and real Medhajs) duck for ~0.6 s, then clones scatter on Mini Horses for 3 s for getaway cover.</li>
                <li>The 20 m ring is visible only to Medhajs — the Marshal only hears your directional shout.</li>
              </ul>
            </div>
          </div>

          <div class="panel-actions">
            <button class="btn btn-primary" data-act="close">GOT IT</button>
          </div>
        </div>
      </div>
    `;

    this._wire({
      close: () => (this._returnTo === 'pause' ? this.showPause() : this.showTitle()),
    });
  }

  showSettings() {
    this.mode = 'settings';
    this.root.classList.remove('hidden');
    const s = this.settings;

    this.root.innerHTML = `
      <div class="screen dim-backdrop">
        <div class="panel compact-settings">
          <div class="panel-header">
            <h2>SETTINGS</h2>
            <button class="icon-close" data-act="close" aria-label="Close">✕</button>
          </div>

          <div class="setting-row">
            <div class="setting-label">
              Graphics
              <span class="setting-sub">Ambient occlusion, bloom, sun shadows &amp; dense foliage (Low recommended on phones)</span>
            </div>
            <div class="seg-group" id="set-gfx">
              ${['high', 'low'].map((q) => `<button class="seg-btn ${s.graphics === q ? 'active' : ''}" data-gfx="${q}">${q}</button>`).join('')}
            </div>
          </div>

          <div class="setting-row">
            <div class="setting-label">
              Sound Effects
              <span class="setting-sub">Procedural Web Audio &amp; directional stereo panning</span>
            </div>
            <button id="set-sound" class="toggle-btn ${s.sound ? 'on' : ''}">${s.sound ? 'ON' : 'OFF'}</button>
          </div>

          <div class="setting-row">
            <div class="setting-label">
              Mouse Sensitivity
              <span class="setting-sub">Camera look &amp; orbit speed</span>
            </div>
            <div class="range-wrap">
              <input id="set-sens" type="range" min="0.3" max="2.5" step="0.1" value="${s.sensitivity.toFixed(1)}">
              <span class="range-val" id="val-sens">${s.sensitivity.toFixed(1)}×</span>
            </div>
          </div>

          <div class="setting-row">
            <div class="setting-label">
              Vikings Helmet
              <span class="setting-sub">Purple horned helmet on Medhaj &amp; clones</span>
            </div>
            <button id="set-helmet" class="toggle-btn ${s.helmet ? 'on' : ''}">${s.helmet ? 'ON' : 'OFF'}</button>
          </div>

          <div class="setting-row">
            <div class="setting-label">
              Cartoon Blood
              <span class="setting-sub">Goofy comic cherry splats on hits &amp; tackles</span>
            </div>
            <button id="set-blood" class="toggle-btn ${s.cartoonBlood !== false ? 'on' : ''}">${s.cartoonBlood !== false ? 'ON' : 'OFF'}</button>
          </div>

          <div class="panel-actions">
            <button class="btn btn-primary" data-act="close">DONE</button>
          </div>
        </div>
      </div>
    `;

    const commit = () => {
      saveSettings(this.settings);
      this.cb.onSettingsChange?.({ ...this.settings });
    };

    this.root.querySelectorAll('#set-gfx .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.cb.onClickSound?.();
        s.graphics = btn.dataset.gfx;
        this.root.querySelectorAll('#set-gfx .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
        commit();
      });
    });

    const soundBtn = this.root.querySelector('#set-sound');
    soundBtn.addEventListener('click', () => {
      s.sound = !s.sound;
      soundBtn.classList.toggle('on', s.sound);
      soundBtn.textContent = s.sound ? 'ON' : 'OFF';
      commit();
      if (s.sound) this.cb.onClickSound?.();
    });

    const sensInput = this.root.querySelector('#set-sens');
    const sensVal = this.root.querySelector('#val-sens');
    sensInput.addEventListener('input', () => {
      s.sensitivity = Number(sensInput.value);
      sensVal.textContent = `${s.sensitivity.toFixed(1)}×`;
      commit();
    });

    const helmetBtn = this.root.querySelector('#set-helmet');
    helmetBtn.addEventListener('click', () => {
      this.cb.onClickSound?.();
      s.helmet = !s.helmet;
      helmetBtn.classList.toggle('on', s.helmet);
      helmetBtn.textContent = s.helmet ? 'ON' : 'OFF';
      commit();
    });

    const bloodBtn = this.root.querySelector('#set-blood');
    bloodBtn.addEventListener('click', () => {
      this.cb.onClickSound?.();
      s.cartoonBlood = s.cartoonBlood === false;
      bloodBtn.classList.toggle('on', s.cartoonBlood);
      bloodBtn.textContent = s.cartoonBlood ? 'ON' : 'OFF';
      commit();
    });

    this._wire({
      close: () => (this._returnTo === 'pause' ? this.showPause() : this.showTitle()),
    });
  }

  showPause() {
    this.mode = 'pause';
    this.root.classList.remove('hidden');
    const hasRestart = typeof this.cb.onRestart === 'function';
    this.root.innerHTML = `
      <div class="screen dim-backdrop">
        <div class="panel compact-panel">
          <div class="panel-header">
            <h2>MENU</h2>
            <button class="icon-close" data-act="resume" aria-label="Resume">✕</button>
          </div>
          <p class="pause-note">Online match continues live in the background.</p>
          <div class="stack-btns">
            <button class="btn btn-primary" data-act="resume">RESUME</button>
            ${hasRestart ? '<button class="btn btn-purple" data-act="restart">RESTART ROUND</button>' : ''}
            <button class="btn btn-secondary" data-act="settings">SETTINGS</button>
            <button class="btn btn-secondary" data-act="howto">HOW TO PLAY</button>
            <button class="btn btn-secondary" data-act="quit">LEAVE GAME</button>
          </div>
        </div>
      </div>
    `;

    this._wire({
      resume: () => this.cb.onResume?.(),
      restart: () => this.cb.onRestart?.(),
      settings: () => { this._returnTo = 'pause'; this.showSettings(); },
      howto: () => { this._returnTo = 'pause'; this.showHowTo(); },
      quit: () => this.cb.onQuitToTitle?.(),
    });
  }

  showTagged({ aliveTeammates = 0, score = 0, par = 8, marshalVariant = null } = {}) {
    this.mode = 'tagged';
    this.root.classList.remove('hidden');
    const hasRematch = typeof this.cb.onRematch === 'function';
    const mTitle = marshalTitle(marshalVariant);
    this.root.innerHTML = `
      <div class="screen dim-backdrop">
        <div class="panel compact-panel">
          <h2 class="end-banner marshal">BONKED!</h2>
          <p class="end-reason">${mTitle} tagged you! Score: ${score} / ${par} · ${aliveTeammates} Medhaj${aliveTeammates === 1 ? '' : 's'} still out there.</p>
          <div class="stack-btns">
            <button class="btn btn-primary" data-act="spectate">SPECTATE ROUND</button>
            ${hasRematch ? '<button class="btn btn-purple" data-act="rematch">REMATCH</button>' : ''}
            <button class="btn btn-secondary" data-act="quit">LEAVE GAME</button>
          </div>
        </div>
      </div>
    `;

    this._wire({
      rematch: () => this.cb.onRematch?.(),
      spectate: () => this.cb.onSpectate?.(),
      quit: () => this.cb.onQuitToTitle?.(),
    });
  }

  showEnd(stats = {}) {
    this.mode = 'end';
    this.root.classList.remove('hidden');
    const winner = stats.result?.winner === 'medhajs' ? 'medhajs' : 'marshal';
    const mTitle = marshalTitle(stats.marshalVariant);
    const headline = winner === 'medhajs' ? 'MEDHAJS WIN!' : `${mTitle} WINS!`;
    const reason = stats.result?.reason || '';
    const hasRematch = typeof this.cb.onRematch === 'function';
    const timeLabel = winner === 'medhajs' ? formatTime(stats.elapsedPlay) : `${formatTime(stats.elapsedPlay)} (Final)`;

    this.root.innerHTML = `
      <div class="screen dim-backdrop">
        <div class="panel">
          <h2 class="end-banner ${winner}">${headline}</h2>
          <p class="end-reason">${escapeHtml(reason)}</p>

          <div class="stat-grid">
            <div class="stat-cell">
              <div class="stat-k">Team Score / Par</div>
              <div class="stat-v">${stats.teamScore ?? 0} / ${stats.par ?? 0}</div>
            </div>
            <div class="stat-cell">
              <div class="stat-k">${winner === 'medhajs' ? 'Time to Win' : 'Round Elapsed'}</div>
              <div class="stat-v">${timeLabel}</div>
            </div>
            <div class="stat-cell">
              <div class="stat-k">${mTitle} Shots Fired</div>
              <div class="stat-v">${stats.shotsFired ?? 0} <small style="font-size:14px;opacity:.7">(${stats.shotsLeft ?? 0} left)</small></div>
            </div>
            <div class="stat-cell">
              <div class="stat-k">Clones Bonked</div>
              <div class="stat-v">${stats.clonesBonked ?? 0}</div>
            </div>
            <div class="stat-cell">
              <div class="stat-k">Real Medhajs Tagged</div>
              <div class="stat-v">${stats.realsTagged ?? 0} / ${stats.totalReals ?? 0}</div>
            </div>
            <div class="stat-cell">
              <div class="stat-k">Farts Ripped</div>
              <div class="stat-v">${stats.fartsRipped ?? 0}</div>
            </div>
          </div>

          <div class="panel-actions" style="justify-content:center">
            ${hasRematch ? '<button class="btn btn-purple" data-act="rematch">NEXT ROUND</button>' : ''}
            <button class="btn btn-secondary" data-act="quit">LEAVE GAME</button>
          </div>
        </div>
      </div>
    `;

    this._wire({
      rematch: () => this.cb.onRematch?.(),
      quit: () => this.cb.onQuitToTitle?.(),
    });
  }

  _wire(handlers) {
    this.root.querySelectorAll('[data-act]').forEach((el) => {
      el.addEventListener('click', () => {
        this.cb.onClickSound?.();
        const fn = handlers[el.dataset.act];
        if (fn) fn();
      });
    });
  }
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export default MenuUI;
