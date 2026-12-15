/* Shared post-game feedback dialog for Best Life, Master Maze, On Guard & Stac-Tac-Toe.
   Zero dependencies; injects its own scoped styles and theme tokens once.
   Submits to Firebase Realtime Database (/feedback/<cid>.json) when configured, with local backup + copy fallback. */
(function () {
  'use strict';

  var GAMES = [
    { id: 'bl', name: 'Best Life' },
    { id: 'mm', name: 'Master Maze' },
    { id: 'og', name: 'On Guard' },
    { id: 'stt', name: 'Stac-Tac-Toe' }
  ];
  var RATINGS = [
    { v: 1, label: 'Rough' },
    { v: 2, label: 'Meh' },
    { v: 3, label: 'Good' },
    { v: 4, label: 'Great' },
    { v: 5, label: 'Loved it' }
  ];
  var TOPICS = ['Gameplay', 'Controls', 'Design', 'Bug', 'Idea'];
  var MAX_NOTE = 600;
  var MAX_NAME = 40;
  var COOLDOWN_MS = 12000;

  var CSS = [
    '.blfb-backdrop{position:fixed;inset:0;margin:0;border:0;width:100%;height:100%;max-height:none;max-width:none;z-index:9999;display:flex;align-items:center;justify-content:center;padding:max(14px,env(safe-area-inset-top)) max(14px,env(safe-area-inset-right)) max(14px,env(safe-area-inset-bottom)) max(14px,env(safe-area-inset-left));background:rgba(7,8,16,.76);-webkit-backdrop-filter:blur(7px);backdrop-filter:blur(7px);opacity:0;transition:opacity .2s ease;box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}',
    '.blfb-backdrop::backdrop{background:transparent}',
    '.blfb-backdrop.open{opacity:1}',
    '.blfb-backdrop[hidden]{display:none !important}',
    '.blfb-card{--fb-bg:#1c1e58;--fb-card:#141545;--fb-fg:#fff;--fb-muted:rgba(255,255,255,.72);--fb-line:rgba(255,255,255,.18);--fb-acc:#ffe31a;--fb-acc-fg:#1d1c4d;--fb-acc-soft:rgba(255,227,26,.16);--fb-input:#0f1038;position:relative;width:min(460px,100%);max-height:100%;overflow-y:auto;overscroll-behavior:contain;touch-action:pan-y pinch-zoom;scroll-padding:12px;-webkit-overflow-scrolling:touch;background:var(--fb-bg);color:var(--fb-fg);border:1.5px solid var(--fb-line);border-radius:18px;padding:22px 20px 20px;box-shadow:0 28px 70px rgba(0,0,0,.62),inset 0 1px 0 rgba(255,255,255,.08);transform:translateY(12px) scale(.98);transition:transform .24s cubic-bezier(.16,1,.3,1);box-sizing:border-box;text-align:left}',
    '.blfb-backdrop.open .blfb-card{transform:none}',
    '.blfb-card[data-theme="mm"]{--fb-bg:#161618;--fb-card:#0f0f11;--fb-fg:#f3ebda;--fb-muted:#b9b09e;--fb-line:#3a3a40;--fb-acc:#e2651e;--fb-acc-fg:#130c07;--fb-acc-soft:rgba(226,101,30,.18);--fb-input:#0c0c0e}',
    '.blfb-card[data-theme="og"]{--fb-bg:#141720;--fb-card:#0e1017;--fb-fg:#f4f5f8;--fb-muted:#a4abbc;--fb-line:rgba(255,255,255,.16);--fb-acc:#ff2a3d;--fb-acc-fg:#fff;--fb-acc-soft:rgba(255,42,61,.18);--fb-input:#0b0d13}',
    '.blfb-card[data-theme="stt"]{--fb-bg:#18191d;--fb-card:#111215;--fb-fg:#f2eee4;--fb-muted:#b7b1a4;--fb-line:#373940;--fb-acc:#ffdc14;--fb-acc-fg:#121316;--fb-acc-soft:rgba(255,220,20,.16);--fb-input:#0e0f12}',
    '.blfb-card *,.blfb-card *::before,.blfb-card *::after{box-sizing:border-box}',
    '.blfb-x{position:absolute;top:14px;right:14px;width:36px;height:36px;border:1px solid var(--fb-line);border-radius:10px;background:rgba(255,255,255,.06);color:var(--fb-fg);display:grid;place-items:center;cursor:pointer;padding:0;transition:background .15s ease,transform .1s ease}',
    '.blfb-x:hover{background:rgba(255,255,255,.14)}',
    '.blfb-x:active{transform:scale(.95)}',
    '.blfb-x:focus-visible,.blfb-pill:focus-visible,.blfb-rate:focus-visible,.blfb-submit:focus-visible,.blfb-ghost:focus-visible,.blfb-ta:focus-visible,.blfb-inp:focus-visible{outline:2px solid var(--fb-acc);outline-offset:2px}',
    '.blfb-kicker{margin:0 0 6px;font:700 11px/1 system-ui,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:var(--fb-acc)}',
    '.blfb-title{margin:0 36px 6px 0;font:800 22px/1.15 system-ui,sans-serif;color:var(--fb-fg);letter-spacing:-.01em}',
    '.blfb-sub{margin:0 0 16px;font:500 13.5px/1.4 system-ui,sans-serif;color:var(--fb-muted)}',
    '.blfb-lbl{display:flex;align-items:center;justify-content:space-between;margin:14px 0 7px;font:700 11px/1 system-ui,sans-serif;letter-spacing:.1em;text-transform:uppercase;color:var(--fb-muted)}',
    '.blfb-choices>.blfb-lbl:first-child{margin-top:0}',
    '.blfb-row{display:flex;flex-wrap:wrap;gap:6px}',
    '.blfb-pill{appearance:none;border:1px solid var(--fb-line);background:var(--fb-card);color:var(--fb-fg);border-radius:999px;min-height:36px;padding:6px 12px;font:700 12.5px/1 system-ui,sans-serif;cursor:pointer;transition:background .15s ease,border-color .15s ease,color .15s ease,transform .1s ease}',
    '.blfb-pill:hover{border-color:var(--fb-acc)}',
    '.blfb-pill[aria-pressed="true"]{background:var(--fb-acc);border-color:var(--fb-acc);color:var(--fb-acc-fg)}',
    '.blfb-rates{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px}',
    '.blfb-rate{appearance:none;border:1px solid var(--fb-line);background:var(--fb-card);color:var(--fb-fg);border-radius:10px;min-height:48px;padding:6px 4px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;cursor:pointer;transition:background .15s ease,border-color .15s ease,color .15s ease,transform .1s ease}',
    '.blfb-rate b{font:800 15px/1 system-ui,sans-serif}',
    '.blfb-rate span{font:600 10.5px/1 system-ui,sans-serif;color:var(--fb-muted)}',
    '.blfb-rate:hover{border-color:var(--fb-acc)}',
    '.blfb-rate[aria-pressed="true"]{background:var(--fb-acc);border-color:var(--fb-acc);color:var(--fb-acc-fg)}',
    '.blfb-rate[aria-pressed="true"] span{color:var(--fb-acc-fg);opacity:.85}',
    '.blfb-ta,.blfb-inp{user-select:text;-webkit-user-select:text;display:block;width:100%;border:1px solid var(--fb-line);border-radius:11px;background:var(--fb-input);color:var(--fb-fg);font:500 16px/1.4 system-ui,sans-serif;padding:10px 12px;resize:vertical;transition:border-color .15s ease}',
    '.blfb-ta{min-height:86px;max-height:190px}',
    '.blfb-inp{min-height:42px}',
    '.blfb-ta::placeholder,.blfb-inp::placeholder{color:var(--fb-muted);opacity:.62}',
    '.blfb-ta:focus,.blfb-inp:focus{border-color:var(--fb-acc);outline:none}',
    '.blfb-err{margin:10px 0 0;font:600 12.5px/1.35 system-ui,sans-serif;color:#ff8478}',
    '.blfb-err:empty{display:none}',
    '.blfb-actions{display:flex;flex-wrap:wrap;gap:9px;margin-top:16px}',
    '.blfb-submit{flex:1;appearance:none;border:0;border-radius:11px;min-height:46px;padding:10px 16px;background:var(--fb-acc);color:var(--fb-acc-fg);font:800 14.5px/1 system-ui,sans-serif;letter-spacing:.03em;cursor:pointer;transition:filter .15s ease,transform .1s ease,opacity .15s ease}',
    '.blfb-submit:hover:not(:disabled){filter:brightness(1.06)}',
    '.blfb-submit:active:not(:disabled){transform:translateY(1px)}',
    '.blfb-submit:disabled{opacity:.55;cursor:default}',
    '.blfb-ghost{appearance:none;border:1px solid var(--fb-line);border-radius:11px;min-height:46px;padding:10px 15px;background:transparent;color:var(--fb-fg);font:700 13.5px/1 system-ui,sans-serif;cursor:pointer;transition:background .15s ease}',
    '.blfb-ghost:hover{background:rgba(255,255,255,.08)}',
    '.blfb-done{text-align:center;padding:14px 4px 6px}',
    '.blfb-check{width:54px;height:54px;border-radius:50%;margin:0 auto 12px;display:grid;place-items:center;background:var(--fb-acc-soft);border:2px solid var(--fb-acc);color:var(--fb-acc)}',
    '.blfb-done h3{margin:0 0 6px;font:800 21px/1.15 system-ui,sans-serif;color:var(--fb-fg)}',
    '.blfb-done p{margin:0 0 16px;font:500 13.5px/1.45 system-ui,sans-serif;color:var(--fb-muted)}',
    '.blfb-done .blfb-actions{justify-content:center}',
    '.blfb-done .blfb-ta{margin-bottom:12px}',
    '.blfb-row[aria-label="Which game"]{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}',
    '@media (max-width:400px){.blfb-card{padding:18px 15px 16px}.blfb-rate span{font-size:9.5px}}',
    '@media (max-width:420px){.blfb-pill{padding:6px 9px}.blfb-rates{gap:4px}.blfb-rate{padding-inline:1px}}',
    '@media (max-height:760px){.blfb-card{padding:15px}.blfb-title{font-size:19px}.blfb-sub{margin-bottom:10px}.blfb-lbl{margin:10px 0 5px}.blfb-ta{min-height:68px;padding:7px 10px}.blfb-actions{margin-top:10px}}',
    '@media (min-width:600px) and (max-height:530px){.blfb-card{width:min(760px,100%)}#blfbForm{display:grid;grid-template-columns:1fr 1fr;column-gap:16px;align-items:start}.blfb-message>.blfb-lbl:first-child{margin-top:0}.blfb-ta{min-height:80px}.blfb-kicker{display:none}.blfb-card .blfb-pill{min-height:32px;padding:5px 8px}.blfb-card .blfb-row{gap:4px}}',
    '@media (max-width:420px) and (max-height:620px){.blfb-kicker{display:none}.blfb-card{padding:13px}.blfb-pill{min-height:32px;padding:5px 7px}.blfb-lbl{margin:7px 0 4px}.blfb-ta{min-height:58px;padding:5px 8px}.blfb-sub{margin:0 24px 8px 0;font-size:12px}.blfb-title{font-size:17px}.blfb-rate{min-height:42px}.blfb-inp{min-height:36px;padding:6px 10px}}',
    '@media (prefers-reduced-motion:reduce){.blfb-backdrop,.blfb-card{transition:none}}'
  ].join('\n');

  var styleInjected = false;
  var rootEl = null;
  var cardEl = null;
  var state = {
    open: false,
    fromGame: 'bl',
    game: 'bl',
    theme: 'bl',
    mode: '',
    detail: '',
    rating: 0,
    topic: '',
    sending: false,
    returnFocus: null,
    lastCopyText: ''
  };

  function injectStyles() {
    if (styleInjected) return;
    styleInjected = true;
    var st = document.createElement('style');
    st.id = 'blfb-styles';
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  function esc(s) {
    return String(s || '').replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function gameLabel(id) {
    for (var i = 0; i < GAMES.length; i++) if (GAMES[i].id === id) return GAMES[i].name;
    return 'Best Life';
  }

  function isTestEnv() {
    return !/^(www\.)?(bestlifecards\.com|bestlifecardgame\.us)$/i.test(location.hostname) ||
      /[?&](fast|test)\b/.test(location.search) || !!navigator.webdriver;
  }

  function deviceKind() {
    var coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    return coarse || window.innerWidth <= 768 ? 'mobile' : 'desktop';
  }

  function readLog() {
    try {
      var list = JSON.parse(localStorage.getItem('bl-feedback-log') || '[]');
      if (Array.isArray(list)) return list;
    } catch (e) {}
    return [];
  }

  function saveLocalCopy(entry, updateOnly) {
    try {
      var list = readLog();
      var idx = -1;
      for (var i = 0; i < list.length; i++) {
        if (list[i] && list[i]._cid && list[i]._cid === entry._cid) { idx = i; break; }
      }
      if (idx >= 0) list[idx] = entry;
      else if (updateOnly) return false;
      else list.unshift(entry);
      localStorage.setItem('bl-feedback-log', JSON.stringify(list.slice(0, 40)));
      return true;
    } catch (e) { return false; }
  }

  // Reuse the original submission ID for every attempt. Firebase permits
  // creation only, so simultaneous tabs or a lost response cannot overwrite it.
  var sending = new Set();
  async function deliver(entry) {
    var cfg = window.BL_FIREBASE;
    var id = entry.cid;
    if (!cfg || !cfg.databaseURL || isTestEnv() || entry._test || sending.has(id) ||
        typeof id !== 'string' || !/^[a-z0-9-]{1,48}$/.test(id) || id !== entry._cid) return false;
    sending.add(id);
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, 10000);
    try {
      var payload = { cid: id, t: { '.sv': 'timestamp' } };
      ['game', 'from', 'mode', 'detail', 'rating', 'topic', 'note', 'name', 'device', 'vp']
        .forEach(function (key) { payload[key] = entry[key]; });
      var response = await fetch(cfg.databaseURL + '/feedback/' + id + '.json', {
        method: 'PUT', signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!response.ok) return false;
      entry._synced = true;
      saveLocalCopy(entry, true);
      return true;
    } catch (e) {
      return false;
    } finally {
      clearTimeout(timer);
      sending.delete(id);
    }
  }

  var retrying = false;
  async function retryPending() {
    if (retrying || isTestEnv() || navigator.onLine === false) return;
    retrying = true;
    try {
      var list = readLog().slice(0, 40);
      for (var entry of list) {
        if (navigator.onLine === false) break;
        if (entry && entry._synced === false) await deliver(entry);
      }
    } finally {
      retrying = false;
    }
  }

  window.addEventListener('online', retryPending);
  window.addEventListener('pageshow', function (event) {
    if (event.persisted) retryPending();
  });
  retryPending();

  var lastSend = 0;
  function readCooldownLeft() {
    var now = Date.now();
    try {
      var saved = Number(localStorage.getItem('bl-feedback-last'));
      if (saved <= now && saved > lastSend) lastSend = saved;
    } catch (e) {}
    return lastSend <= now ? Math.max(0, COOLDOWN_MS - (now - lastSend)) : 0;
  }

  function buildFormHTML() {
    var gameBtns = GAMES.map(function (g) {
      return '<button type="button" class="blfb-pill" data-fb-game="' + g.id + '" aria-pressed="' + (state.game === g.id ? 'true' : 'false') + '">' + esc(g.name) + '</button>';
    }).join('');
    var rateBtns = RATINGS.map(function (r) {
      return '<button type="button" class="blfb-rate" data-fb-rate="' + r.v + '" aria-pressed="' + (state.rating === r.v ? 'true' : 'false') + '"><b>' + r.v + '</b><span>' + esc(r.label) + '</span></button>';
    }).join('');
    var topicBtns = TOPICS.map(function (t) {
      return '<button type="button" class="blfb-pill" data-fb-topic="' + esc(t) + '" aria-pressed="' + (state.topic === t ? 'true' : 'false') + '">' + esc(t) + '</button>';
    }).join('');

    return '<button type="button" class="blfb-x" data-fb-close aria-label="Close feedback">' +
      '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg></button>' +
      '<p class="blfb-kicker">Player Feedback</p>' +
      '<h2 class="blfb-title" id="blfbTitle">How was your game?</h2>' +
      '<p class="blfb-sub">Pick a rating or leave a note. Only the game team can read submissions online. A backup stays in this browser. Leave out personal details.</p>' +
      '<form id="blfbForm" novalidate>' +
        '<div class="blfb-choices"><div class="blfb-lbl"><span>Game</span></div>' +
        '<div class="blfb-row" role="group" aria-label="Which game">' + gameBtns + '</div>' +
        '<div class="blfb-lbl"><span>Rating</span></div>' +
        '<div class="blfb-rates" role="group" aria-label="Rating from 1 to 5">' + rateBtns + '</div>' +
        '<div class="blfb-lbl"><span>Topic (optional)</span></div>' +
        '<div class="blfb-row" role="group" aria-label="Feedback topic">' + topicBtns + '</div></div>' +
        '<div class="blfb-message"><label class="blfb-lbl" for="blfbNote"><span>Note</span><span id="blfbCount">0 / ' + MAX_NOTE + '</span></label>' +
        '<textarea class="blfb-ta" id="blfbNote" maxlength="' + MAX_NOTE + '" placeholder="What worked well? Anything clunky, confusing, or buggy?"></textarea>' +
        '<label class="blfb-lbl" for="blfbName"><span>Nickname (optional)</span></label>' +
        '<input class="blfb-inp" id="blfbName" type="text" maxlength="' + MAX_NAME + '" autocomplete="off" placeholder="Optional">' +
        '<p class="blfb-err" id="blfbErr" role="alert"></p>' +
        '<div class="blfb-actions">' +
          '<button type="submit" class="blfb-submit" id="blfbSubmit">Send feedback</button>' +
          '<button type="button" class="blfb-ghost" data-fb-close>Cancel</button>' +
        '</div>' +
      '</div></form>';
  }

  function buildDoneHTML(remoteOk, saved) {
    var msg = remoteOk
      ? 'Your feedback on ' + esc(gameLabel(state.game)) + ' was sent. Thanks for helping make these games better!'
      : saved ? 'Saved in this browser. We will try again automatically when you reconnect or return to the site.'
        : 'Could not send or save your feedback. Copy it before closing.';
    return '<button type="button" class="blfb-x" data-fb-close aria-label="Close feedback">' +
      '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg></button>' +
      '<div class="blfb-done">' +
        '<div class="blfb-check" aria-hidden="true"><svg width="26" height="26" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg></div>' +
        '<h3 id="blfbTitle">' + (remoteOk ? 'Thanks for the feedback!' : saved ? 'Saved on this device' : 'Feedback not saved') + '</h3>' +
        '<p>' + msg + '</p>' +
        '<div class="blfb-actions">' +
          (!remoteOk ? '<button type="button" class="blfb-ghost" id="blfbCopy">Copy note</button>' : '') +
          '<button type="button" class="blfb-ghost" id="blfbAnother">Another game</button>' +
          '<button type="button" class="blfb-submit" data-fb-close>Done</button>' +
        '</div>' +
      '</div>';
  }

  function ensureDOM() {
    if (rootEl) return;
    injectStyles();
    rootEl = document.createElement('dialog');
    rootEl.id = 'blFbModal';
    rootEl.className = 'blfb-backdrop';
    rootEl.setAttribute('role', 'dialog');
    rootEl.setAttribute('aria-modal', 'true');
    rootEl.setAttribute('aria-labelledby', 'blfbTitle');
    rootEl.hidden = true;

    cardEl = document.createElement('div');
    cardEl.className = 'blfb-card';
    cardEl.tabIndex = -1;
    rootEl.appendChild(cardEl);
    document.body.appendChild(rootEl);

    rootEl.addEventListener('cancel', function (e) { e.preventDefault(); close(); });
    rootEl.addEventListener('click', function (e) {
      if (e.target === rootEl) return close();
      var closeBtn = e.target.closest && e.target.closest('[data-fb-close]');
      if (closeBtn) return close();

      if (state.sending) return;
      var gBtn = e.target.closest && e.target.closest('[data-fb-game]');
      if (gBtn) {
        state.game = gBtn.getAttribute('data-fb-game');
        var gs = cardEl.querySelectorAll('[data-fb-game]');
        for (var i = 0; i < gs.length; i++) gs[i].setAttribute('aria-pressed', gs[i] === gBtn ? 'true' : 'false');
        return;
      }

      var rBtn = e.target.closest && e.target.closest('[data-fb-rate]');
      if (rBtn) {
        var rv = parseInt(rBtn.getAttribute('data-fb-rate'), 10) || 0;
        state.rating = state.rating === rv ? 0 : rv;
        var rs = cardEl.querySelectorAll('[data-fb-rate]');
        for (var j = 0; j < rs.length; j++) {
          rs[j].setAttribute('aria-pressed', parseInt(rs[j].getAttribute('data-fb-rate'), 10) === state.rating ? 'true' : 'false');
        }
        var err = cardEl.querySelector('#blfbErr');
        if (err) err.textContent = '';
        return;
      }

      var tBtn = e.target.closest && e.target.closest('[data-fb-topic]');
      if (tBtn) {
        var tv = tBtn.getAttribute('data-fb-topic') || '';
        state.topic = state.topic === tv ? '' : tv;
        var ts = cardEl.querySelectorAll('[data-fb-topic]');
        for (var k = 0; k < ts.length; k++) {
          ts[k].setAttribute('aria-pressed', ts[k].getAttribute('data-fb-topic') === state.topic ? 'true' : 'false');
        }
        return;
      }

      if (e.target.closest && e.target.closest('#blfbAnother')) {
        state.rating = 0;
        state.topic = '';
        cardEl.innerHTML = buildFormHTML();
        bindForm();
        cardEl.scrollTop = 0;
        var first = cardEl.querySelector('[data-fb-game]');
        if (first) first.focus();
        return;
      }

      var copyBtn = e.target.closest && e.target.closest('#blfbCopy');
      if (copyBtn && state.lastCopyText) {
        var text = state.lastCopyText;
        function manualCopy() {
          if (!cardEl.contains(copyBtn)) return;
          var field = document.createElement('textarea');
          field.className = 'blfb-ta';
          field.readOnly = true;
          field.setAttribute('aria-label', 'Copy feedback manually');
          field.value = text;
          copyBtn.parentNode.before(field);
          copyBtn.remove();
          field.focus();
          field.select();
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () {
            copyBtn.textContent = 'Copied!';
          }, manualCopy);
        } else {
          manualCopy();
        }
      }
    });

    // Keep keyboard typing & Escape completely isolated from underlying game hotkeys
    rootEl.addEventListener('keydown', function (e) {
      if (!state.open) return;
      e.stopPropagation();
      if (e.isComposing) return;
      if (e.key === 'Tab') {
        e.preventDefault();
        var buttons = Array.from(cardEl.querySelectorAll('button:enabled,textarea:enabled,input:enabled'));
        var i = buttons.indexOf(document.activeElement);
        var next = i < 0 ? (e.shiftKey ? buttons.length - 1 : 0) : (i + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length;
        (buttons[next] || cardEl).focus();
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
        return;
      }
    });
  }

  function bindForm() {
    var form = cardEl.querySelector('#blfbForm');
    var noteEl = cardEl.querySelector('#blfbNote');
    var nameEl = cardEl.querySelector('#blfbName');
    var countEl = cardEl.querySelector('#blfbCount');
    var errEl = cardEl.querySelector('#blfbErr');
    var subBtn = cardEl.querySelector('#blfbSubmit');

    if (noteEl && countEl) {
      noteEl.addEventListener('input', function () {
        countEl.textContent = noteEl.value.length + ' / ' + MAX_NOTE;
        if (errEl && errEl.textContent) errEl.textContent = '';
      });
    }
    if (!form) return;
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (state.sending) return;
      var note = (noteEl ? noteEl.value : '').trim().slice(0, MAX_NOTE);
      var name = (nameEl ? nameEl.value : '').trim().slice(0, MAX_NAME);
      if (!state.rating && !note) {
        if (errEl) errEl.textContent = 'Pick a rating or write a quick note before sending.';
        return;
      }
      var wait = readCooldownLeft();
      if (wait > 0) {
        if (errEl) errEl.textContent = 'Just sent — please wait ' + Math.ceil(wait / 1000) + 's before sending another.';
        return;
      }
      lastSend = Date.now();
      try { localStorage.setItem('bl-feedback-last', String(lastSend)); } catch (e) {}
      state.sending = true;
      if (subBtn) { subBtn.disabled = true; subBtn.textContent = 'Sending…'; }
      if (errEl) errEl.textContent = '';

      var payload = {
        cid: lastSend + '-' + Math.random().toString(36).slice(2, 12),
        game: state.game,
        from: state.fromGame,
        mode: state.game === state.fromGame ? String(state.mode || '').slice(0, 48) : '',
        detail: state.game === state.fromGame ? String(state.detail || '').slice(0, 64) : '',
        rating: state.rating || 0,
        topic: state.topic || '',
        note: note,
        name: name,
        device: deviceKind(),
        vp: window.innerWidth + 'x' + window.innerHeight
      };
      var localEntry = Object.assign({}, payload, { t: lastSend, _cid: payload.cid, _synced: false, _test: isTestEnv() });
      state.lastCopyText = [
        gameLabel(state.game) + ' Feedback' + (state.rating ? ' (' + state.rating + '/5)' : ''),
        state.topic ? 'Topic: ' + state.topic : '',
        payload.mode ? 'Mode: ' + payload.mode : '',
        note ? note : '',
        name ? '— ' + name : ''
      ].filter(Boolean).join('\n');

      var saved = saveLocalCopy(localEntry);
      function finish(ok) {
        // A slow response must never replace a newly opened form.
        if (!state.open || !cardEl.contains(form)) return;
        state.sending = false;
        cardEl.innerHTML = buildDoneHTML(ok, saved);
        cardEl.scrollTop = 0;
        cardEl.querySelector('[data-fb-close].blfb-submit').focus();
      }
      noteEl.readOnly = nameEl.readOnly = true;
      deliver(localEntry).then(finish);
    });
  }

  function fitViewport() {
    var v = window.visualViewport;
    if (!v || !state.open) return;
    rootEl.style.top = v.offsetTop + 'px';
    rootEl.style.height = v.height + 'px';
    if (cardEl.contains(document.activeElement)) document.activeElement.scrollIntoView({ block: 'nearest' });
  }

  function open(opts) {
    if (state.open) return;
    var o = opts || {};
    ensureDOM();
    var host = document.fullscreenElement || document.querySelector('.play-stage.fs') || document.body;
    if (rootEl.parentNode !== host) host.appendChild(rootEl);
    state.fromGame = GAMES.some(function (g) { return g.id === o.game; }) ? o.game : 'bl';
    state.game = state.fromGame;
    state.theme = o.theme || state.game;
    state.mode = o.mode || '';
    state.detail = o.detail || '';
    state.rating = 0;
    state.topic = '';
    state.sending = false;
    state.returnFocus = o.returnFocus || document.activeElement || null;
    state.open = true;

    cardEl.setAttribute('data-theme', state.theme);
    cardEl.innerHTML = buildFormHTML();
    bindForm();

    rootEl.hidden = false;
    cardEl.scrollTop = 0;
    if (rootEl.showModal) rootEl.showModal();
    else rootEl.setAttribute('open', '');
    if (window.visualViewport) {
      visualViewport.addEventListener('resize', fitViewport);
      visualViewport.addEventListener('scroll', fitViewport);
      fitViewport();
    }
    void rootEl.offsetWidth;
    rootEl.classList.add('open');

    var firstFocus = cardEl.querySelector('[data-fb-close]') || cardEl;
    if (firstFocus && firstFocus.focus) {
      try { firstFocus.focus({ preventScroll: true }); } catch (e) {}
    }
  }

  function close() {
    if (!rootEl || !state.open) return;
    state.open = false;
    state.lastCopyText = '';
    if (window.visualViewport) {
      visualViewport.removeEventListener('resize', fitViewport);
      visualViewport.removeEventListener('scroll', fitViewport);
    }
    if (rootEl.close) rootEl.close();
    else rootEl.removeAttribute('open');
    rootEl.classList.remove('open');
    rootEl.hidden = true;
    var rf = state.returnFocus;
    state.returnFocus = null;
    if (rf && rf.focus && document.contains(rf)) {
      try { rf.focus({ preventScroll: true }); } catch (e) {}
    }
  }

  window.BLFeedback = {
    open: open,
    close: close,
    isOpen: function () { return state.open; }
  };
})();
