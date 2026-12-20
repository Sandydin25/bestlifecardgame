/* Shared title-screen decorations. The games themselves never wait for them. */
(() => {
  'use strict';
  const root = document.documentElement;
  const home = document.getElementById('startScreen');
  const app = document.getElementById('app');
  const storageKey = 'bl-classic-2026';
  const preview = new URLSearchParams(location.search).get('theme');
  const now = new Date();
  const inSeason = now.getFullYear() === 2026 && now.getMonth() === 11;
  if (!inSeason && preview !== 'christmas') return;

  let classic = false;
  try { classic = localStorage.getItem(storageKey) === '1'; } catch {}
  const enabled = preview === 'christmas' || (preview !== 'classic' && !classic);
  root.classList.toggle('christmas', enabled);

  // Only an explicit button press changes the preference on subsequent pages.
  const footer = document.querySelector('.foot');
  if (footer) {
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'holiday-toggle';
    toggle.textContent = 'Christmas decorations';
    toggle.setAttribute('aria-pressed', String(enabled));
    toggle.addEventListener('click', () => {
      const on = root.classList.toggle('christmas');
      toggle.setAttribute('aria-pressed', String(on));
      try {
        if (on) localStorage.removeItem(storageKey);
        else localStorage.setItem(storageKey, '1');
      } catch {}
    });
    footer.append(toggle);
  }

  const scene = document.createElement('div');
  scene.className = 'holiday-scene';
  scene.setAttribute('aria-hidden', 'true');
  // Keep the title art, controls and live 3D demonstration in front of the snow.
  if (home) home.prepend(scene);
  else app.querySelector('.stage').before(scene);

  const syncVisibility = () => scene.classList.toggle('paused', document.hidden);
  document.addEventListener('visibilitychange', syncVisibility);
  syncVisibility();

  // Distribute flakes evenly, with independent phases so the page opens mid-snowfall.
  for (let i = 0; i < 42; i++) {
    const flake = document.createElement('i');
    flake.className = 'holiday-flake';
    const size = i % 5 === 0 ? 12 + i % 9 : 2 + i % 4;
    const duration = (size > 5 ? 10 : 16) + i * 7 % 9;
    flake.style.cssText = `left:${(i * 61.8034) % 100}%;width:${size}px;
      --drift:${i % 2 ? -1 : 1}em;opacity:${0.26 + (i % 7) * 0.07};
      animation-duration:${duration}s, ${3 + i % 4}s;animation-delay:-${duration * (i * 0.41421 % 1)}s`;
    scene.append(flake);
  }

  // The bulbs follow two quadratic arcs. Keep them round as the cord stretches.
  const lights = document.createElement('div');
  lights.className = 'holiday-lights';
  lights.innerHTML = '<svg viewBox="0 0 100 100" preserveAspectRatio="none"><path d="M0 0Q25 190 50 0Q75 190 100 0" fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>';
  let colors = ['#ff5260', '#ffdb55', '#39ebb3', '#79cfff', '#fff2b6'];
  if (document.getElementById('titleSlot')) colors = ['#e52538', '#1f6bff', '#009e60', '#e88c00', '#c53050'];
  if (document.getElementById('markText')) colors = ['#ffbb43', '#fff2bc', '#ed4135', '#42bd92', '#ff874f'];
  if (document.getElementById('heroMark')) colors = ['#ff743d', '#ffd642', '#ffedca', '#64c5ac', '#f05542'];
  for (let i = 0; i < 20; i++) {
    const bulb = document.createElement('i');
    const t = (i % 10 + 0.5) / 10;
    bulb.style.cssText = `left:${(i + 0.5) * 5}%;top:${380 * t * (1 - t)}%;
      color:${colors[i % colors.length]};rotate:${(0.5 - t) * 50}deg;animation-delay:-${i * 1.31}s`;
    lights.append(bulb);
  }
  scene.append(lights);

  if (home) {
    // A short flurry on the existing Smiley greeting, also triggered by keyboard.
    const deal = document.getElementById('smileyDeal');
    const burst = document.createElement('span');
    burst.className = 'holiday-burst';
    burst.setAttribute('aria-hidden', 'true');
    for (const side of [-1, 1]) {
      for (let i = 0; i < 5; i++) {
        const star = document.createElement('i');
        const angle = (i - 2) * 0.62 - 0.16;
        star.style.cssText = `--burst-x:${side * Math.cos(angle) * 370}%;--burst-y:${Math.sin(angle) * 370}%;animation-delay:${i * 18}ms`;
        burst.append(star);
      }
    }
    deal.append(burst);
    deal.addEventListener('click', () => {
      if (!root.classList.contains('christmas') || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      if (burst.classList.contains('flurry')) {
        for (const animation of burst.getAnimations({ subtree: true })) animation.currentTime = 0;
      } else {
        burst.classList.add('flurry');
      }
    });
    burst.addEventListener('animationcancel', () => burst.classList.remove('flurry'));
    burst.addEventListener('animationend', e => {
      if (e.target === burst.lastElementChild) burst.classList.remove('flurry');
    });
  }
})();
