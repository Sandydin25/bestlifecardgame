/* Wins, ties and losses against each computer opponent, kept on this device and shared by all four games.
   js/progress.js adds them up for the Best Life board.

     bl-record = { v: 1, r: { bl_smiley: { w, d, l }, og_gentle: …, stt_clever: … } }

   Sped-up and automated games (?fast, ?test) never count. */
(function () {
  'use strict';
  const KEY = 'bl-record', OLD = 'bl-board';
  const counts = !/[?&](fast|test)\b/.test(location.search);
  const int = (n) => Math.max(0, Math.floor(Number(n)) || 0);
  let memory = null; // used only when the browser refuses storage

  /** Records used to belong to a guest or to a username. Whoever's they were, they're this device's now. */
  function bringOver() {
    const r = {};
    try {
      const old = JSON.parse(localStorage.getItem(OLD));
      const add = (id, x) => { if (!x || /^mm_/.test(id)) return; const t = (r[id] = r[id] || { w: 0, d: 0, l: 0 }); for (const k of ['w', 'd', 'l']) t[k] += int(x[k]); };
      // r: not sent yet, send: on its way, c: last total seen online
      for (const b of Object.values((old && old.b) || {})) for (const part of [b.r, b.send, b.c]) for (const id in part || {}) add(id, part[id]);
    } catch (e) {}
    return { v: 1, r };
  }
  function load() {
    if (memory) return memory;
    try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && s.v === 1 && s.r) return s; } catch (e) {}
    return bringOver();
  }
  function save(s) {
    try { localStorage.setItem(KEY, JSON.stringify(s)); localStorage.removeItem(OLD); memory = null; } catch (e) { memory = s; }
  }
  const listeners = new Set();
  const tell = () => listeners.forEach((fn) => { try { fn(); } catch (e) {} });

  /** result: 'w', 'd' or 'l', from the player's side */
  function add(id, result) {
    if (!counts || !/^[wdl]$/.test(result)) return;
    const s = load(), r = (s.r[id] = s.r[id] || { w: 0, d: 0, l: 0 });
    r[result] = int(r[result]) + 1;
    save(s);
    tell();
  }
  const get = (id) => { const r = load().r[id] || {}; return { w: int(r.w), d: int(r.d), l: int(r.l) }; };

  try { if (!localStorage.getItem(KEY) && localStorage.getItem(OLD)) save(bringOver()); } catch (e) {}
  addEventListener('storage', (e) => { if (e.key === KEY) tell(); });
  window.BLRecord = { add, get, counts, onChange: (fn) => listeners.add(fn) };
})();
