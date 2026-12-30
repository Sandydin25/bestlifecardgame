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
  let ogGoing = false, ogTimers = [];
  const goOtherGame = (e) => {
    const aOG = e.target.closest('a[href="onguard/"]');
    const aSTT = e.target.closest('a[href="stactactoe/"]');
    const aMM = e.target.closest('a[href="mastermaze/"]');
    const a = aOG || aSTT || aMM;
    if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (ogGoing) return;
    ogGoing = true;
    setSheet(false);
    const fromSwitch = sw.contains(a) && sw.classList.contains('has-og');
    if (aOG) {
      if (fromSwitch) { sw.classList.add('go', 'go-og'); placePill(swOG); }
      if (document.fonts) document.fonts.load("italic 900 80px 'OG Barlow Condensed'").catch(() => {});
      try { sessionStorage.setItem('og-from', 'bestlife'); } catch (err) {}
      ogTimers.push(setTimeout(() => {
        const w = BL.el('div', 'og-wipe', '<i class="r"><b>ON</b></i><i class="b"><b>GUARD</b></i>');
        w.setAttribute('aria-hidden', 'true');
        document.body.append(w);
        ogTimers.push(setTimeout(() => { location.href = a.href; }, 520));
      }, fromSwitch ? 380 : 0));
    } else if (aMM) {
      if (fromSwitch) { sw.classList.add('go', 'go-mm'); placePill(swMM); }
      if (document.fonts) document.fonts.load("900 80px 'MM Unbounded'").catch(() => {});
      try { sessionStorage.setItem('mm-from', 'bestlife'); } catch (err) {}
      ogTimers.push(setTimeout(() => {
        const w = BL.el('div', 'mm-wipe', '<b>MASTER</b><b>MAZE</b>');
        w.setAttribute('aria-hidden', 'true');
        document.body.append(w);
        ogTimers.push(setTimeout(() => { location.href = a.href; }, 520));
      }, fromSwitch ? 380 : 0));
    } else {
      if (fromSwitch) { sw.classList.add('go', 'go-stt'); placePill(swSTT); }
      try { sessionStorage.setItem('stt-from', 'bestlife'); } catch (err) {}
      ogTimers.push(setTimeout(() => {
        const w = BL.el('div', 'stt-wipe', '<div class="sc-grid"><span>S</span><span>T</span><span>A</span><span>C</span><span></span><span>T</span><span>A</span><span>C</span><span></span><span>T</span><span>O</span><span>E</span></div>');
        w.setAttribute('aria-hidden', 'true');
        document.body.append(w);
        ogTimers.push(setTimeout(() => { location.href = a.href; }, 520));
      }, fromSwitch ? 380 : 0));
    }
  };
  document.addEventListener('click', goOtherGame);
  addEventListener('pagehide', () => { ogTimers.forEach(clearTimeout); ogTimers = []; });
  addEventListener('pageshow', (e) => { if (e.persisted) { ogTimers.forEach(clearTimeout); ogTimers = []; ogGoing = false; document.querySelectorAll('.og-wipe,.stt-wipe,.mm-wipe').forEach((w) => w.remove()); sw.classList.remove('go', 'go-og', 'go-stt', 'go-mm'); settlePill(); } });
  // warm up On Guard's display face as soon as someone points at the tab, so its wipe text never swaps font mid-slide
  if (swOG) swOG.addEventListener('pointerenter', () => document.fonts && document.fonts.load("italic 900 80px 'OG Barlow Condensed'").catch(() => {}), { once: true });
  if (swMM) swMM.addEventListener('pointerenter', () => document.fonts && document.fonts.load("900 80px 'MM Unbounded'").catch(() => {}), { once: true });
  // coming back from On Guard: drop the cover class once its slide-out is done
  if (document.documentElement.classList.contains('from-og')) setTimeout(() => document.documentElement.classList.remove('from-og'), 1300);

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

  const grid = $('#setGrid');
  let timers = [], shuffling = false;
  const order = ['money', 'food', 'family', 'friends', 'goals', 'health', 'humor', 'education', 'knowledge', 'belief', 'freedom', 'grit'];
  const slots = order.map((id) => {
    const s = BL.set(id);
    const slot = BL.el('div', 'slot');
    const c = BL.card(id);
    c.tabIndex = 0;
    c.setAttribute('role', 'button');
    c.append(BL.el('div', 'glare'));
    const lab = BL.el('div', 'slot-label', `<i style="--c:${s.bg}"></i>${s.name}<span class="qn">1 of 4</span>`);
    slot.append(c, lab);
    grid.append(slot);
    // tap: the card flips over and comes back showing the set's next Connecting Point
    let qi = 0, busy = false;
    const flip = async () => {
      if (busy || shuffling) return;
      if (c.classList.contains('flipped')) { c.classList.remove('flipped'); return; }
      busy = true;
      c.classList.add('flipped');
      await sleep(430);
      qi = (qi + 1) % s.quotes.length;
      c.querySelector('.f-cp p').textContent = s.quotes[qi];
      lab.querySelector('.qn').textContent = `${qi + 1} of 4`;
      c.setAttribute('aria-label', `${s.name} card ${qi + 1} of 4: ${s.quotes[qi]}`);
      c.classList.remove('flipped');
      await sleep(500);
      busy = false;
    };
    c.addEventListener('click', flip);
    c.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); } });
    if (!reduce) {
      let cachedR = null;
      c.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') cachedR = c.getBoundingClientRect(); });
      c.addEventListener('pointermove', (e) => {
        if (e.pointerType !== 'mouse') return;
        const r = cachedR || (cachedR = c.getBoundingClientRect());
        const px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
        c.style.transform = `rotateY(${(px - 0.5) * 18}deg) rotateX(${(0.5 - py) * 16}deg) translateZ(20px)`;
        c.style.transition = 'transform .1s';
        c.style.setProperty('--gx', px * 100 + '%');
        c.style.setProperty('--gy', py * 100 + '%');
      });
      c.addEventListener('pointerleave', () => { cachedR = null; c.style.transition = ''; c.style.transform = ''; });
    }
    return slot;
  });

  // deal-in animation when the grid first appears
  let dealt = false;
  new IntersectionObserver((es, ob) => {
    if (!es[0].isIntersecting || dealt) return;
    dealt = true; ob.disconnect();
    const gr = grid.getBoundingClientRect();
    const cx = gr.left + gr.width / 2, cy = gr.top + Math.min(gr.height / 2, 300);
    slots.forEach((sl, i) => {
      const r = sl.getBoundingClientRect();
      const dx = cx - (r.left + r.width / 2), dy = cy - (r.top + r.height / 2);
      sl.animate([
        { transform: `translate(${dx}px, ${dy}px) rotate(${(i % 2 ? 1 : -1) * (8 + i)}deg) scale(.7)`, opacity: 0 },
        { opacity: 1, offset: 0.2 },
        { transform: 'none', opacity: 1 },
      ], { duration: 900, delay: i * 70, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' });
    });
  }, { threshold: 0.12 }).observe(grid);

  const clearTimers = () => { timers.forEach(clearTimeout); timers = []; };
  const stagger = (fn, i, ms) => timers.push(setTimeout(fn, i * ms));
  $('#flipAllBtn').addEventListener('click', () => {
    if (shuffling) return;
    clearTimers();
    const cards = slots.map((s) => s.querySelector('.card'));
    const anyFront = cards.some((c) => !c.classList.contains('flipped'));
    cards.forEach((c, i) => stagger(() => c.classList.toggle('flipped', anyFront), i, 60));
  });
  $('#shuffleBtn').addEventListener('click', async () => {
    if (shuffling) return;
    shuffling = true;
    clearTimers();
    const cards = slots.map((s) => s.querySelector('.card'));
    cards.forEach((c) => c.classList.add('flipped')); await sleep(650);
    const first = new Map(slots.map((s) => [s, s.getBoundingClientRect()]));
    const r = Math.random;
    const arr = slots.slice();
    for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
    arr.forEach((s) => grid.append(s));
    slots.splice(0, slots.length, ...arr);
    {
      await Promise.all(arr.map((s, i) => {
        const a = first.get(s), b = s.getBoundingClientRect();
        return s.animate([
          { transform: `translate(${a.left - b.left}px, ${a.top - b.top}px)` },
          { transform: `translate(${(a.left - b.left) / 2}px, ${(a.top - b.top) / 2 - 40}px) rotate(${(r() - 0.5) * 20}deg)` },
          { transform: 'none' },
        ], { duration: 700, delay: i * 25, easing: 'cubic-bezier(.4,0,.2,1)' }).finished;
      }));
      arr.forEach((s, i) => stagger(() => s.querySelector('.card').classList.remove('flipped'), i, 60));
      await sleep(arr.length * 60 + 300);
    }
    shuffling = false;
  });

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
  // Only the ask demonstration travels into the list on phones and tablets.
  const howSimple = matchMedia('(max-width: 900px)');
  let howVisible = false;

  function ensureHowScenes() {
    if (howBuilt || howSimple.matches) return;
    howBuilt = true;

    // scene 0 — anatomy of the deck
    {
      const anat = $('#anat');
      const ids = BL.SETS.map((s) => s.id);
      ids.forEach((id, i) => {
        const stk = BL.el('div', 'stk');
        for (let k = 0; k < 4; k++) stk.append(BL.flatCard(id, true));
        stk.style.transitionDelay = i * 55 + 'ms';
        anat.append(stk);
      });
      sceneHooks[0] = {};
    }

    // scene 1 — object: collect 4 MONEY
    {
      const obj = $('#obj');
      const tally = $('#tally');
      const cards = [], marks = [];
      for (let k = 0; k < 4; k++) {
        const c = BL.flatCard('money', true);
        obj.append(c);
        cards.push(c);
        const m = BL.el('span', '', `<img src="${BL.iconURI('money')}" alt="" decoding="async">`);
        tally.append(m);
        marks.push(m);
      }
      const scat = [[-150, -60, -40], [170, -40, 35], [-160, 120, 25], [160, 140, -30]];
      const fan = [[-60, 18, -16], [-20, 6, -5], [20, 6, 5], [60, 18, 16]];
      let run = 0;
      const reset = () => {
        obj.classList.remove('done');
        cards.forEach((c, k) => { c.style.transition = 'none'; c.style.transform = `translate(${scat[k][0]}%, ${scat[k][1]}%) rotate(${scat[k][2]}deg) scale(.9)`; c.style.opacity = 0.0; });
        marks.forEach((m) => m.classList.remove('got'));
      };
      async function play(id) {
        while (run === id) {
          reset();
          await sleep(400);
          for (let k = 0; k < 4; k++) {
            if (run !== id) return;
            const c = cards[k];
            c.style.transition = 'transform .8s cubic-bezier(.2,.8,.2,1), opacity .3s';
            c.style.opacity = 1;
            c.style.transform = `translate(${fan[k][0]}%, ${fan[k][1]}%) rotate(${fan[k][2]}deg)`;
            await sleep(500);
            marks[k].classList.add('got');
          }
          await sleep(400);
          if (run !== id) return;
          obj.classList.add('done');
          await sleep(2400);
        }
      }
      reset();
      sceneHooks[1] = { start() { if (reduce) { cards.forEach((c, k) => { c.style.opacity = 1; c.style.transform = `translate(${fan[k][0]}%, ${fan[k][1]}%) rotate(${fan[k][2]}deg)`; }); marks.forEach((m) => m.classList.add('got')); obj.classList.add('done'); return; } play(++run); }, stop() { run++; } };
    }

    // scene 2 — the deal
    {
      const deal = $('#deal');
      deal.innerHTML = `<div class="deal-ctrl"><span class="lbl">How many players?</span><div class="seg" role="group" aria-label="Number of players">${[2, 3, 4, 5, 6].map((n) => `<button type="button" aria-pressed="${n === 4}" data-n="${n}">${n}</button>`).join('')}</div></div>
        <div class="deal-table"><div class="deal-stack"></div><div class="deal-help"><b>48</b>Help Stack</div></div><div class="scene-cap" id="dealCap"></div>`;
      const table = $('.deal-table', deal);
      const stack = $('.deal-stack', deal);
      for (let i = 0; i < 3; i++) stack.append(BL.flatBack());
      const helpN = $('.deal-help b', deal);
      const cap = $('#dealCap');
      const avatars = ['grin', 'hugface', 'medal', 'apple', 'money', 'globe'];
      let n = 4, run = 0;
      async function doDeal(id) {
        $$('.deal-seat, .fly', table).forEach((e) => e.remove());
        const per = n <= 4 ? 7 : 5;
        cap.innerHTML = `<b>${n}</b> players → <b>${per}</b> cards each · <b>${48 - n * per}</b> left in the Help Stack`;
        const seats = [];
        for (let i = 0; i < n; i++) {
          const a = Math.PI / 2 + (i / n) * Math.PI * 2;
          const x = 50 + Math.cos(a) * 46, y = 50 + Math.sin(a) * 46;
          const s = BL.el('div', 'deal-seat' + (i === 0 ? ' dealer' : ''), `<img src="${BL.iconURI(avatars[i])}" alt="" decoding="async"><span class="n">0</span>`);
          s.style.left = x + '%'; s.style.top = y + '%';
          table.append(s);
          seats.push({ el: s, x, y, n: 0 });
        }
        let left = 48;
        helpN.textContent = left;
        await sleep(350);
        for (let r = 0; r < per; r++) {
          for (let i = 0; i < n; i++) {
            if (run !== id) return;
            const seat = seats[(i + 1) % n]; // dealing starts to the dealer's left
            const f = BL.el('div', 'fly');
            f.append(BL.flatBack());
            f.style.left = '50%'; f.style.top = '50%';
            table.append(f);
            const dx = ((seat.x - 50) / 100) * table.offsetWidth, dy = ((seat.y - 50) / 100) * table.offsetHeight;
            f.animate([{ transform: 'translate(0,0) rotate(0)' }, { transform: `translate(${dx * 0.82}px, ${dy * 0.82}px) rotate(${(Math.random() - 0.5) * 40 + 180}deg)` }], { duration: 320, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards' })
              .finished.then(() => { f.remove(); seat.n++; $('.n', seat.el).textContent = seat.n; });
            left--;
            helpN.textContent = left;
            await sleep(55);
          }
        }
      }
      $$('.seg button', deal).forEach((b) => b.addEventListener('click', () => {
        n = +b.dataset.n;
        $$('.seg button', deal).forEach((x) => x.setAttribute('aria-pressed', x === b));
        doDeal(++run);
      }));
      sceneHooks[2] = { start() { doDeal(++run); }, stop() { run++; } };
    }

    showScene(Math.max(0, curScene));
  }

  // scene 3 — "Help me with…"
  {
    const ask = $('#ask');
    const panel = scenes[3];
    const placePanel = () => (howSimple.matches ? steps[3] : $('#sceneWrap')).append(panel);
    placePanel();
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
    howSimple.addEventListener('change', () => { stop(); placePanel(); sync(); });
  }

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
    if (es[0].isIntersecting) ensureHowScenes();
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
    if (!howSimple.matches && howVisible) ensureHowScenes();
    const h = sceneHooks[curScene];
    if (curScene === 3) return;
    if (howSimple.matches && h && h.stop) h.stop();
    else if (!howSimple.matches && howVisible && h && h.start) h.start();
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
