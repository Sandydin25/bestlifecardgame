/* Best Life — a quick two-player round against "Smiley",
   plus shared board layout, center action spotlight, card pop-up, draw reveal,
   smooth 2D card animations, and full-screen helpers.
   Full 52-card Gold Edition deck: 48 Best Life cards + 4 Action cards. */
(function () {
  'use strict';
  const BL = window.BL;
  const { sleep, reduce } = BL.util;
  const $ = (s) => document.querySelector(s);
  const ACTION_ORDER = ['act_turn', 'act_take'];
  const isAction = (id) => BL.isAction(id);
  const cardInfo = (id) => BL.action(id) || BL.set(id);
  const NAME = (id) => cardInfo(id).name;
  const AN = (id) => (isAction(id) ? 'the' : /^[AEIOU]/.test(NAME(id)) ? 'an' : 'a');
  const ORDER = BL.SETS.map((s) => s.id);
  const ALL_ORDER = ORDER.concat(ACTION_ORDER);

  const stage = $('#playStage'), stageBar = $('#stageBar'), oboard = $('#oboard'), oCode = $('#oCode');
  const board = $('#board');
  const handYou = $('#handYou'), handThem = $('#handThem');
  const pileEl = $('#pile'), pileWrap = $('#pileWrap'), pileCount = $('#pileCount');
  const turnBanner = $('#turnBanner'), msg = $('#msg');
  const scoreYou = $('#scoreYou'), scoreThem = $('#scoreThem');
  const setsYou = $('#setsYou'), setsThem = $('#setsThem');
  const tagYou = $('#tagYou'), tagThem = $('#tagThem');
  const youInfo = $('#youInfo'), themInfo = $('#themInfo'), themBonus = $('#themBonus');
  const startScreen = $('#startScreen'), endScreen = $('#endScreen');

  for (let i = 0; i < 4; i++) pileEl.append(BL.card('money', { cls: 'down', label: false }));
  pileEl.setAttribute('aria-hidden', 'true');
  handThem.setAttribute('aria-hidden', 'true');
  board.tabIndex = -1;

  let G = null, gameId = 0, starting = false, kbd = false;
  // ?fast speeds everything up (used for automated play-testing)
  const SPEED = /[?&]fast\b/.test(location.search) ? 0.04 : 1;
  // Every pause checks the round is still the same one, so "Menu" mid-game stops Smiley cleanly.
  const ABORT = { abort: true };
  const T = (ms) => { const g = G; return sleep(ms * SPEED).then(() => { if (!g || G !== g) throw ABORT; }); };
  BL.D = (ms) => ms * SPEED;
  const D = (ms) => BL.D(ms);
  const sound = (k) => BL.sound && BL.sound(k);
  BL.touch = matchMedia('(hover: none)').matches;
  addEventListener('unhandledrejection', (e) => { if (e.reason === ABORT || (e.reason && e.reason.name === 'AbortError')) e.preventDefault(); });
  if (SPEED < 1) window.__BLG = () => G; // test hooks, only with ?fast

  /* ---------- shared helpers (used by both Solo and Online) ---------- */
  // WCAG AA (>= 5.1:1) chip colors matching each set's identity
  const CHIP_STYLE = {
    goals: { bg: '#c8202e', fg: '#ffffff' },
    humor: { bg: '#f68a0c', fg: '#121236' },
    education: { bg: '#f5a056', fg: '#121236' },
    health: { bg: '#257720', fg: '#ffffff' },
    money: { bg: '#1e736b', fg: '#ffffff' },
    belief: { bg: '#83b5e2', fg: '#121236' },
    food: { bg: '#3f63b0', fg: '#ffffff' },
    freedom: { bg: '#2f3597', fg: '#ffffff' },
    family: { bg: '#8550ab', fg: '#ffffff' },
    knowledge: { bg: '#8b3154', fg: '#ffffff' },
    friends: { bg: '#a62b78', fg: '#ffffff' },
    grit: { bg: '#b4174c', fg: '#ffffff' },
  };
  const chip = (id) => {
    const act = BL.action(id);
    if (act) return `<span class="m-set is-act" style="--sb:#c8202e;--sf:#ffffff"><img src="${BL.iconURI(act.icon)}" alt="">${act.name}</span>`;
    const st = BL.set(id), cs = CHIP_STYLE[id] || { bg: st.bg, fg: '#ffffff' };
    return `<span class="m-set" style="--sb:${cs.bg};--sf:${cs.fg}"><img src="${BL.iconURI(st.icon)}" alt="">${st.name}</span>`;
  };
  BL.setChip = chip;

  /** Build or update one grouped-by-set (or Action card) stack inside `.hand.mine` */
  function buildHandGroup(setId, quote, count) {
    const info = cardInfo(setId);
    const act = isAction(setId);
    const g = document.createElement('div');
    g.className = 'hand-group' + (act ? ' is-action' : '');
    g.dataset.set = setId;
    g.style.setProperty('--sb', info.bg);
    g.style.setProperty('--sbg', `url("${act ? BL.actionBgURI : BL.bgURI(setId)}")`);
    g.tabIndex = 0;
    g.setAttribute('role', 'button');
    const c = BL.card(setId, { cls: 'gcard', label: false, quote });
    g.append(c);
    syncHandGroup(g, setId, quote, count);
    return g;
  }
  function syncHandGroup(g, setId, quote, count) {
    const info = cardInfo(setId);
    const act = isAction(setId);
    g.dataset.count = String(count);
    g.setAttribute('aria-label', act
      ? `Action card: ${info.text}${count > 1 ? `, ${count} cards` : ''}`
      : `${info.name}, ${count} card${count === 1 ? '' : 's'}`);
    if (!act) {
      const cpEl = g.querySelector('.gcard .f-cp p');
      if (cpEl && quote && cpEl.textContent !== quote) cpEl.textContent = quote;
    }
    let l1 = g.querySelector('.hg-l1'), l2 = g.querySelector('.hg-l2');
    if (count >= 2 && !l1) { l1 = document.createElement('i'); l1.className = 'hg-layer hg-l1'; l1.setAttribute('aria-hidden', 'true'); g.prepend(l1); }
    if (count < 2 && l1) l1.remove();
    if (count >= 3 && !l2) { l2 = document.createElement('i'); l2.className = 'hg-layer hg-l2'; l2.setAttribute('aria-hidden', 'true'); g.prepend(l2); }
    if (count < 3 && l2) l2.remove();
    let b = g.querySelector('.hg-badge');
    if (count >= 2) {
      if (!b) { b = document.createElement('span'); b.className = 'hg-badge'; b.setAttribute('aria-hidden', 'true'); g.append(b); }
      const txt = `×${count}`;
      if (b.textContent !== txt) b.textContent = txt;
    } else if (b) {
      b.remove();
    }
  }
  BL.buildHandGroup = buildHandGroup;
  BL.syncHandGroup = syncHandGroup;

  /** Responsive sizing for a grouped hand + Help Stack on any viewport (phone, tablet, desktop, ultrawide) */
  function layoutHand(handEl, groupCount, boardEl) {
    if (!handEl || !boardEl || boardEl.hidden) return { cardW: 82, pileW: 82, twoRow: false };
    const bw = boardEl.clientWidth || innerWidth;
    const bh = boardEl.clientHeight || innerHeight;
    const landscape = innerHeight <= 500 && innerWidth >= 520;
    const availW = Math.max(120, handEl.clientWidth - (bw < 500 ? 18 : 36));
    const hasStacks = [...handEl.children].some((el) => Number(el.dataset.count || 1) >= 2);
    const padV = landscape ? (hasStacks ? 24 : 14) : (hasStacks ? 30 : 22);
    const availH = Math.max(62, handEl.clientHeight - padV);
    const n = Math.max(1, groupCount);
    const gap = bw < 500 ? (n >= 10 ? 6 : 12) : landscape ? 12 : bw >= 1200 ? 20 : 16;
    const rowGap = 14;
    // Match the exact max CSS right stagger margin on multi-card piles (×2 / ×3) so single-row never overflows
    const stackedExtra = [...handEl.children].reduce((sum, el, idx) => {
      if (idx === handEl.children.length - 1) return sum;
      const c = Number(el.dataset.count || 1);
      return sum + (c >= 3 ? 22 : c === 2 ? 14 : 0);
    }, 0);

    // Generous ceilings scaling smoothly up to big desktop & ultrawide screens
    const maxCardW = bw >= 1700 ? 196 : bw >= 1300 ? 176 : bw >= 980 ? 154 : bw >= 680 ? 134 : 112;
    const maxByH1 = Math.max(44, Math.min(maxCardW, Math.floor(availH / 1.4)));

    // Option 1: Single row
    const w1NoOv = Math.floor((availW - stackedExtra - (n - 1) * gap) / n);
    let cardW1 = Math.min(maxByH1, Math.max(44, w1NoOv));
    let visW1 = cardW1, ov1 = gap;
    const needOv1 = w1NoOv < 48 && n > 1;
    if (needOv1) {
      cardW1 = Math.min(maxByH1, Math.max(54, Math.min(80, Math.floor(availW * 0.24))));
      // When overlapped, CSS removes extra right margin and moves badges to exposed left edge
      const step1 = (availW - cardW1) / (n - 1);
      visW1 = step1;
      ov1 = Math.floor(step1 - cardW1);
    }

    // Option 2: Two centered rows when >= 5 groups and vertical room allows noticeably bigger, unoverlapped cards
    let useTwoRows = false, cardW2 = 0, cols2 = Math.ceil(n / 2), gap2 = gap;
    if (n >= 5 && !landscape) {
      const maxByH2 = Math.min(maxCardW, Math.floor((availH - rowGap) / 2 / 1.4));
      if (maxByH2 >= 46) {
        gap2 = cols2 >= 6 && bw < 420 ? 6 : gap;
        const w2NoOv = Math.floor((availW - (cols2 - 1) * gap2) / cols2);
        if (w2NoOv >= 44) {
          cardW2 = Math.min(maxByH2, w2NoOv);
          if ((needOv1 || visW1 < 64) && cardW2 > visW1 + 4 && cardW2 >= 46) useTwoRows = true;
        }
      }
    }

    let finalW;
    if (useTwoRows) {
      handEl.classList.add('two-row');
      handEl.classList.remove('overlapped');
      handEl.style.setProperty('--cols', String(cols2));
      handEl.style.setProperty('--gw', cardW2 + 'px');
      handEl.style.setProperty('--hg-gap', gap2 + 'px');
      handEl.style.removeProperty('--hg-ov');
      finalW = cardW2;
    } else {
      handEl.classList.remove('two-row');
      handEl.classList.toggle('overlapped', needOv1);
      handEl.style.removeProperty('--cols');
      handEl.style.setProperty('--gw', cardW1 + 'px');
      handEl.style.setProperty('--hg-ov', (needOv1 ? ov1 : gap) + 'px');
      finalW = cardW1;
    }

    // Help Stack sizing: compact on phones, substantial matching deck on tablet & desktop!
    let pileW;
    if (landscape) {
      pileW = Math.round(Math.max(30, Math.min(40, bh * 0.14)));
    } else if (bw < 700) {
      pileW = Math.round(Math.max(46, Math.min(58, finalW * 0.74)));
    } else {
      const solo = boardEl.classList.contains('solo-board');
      const row2MaxH = Math.min(solo ? 240 : 280, Math.max(120, bh * (solo ? 0.225 : 0.30)));
      const maxPileByH = Math.floor((row2MaxH - 54) / 1.4);
      const targetPile = Math.round(finalW * 0.86);
      pileW = Math.round(Math.max(66, Math.min(156, targetPile, maxPileByH)));
    }
    boardEl.style.setProperty('--pile-w', pileW + 'px');

    return { cardW: finalW, pileW, twoRow: useTwoRows };
  }
  BL.layoutHand = layoutHand;

  /** Keep won-set icon strips tidy even with 7-12 sets on a 360px phone */
  function fitWonSets(setsEl, count) {
    if (!setsEl) return;
    const ov = count <= 3 ? -4 : count <= 5 ? -7 : count <= 7 ? -10 : -13;
    setsEl.style.setProperty('--won-ov', ov + 'px');
  }
  BL.fitWonSets = fitWonSets;

  /** Highlight a source or destination (Help Stack, opponent tile, or player bar) during card flights */
  function pulseEl(el) {
    if (!el || !el.isConnected || reduce) return;
    el.classList.remove('pile-pulse');
    void el.offsetWidth;
    el.classList.add('pile-pulse');
    clearTimeout(el._pulseT);
    el._pulseT = setTimeout(() => el.classList.remove('pile-pulse'), 620);
  }
  BL.pulseEl = pulseEl;

  /** Crisp flat-2D squeeze flip (never ghosts or leaves vertical slivers like 3D rotateY) */
  function flipFaceUp(cardEl, delayMs = 0) {
    if (!cardEl || !cardEl.isConnected) return;
    const inner = cardEl.querySelector('.card-inner');
    if (!inner || reduce) { cardEl.classList.remove('down'); return; }
    setTimeout(() => {
      if (!cardEl.isConnected) return;
      const shut = inner.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], { duration: D(125), easing: 'ease-in', fill: 'forwards' });
      shut.finished.then(() => {
        if (!cardEl.isConnected) return;
        cardEl.classList.remove('down');
        inner.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: D(185), easing: 'cubic-bezier(.22, 1, .36, 1)' });
        shut.cancel();
      }, () => {});
    }, delayMs);
  }
  BL.flipFaceUp = flipFaceUp;

  /** Slow, easy-to-track curved card flight from exact source to exact destination */
  function flyVisual(fromRect, toRect, setId, n = 1, {
    faceDown = false,
    duration = 1080,
    stagger = 160,
    arc = false,
    fadeOut = false,
    cardW = null,
    startScale = null,
    lift: liftOverride = null,
    onDone = null,
  } = {}) {
    if (!fromRect || !toRect || !fromRect.width || !toRect.width) { if (onDone) onDone(); return Promise.resolve(); }
    const root = document.fullscreenElement || document.body;
    const w = Math.round(cardW || Math.max(58, Math.min(168, toRect.width)));
    const h = w * 1.4;
    const startX = fromRect.left + (fromRect.width - w) / 2;
    const startY = fromRect.top + (fromRect.height - h) / 2;
    const endX = toRect.left + (toRect.width - w) / 2;
    const endY = toRect.top + (toRect.height - h) / 2;
    const dx = endX - startX, dy = endY - startY;
    const avgY = (fromRect.top + fromRect.height / 2 + toRect.top + toRect.height / 2) / 2;
    const horiz = Math.abs(dx) > Math.abs(dy) * 1.1;
    const lift = liftOverride != null ? liftOverride : arc ? (avgY < innerHeight * 0.3 ? 48 : -58) : (horiz && avgY < innerHeight * 0.38 ? 64 : -46);
    const bowX = Math.abs(dx) < 36 && Math.abs(dy) > 90 && !arc ? (dx >= 0 ? 24 : -24) : 0;
    const isWideTile = fromRect.width > fromRect.height * 1.3;
    const s0 = startScale != null ? startScale : isWideTile ? 0.72 : Math.max(0.5, Math.min(2.4, fromRect.width / w));
    const dur = reduce ? Math.min(duration, 240) : duration;
    const stg = reduce ? Math.min(stagger, 40) : stagger;
    const count = Math.min(n, 4);
    const ps = [];
    for (let i = 0; i < count; i++) {
      const c = BL.card(setId || 'money', { cls: 'flyer' + (faceDown ? ' down' : ''), mini: !faceDown, label: false });
      c.style.setProperty('--cw', w + 'px');
      c.style.left = startX + 'px';
      c.style.top = startY + 'px';
      root.append(c);
      const spread = (i - (count - 1) / 2) * (arc ? 10 : 6);
      const frames = arc
        ? [
            { transform: `translate(0, 0) scale(${s0}) rotate(${spread * 0.4}deg)`, opacity: 1 },
            { transform: `translate(${dx * 0.12}px, ${dy * 0.12 - 14}px) scale(${Math.max(s0, 0.96)}) rotate(${spread * 0.7}deg)`, opacity: 1, offset: 0.16 },
            { transform: `translate(${dx * 0.48}px, ${dy * 0.48 + lift}px) scale(1.08) rotate(${spread}deg)`, opacity: 1, offset: 0.5 },
            { transform: `translate(${dx * 0.9}px, ${dy * 0.9 + lift * 0.18}px) scale(.62) rotate(${spread * 0.5}deg)`, opacity: 1, offset: 0.86 },
            { transform: `translate(${dx}px, ${dy}px) scale(.32) rotate(${spread * 0.3}deg)`, opacity: 0 },
          ]
        : fadeOut
        ? [
            { transform: `translate(0, 0) scale(${s0}) rotate(-7deg)`, opacity: 1 },
            { transform: `translate(${dx * 0.1 + bowX * 0.25}px, ${dy * 0.1 + lift * 0.22}px) scale(${Math.max(s0, 0.92)}) rotate(-4deg)`, opacity: 1, offset: 0.15 },
            { transform: `translate(${dx * 0.5 + bowX}px, ${dy * 0.5 + lift}px) scale(1.08) rotate(${spread}deg)`, opacity: 1, offset: 0.52 },
            { transform: `translate(${dx * 0.92 + bowX * 0.15}px, ${dy * 0.92 + lift * 0.12}px) scale(.86) rotate(${spread * 0.4}deg)`, opacity: 1, offset: 0.86 },
            { transform: `translate(${dx}px, ${dy}px) scale(.54) rotate(3deg)`, opacity: 0 },
          ]
        : [
            { transform: `translate(0, 0) scale(${s0}) rotate(${startScale != null ? 0 : -7}deg)`, opacity: 1 },
            { transform: `translate(${dx * 0.1 + bowX * 0.25}px, ${dy * 0.1 + lift * 0.22}px) scale(${startScale != null ? s0 * 0.9 + 0.1 : Math.max(s0, 0.92)}) rotate(${startScale != null ? 0 : -4}deg)`, opacity: 1, offset: 0.15 },
            { transform: `translate(${dx * 0.52 + bowX}px, ${dy * 0.52 + lift}px) scale(${startScale != null ? (s0 + 1) / 2 : 1.06}) rotate(${startScale != null ? 0 : spread * 0.5}deg)`, opacity: 1, offset: 0.52 },
            { transform: `translate(${dx}px, ${dy}px) scale(1) rotate(0deg)`, opacity: 1 },
          ];
      const a = c.animate(frames, { duration: D(dur), delay: D(i * stg), easing: 'cubic-bezier(.42, 0, .28, 1)', fill: 'forwards' });
      ps.push(a.finished.then(() => c.remove(), () => c.remove()));
    }
    return Promise.all(ps).then(() => { if (onDone) onDone(); });
  }
  BL.flyVisual = flyVisual;

  function bumpBadge(groupEl) {
    if (!groupEl || !groupEl.isConnected) return;
    if (!reduce) {
      groupEl.animate([{ transform: 'translateY(4px) scale(1.04)' }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.22, 1, .36, 1)' });
    }
    const b = groupEl.querySelector('.hg-badge');
    if (!b) return;
    b.classList.remove('bump');
    void b.offsetWidth;
    b.classList.add('bump');
  }
  BL.bumpBadge = bumpBadge;

  /* ---------- Big Center Ask Spotlight (shared by Solo & Online) ---------- */
  const spotMap = new WeakMap();
  function hideAction(boardEl) {
    const b = boardEl || (board.hidden ? oboard : board);
    const cur = spotMap.get(b);
    if (!cur) return;
    clearTimeout(cur.timer);
    spotMap.delete(b);
    cur.el.classList.add('out');
    setTimeout(() => cur.el.remove(), 230);
  }
  function showAction({ boardEl, set, byName, byAv, targetName, targetAv, headline, result = '', good = false, wait = false, cp = '', hold = 2600 }) {
    const b = boardEl || (board.hidden ? oboard : board);
    const prev = spotMap.get(b);
    if (prev) { clearTimeout(prev.timer); prev.el.remove(); spotMap.delete(b); }
    const el = document.createElement('div');
    el.className = 'action-spot' + (!good && !wait ? ' is-miss' : '');
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    const whoHTML = targetName
      ? `<img src="${BL.iconURI(byAv || 'grin')}" alt=""><span>${byName}</span><span class="as-arr" aria-hidden="true">→</span><img src="${BL.iconURI(targetAv || 'hugface')}" alt=""><span>${targetName}</span>`
      : `<img src="${BL.iconURI(byAv || 'grin')}" alt=""><span>${byName}</span>`;
    el.innerHTML = `<div class="as-card"></div>
      <div class="as-body">
        <div class="as-who">${whoHTML}</div>
        <p class="as-ask">${headline}</p>
        ${result ? `<div class="as-res${good ? ' good' : wait ? ' wait' : ''}">${result}</div>` : ''}
        ${cp ? `<p class="as-cp">“${cp}”</p>` : ''}
      </div>`;
    if (set) el.querySelector('.as-card').append(BL.card(set, { mini: true, label: false }));
    el.addEventListener('click', () => hideAction(b));
    b.append(el);
    const rec = { el, timer: 0 };
    if (hold > 0) rec.timer = setTimeout(() => hideAction(b), D(hold));
    spotMap.set(b, rec);
    return el;
  }
  function updateAction(boardEl, { result = '', good = false, cp = '', hold = 1800 } = {}) {
    const b = boardEl || (board.hidden ? oboard : board);
    const cur = spotMap.get(b);
    if (!cur || !cur.el.isConnected) return;
    clearTimeout(cur.timer);
    cur.el.classList.toggle('is-miss', !good);
    let resEl = cur.el.querySelector('.as-res');
    if (result) {
      if (!resEl) { resEl = document.createElement('div'); cur.el.querySelector('.as-body').append(resEl); }
      resEl.className = 'as-res' + (good ? ' good' : '');
      resEl.innerHTML = result;
      if (!reduce) resEl.animate([{ transform: 'scale(.9)', opacity: 0.4 }, { transform: 'none', opacity: 1 }], { duration: 220, easing: 'cubic-bezier(.22, 1, .36, 1)' });
    }
    if (cp) {
      let cpEl = cur.el.querySelector('.as-cp');
      if (!cpEl) { cpEl = document.createElement('p'); cpEl.className = 'as-cp'; cur.el.querySelector('.as-body').append(cpEl); }
      cpEl.textContent = `“${cp}”`;
    }
    if (hold > 0) cur.timer = setTimeout(() => hideAction(b), D(hold));
  }
  BL.showAction = showAction;
  BL.updateAction = updateAction;
  BL.hideAction = hideAction;

  /* ---------- solo game state ---------- */
  function newGame() {
    const deck = [];
    for (const id of ORDER) for (let k = 0; k < 4; k++) deck.push({ key: id + k, set: id, el: null });
    for (const id of ACTION_ORDER) for (let k = 0; k < 2; k++) deck.push({ key: id + k, set: id, el: null });
    for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
    handYou.innerHTML = ''; handThem.innerHTML = ''; setsYou.innerHTML = ''; setsThem.innerHTML = '';
    hideAction(board);
    G = { deck, hands: [[], []], won: [[], []], extraTurns: [0, 0], turn: 0, busy: true, memory: new Set() };
    return G;
  }
  const quoteOf = (c) => {
    if (isAction(c.set)) return '';
    const q = BL.set(c.set).quotes;
    return q[(parseInt(c.key.slice(c.set.length), 10) || 0) % q.length];
  };
  const themElFor = (c) => {
    if (!c.el) c.el = BL.card(c.set, { cls: 'gcard down', label: false, quote: quoteOf(c) });
    return c.el;
  };
  function hasPlayable(p) {
    const h = G.hands[p];
    if (!h.length) return false;
    if (h.some((c) => !isAction(c.set))) return true;
    if (h.some((c) => c.set === 'act_turn')) return true;
    if (h.some((c) => c.set === 'act_take') && G.hands[1 - p].length > 0) return true;
    return false;
  }

  function groupedMine() {
    const map = new Map();
    G.hands[0].forEach((c) => {
      if (!map.has(c.set)) map.set(c.set, []);
      map.get(c.set).push(c);
    });
    return ALL_ORDER.filter((id) => map.has(id)).map((id) => [id, map.get(id)]);
  }

  /* ---------- layout / render ---------- */
  function sizeCards() {
    if (board.hidden) return;
    const groups = G ? new Set(G.hands[0].map((c) => c.set)).size : 6;
    layoutHand(handYou, groups, board);

    // Smiley's face-down fan (bounded by both width and board height so it never crowds Row 2)
    const bw = board.clientWidth || innerWidth;
    const bh = board.clientHeight || innerHeight;
    const landscape = innerHeight <= 500 && innerWidth >= 520;
    const m = G ? G.hands[1].length : 7;
    const maxByH = Math.max(40, Math.floor((bh * 0.155) / 1.4));
    const baseW = landscape ? 38 : bw < 700 ? Math.min(48, maxByH) : Math.round(Math.max(54, Math.min(92, bw / 13, maxByH)));
    const av2 = Math.max(80, handThem.clientWidth - 16 - (m > 2 ? baseW * 0.55 : 0));
    let w2 = baseW;
    if (m > 1 && w2 + (m - 1) * w2 * 0.22 > av2) w2 = Math.max(26, Math.floor(av2 / (1 + (m - 1) * 0.22)));
    const ov2 = m > 1 ? Math.max(-w2 * 0.78, Math.min(-w2 * 0.42, (av2 - m * w2) / (m - 1))) : 0;
    handThem.style.setProperty('--them-w', w2 + 'px');
    handThem.style.setProperty('--ov2', ov2 + 'px');
    fanOut(handThem);
  }
  function fanOut(row) {
    const cards = row.querySelectorAll('.gcard'), m = cards.length, mid = (m - 1) / 2, step = Math.min(5, 22 / Math.max(1, m));
    cards.forEach((e, i) => { e.style.rotate = `${(mid - i) * step}deg`; });
  }
  BL.fanOut = fanOut;

  function render() {
    const groups = groupedMine();
    const keepSets = new Set(groups.map(([id]) => id));
    [...handYou.children].forEach((el) => { if (!keepSets.has(el.dataset.set)) el.remove(); });
    for (const [setId, cards] of groups) {
      let gEl = handYou.querySelector(`.hand-group[data-set="${setId}"]`);
      const q = quoteOf(cards[cards.length - 1]);
      if (!gEl) gEl = buildHandGroup(setId, q, cards.length);
      else syncHandGroup(gEl, setId, q, cards.length);
      gEl.classList.remove('give');
      handYou.append(gEl);
    }

    // Smiley's face-down cards
    for (const c of G.hands[1]) {
      const e = themElFor(c);
      e.classList.add('down');
      e.removeAttribute('tabindex'); e.removeAttribute('role'); e.removeAttribute('aria-label');
      handThem.append(e);
    }
    const liveThem = new Set(G.hands[1].map((c) => c.el));
    handThem.querySelectorAll('.gcard').forEach((e) => { if (!liveThem.has(e)) e.remove(); });

    sizeCards();
    const cardsTxt = (n) => `${n} card${n === 1 ? '' : 's'}`, setsTxt = (n) => `<b>${n}</b>set${n === 1 ? '' : 's'}`;
    youInfo.textContent = cardsTxt(G.hands[0].length);
    themInfo.textContent = cardsTxt(G.hands[1].length);
    scoreYou.innerHTML = setsTxt(G.won[0].length);
    scoreThem.innerHTML = setsTxt(G.won[1].length);
    fitWonSets(setsYou, G.won[0].length);
    fitWonSets(setsThem, G.won[1].length);
    pileCount.textContent = G.deck.length;
    pileWrap.classList.toggle('empty', G.deck.length === 0);
    tagYou.classList.toggle('turn', G.turn === 0 && !G.done);
    tagThem.classList.toggle('turn', G.turn === 1 && !G.done);
    if (themBonus) {
      const b = G.extraTurns && G.extraTurns[1] > 0 && !G.done ? G.extraTurns[1] : 0;
      themBonus.hidden = !b;
      if (b) {
        themBonus.innerHTML = `<span aria-hidden="true">★</span> +${b} bonus`;
        themBonus.setAttribute('aria-label', `Smiley has ${b} bonus turn${b > 1 ? 's' : ''}`);
      }
    }
    handYou.classList.toggle('locked', G.turn !== 0 || G.busy);
  }

  handYou.addEventListener('click', (e) => {
    const gEl = e.target.closest('.hand-group');
    if (gEl) { hideAction(board); kbd = e.detail === 0; openAsk(gEl.dataset.set, gEl); }
  });
  handYou.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const gEl = e.target.closest('.hand-group');
    if (gEl) { e.preventDefault(); hideAction(board); kbd = true; openAsk(gEl.dataset.set, gEl); }
  });

  /** Smooth FLIP + slower curved card arrivals without any ghosting or premature ×N badges */
  async function flip(mutate, { stagger = 0, from = null, duration = null, grow = false, onStart = null } = {}) {
    const g = G;
    const myFirst = new Map([...handYou.children].map((e) => [e.dataset.set, { rect: e.getBoundingClientRect(), count: Number(e.dataset.count || 1) }]));
    const themEls = Array.from(handThem.querySelectorAll('.gcard'));
    const themFirst = new Map(themEls.map((e) => [e, e.getBoundingClientRect()]));
    mutate();
    render();
    const origin = from || pileEl.getBoundingClientRect();
    const dur = duration || (grow ? 840 : from ? 1080 : 820);
    const flyStagger = stagger || 160;
    const anims = [];
    let k = 0;

    // Animate your grouped hand
    [...handYou.children].forEach((gEl) => {
      const setId = gEl.dataset.set;
      const prev = myFirst.get(setId);
      const last = gEl.getBoundingClientRect();
      const newCount = Number(gEl.dataset.count || 1);
      if (!prev) {
        const cardEl = gEl.querySelector('.gcard');
        gEl.classList.add('dealing');
        const delayMs = D(k * stagger);
        if (!grow && cardEl) {
          cardEl.classList.add('down');
          flipFaceUp(cardEl, delayMs + D(Math.round(dur * 0.48)));
        }
        const isWideOrigin = !grow && origin.width > origin.height * 1.3;
        const sx = grow ? origin.width / last.width : isWideOrigin ? 0.68 : Math.max(0.45, Math.min(1.8, origin.width / last.width));
        const dx = origin.left + (grow ? 0 : (origin.width - last.width) / 2) - last.left;
        const dy = origin.top + (grow ? 0 : (origin.height - last.height) / 2) - last.top;
        gEl.style.zIndex = 80;
        if (grow) gEl.style.transformOrigin = '0 0';
        const frames = grow
          ? [
              { transform: `translate(${dx}px, ${dy}px) scale(${origin.width / last.width})`, opacity: 1 },
              { transform: `translate(${dx * 0.45}px, ${dy * 0.45 - 18}px) scale(${(origin.width / last.width + 1) / 2})`, opacity: 1, offset: 0.5 },
              { transform: 'none', opacity: 1 },
            ]
          : [
              { transform: `translate(${dx}px, ${dy}px) scale(${sx}) rotate(-8deg)`, opacity: 1 },
              { transform: `translate(${dx * 0.88}px, ${dy * 0.88 - 8}px) scale(${Math.max(sx, 0.86)}) rotate(-5deg)`, opacity: 1, offset: 0.14 },
              { transform: `translate(${dx * 0.42}px, ${dy * 0.42 - 34}px) scale(1.04) rotate(-2deg)`, opacity: 1, offset: 0.52 },
              { transform: 'none', opacity: 1 },
            ];
        const a = gEl.animate(frames, { duration: D(dur), delay: delayMs, easing: 'cubic-bezier(.42, 0, .28, 1)', fill: 'backwards' });
        if (!grow) setTimeout(() => sound('flick'), delayMs);
        k++;
        anims.push(a.finished.then(() => {
          gEl.style.zIndex = '';
          gEl.style.transformOrigin = '';
          gEl.classList.remove('dealing');
          if (newCount >= 2) bumpBadge(gEl);
        }, () => { gEl.style.zIndex = ''; gEl.style.transformOrigin = ''; gEl.classList.remove('dealing'); }));
      } else {
        const dx = prev.rect.left - last.left, dy = prev.rect.top - last.top;
        if (Math.abs(dx) >= 1 || Math.abs(dy) >= 1) {
          const a = gEl.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }],
            { duration: D(420), easing: 'cubic-bezier(.22, 1, .36, 1)' });
          anims.push(a.finished.catch(() => {}));
        }
        if (newCount > prev.count) {
          const added = newCount - prev.count;
          // Hold visual badge/layers at previous count until the flying card lands!
          const q = gEl.querySelector('.f-cp p')?.textContent || '';
          syncHandGroup(gEl, setId, q, prev.count);
          if (!grow) sound('flick');
          anims.push(flyVisual(origin, last, setId, added, {
            duration: dur, stagger: flyStagger, cardW: last.width,
            startScale: grow ? origin.width / last.width : null,
            lift: grow ? -18 : null,
            onDone: () => {
              if (!gEl.isConnected) return;
              syncHandGroup(gEl, setId, q, newCount);
              bumpBadge(gEl);
            },
          }));
        }
      }
    });

    // Animate Smiley's hand (used during deal & fan reflow)
    let mNew = 0;
    handThem.querySelectorAll('.gcard').forEach((e) => {
      const last = e.getBoundingClientRect();
      const prevR = themFirst.get(e);
      const isNew = !prevR;
      const dx = isNew ? origin.left + (origin.width - last.width) / 2 - last.left : prevR.left - last.left;
      const dy = isNew ? origin.top + (origin.height - last.height) / 2 - last.top : prevR.top - last.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      const sx = isNew ? Math.max(0.65, Math.min(2.2, origin.width / Math.max(1, last.width))) : 1;
      e.style.zIndex = isNew ? 80 : 10;
      const a = e.animate(
        isNew
          ? [
              { transform: `translate(${dx}px, ${dy}px) scale(${sx}) rotate(-8deg)` },
              { transform: `translate(${dx * 0.88}px, ${dy * 0.88 - 8}px) scale(${Math.max(1, sx * 0.96)}) rotate(-5deg)`, offset: 0.14 },
              { transform: `translate(${dx * 0.44}px, ${dy * 0.44 - 30}px) scale(1.06) rotate(-2deg)`, offset: 0.52 },
              { transform: 'none' },
            ]
          : [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }],
        { duration: D(isNew ? dur : 420), delay: isNew ? D(mNew * stagger) : 0, easing: 'cubic-bezier(.42, 0, .28, 1)', fill: 'backwards' }
      );
      if (isNew) {
        if (mNew < 10) setTimeout(() => sound('flick'), D(mNew * stagger));
        mNew++;
      }
      anims.push(a.finished.then(() => (e.style.zIndex = ''), () => (e.style.zIndex = '')));
    });

    if (onStart) onStart();
    await Promise.all(anims);
    if (G !== g) throw ABORT;
  }

  /* ---------- Turn Banner + Persistent Last Move ---------- */
  let lastBannerKind = '', lastBannerHTML = '';
  const bonusPill = (n) => (n > 0 ? `<span class="tb-bonus" aria-label="${n} bonus turn${n > 1 ? 's' : ''}"><span aria-hidden="true">★</span> +${n} bonus</span>` : '');
  BL.bonusPill = bonusPill;
  function setTurn(kind, html, popNow = false) {
    if (!kind) { turnBanner.className = 'turn-banner'; turnBanner.innerHTML = ''; lastBannerKind = ''; lastBannerHTML = ''; return; }
    const shouldPop = kind === 'mine' && (lastBannerKind !== 'mine' || (popNow && lastBannerHTML !== html));
    lastBannerKind = kind;
    lastBannerHTML = html;
    turnBanner.className = `turn-banner is-${kind}`;
    turnBanner.innerHTML = html;
    if (shouldPop && !reduce) {
      void turnBanner.offsetWidth;
      turnBanner.classList.add('pop');
    }
  }
  function say(html) {
    msg.innerHTML = html;
    if (html) msg.animate([{ transform: 'scale(.97)', opacity: 0.5 }, { transform: 'none', opacity: 1 }], { duration: 220, easing: 'ease-out' });
  }

  /* ---------- sets ---------- */
  async function checkSets(p) {
    const counts = {};
    G.hands[p].forEach((c) => { if (!isAction(c.set)) counts[c.set] = (counts[c.set] || 0) + 1; });
    const done = Object.keys(counts).filter((id) => counts[id] === 4);
    for (const id of done) {
      const target = (p === 0 ? setsYou : setsThem).getBoundingClientRect();
      const cp = BL.set(id).quotes[(G.won[0].length + G.won[1].length) % 4];
      say(`<b>SET!</b> ${p === 0 ? 'You' : 'Smiley'} collected all four ${chip(id)} cards.<span class="cp">“${cp}”</span>`);
      showAction({
        boardEl: board, set: id,
        byName: p === 0 ? 'You' : 'Smiley', byAv: p === 0 ? 'hugface' : 'grin',
        headline: `SET! All four <em>${NAME(id)}</em>!`,
        result: p === 0 ? '🏆 Set is yours!' : 'Smiley won this set',
        good: p === 0, cp, hold: 2300,
      });
      sound('set');
      if (p === 0) {
        const gEl = handYou.querySelector(`.hand-group[data-set="${id}"]`);
        const fromR = gEl ? gEl.getBoundingClientRect() : handYou.getBoundingClientRect();
        await T(180);
        await flyVisual(fromR, target, id, 4, { duration: 960, stagger: 120, arc: true, cardW: Math.min(118, fromR.width) });
        await flip(() => { G.hands[0] = G.hands[0].filter((c) => c.set !== id); G.won[0].push(id); });
      } else {
        const cards = G.hands[1].filter((c) => c.set === id);
        cards.forEach((c) => c.el && c.el.classList.remove('down'));
        await T(500);
        await Promise.all(cards.map((c, i) => {
          const r = c.el.getBoundingClientRect();
          const dx = target.left + target.width - 18 - (r.left + r.width / 2), dy = target.top + 18 - (r.top + r.height / 2);
          c.el.style.zIndex = 80;
          return c.el.animate([
            { transform: 'none', opacity: 1 },
            { transform: `translate(${dx * 0.4}px, ${dy * 0.4 - 36}px) scale(1.08) rotate(${(i - 1.5) * 8}deg)`, opacity: 1, offset: 0.44 },
            { transform: `translate(${dx * 0.9}px, ${dy * 0.9}px) scale(.62)`, opacity: 1, offset: 0.84 },
            { transform: `translate(${dx}px, ${dy}px) scale(.35)`, opacity: 0 },
          ], { duration: D(960), delay: D(i * 120), easing: 'cubic-bezier(.34, .06, .22, 1)', fill: 'forwards' }).finished;
        }));
        await flip(() => { G.hands[1] = G.hands[1].filter((c) => c.set !== id); cards.forEach((c) => c.el && c.el.remove()); G.won[1].push(id); });
      }
      const s = BL.set(id);
      const badge = BL.el('div', 'won', `<img src="${BL.iconURI(s.icon)}" alt="">`);
      badge.style.background = s.bg;
      badge.title = s.name;
      (p === 0 ? setsYou : setsThem).append(badge);
      G.memory.delete(id);
      render();
      pulseEl(p === 0 ? tagYou : tagThem);
      if (p === 0) confetti(s, 50);
      await T(1800);
    }
  }
  const over = () => G.won[0].length + G.won[1].length === 12;

  async function drawFor(p, { note = null, askedSet = null } = {}) {
    if (!G.deck.length) return null;
    const g = G;
    const c = G.deck.pop();
    pileCount.textContent = G.deck.length;
    pileWrap.classList.toggle('empty', G.deck.length === 0);
    pulseEl(pileEl);
    if (p === 0) {
      const act = BL.action(c.set);
      const hit = !act && askedSet && c.set === askedSet;
      const cap = act
        ? `★ Action Card! ${act.short}`
        : hit
        ? `★ Drew ${NAME(c.set)} — Go again!`
        : askedSet ? `No ${NAME(askedSet)} · You drew ${NAME(c.set)}` : `You drew ${NAME(c.set)}`;
      const big = await reveal(c.set, quoteOf(c), pileEl.getBoundingClientRect(), D(1650), note && (() => say(note(c))), { caption: cap, good: !!(hit || act) });
      await flip(() => G.hands[p].push(c), { from: big.getBoundingClientRect(), grow: true, duration: 840, onStart: () => big.remove() });
    } else {
      const pileR = pileEl.getBoundingClientRect();
      const themR = handThem.getBoundingClientRect();
      const cardW = Math.round(Math.max(58, Math.min(122, pileR.width * 0.92)));
      sound('flick');
      await flyVisual(pileR, themR, null, 1, { faceDown: true, duration: 1020, fadeOut: true, cardW });
      if (G !== g) throw ABORT;
      G.hands[1].push(c);
      render();
      pulseEl(tagThem);
    }
    return c;
  }

  /** a card flies from `from`, flips face up big in the middle of the ACTIVE board with optional caption */
  async function reveal(setId, quote, from, hold, onShow, { caption = '', good = false } = {}) {
    const g = G;
    const activeBoard = board.hidden ? oboard : board;
    hideAction(activeBoard);
    const root = document.fullscreenElement || document.body;
    const br = activeBoard.getBoundingClientRect();
    const capH = caption ? 52 : 0;
    const maxWByH = Math.floor((innerHeight - 36 - capH) / 1.44);
    const W = Math.round(Math.max(92, Math.min(220, (br.width || innerWidth) * 0.44, maxWByH)));
    const H = W * 1.4;
    const c = BL.card(setId, { cls: 'card-pop down', label: false, quote });
    c.style.setProperty('--cw', W + 'px');
    const x = Math.max(8, Math.min(innerWidth - W - 8, (br.width ? br.left + br.width / 2 : innerWidth / 2) - W / 2));
    const y = Math.max(capH + 10, Math.min(innerHeight - H - 10, (innerHeight - H + capH * 0.5) / 2));
    c.style.left = x + 'px';
    c.style.top = y + 'px';
    root.append(c);

    let capEl = null;
    if (caption) {
      capEl = document.createElement('div');
      capEl.className = 'reveal-cap' + (good ? ' good' : '');
      capEl.textContent = caption;
      capEl.style.top = Math.max(8, y - 48) + 'px';
      root.append(capEl);
    }

    const startScale = from && from.width ? Math.max(0.25, from.width / W) : 0.4;
    const fx = from && from.width ? (from.left + from.width / 2) - (x + W / 2) : 0;
    const fy = from && from.height ? (from.top + from.height / 2) - (y + H / 2) : -40;
    c.animate([
      { transform: `translate(${fx}px, ${fy}px) scale(${startScale}) rotate(-8deg)`, opacity: 1 },
      { transform: `translate(${fx * 0.88}px, ${fy * 0.88 - 10}px) scale(${startScale * 1.06}) rotate(-6deg)`, opacity: 1, offset: 0.16 },
      { transform: `translate(${fx * 0.42}px, ${fy * 0.42 - 28}px) scale(${(startScale + 1) / 2}) rotate(-2deg)`, opacity: 1, offset: 0.54 },
      { transform: 'none', opacity: 1 },
    ], { duration: D(840), easing: 'cubic-bezier(.42, 0, .28, 1)' });
    sound('flick');
    if (onShow) onShow();
    flipFaceUp(c, D(400));

    try {
      await new Promise((res) => {
        const tm = setTimeout(res, hold);
        const early = () => { clearTimeout(tm); res(); };
        c.style.pointerEvents = 'auto';
        c.style.cursor = 'pointer';
        c.addEventListener('click', early, { once: true });
      });
    } finally {
      if (capEl) capEl.remove();
      c.style.pointerEvents = 'none';
      if (g && G !== g) c.remove();
    }
    if (g && G !== g) throw ABORT;
    return c;
  }
  BL.reveal = (setId, quote, from, hold, opts) => reveal(setId, quote, from, hold, null, opts || {});

  /* ---------- Ask / Card Pop-up (shared by Solo & Online) ---------- */
  let pop = null, popKbd = false;
  function closeAsk(back) {
    if (!pop) return;
    const p = pop; pop = null;
    p.classList.add('out');
    setTimeout(() => p.remove(), 200);
    if (back && popKbd && back.isConnected) back.focus({ preventScroll: true });
  }
  function cardPop({ set, quote, quotes, fromEl, buttons = [], note = '', closeText = 'Close', kbd: k = false }) {
    if (pop) { pop.remove(); pop = null; }
    popKbd = k;
    const act = BL.action(set);
    const qList = act ? [] : Array.isArray(quotes) && quotes.length ? quotes : [quote != null ? quote : BL.set(set).quote];
    let qIdx = 0;
    const root = document.fullscreenElement || document.body;
    pop = document.createElement('div');
    pop.className = 'ask-pop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-modal', 'true');
    pop.setAttribute('aria-label', act ? `Action card: ${act.text}` : `${NAME(set)} card`);
    const multi = qList.length > 1;
    pop.innerHTML = `<div class="ap-back"></div>
      <div class="ap-box">
        <div class="ap-card-col">
          <div class="ap-card${multi ? ' multi' : ''}"></div>
          ${multi ? `<button class="ap-quote-nav" type="button">Card 1 of ${qList.length} · Next quote ›</button>` : ''}
        </div>
        <div class="ap-actions">
          ${act ? `<span class="ap-tag">⚡ Action Card</span>` : ''}
          ${note ? `<p class="ap-wait">${note}</p>` : ''}
          <div class="ap-btns${buttons.length >= 3 ? ' many' : ''}"></div>
          <button class="ap-x" type="button">${closeText}</button>
        </div>
      </div>`;

    const landscape = innerHeight <= 500;
    let W;
    if (landscape) {
      const extraH = multi ? 46 : 0;
      W = Math.round(Math.max(96, Math.min(180, innerWidth * 0.28, (innerHeight - 36 - extraH) / 1.4)));
    } else {
      const btnRows = buttons.length >= 3 ? Math.ceil(buttons.length / 2) : buttons.length ? 1 : 0;
      const chromeH = (act ? 34 : 0) + (note ? 44 : 0) + btnRows * 54 + 54 + (multi ? 48 : 0) + 64;
      W = Math.round(Math.max(116, Math.min(226, innerWidth * 0.56, (innerHeight - chromeH) / 1.4)));
    }

    const big = BL.card(set, { cls: 'ap-c', label: false, quote: qList[0] });
    big.style.setProperty('--cw', W + 'px');
    const cardHolder = pop.querySelector('.ap-card');
    cardHolder.append(big);

    if (multi) {
      const navBtn = pop.querySelector('.ap-quote-nav');
      const cpEl = big.querySelector('.f-cp p');
      const nextQuote = () => {
        qIdx = (qIdx + 1) % qList.length;
        if (cpEl) cpEl.textContent = qList[qIdx];
        navBtn.textContent = `Card ${qIdx + 1} of ${qList.length} · Next quote ›`;
        big.animate([{ transform: 'scale(.97)' }, { transform: 'none' }], { duration: 180, easing: 'ease-out' });
        sound('flick');
      };
      navBtn.addEventListener('click', nextQuote);
      cardHolder.addEventListener('click', nextQuote);
    }

    const row = pop.querySelector('.ap-btns');
    buttons.forEach((b) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'btn btn-y ap-ask';
      el.innerHTML = b.text;
      el.addEventListener('click', () => { closeAsk(); b.act(); });
      row.append(el);
    });
    root.append(pop);
    const r0 = fromEl ? fromEl.getBoundingClientRect() : null, r1 = big.getBoundingClientRect();
    if (!reduce && r0 && r0.width) {
      big.style.transformOrigin = '0 0';
      big.animate([{ transform: `translate(${r0.left - r1.left}px, ${r0.top - r1.top}px) scale(${r0.width / r1.width})` }, { transform: 'none' }],
        { duration: 260, easing: 'cubic-bezier(.22, 1, .36, 1)' });
    }
    sound('flick');
    pop.querySelector('.ap-x').addEventListener('click', () => closeAsk(fromEl));
    pop.querySelector('.ap-back').addEventListener('click', () => closeAsk(fromEl));
    pop.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeAsk(fromEl); }
      if (e.key === 'Tab') {
        const f = [...pop.querySelectorAll('button')], i = f.indexOf(document.activeElement);
        e.preventDefault(); f[(i + (e.shiftKey ? f.length - 1 : 1)) % f.length].focus();
      }
    });
    (pop.querySelector('.ap-ask') || pop.querySelector('.ap-x')).focus({ preventScroll: true });
  }
  BL.cardPop = cardPop;
  BL.closeCardPop = () => closeAsk();

  function openAsk(setId, fromEl) {
    if (!G || G.done) return;
    const held = G.hands[0].filter((c) => c.set === setId);
    if (!held.length) return;
    const canPlay = G.turn === 0 && !G.busy;
    const act = BL.action(setId);
    if (act) {
      let buttons = [];
      let note = !canPlay ? (G.turn === 1 ? 'It’s Smiley’s turn. Play this on your turn.' : 'Hang on…') : act.desc;
      if (canPlay && setId === 'act_turn') {
        buttons = [{ text: 'Play: Take Another Turn!', act: () => humanPlayAction('act_turn') }];
      } else if (canPlay && setId === 'act_take') {
        const takeN = Math.min(2, G.hands[1].length);
        if (takeN > 0) buttons = [{ text: `Take ${takeN} card${takeN > 1 ? 's' : ''} from Smiley!`, act: () => humanPlayAction('act_take') }];
        else note = 'Smiley has no cards right now.';
      }
      cardPop({ set: setId, fromEl, kbd, buttons, note, closeText: canPlay ? 'Pick another card' : 'Close' });
      return;
    }
    cardPop({
      set: setId,
      quotes: held.map(quoteOf),
      fromEl,
      kbd,
      buttons: canPlay ? [{ text: `Help me with ${NAME(setId)}!`, act: () => humanAsk(setId) }] : [],
      note: canPlay ? '' : G.turn === 1 ? 'It’s Smiley’s turn. You can ask on your turn.' : 'Hang on…',
      closeText: canPlay ? 'Pick another card' : 'Close',
    });
  }

  /* ---------- turns ---------- */
  async function humanPlayAction(actionId) {
    if (!G || G.busy || G.turn !== 0 || !isAction(actionId)) return;
    const idx = G.hands[0].findIndex((c) => c.set === actionId);
    if (idx < 0) return;
    if (actionId === 'act_take' && !G.hands[1].length) return;
    G.busy = true;
    if (kbd) board.focus({ preventScroll: true });
    render();
    sound('action');

    if (actionId === 'act_turn') {
      G.extraTurns[0]++;
      setTurn('mine', `<span class="tb-tag">Action Card!</span><span class="tb-sep" aria-hidden="true">·</span><span class="tb-sub">Bonus turn banked!</span>${bonusPill(G.extraTurns[0])}`);
      say(`<b>ACTION CARD!</b> You played ${chip('act_turn')} — even if your next ask misses, you go again!`);
      showAction({
        boardEl: board, set: 'act_turn',
        byName: 'You', byAv: 'hugface',
        headline: '<em>Take Another Turn!</em>',
        result: `★ Bonus turn banked (${G.extraTurns[0]}) · Keep going!`,
        good: true, hold: 2100,
      });
      await flip(() => { G.hands[0].splice(idx, 1); }, { duration: 480 });
      pulseEl(tagYou);
      await T(1150);
      return yourTurn(true);
    }

    // act_take: steal up to 2 random cards from Smiley
    const pool = G.hands[1].slice();
    const takeN = Math.min(2, pool.length);
    const taken = [];
    for (let k = 0; k < takeN; k++) {
      const pick = Math.floor(Math.random() * pool.length);
      taken.push(pool.splice(pick, 1)[0]);
    }
    const firstCard = taken.find((c) => c.el && c.el.isConnected);
    const fromSmiley = (firstCard ? firstCard.el : handThem).getBoundingClientRect();
    setTurn('mine', `<span class="tb-tag">Action Card!</span><span class="tb-sep" aria-hidden="true">·</span><span class="tb-sub">Taking ${taken.length} from Smiley…</span>${bonusPill(G.extraTurns[0])}`);
    showAction({
      boardEl: board, set: 'act_take',
      byName: 'You', byAv: 'hugface', targetName: 'Smiley', targetAv: 'grin',
      headline: '<em>Take 2 Cards From Any Player!</em>',
      result: `★ Taking ${taken.length} card${taken.length > 1 ? 's' : ''} from Smiley…`,
      good: true, hold: 0,
    });
    pulseEl(tagThem);
    await T(620);
    const takenSet = new Set(taken);
    await flip(() => {
      const curIdx = G.hands[0].findIndex((c) => c.set === actionId);
      if (curIdx >= 0) G.hands[0].splice(curIdx, 1);
      G.hands[1] = G.hands[1].filter((c) => !takenSet.has(c));
      taken.forEach((c) => { if (c.el) { c.el.remove(); c.el = null; } });
      G.hands[0].push(...taken);
    }, { from: fromSmiley, duration: 1080, stagger: 180 });
    const labels = taken.map((c) => chip(c.set)).join(' and ');
    say(`<b>ACTION CARD!</b> You played ${chip('act_take')} and took ${labels} from Smiley!`);
    updateAction(board, { result: `★ Took ${taken.map((c) => NAME(c.set)).join(' & ')}! Keep going!`, good: true, hold: 2100 });
    await T(420);
    await checkSets(0);
    if (over()) return finish();
    return yourTurn(true);
  }

  async function humanAsk(set) {
    if (!G || G.busy || G.turn !== 0 || isAction(set)) return;
    if (!G.hands[0].some((c) => c.set === set)) return;
    G.busy = true;
    if (kbd) board.focus({ preventScroll: true });
    render();
    G.memory.add(set);
    setTurn('mine', `<span class="tb-tag">Your turn</span><span class="tb-sep" aria-hidden="true">·</span><span class="tb-sub">Asking Smiley…</span>${bonusPill(G.extraTurns[0])}`);
    say(`You ask Smiley: <span class="say">“Help me with ${chip(set)}!”</span>`);
    showAction({
      boardEl: board, set,
      byName: 'You', byAv: 'hugface', targetName: 'Smiley', targetAv: 'grin',
      headline: `“Help me with <em>${NAME(set)}</em>!”`,
      result: 'Smiley is checking…', wait: true, hold: 0,
    });
    await T(900);
    const got = G.hands[1].filter((c) => c.set === set);
    if (got.length) {
      say(`Smiley: “Here you go!” You got <b>${got.length}</b> ${chip(set)} card${got.length > 1 ? 's' : ''}.`);
      updateAction(board, { result: `★ Smiley gave you ${got.length}! Go again!`, good: true, hold: 1900 });
      await T(420);
      const firstCard = got.find((c) => c.el && c.el.isConnected);
      const fromSmiley = (firstCard ? firstCard.el : handThem).getBoundingClientRect();
      pulseEl(tagThem);
      await flip(() => { G.hands[1] = G.hands[1].filter((c) => c.set !== set); G.hands[0].push(...got); }, { from: fromSmiley, duration: 1080, stagger: 160 });
      await T(350);
      await checkSets(0);
      if (over()) return finish();
      return yourTurn(true);
    }
    if (!G.deck.length) {
      say(`Smiley: “Sorry, no ${chip(set)}.” The Help Stack is empty.`);
      updateAction(board, { result: 'No luck · Help Stack is empty', good: false, hold: 1500 });
      await T(1400);
    } else {
      say(`Smiley: “Sorry, no ${chip(set)}.” Drawing from the Help Stack…`);
      updateAction(board, { result: 'No luck · Draw from Help Stack', good: false, hold: 950 });
      await T(950);
    }
    const c = await drawFor(0, {
      askedSet: set,
      note: (d) => (isAction(d.set)
        ? `No ${chip(set)} — you drew an Action Card: ${chip(d.set)}!`
        : d.set === set
        ? `You drew ${AN(set)} ${chip(set)} — just what you asked for!`
        : `No ${chip(set)} — you drew ${AN(d.set)} ${chip(d.set)}.`),
    });
    if (c) {
      await T(300);
      await checkSets(0);
      if (over()) return finish();
      if (c.set === set) return yourTurn(true);
    }
    if (G.extraTurns[0] > 0) {
      G.extraTurns[0]--;
      sound('action');
      say(`<b>BONUS TURN!</b> Your ${chip('act_turn')} keeps it your turn!`);
      showAction({
        boardEl: board, set: 'act_turn',
        byName: 'You', byAv: 'hugface',
        headline: '<em>Bonus Turn!</em>',
        result: '★ Take Another Turn activated — go again!',
        good: true, hold: 1700,
      });
      await T(1050);
      return yourTurn(true, true);
    }
    G.turn = 1;
    render();
    await aiTurn();
  }

  async function yourTurn(again, bonus = false) {
    G.turn = 0;
    if (!hasPlayable(0)) {
      if (!G.hands[0].length && G.deck.length) {
        setTurn('mine', `<span class="tb-tag">Your turn</span><span class="tb-sep" aria-hidden="true">·</span><span class="tb-sub">Drawing a card…</span>${bonusPill(G.extraTurns[0])}`);
        say('You’re out of cards, so you draw from the Help Stack.');
        await T(800);
        await drawFor(0, { note: (d) => (isAction(d.set) ? `You drew an Action Card: ${chip(d.set)}!` : `You drew ${AN(d.set)} ${chip(d.set)}.`) });
        await checkSets(0);
        if (over()) return finish();
      }
      if (!hasPlayable(0)) {
        if (!hasPlayable(1) && !G.deck.length) return finish();
        G.extraTurns[0] = 0;
        G.turn = 1; render();
        return aiTurn();
      }
    }
    G.busy = false;
    const onlyAct = G.hands[0].every((c) => isAction(c.set));
    const tag = bonus ? 'Bonus turn!' : again ? 'Go again!' : 'Your turn';
    const sub = onlyAct ? 'Tap an Action Card' : 'Tap a card';
    setTurn('mine', `<span class="tb-tag">${tag}</span><span class="tb-sep" aria-hidden="true">·</span><span class="tb-sub">${sub}</span>${bonusPill(G.extraTurns[0])}`, true);
    if (!again) sound('turn');
    render();
    if (kbd && (document.activeElement === document.body || document.activeElement === board)) handYou.querySelector('.hand-group')?.focus({ preventScroll: true });
  }

  function aiPick() {
    const counts = {};
    G.hands[1].forEach((c) => { if (!isAction(c.set)) counts[c.set] = (counts[c.set] || 0) + 1; });
    const ids = Object.keys(counts);
    if (!ids.length) return null;
    const known = ids.filter((id) => G.memory.has(id));
    if (known.length && Math.random() < 0.8) return known[Math.floor(Math.random() * known.length)];
    if (Math.random() < 0.3) return ids[Math.floor(Math.random() * ids.length)];
    const max = Math.max(...ids.map((id) => counts[id]));
    const best = ids.filter((id) => counts[id] === max);
    return best[Math.floor(Math.random() * best.length)];
  }

  async function aiTurn() {
    G.turn = 1; G.busy = true; render();
    setTurn('other', `<img class="tb-av" src="${BL.iconURI('grin')}" alt=""><span>Smiley’s turn…</span>`);
    await T(700);
    let playedTakeThisRun = false;
    for (;;) {
      if (over()) return finish();
      if (!hasPlayable(1)) {
        if (!G.hands[1].length && G.deck.length) {
          say('Smiley is out of cards and draws from the Help Stack.');
          await T(900);
          await drawFor(1);
          await T(500);
          await checkSets(1);
          continue;
        }
        G.extraTurns[1] = 0;
        break;
      }
      await T(550);
      const hasSets = G.hands[1].some((c) => !isAction(c.set));

      // Smiley can play Take 2 Cards
      const takeIdx = G.hands[1].findIndex((c) => c.set === 'act_take');
      if (takeIdx >= 0 && G.hands[0].length > 0 && (!hasSets || (!playedTakeThisRun && Math.random() < 0.72))) {
        playedTakeThisRun = true;
        const pool = G.hands[0].slice();
        const takeN = Math.min(2, pool.length);
        const taken = [];
        for (let k = 0; k < takeN; k++) {
          const pick = Math.floor(Math.random() * pool.length);
          taken.push(pool.splice(pick, 1)[0]);
        }
        const stolenSets = [...new Set(taken.map((c) => c.set))];
        stolenSets.forEach((sid) => {
          const el = handYou.querySelector(`.hand-group[data-set="${sid}"]`);
          if (el) el.classList.add('give');
        });
        sound('action');
        say(`<b>ACTION CARD!</b> Smiley played ${chip('act_take')} on you!`);
        showAction({
          boardEl: board, set: 'act_take',
          byName: 'Smiley', byAv: 'grin', targetName: 'You', targetAv: 'hugface',
          headline: '<em>Take 2 Cards From Any Player!</em>',
          result: `Smiley is taking ${taken.length} card${taken.length > 1 ? 's' : ''} from you…`,
          wait: true, hold: 0,
        });
        await T(1150);
        const firstGroup = handYou.querySelector(`.hand-group[data-set="${taken[0].set}"]`);
        const fromRect = firstGroup && firstGroup.isConnected ? firstGroup.getBoundingClientRect() : handYou.getBoundingClientRect();
        const themRect = handThem.getBoundingClientRect();
        const g = G;
        const takenSet = new Set(taken);
        const takenLabels = taken.map((c) => chip(c.set)).join(' and ');
        say(`<b>ACTION CARD!</b> Smiley played ${chip('act_take')} and took ${takenLabels} from you.`);
        updateAction(board, { result: `Smiley took ${taken.map((c) => NAME(c.set)).join(' & ')}`, good: false, hold: 1900 });
        sound('flick');
        const takenOrigins = taken.map((tc) => {
          const gr = handYou.querySelector(`.hand-group[data-set="${tc.set}"]`);
          return gr && gr.isConnected ? gr.getBoundingClientRect() : fromRect;
        });
        const flyP = Promise.all(taken.map((tc, i) => new Promise((res) => setTimeout(() => {
          if (G !== g) return res();
          flyVisual(takenOrigins[i], themRect, tc.set, 1, { duration: 1080, fadeOut: true, cardW: Math.min(130, takenOrigins[i].width) }).then(res);
        }, D(i * 190)))));
        await flip(() => {
          const ci = G.hands[1].findIndex((c) => c.set === 'act_take');
          if (ci >= 0) { const [rem] = G.hands[1].splice(ci, 1); if (rem.el) rem.el.remove(); }
          G.hands[0] = G.hands[0].filter((c) => !takenSet.has(c));
        });
        await flyP;
        if (G !== g) throw ABORT;
        G.hands[1].push(...taken);
        render();
        pulseEl(tagThem);
        await T(620);
        await checkSets(1);
        continue;
      }

      // Smiley can play Take Another Turn
      const turnIdx = G.hands[1].findIndex((c) => c.set === 'act_turn');
      if (turnIdx >= 0 && (!hasSets || (G.extraTurns[1] === 0 && Math.random() < 0.65))) {
        const [rem] = G.hands[1].splice(turnIdx, 1);
        if (rem && rem.el) rem.el.remove();
        G.extraTurns[1]++;
        render();
        sound('action');
        pulseEl(tagThem);
        say(`<b>ACTION CARD!</b> Smiley played ${chip('act_turn')} — Smiley banked a bonus turn!`);
        showAction({
          boardEl: board, set: 'act_turn',
          byName: 'Smiley', byAv: 'grin',
          headline: '<em>Take Another Turn!</em>',
          result: 'Smiley banked a bonus turn',
          good: false, hold: 1700,
        });
        await T(1350);
        continue;
      }

      const set = aiPick();
      if (!set) break;
      say(`Smiley asks: <span class="say">“Help me with ${chip(set)}!”</span>`);
      const got = G.hands[0].filter((c) => c.set === set);
      const myGroup = handYou.querySelector(`.hand-group[data-set="${set}"]`);
      if (got.length && myGroup) myGroup.classList.add('give');
      showAction({
        boardEl: board, set,
        byName: 'Smiley', byAv: 'grin', targetName: 'You', targetAv: 'hugface',
        headline: `“Help me with <em>${NAME(set)}</em>!”`,
        result: got.length ? `You have ${got.length}…` : 'Checking your hand…',
        wait: true, hold: 0,
      });
      await T(1350);
      if (got.length) {
        say(`You gave Smiley <b>${got.length}</b> ${chip(set)} card${got.length > 1 ? 's' : ''}. Smiley goes again.`);
        updateAction(board, { result: `You gave Smiley ${got.length} · Smiley goes again`, good: true, hold: 1900 });
        await T(480);
        const myGroupRect = myGroup && myGroup.isConnected ? myGroup.getBoundingClientRect() : handYou.getBoundingClientRect();
        const themRect = handThem.getBoundingClientRect();
        const g = G;
        sound('flick');
        const flyP = flyVisual(myGroupRect, themRect, set, got.length, {
          duration: 1080, stagger: 160, fadeOut: true, cardW: Math.min(130, myGroupRect.width),
        });
        await flip(() => { G.hands[0] = G.hands[0].filter((c) => c.set !== set); });
        await flyP;
        if (G !== g) throw ABORT;
        G.hands[1].push(...got);
        render();
        pulseEl(tagThem);
        G.memory.delete(set);
        await T(650);
        await checkSets(1);
        continue;
      }
      if (!G.deck.length) {
        say(`Smiley asked for ${chip(set)} — no luck, and the Help Stack is empty.`);
        updateAction(board, { result: 'No luck · Help Stack is empty', good: false, hold: 1500 });
        await T(1300);
      } else {
        say(`Smiley asked for ${chip(set)} — no luck, Smiley draws from the Help Stack.`);
        updateAction(board, { result: 'No luck · Smiley draws a card', good: false, hold: 1500 });
        await T(900);
        const c = await drawFor(1);
        await T(500);
        const drewAsked = !!(c && c.set === set);
        if (drewAsked) {
          say(`Smiley drew the ${chip(set)} they asked for! Smiley goes again.`);
          updateAction(board, { result: `★ Smiley drew ${NAME(set)}! Goes again!`, good: true, hold: 1600 });
          await T(1400);
          await checkSets(1);
          continue;
        }
        await checkSets(1);
      }
      if (G.extraTurns[1] > 0) {
        G.extraTurns[1]--;
        sound('action');
        say(`<b>BONUS TURN!</b> Smiley’s ${chip('act_turn')} lets Smiley go again!`);
        showAction({
          boardEl: board, set: 'act_turn',
          byName: 'Smiley', byAv: 'grin',
          headline: '<em>Bonus Turn!</em>',
          result: 'Smiley goes again!',
          good: false, hold: 1600,
        });
        await T(1150);
        continue;
      }
      break;
    }
    if (over() || (!hasPlayable(0) && !hasPlayable(1) && !G.deck.length)) return finish();
    await T(400);
    yourTurn(false);
  }

  async function start(e) {
    if (starting) return;
    starting = true;
    BL.stats.hit('soloGamesStarted');
    if (e && e.isTrusted !== false) BL.fs.enter();
    kbd = !!e && e.detail === 0;
    const id = ++gameId;
    newGame();
    startScreen.classList.remove('on');
    endScreen.classList.remove('on');
    syncBar();
    board.focus({ preventScroll: true });
    render();
    setTurn('deal', '<span>Dealing cards…</span>');
    say('Shuffling and dealing 7 cards each…');
    await T(350);
    if (id !== gameId) return;
    pulseEl(pileEl);
    await flip(() => {
      for (let r = 0; r < 7; r++) for (const p of [1, 0]) { const c = G.deck.pop(); G.hands[p].push(c); }
    }, { stagger: 120, duration: 820 });
    await T(200);
    const wonBefore = G.won[0].length + G.won[1].length;
    await checkSets(0);
    await checkSets(1);
    if (G.won[0].length + G.won[1].length === wonBefore) say('Dealt 7 cards each.');
    starting = false;
    yourTurn(false);
  }

  function finish() {
    BL.stats.hit('soloGamesFinished');
    const a = G.won[0].length, b = G.won[1].length;
    if (a > b) BL.stats.hit('bl_soloWins');
    else if (a < b) BL.stats.hit('bl_soloLosses');
    else BL.stats.hit('bl_soloTies');
    G.busy = true;
    G.done = true;
    hideAction(board);
    setTurn('', '');
    render();
    syncBar();
    $('#endTitle').textContent = a > b ? 'You win!' : a < b ? 'Smiley wins!' : 'It’s a tie!';
    $('#endText').textContent = `You collected ${a} set${a === 1 ? '' : 's'}, Smiley collected ${b}. ${a >= b ? 'That’s living your Best Life!' : 'Ask again next time!'}`;
    const pool = G.won[0].length ? G.won[0] : ORDER;
    const cpSet = BL.set(pool[Math.floor(Math.random() * pool.length)]);
    $('#endCp').innerHTML = `“${cpSet.quotes[Math.floor(Math.random() * 4)]}”<small>${cpSet.name} Connecting Point</small>`;
    endScreen._share = a > b ? `I just beat Smiley ${a} to ${b} at Best Life! Can you beat Smiley too? 🏆`
      : a < b ? `Smiley beat me ${b} to ${a} at Best Life. Can you do better?` : `Smiley and I tied ${a} to ${b} at Best Life! Your turn.`;
    endScreen.classList.add('on');
    $('#againBtn').focus({ preventScroll: true });
    setTimeout(() => sound(a >= b ? 'win' : 'end'), 250);
    if (a >= b) for (let i = 0; i < 3; i++) setTimeout(() => confetti(BL.SETS[(i * 5) % 12], 120), i * 250);
  }

  /** stop the current round right away (the stage bar's Menu button) */
  function quit() {
    gameId++;
    G = null;
    starting = false;
    handYou.innerHTML = ''; handThem.innerHTML = ''; setsYou.innerHTML = ''; setsThem.innerHTML = ''; closeAsk();
    hideAction(board);
    setTurn('', '');
    msg.innerHTML = '';
    BL.playMenu();
  }

  /* ---------- confetti ---------- */
  function confetti(s, n, around) {
    if (reduce) return;
    const cv = document.createElement('canvas');
    cv.className = 'confetti';
    cv.width = innerWidth * devicePixelRatio; cv.height = innerHeight * devicePixelRatio;
    cv.style.width = '100%'; cv.style.height = '100%';
    (document.fullscreenElement || document.body).append(cv);
    const ctx = cv.getContext('2d');
    ctx.scale(devicePixelRatio, devicePixelRatio);
    const cols = [s.bg, '#ffe31a', '#ffffff', s.title, '#f37a1f'];
    const activeBoard = around || (board.hidden ? oboard : board);
    const r = activeBoard.getBoundingClientRect();
    const P = Array.from({ length: n }, () => ({
      x: r.left + r.width / 2 + (Math.random() - 0.5) * 120, y: r.top + r.height * 0.45,
      vx: (Math.random() - 0.5) * 12, vy: -6 - Math.random() * 10, s: 5 + Math.random() * 6,
      a: Math.random() * 6, va: (Math.random() - 0.5) * 0.4, c: cols[Math.floor(Math.random() * cols.length)],
    }));
    const t0 = performance.now();
    (function tick(now) {
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      for (const p of P) {
        p.vy += 0.35; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.a += p.va;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.a); ctx.fillStyle = p.c;
        ctx.fillRect(-p.s / 2, -p.s / 3, p.s, p.s * 0.66); ctx.restore();
      }
      if (now - t0 < 2600) requestAnimationFrame(tick); else cv.remove();
    })(t0);
  }

  /** share a line of text (results), or copy it when the device can't share */
  BL.shareText = async (text, btn) => {
    const url = `${location.origin}${location.pathname}`;
    const done = (t) => { if (!btn) return; const old = btn.textContent; btn.textContent = t; setTimeout(() => (btn.textContent = old), 2600); };
    try { if (navigator.share) { await navigator.share({ title: 'Best Life', text, url }); return; } }
    catch (e) { if (e && e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(`${text}\n${url}`); done('Copied! Paste it in a text'); }
    catch (e) { done('Couldn’t share on this device'); }
  };

  if (SPEED < 1) window.__BLtest = { render: () => render(), sizeCards, setTurn, say, showAction, humanPlayAction, humanAsk, yourTurn };
  $('#startBtn').addEventListener('click', start);
  $('#againBtn').addEventListener('click', start);
  $('#shareBtn').addEventListener('click', (e) => BL.shareText(endScreen._share || 'Come play Best Life!', e.currentTarget));
  BL.confetti = confetti;

  /* ---------- full-screen play + boards + online ---------- */
  const canNativeFS = !!(document.fullscreenEnabled && stage.requestFullscreen);
  function inertOutside(on) {
    const keep = new Set();
    for (let n = stage; n && n !== document.body; n = n.parentElement) keep.add(n);
    for (let n = stage; n && n !== document.body; n = n.parentElement) {
      for (const sib of n.parentElement.children) if (!keep.has(sib) && sib.tagName !== 'SCRIPT') sib.inert = on;
    }
  }
  function scrollStageBelowNav() {
    const nav = document.getElementById('nav');
    const navH = nav ? nav.getBoundingClientRect().height : 0;
    const top = stage.getBoundingClientRect().top + window.scrollY - navH - 10;
    window.scrollTo({ top: Math.max(0, top), behavior: 'instant' });
  }
  BL.fs = {
    on: false,
    enter() {
      if (BL.fs.on) return;
      BL.fs.on = true;
      inertOutside(true);
      stage.classList.add('fs');
      document.documentElement.classList.add('fs-lock');
      if (canNativeFS && !document.fullscreenElement) stage.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
      setTimeout(fit, 60);
    },
    exit() {
      if (!BL.fs.on) return;
      BL.fs.on = false;
      inertOutside(false);
      stage.classList.remove('fs');
      document.documentElement.classList.remove('fs-lock');
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      requestAnimationFrame(() => { scrollStageBelowNav(); fit(); });
      setTimeout(() => { scrollStageBelowNav(); fit(); }, 120);
    },
  };
  let fitRaf = 0;
  function fit() {
    cancelAnimationFrame(fitRaf);
    fitRaf = requestAnimationFrame(() => {
      if (G && !board.hidden) sizeCards();
      dispatchEvent(new Event('bl-fit'));
    });
  }
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(fit);
    ro.observe(board);
    ro.observe(handYou);
  }
  addEventListener('resize', fit);
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && BL.fs.on) BL.fs.exit();
    else fit();
  });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && BL.fs.on && !document.fullscreenElement && !pop) BL.fs.exit(); });
  $('#fsBtn').addEventListener('click', () => BL.fs.enter());
  $('#fsExit').addEventListener('click', () => BL.fs.exit());

  BL.showBoard = (which) => {
    const online = which === 'online';
    oboard.hidden = !online;
    board.hidden = online;
    stage.classList.toggle('is-online', online);
    syncBar();
    fit();
  };
  BL.playMenu = () => {
    BL.showBoard('solo');
    endScreen.classList.remove('on');
    startScreen.classList.add('on');
    syncBar();
    (startScreen.querySelector('button') || board).focus({ preventScroll: true });
  };
  $('#menuBtn').addEventListener('click', () => BL.playMenu());

  /* the stage bar's left button: "Menu" during a solo round, "Leave game" / "End game" online.
     Anything that throws away a game in progress needs a second tap. */
  const stBack = $('#stBack');
  let armT = 0;
  function syncBar(force) {
    if (!force && stBack.classList.contains('armed')) return;
    clearTimeout(armT);
    stBack.classList.remove('armed');
    stageBar.classList.remove('is-armed');
    const online = stage.classList.contains('is-online');
    if (online) {
      const room = BL.online && BL.online.room;
      const info = BL.online ? BL.online.leaveInfo() : { label: 'Leave game' };
      stBack.hidden = !room;
      stBack.innerHTML = `<span aria-hidden="true">✕</span> ${info.label}`;
      if (oCode) {
        oCode.hidden = !room;
        if (room) oCode.innerHTML = `<span class="code-lbl">Code</span> <b>${room.code}</b>`;
      }
    } else {
      stBack.hidden = !(G && !G.done) || startScreen.classList.contains('on');
      stBack.innerHTML = '<span aria-hidden="true">←</span> Menu';
      if (oCode) oCode.hidden = true;
    }
  }
  BL.syncBar = syncBar;
  stBack.addEventListener('click', () => {
    const online = stage.classList.contains('is-online');
    const confirm = online ? (BL.online ? BL.online.leaveInfo().confirm : null) : (G && !G.done ? 'Tap again to quit' : null);
    if (confirm && !stBack.classList.contains('armed')) {
      stBack.classList.add('armed');
      stageBar.classList.add('is-armed');
      stBack.textContent = confirm;
      clearTimeout(armT);
      armT = setTimeout(() => syncBar(true), 4000);
      return;
    }
    stBack.classList.remove('armed');
    stageBar.classList.remove('is-armed');
    if (online) { if (BL.online) BL.online.leave(); BL.playMenu(); } else quit();
  });

  let onlineP = null;
  BL.loadOnline = () => {
    if (BL.online) return Promise.resolve(BL.online);
    if (!onlineP) {
      onlineP = new Promise((res, rej) => {
        const sc = document.createElement('script');
        sc.src = 'js/online.js?v=14';
        sc.onload = () => (BL.online ? res(BL.online) : rej(new Error('online failed')));
        sc.onerror = () => { onlineP = null; rej(new Error('Couldn’t load online play. Check your connection.')); };
        document.body.append(sc);
      });
    }
    return onlineP;
  };
  async function openOnline(kind, code) {
    if (!window.BL_FIREBASE) {
      BL.showBoard('solo');
      startScreen.classList.add('on');
      const m = startScreen.querySelector('.menu-card:last-child p');
      if (m) m.textContent = 'Online play is almost ready. Check back soon!';
      return;
    }
    BL.showBoard('online');
    BL.fs.enter();
    try {
      const o = await BL.loadOnline();
      kind === 'join' ? o.openJoin(code) : o.openCreate();
    } catch (err) {
      $('#oLobby').innerHTML = `<div class="o-panel"><h3>Hmm…</h3><p>${err.message}</p><button class="btn btn-y" type="button" id="oBackErr">Back</button></div>`;
      $('#oLobby').classList.add('on');
      $('#oBackErr').addEventListener('click', () => BL.playMenu());
    }
  }
  $('#createBtn').addEventListener('click', () => openOnline('create'));
  $('#joinBtn').addEventListener('click', () => openOnline('join'));
  // invite links: bestlifecards.com/?join=ABCD
  const joinCode = (new URLSearchParams(location.search).get('join') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
  if (joinCode.length === 4) {
    document.getElementById('play').scrollIntoView({ behavior: 'auto' });
    openOnline('join', joinCode);
  }
  board.style.setProperty('--pile-w', '110px');
})();
