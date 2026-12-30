/* Best Life — gallery, wisdom deck, how-to scenes */
(function () {
  'use strict';
  const BL = window.BL;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const seg = (p, a, b) => clamp((p - a) / (b - a));
  const eio = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const eout = (t) => 1 - Math.pow(1 - t, 3);
  const esine = (t) => -(Math.cos(Math.PI * t) - 1) / 2;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  BL.util = { clamp, lerp, seg, eio, eout, sleep, reduce };

  // Pause decorative CSS animations while the tab is hidden
  const syncDocHidden = () => document.documentElement.classList.toggle('doc-hidden', document.hidden);
  document.addEventListener('visibilitychange', syncDocHidden);
  syncDocHidden();

  // fill any <img data-icon="...">
  $$('img[data-icon]').forEach((i) => (i.src = BL.iconURI(i.dataset.icon)));

  /* ================================================================== */
  /*  NAV                                                               */
  /* ================================================================== */
  const nav = $('#nav');
  const onScrollNav = () => nav.classList.toggle('solid', scrollY > 40);
  addEventListener('scroll', onScrollNav, { passive: true });
  onScrollNav();

  // Best Life / On Guard / Stac switch: the pill slides over (taking on the target game's look), sweeps the screen, and opens it
  const sw = $('#gameSwitch'), swPill = sw.querySelector('.gs-pill'), swBL = sw.querySelector('.gs-bl'), swOG = sw.querySelector('.gs-og'), swSTT = sw.querySelector('.gs-stt'), swMM = sw.querySelector('.gs-mm');
  if ((swOG && !swOG.hidden) || (swSTT && !swSTT.hidden) || (swMM && !swMM.hidden)) sw.classList.add('has-og');
  const placePill = (tab) => { swPill.style.setProperty('--x', tab.offsetLeft + 'px'); swPill.style.setProperty('--w', tab.offsetWidth + 'px'); };
  const settlePill = () => { if (sw.classList.contains('has-og') && !sw.classList.contains('go')) placePill(swBL); };
  settlePill();
  document.fonts && document.fonts.ready.then(settlePill);
  addEventListener('resize', settlePill);
  if (window.ResizeObserver) new ResizeObserver(settlePill).observe(swBL); // the tab changes width when its font arrives
  // the pill slides over, taking on the next game's look, while js/travel.js covers the page
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href="onguard/"], a[href="stactactoe/"], a[href="mastermaze/"]');
    if (!a || !window.BLTravel || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    setSheet(false);
    const to = { 'onguard/': ['go-og', swOG], 'stactactoe/': ['go-stt', swSTT], 'mastermaze/': ['go-mm', swMM] }[a.getAttribute('href')];
    if (sw.classList.contains('has-og')) { sw.classList.add('go', to[0]); placePill(to[1]); }
    window.BLTravel.go(a.href);
  });
  addEventListener('bl-travel-clear', () => { sw.classList.remove('go', 'go-og', 'go-stt', 'go-mm'); settlePill(); });

  // phones: a Menu button opens a sheet with every section
  const navBtn = $('#navMenu'), sheet = $('#navSheet');
  const setSheet = (open) => { sheet.hidden = !open; navBtn.setAttribute('aria-expanded', String(open)); };
  navBtn.addEventListener('click', () => {
    setSheet(sheet.hidden);
    if (!sheet.hidden) sheet.querySelector('a').focus({ preventScroll: true });
  });
  sheet.addEventListener('click', (e) => {
    const a = e.target.closest('a');
    if (!a) return;
    setSheet(false);
  });
  document.addEventListener('click', (e) => { if (!sheet.hidden && !sheet.contains(e.target) && !navBtn.contains(e.target)) setSheet(false); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && !sheet.hidden) { setSheet(false); navBtn.focus(); } });
  addEventListener('resize', () => { if (!sheet.hidden && innerWidth > 920) setSheet(false); });

  /* ================================================================== */
  /*  REVEAL                                                            */
  /* ================================================================== */
  const rio = new IntersectionObserver((es) => es.forEach((e) => {
    if (e.isIntersecting) { e.target.classList.add('in'); rio.unobserve(e.target); }
  }), { threshold: 0.15 });
  $$('.reveal').forEach((e) => rio.observe(e));

  /* ================================================================== */
  /*  SETS GALLERY                                                      */
  /* ================================================================== */
  // Keep the box animation available from the gallery without loading WebGL on game visits.
  const boxView = $('#boxView');
  let boxScript;
  $('#openBox').addEventListener('click', () => {
    boxView.showModal();
    if (boxScript) return;
    $('#boxHint').textContent = 'Opening the box…';
    boxScript = document.createElement('script');
    boxScript.src = 'js/hero3d.js?v=7';
    boxScript.onerror = () => {
      boxScript.remove();
      boxScript = null;
      $('#boxHint').textContent = 'Couldn’t load the box. Close and try again.';
    };
    document.body.append(boxScript);
  });

  // Each set is its own four cards on a thread through one punched corner, so they swing open around it like
  // paint swatches. Point at a card and it swings upright to be read. On a touch screen, tap one.
  const grid = $('#setGrid');
  const fans = BL.SETS.map((s) => {
    const fan = BL.el('div', 'fan-set'), hand = BL.el('div', 'fan-hand');
    fan.style.setProperty('--c', s.bg);
    fan.setAttribute('role', 'group');
    fan.setAttribute('aria-label', `${s.name[0] + s.name.slice(1).toLowerCase()}, four cards`);
    const cards = s.quotes.map((q, i) => {
      const c = BL.el('button', `flatcard front set-${s.id}`, BL.frontHTML(s, false, q));
      c.type = 'button';
      c.style.setProperty('--n', i);
      c.tabIndex = i ? -1 : 0; // one stop per set; the arrow keys go through its cards
      c.setAttribute('aria-label', `${s.name} card ${i + 1} of 4: ${q}`);
      hand.append(c);
      return c;
    });
    const strand = `fill="none" stroke-linecap="round" stroke-linejoin="round"`;
    const thread = (d) => `<path d="${d}" ${strand} stroke="${s.shade}" stroke-width="3.600"/><path d="${d}" ${strand} stroke="${s.bg2}" stroke-width="1.900" stroke-dasharray="2.600 .900"/>`;
    const under = BL.el('div', 'fan-thread under', `<svg viewBox="0 0 100 100" aria-hidden="true">${thread('M60 30C61 43 52 50 41 48')}</svg>`);
    const tie = BL.el('div', 'fan-thread', `<svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="60" cy="30" r="5.200" fill="#fbf6e8" stroke="${s.shade}" stroke-opacity=".35" stroke-width=".800"/><circle cx="60" cy="30" r="3" fill="${s.shade}"/>
      <g class="tails">${thread('M41 48C34 56 38 66 30 78')}${thread('M41 48C43 58 49 63 46 77')}</g>${thread('M60 30C52 31 44 38 41 48')}
      <circle cx="41" cy="48" r="6" fill="${s.shade}"/><circle cx="41" cy="47.300" r="5.300" fill="#ffd91c"/><circle cx="39.300" cy="45.400" r="1.600" fill="#fff" opacity=".85"/></svg>`);
    fan.append(under, hand, tie);
    grid.append(fan);

    let on = -1;
    // however short the screen, a card being read fits between the top bar and the bottom edge
    const fit = () => {
      fan.style.removeProperty('--big');
      const css = getComputedStyle(fan), w = parseFloat(getComputedStyle(hand).width), top = document.getElementById('nav').getBoundingClientRect().bottom + 12, floor = innerHeight - 16;
      const big = Math.min(parseFloat(css.getPropertyValue('--big')), (floor - top) / (w * 1.4)), y = fan.getBoundingClientRect().top + w * (1.66 + parseFloat(css.getPropertyValue('--drop')));
      const head = y - w * 1.317 * big, foot = y + w * 0.083 * big;
      fan.style.setProperty('--big', big.toFixed(3));
      fan.style.setProperty('--nudge', `${(head < top ? top - head : foot > floor ? floor - foot : 0).toFixed(1)}px`);
    };
    const pull = (i) => {
      if (i === on) return;
      on = i;
      if (i >= 0) fit();
      fan.classList.toggle('open', i >= 0);
      cards.forEach((c, k) => {
        c.classList.toggle('on', k === i);
        // its neighbours lean out of the way
        c.style.setProperty('--part', i >= 0 && k < i ? -1 : 0);
      });
      if (i >= 0) { tie.classList.remove('tug'); void tie.offsetWidth; tie.classList.add('tug'); fans.forEach((f) => { if (f.fan !== fan) f.pull(-1); }); }
    };
    // which card is under the pointer goes by its angle around the thread, where the cards rest, so one that has
    // swung up to be read never slips out from under it
    const at = (e) => {
      const r = hand.parentNode.getBoundingClientRect(), w = parseFloat(getComputedStyle(hand).width);
      const a = Math.atan2(e.clientX - (r.left + r.width / 2 - w * 0.125), r.top + w * 1.66 - e.clientY) * 180 / Math.PI;
      return a < -29 ? 0 : a < -13 ? 1 : a < 3 ? 2 : 3;
    };
    let touched = false;
    fan.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') pull(at(e)); });
    fan.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') pull(-1); });
    fan.addEventListener('pointerdown', (e) => { touched = e.pointerType !== 'mouse'; });
    fan.addEventListener('click', (e) => {
      if (!touched) return;
      const open = e.target.closest('.on'), hit = cards.indexOf(e.target.closest('.flatcard')), i = hit >= 0 ? hit : at(e);
      pull(open ? -1 : i); // tap the card you're reading to put it back
    });
    cards.forEach((c, i) => {
      c.addEventListener('focus', () => { if (c.matches(':focus-visible')) pull(i); });
      c.addEventListener('blur', () => { if (!touched && !fan.matches(':hover')) pull(-1); });
      c.addEventListener('keydown', (e) => {
        const to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1 }[e.key];
        if (to != null && cards[to]) { e.preventDefault(); cards[to].focus(); }
        if (e.key === 'Escape') pull(-1);
      });
    });
    return { fan, pull };
  });
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.fan-set')) fans.forEach((f) => f.pull(-1)); });
  // each fan opens from a neat stack as it comes into view
  const spread = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); spread.unobserve(e.target); } }), { threshold: 0.35 });
  fans.forEach((f) => spread.observe(f.fan));

  /* ================================================================== */
  /*  WISDOM DECK                                                       */
  /* ================================================================== */
  const deckBtn = $('#wisDeck');
  for (let i = 0; i < 5; i++) {
    const c = BL.card('money', { cls: 'down', label: false });
    c.style.transform = `translate(${i * 2}px, ${-i * 2}px)`;
    deckBtn.append(c);
  }
  const drawn = $('#wisDrawn');
  const quoteEl = $('#wisQuote');
  let bag = [], drawnCount = 0, drawing = false;
  const SAYINGS = BL.SETS.flatMap((s) => s.quotes.map((q) => ({ id: s.id, q })));
  const refill = () => {
    bag = SAYINGS.slice();
    for (let i = bag.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [bag[i], bag[j]] = [bag[j], bag[i]]; }
  };
  async function draw() {
    if (drawing) return;
    drawing = true;
    if (!bag.length) refill();
    const pick = bag.pop(), id = pick.id;
    const s = BL.set(id);
    drawnCount++;
    const c = BL.card(id, { cls: 'down', quote: pick.q });
    drawn.append(c);
    const dr = deckBtn.getBoundingClientRect(), wr = drawn.getBoundingClientRect();
    const rot = (Math.random() - 0.5) * 10;
    const dx = dr.left - wr.left + 8, dy = dr.top - wr.top - 8;
    c.style.transform = `translate(${dx}px, ${dy}px) rotate(-4deg)`;
    c.getBoundingClientRect();
    c.style.transition = 'transform .9s cubic-bezier(.2,.8,.2,1)';
    requestAnimationFrame(() => {
      c.style.transform = `translate(0,0) rotate(${rot}deg)`;
      c.classList.remove('down');
    });
    // keep the pile small
    const kids = drawn.querySelectorAll('.card');
    if (kids.length > 4) kids[0].remove();
    // quote
    quoteEl.classList.remove('on');
    await sleep(280);
    quoteEl.innerHTML = pick.q.split(' ').map((w, i) => `<span class="w" style="transition-delay:${i * 45}ms">${w}</span>`).join(' ');
    $('#wisTagImg').src = BL.iconURI(s.icon);
    $('#wisTagName').textContent = s.name;
    $('#wisTag').style.background = s.bg;
    $('#wisSrc').textContent = `Connecting Point from the ${s.name[0] + s.name.slice(1).toLowerCase()} set`;
    const total = SAYINGS.length;
    $('#wisCount').textContent = `${((drawnCount - 1) % total) + 1} of ${total} sayings drawn${drawnCount > total ? ' (reshuffled)' : ''}`;
    BL.stats && BL.stats.hit('bl_wisdomDraws');
    requestAnimationFrame(() => requestAnimationFrame(() => quoteEl.classList.add('on')));
    $('#wisBtn').textContent = 'Draw another';
    await sleep(700);
    drawing = false;
  }
  quoteEl.classList.add('on');
  $('#wisTagImg').src = BL.iconURI('grin');
  deckBtn.addEventListener('click', draw);
  $('#wisBtn').addEventListener('click', draw);

  /* ================================================================== */
  /*  HOW TO PLAY — scenes and inline ask demonstration   */
  /* ================================================================== */
  const scenes = $$('#sceneWrap .scene');
  const steps = $$('#howSteps .step');
  let curScene = -1, howBuilt = false;
  const sceneHooks = [];
  function showScene(i) {
    if (i === curScene) return;
    const prev = curScene;
    curScene = i;
    scenes.forEach((s, j) => s.classList.toggle('on', j === i));
    steps.forEach((s, j) => {
      s.classList.toggle('on', j === i);
      $('.scene-pick', s).setAttribute('aria-pressed', String(j === i));
    });
    if (sceneHooks[prev] && sceneHooks[prev].stop) sceneHooks[prev].stop();
    if (howVisible && !howSimple.matches && sceneHooks[i] && sceneHooks[i].start) sceneHooks[i].start();
  }
  // On phones and tablets each scene sits inside its own step and plays while you can see it.
  const howSimple = matchMedia('(max-width: 900px)');
  let howVisible = false;

  function ensureHowScenes() {
    if (howBuilt) return;
    howBuilt = true;

    const ease = 'cubic-bezier(.3,.9,.3,1)';
    const move = (e, to, ms, o) => e.animate(to, Object.assign({ duration: ms, easing: ease, fill: 'both' }, o));

    // scene 0 — the deck: twelve little stacks, which take turns fanning out to show their four cards
    {
      const anat = $('#anat'), cap = $('.scene-cap', scenes[0]), total = cap.innerHTML;
      const stacks = BL.SETS.map((set, i) => {
        const stk = BL.el('div', 'stk');
        for (let k = 0; k < 4; k++) { const c = BL.flatCard(set.id, true); c.style.setProperty('--i', k - 1.5); stk.append(c); }
        stk.style.setProperty('--n', i);
        anat.append(stk);
        return stk;
      });
      let run = 0;
      async function play(id) {
        await sleep(1500);
        for (let i = 0; run === id; i = (i + 5) % 12) { // hop around the grid rather than along it
          stacks.forEach((q, k) => q.classList.toggle('show', k === i));
          cap.innerHTML = `Four <b>${BL.SETS[i].name}</b> cards make a set`;
          await sleep(1500);
          if (run !== id) return;
          stacks[i].classList.remove('show');
          if (i === 7) { cap.innerHTML = total; await sleep(1300); } else await sleep(140);
        }
      }
      sceneHooks[0] = { start() { if (!reduce) play(++run); }, stop() { run++; stacks.forEach((q) => q.classList.remove('show')); cap.innerHTML = total; } };
    }

    // scene 1 — how to win: Rosie collects four MONEY cards
    {
      const obj = $('#obj'), tally = $('#tally');
      const fan = BL.el('div', 'obj-fan', BL.faceHTML('rosie', 'idle'));
      obj.append(fan);
      const face = fan.firstElementChild, cards = [], marks = [];
      for (let k = 0; k < 4; k++) {
        const c = BL.flatCard('money', true); obj.append(c); cards.push(c);
        const m = BL.el('span', '', `<img src="${BL.iconURI('money')}" alt="" decoding="async">`); tally.append(m); marks.push(m);
      }
      const from = [[-330, -40, -50], [330, -70, 45], [-300, 190, 30], [310, 200, -35]], home = [[-69, 9, -17], [-23, -1, -6], [23, -1, 6], [69, 9, 17]];
      const at = ([x, y, a], s = 1) => `translate(${x}%, ${y}%) rotate(${a}deg) scale(${s})`;
      const settled = () => { cards.forEach((c, k) => { c.getAnimations().forEach((a) => a.cancel()); c.style.transform = at(home[k]); c.style.opacity = 1; }); };
      let run = 0;
      async function play(id) {
        while (run === id) {
          obj.classList.remove('done');
          marks.forEach((m) => m.classList.remove('got'));
          cards.forEach((c) => { c.getAnimations().forEach((a) => a.cancel()); c.style.opacity = 0; });
          face.dataset.mood = 'idle';
          await sleep(450);
          for (let k = 0; k < 4; k++) {
            if (run !== id) return;
            const c = cards[k];
            face.look(from[k][0] / 14, 6, 520);
            c.style.opacity = 1;
            move(c, [{ transform: at(from[k], 0.8), opacity: 0 }, { opacity: 1, offset: 0.25 }, { transform: at([home[k][0] * 0.9, home[k][1] - 14, home[k][2] * 0.5], 1.08), offset: 0.78 }, { transform: at(home[k]), opacity: 1 }], 760);
            await sleep(600);
            if (run !== id) return;
            marks[k].classList.add('got');
            if (k < 3) face.react(k === 1 ? 'love' : 'happy', 480);
            await sleep(170);
          }
          obj.classList.add('done');
          face.dataset.mood = 'celebrate';
          cards.forEach((c, k) => move(c, [{ transform: at(home[k]) }, { transform: at([home[k][0] * 1.12, home[k][1] - 16, home[k][2] * 1.15], 1.05), offset: 0.35 }, { transform: at(home[k]) }], 620, { delay: k * 55, easing: 'ease-in-out' }));
          await sleep(2900);
          if (run !== id) return;
          // hand them back, ready to go again
          obj.classList.remove('done');
          face.dataset.mood = 'gg';
          cards.forEach((c, k) => move(c, [{ transform: at(home[k]), opacity: 1 }, { transform: at([home[k][0] * 0.4, 130, 0], 0.7), opacity: 0 }], 420, { delay: k * 40, easing: 'cubic-bezier(.5,0,.8,.4)' }));
          await sleep(620);
        }
      }
      sceneHooks[1] = { start() { if (reduce) { settled(); marks.forEach((m) => m.classList.add('got')); obj.classList.add('done'); face.dataset.mood = 'happy'; return; } play(++run); }, stop() { run++; } };
    }

    // scene 2 — the deal: Smiley deals five friends five cards each, and nobody takes it the same way
    {
      const deal = $('#deal'), cap = BL.el('div', 'scene-cap');
      // around the table from the dealer's left. hand: where their cards land, and which way they face
      const PEOPLE = [
        { skin: 'lou', name: 'Lou', x: 13, y: 61, hand: [29, 60, 78], each: () => {}, last: 'gg', nap: true },
        { skin: 'sam', name: 'Sam', x: 24, y: 17.5, hand: [35, 36, 140], each: (f) => f.react('thinking', 420), last: 'thinking' },
        { skin: 'rosie', name: 'Rosie', x: 76, y: 17.5, hand: [65, 36, 220], each: (f, k) => { if (k % 2) f.react('love', 520); }, last: 'love' },
        { skin: 'max', name: 'Max', x: 87, y: 61, hand: [71, 60, 282], each: (f) => f.react('happy', 480), last: 'celebrate' },
        { skin: 'dealer', name: 'Smiley', x: 50, y: 81, hand: [50, 70.5, 0], each: () => {}, last: 'smug' },
      ];
      deal.innerHTML = '<div class="deal-top"></div><div class="deal-help"><b>48</b>Help Stack</div>';
      deal.append(cap);
      const helpN = $('.deal-help b', deal);
      for (const p of PEOPLE) {
        p.el = BL.el('div', 'deal-seat', `${BL.faceHTML(p.skin)}${p.skin === 'dealer' ? '' : `<span>${p.name}</span>`}`);
        p.el.style.left = p.x + '%'; p.el.style.top = p.y + '%';
        p.face = p.el.firstElementChild;
        p.el.addEventListener('click', () => p.face.poke());
        deal.append(p.el);
      }
      const deck = Array.from({ length: 30 }, () => { const c = BL.el('div', 'deal-card', '<i>BEST<br>LIFE</i>'); deal.append(c); return c; });
      const pile = (i) => `translate(-50%, -50%) translate(${(i % 3) - 1}px, ${-i * 0.55}px) rotate(${((i * 37) % 5) - 2}deg)`;
      const MIDDLE = [50, 35];
      const put = (c, [x, y], transform) => { c.style.left = x + '%'; c.style.top = y + '%'; c.style.transform = transform; };
      /** the k-th card of someone's hand: a little fan, facing them */
      const held = (p, k) => `translate(-50%, -50%) rotate(${p.hand[2] + (k - 2) * 13}deg) translate(0, -26%)`;
      const stack = () => deck.forEach((c, i) => { c.getAnimations().forEach((a) => a.cancel()); c.style.zIndex = i; put(c, MIDDLE, pile(i)); });
      const NOTE = '<b>5</b> cards each, <b>23</b> in the Help Stack';
      let run = 0;
      /** slide a card from where it is to a new resting place */
      const send = (c, spot, transform, ms, lift) => {
        const box = deal.getBoundingClientRect(), was = getComputedStyle(c);
        const dx = parseFloat(was.left) - (spot[0] / 100) * box.width, dy = parseFloat(was.top) - (spot[1] / 100) * box.height, old = c.style.transform;
        put(c, spot, transform);
        return c.animate([{ transform: `translate(${dx}px, ${dy}px) ${old}` }, { transform: `translate(${dx * 0.3}px, ${dy * 0.3 - lift}px) ${transform} scale(1.14)`, offset: 0.55 }, { transform }], { duration: ms, easing: 'cubic-bezier(.35,.6,.25,1)' });
      };
      const eyes = (who, spot, ms) => { const r = deal.getBoundingClientRect(); who.face.lookAt(r.left + (spot[0] / 100) * r.width, r.top + (spot[1] / 100) * r.height, ms); };
      async function play(id) {
        const smiley = PEOPLE[4];
        while (run === id) {
          stack();
          helpN.textContent = 48;
          cap.innerHTML = 'Smiley deals, starting on the left.';
          PEOPLE.forEach((p) => { p.face.dataset.mood = p.nap ? 'sleep' : 'idle'; });
          await sleep(500);
          // a quick riffle
          deck.forEach((c, i) => c.animate([{ transform: pile(i) }, { transform: `${pile(i)} translate(${i % 2 ? 46 : -46}%, ${i % 2 ? -4 : 4}%) rotate(${i % 2 ? 7 : -7}deg)`, offset: 0.45 }, { transform: pile(i) }], { duration: 620, delay: (i % 10) * 9, easing: 'ease-in-out' }));
          smiley.face.react('happy', 700);
          await sleep(900);
          for (let n = 0; n < 25; n++) {
            if (run !== id) return;
            const p = PEOPLE[n % 5], k = Math.floor(n / 5), c = deck[29 - n];
            eyes(smiley, [p.x, p.y], 260);
            c.style.zIndex = 40 + n;
            send(c, p.hand, held(p, k), 430, 26);
            helpN.textContent = 47 - n;
            setTimeout(() => {
              if (run !== id) return;
              if (p.nap && k === 0) p.face.dataset.mood = 'surprised'; // Lou wakes up
              else if (p.nap && k === 1) p.face.dataset.mood = 'idle';
              else if (p !== smiley) { eyes(p, p.hand, 500); p.each(p.face, k); }
            }, 360);
            await sleep(k === 0 ? 210 : 118);
          }
          cap.innerHTML = NOTE;
          await sleep(480);
          for (const p of PEOPLE) { if (run !== id) return; p.face.dataset.mood = p.last; await sleep(130); }
          await sleep(3600);
          if (run !== id) return;
          // everyone hands their cards back
          PEOPLE.forEach((p) => { p.face.dataset.mood = 'idle'; });
          for (let n = 0; n < 25; n++) { const c = deck[29 - n]; setTimeout(() => { if (run === id) { send(c, MIDDLE, pile(29 - n), 420, 10); c.style.zIndex = 29 - n; } }, n * 16); }
          helpN.textContent = 48;
          await sleep(1000);
        }
      }
      stack();
      sceneHooks[2] = {
        start() {
          if (!reduce) return void play(++run);
          stack(); helpN.textContent = 23; cap.innerHTML = NOTE;
          for (let n = 0; n < 25; n++) { const p = PEOPLE[n % 5]; put(deck[29 - n], p.hand, held(p, Math.floor(n / 5))); deck[29 - n].style.zIndex = 40 + n; }
          PEOPLE.forEach((p) => { p.face.dataset.mood = p.last; });
        },
        stop() { run++; },
      };
    }

    showScene(Math.max(0, curScene));
  }

  // scene 3 — "Help me with…"
  {
    const ask = $('#ask');
    const panel = scenes[3];
    const ppl = [
      { name: 'Sam', x: 17, y: 53 }, { name: 'Rosie', x: 50, y: 31 }, { name: 'Max', x: 83, y: 53 }, { name: 'Lou', x: 50, y: 75 },
    ];
    const middle = (q) => { const r = q.orb.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
    const looks = (q, at, ms) => q.orb.lookAt(...middle(at), ms);
    const gaze = BL.el('div', 'gaze');
    ask.append(gaze);
    ppl.forEach((pp, i) => {
      const w = BL.el('div', 'who', `<div class="face-av">${BL.faceHTML(pp.name.toLowerCase())}</div><div class="name">${pp.name}</div>`);
      w.style.left = pp.x + '%'; w.style.top = pp.y + '%';
      ask.append(w);
      pp.el = w;
      pp.orb = $('bl-face', w);
      w.addEventListener('click', () => pp.orb.poke());
    });
    const bubble = BL.el('div', 'bubble');
    ask.append(bubble);
    const capEl = $('#askCap');
    let run = 0, turn = 0;
    const sets = ['MONEY', 'FOOD', 'FAMILY', 'FRIENDS', 'GOALS', 'HUMOR', 'HEALTH', 'GRIT'];
    async function loop(id) {
      while (run === id) {
        const A = ppl[turn % 4];
        const others = ppl.filter((q) => q !== A);
        const B = others[reduce ? 1 : Math.floor(Math.random() * 3)];
        const sname = sets[reduce ? 0 : Math.floor(Math.random() * sets.length)];
        const set = BL.SETS.find((s) => s.name === sname);
        ppl.forEach((q) => { q.el.classList.remove('asker', 'target'); q.orb.dataset.mood = 'idle'; });
        bubble.classList.remove('on');
        gaze.classList.remove('on');
        if (!reduce) await sleep(350);
        if (run !== id) return;
        // look!
        A.el.classList.add('asker');
        const W = ask.offsetWidth, Hh = ask.offsetHeight;
        const ax = (A.x / 100) * W, ay = (A.y / 100) * Hh, bx = (B.x / 100) * W, by = (B.y / 100) * Hh;
        const ang = Math.atan2(by - ay, bx - ax);
        looks(A, B, 2600);
        const crowd = others.filter((q) => q !== B); // the other two follow along
        crowd.forEach((q, i) => setTimeout(() => { if (run === id) looks(q, A, 1500); }, reduce ? 0 : 220 + i * 160));
        const dist = Math.hypot(bx - ax, by - ay);
        const radius = A.el.offsetWidth / 2;
        const start = radius * 1.1 + (Math.sin(ang) > .9 ? 22 : 6);
        const end = radius + (Math.sin(ang) < -.9 ? 22 : 6);
        gaze.style.left = ax + Math.cos(ang) * start + 'px';
        gaze.style.top = ay + Math.sin(ang) * start + 'px';
        gaze.style.width = Math.max(0, dist - start - end) + 'px';
        gaze.style.transform = `rotate(${ang}rad)`;
        gaze.classList.add('on');
        B.el.classList.add('target');
        capEl.innerHTML = `${A.name} looks directly at ${B.name}…`;
        if (!reduce) { await sleep(180); if (run !== id) return; B.orb.react('surprised', 620); looks(B, A, 2600); await sleep(560); }
        if (run !== id) return;
        A.orb.dataset.mood = 'asking';
        looks(A, B, 1600);
        bubble.innerHTML = `<small>${A.name}</small>Help me with <u>${sname}</u>!`;
        bubble.classList.add('on');
        capEl.innerHTML = `${A.name} asks <b>${B.name}</b> for help.`;
        if (reduce) return;
        await sleep(520);
        if (run !== id) return;
        B.orb.dataset.mood = 'thinking';
        crowd.forEach((q) => looks(q, B, 1600));
        await sleep(780);
        if (run !== id) return;
        gaze.classList.remove('on');
        A.orb.dataset.mood = 'idle';
        looks(A, B, 700);
        B.orb.dataset.mood = 'gg';
        // Pass between the rims rather than covering either player's face.
        const g = BL.el('div', 'give');
        g.append(BL.flatCard(set.id, true));
        ask.append(g);
        const ux = Math.cos(ang), uy = Math.sin(ang);
        const gap = Math.min(dist * .42, radius + g.offsetWidth * .5);
        const side = Math.abs(uy) > .9 ? radius * .86 : 0;
        const at = (x, y, scale, tilt) =>
          `translate(${x + side}px, ${y}px) translate(-50%, -50%) rotate(${tilt}deg) scale(${scale})`;
        const pass = g.animate([
          { transform: at(bx - ux * gap, by - uy * gap, .25, -12), opacity: 0 },
          { transform: at(bx - ux * gap, by - uy * gap, .84, -7), opacity: 1, offset: .22 },
          { transform: at((ax + bx) / 2, (ay + by) / 2 - 6, 1, 0), opacity: 1, offset: .48 },
          { transform: at(ax + ux * gap, ay + uy * gap, .8, 7), opacity: 1, offset: .75 },
          { transform: at(ax + ux * gap, ay + uy * gap, .28, 10), opacity: 0 },
        ], { duration: 1120, easing: 'ease-in-out', fill: 'both' });
        pass.onfinish = () => g.remove();
        capEl.innerHTML = `${B.name} helps with <b>${sname}</b>!`;
        await sleep(720);
        if (run !== id) return;
        A.orb.dataset.mood = Math.random() < 0.4 ? 'celebrate' : 'happy';
        B.orb.dataset.mood = 'happy';
        crowd.forEach((q) => { looks(q, A, 1200); if (Math.random() < 0.5) q.orb.react(Math.random() < 0.5 ? 'gg' : 'wink', 1000); });
        await sleep(1250);
        turn++;
      }
    }
    let active = false, inView = false, askW = 0, askH = 0;
    const stop = () => {
      active = false;
      ask.classList.remove('live');
      run++;
      ask.querySelectorAll('.give').forEach((card) => card.remove());
    };
    const sync = () => {
      const show = !document.hidden && (howSimple.matches ? inView : howVisible && curScene === 3);
      ask.classList.toggle('live', show);
      if (show === active) return;
      if (!show) return stop();
      active = true;
      loop(++run);
    };
    sceneHooks[3] = { start: sync, stop };
    new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      if (howSimple.matches) sync();
    }).observe(panel);
    new ResizeObserver(([entry]) => {
      const w = Math.round(entry.contentRect.width), h = Math.round(entry.contentRect.height);
      if (Math.abs(w - askW) <= 2 && Math.abs(h - askH) <= 2) return;
      askW = w; askH = h;
      if (active) { stop(); sync(); }
    }).observe(ask);
    document.addEventListener('visibilitychange', sync);
    howSimple.addEventListener('change', () => { stop(); sync(); });
  }

  const placeScenes = () => scenes.forEach((scene, i) => (howSimple.matches ? steps[i] : $('#sceneWrap')).append(scene));
  placeScenes();
  const playing = new Set();
  const inline = new IntersectionObserver((es) => es.forEach((e) => {
    const i = scenes.indexOf(e.target), h = sceneHooks[i];
    if (!howSimple.matches || i === 3 || !h) return;
    e.target.classList.toggle('on', e.isIntersecting);
    if (e.isIntersecting === playing.has(i)) return;
    if (e.isIntersecting) { playing.add(i); h.start && h.start(); } else { playing.delete(i); h.stop && h.stop(); }
  }), { threshold: 0.3 });

  // Keep all four steps readable together. Each step can play its example on demand.
  steps.forEach((step, i) => {
    const button = BL.el('button', 'scene-pick');
    button.type = 'button';
    button.setAttribute('aria-label', 'Show example for ' + $('h3', step).textContent);
    button.setAttribute('aria-controls', 'sceneWrap');
    button.addEventListener('click', () => { ensureHowScenes(); showScene(i); });
    step.append(button);
  });
  showScene(0);
  // lazy-build scenes right before #how scrolls into view, and only animate while visible
  new IntersectionObserver((es) => {
    if (!es[0].isIntersecting || howBuilt) return;
    ensureHowScenes();
    scenes.forEach((q) => inline.observe(q));
  }, { rootMargin: '500px 0px' }).observe($('#how'));
  const syncHowActive = () => {
    const h = sceneHooks[curScene];
    if (!h || howSimple.matches) return;
    if (howVisible && !document.hidden) h.start && h.start(); else h.stop && h.stop();
  };
  new IntersectionObserver((es) => {
    howVisible = es[0].isIntersecting;
    if (howVisible) ensureHowScenes();
    syncHowActive();
  }).observe($('#how'));
  document.addEventListener('visibilitychange', syncHowActive);
  howSimple.addEventListener('change', () => {
    playing.clear();
    sceneHooks.forEach((h) => h.stop && h.stop());
    placeScenes();
    scenes.forEach((q, i) => { q.classList.toggle('on', i === curScene); inline.unobserve(q); inline.observe(q); });
    syncHowActive();
  });
  // "Read the rules card": shows the official wording under each step
  const rulesBtn = $('#rulesToggle');
  if (rulesBtn) rulesBtn.addEventListener('click', () => {
    const on = $('#how').classList.toggle('rules-on');
    rulesBtn.setAttribute('aria-expanded', String(on));
    rulesBtn.textContent = on ? 'Hide the rules card' : 'Read the rules card';
  });

  /* ================================================================== */
  /*  FOOTER                                                            */
  /* ================================================================== */
  const fi = $('#footIcons');
  BL.SETS.forEach((s) => {
    const i = BL.el('img');
    i.src = BL.iconURI(s.icon);
    i.alt = s.name;
    i.title = s.name;
    i.decoding = 'async';
    fi.append(i);
  });
})();
