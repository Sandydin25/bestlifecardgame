/* Best Life — pure game rules for 2–6 players (used by online play; no DOM).
   Full 52-card Gold Edition deck: 12 sets of 4 Best Life cards + 4 Action cards
   (2× Take Another Turn, 2× Take 2 Cards From Any Player).
   From the rules card: 7 cards each for 2–4 players, 5 each for 5–6; the rest is the Help Stack.
   On your turn ask one player "Help me with <set>" for a set you hold, or play an Action card
   from your hand. Four of a kind wins the set. Most sets wins.
   State is plain JSON so it can live in Firebase (which drops empty arrays, hence the `|| []`s). */
(function (root) {
  'use strict';
  const SET_IDS = ['goals', 'humor', 'education', 'health', 'money', 'belief', 'food', 'freedom', 'family', 'knowledge', 'friends', 'grit'];
  const ACTION_IDS = ['act_turn', 'act_take'];
  const setOf = (card) => card.replace(/\d+$/, '');
  const isAction = (id) => ACTION_IDS.includes(id);
  const arr = (x) => (Array.isArray(x) ? x.filter((v) => v != null) : x && typeof x === 'object' ? Object.values(x) : []);

  function shuffle(a, rnd = Math.random) {
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  function hand(s, pid) { return arr(s.hands && s.hands[pid]); }
  /** a state read back from Firebase can be missing empty parts (it drops empty lists): rebuild them */
  function norm(s) {
    s.order = arr(s.order);
    s.hands = s.hands || {};
    s.won = s.won || {};
    s.extraTurns = s.extraTurns || {};
    s.order.forEach((p) => { s.hands[p] = hand(s, p); s.won[p] = won(s, p); });
    s.deck = arr(s.deck);
    return s;
  }
  function won(s, pid) { return arr(s.won && s.won[pid]); }
  function totalWon(s) { return s.order.reduce((n, p) => n + won(s, p).length, 0); }

  /** pull any completed Best Life sets out of pid's hand */
  function collectSets(s, pid) {
    const h = hand(s, pid), counts = {};
    h.forEach((c) => {
      const id = setOf(c);
      if (!isAction(id)) counts[id] = (counts[id] || 0) + 1;
    });
    const done = Object.keys(counts).filter((k) => counts[k] === 4);
    if (done.length) {
      s.hands[pid] = h.filter((c) => !done.includes(setOf(c)));
      s.won[pid] = won(s, pid).concat(done);
    }
    return done;
  }

  /** true if player `pid` has at least one legal move right now */
  function canAct(s, pid) {
    const h = hand(s, pid);
    if (!h.length) return false;
    if (h.some((c) => !isAction(setOf(c)))) return true;
    if (h.some((c) => setOf(c) === 'act_turn')) return true;
    if (h.some((c) => setOf(c) === 'act_take') && s.order.some((o) => o !== pid && hand(s, o).length > 0)) return true;
    return false;
  }

  function newGame(order, rnd = Math.random) {
    if (order.length < 2 || order.length > 6) throw new Error('2 to 6 players');
    const cards = SET_IDS.flatMap((id) => [0, 1, 2, 3].map((k) => id + k))
      .concat(ACTION_IDS.flatMap((id) => [0, 1].map((k) => id + k)));
    const deck = shuffle(cards, rnd);
    const per = order.length <= 4 ? 7 : 5;
    const s = { order: order.slice(), deck, hands: {}, won: {}, extraTurns: {}, turn: order[0], phase: 'playing', n: 0, last: null };
    order.forEach((p) => { s.hands[p] = []; s.won[p] = []; });
    for (let r = 0; r < per; r++) for (const p of order) s.hands[p].push(s.deck.pop());
    const dealtSets = [];
    order.forEach((p) => collectSets(s, p).forEach((id) => dealtSets.push({ by: p, set: id })));
    s.last = { kind: 'deal', per, sets: dealtSets };
    settleTurn(s, order[0]);
    return s;
  }

  /** make `pid` the player to move, skipping/drawing for empty hands; ends the game when done */
  function settleTurn(s, pid) {
    s.deck = arr(s.deck);
    if (totalWon(s) === SET_IDS.length) { s.phase = 'over'; s.turn = null; return; }
    const i = s.order.indexOf(pid);
    for (let tries = 0; tries < s.order.length; tries++) {
      const p = s.order[(i + tries) % s.order.length];
      if (canAct(s, p)) { s.turn = p; return; }
      if (s.skipped && s.skipped[p] >= 2) {
        if (s.extraTurns) delete s.extraTurns[p];
        continue; // away, cards returned: sits out until they're back
      }
      if (!hand(s, p).length && s.deck.length) {
        // out of cards: draw one from the Help Stack and keep the turn if playable
        const c = s.deck.pop();
        s.hands[p] = [c];
        s.autoDraw = p;
        s.autoDrawCard = c;
        if (canAct(s, p)) { s.turn = p; return; }
      }
      if (s.extraTurns && s.extraTurns[p]) delete s.extraTurns[p];
    }
    s.phase = 'over'; s.turn = null; // nobody can act and the stack is empty
  }

  function canAsk(s, by, target, set) {
    if (s.phase !== 'playing') return 'The game is over.';
    if (!arr(s.order).includes(by)) return 'You’re not in this game.';
    if (s.turn !== by) return 'It’s not your turn.';
    if (isAction(set)) return 'Tap an Action card to play it — you can’t ask for it.';
    if (!s.order.includes(target) || target === by) return 'Pick another player to ask.';
    if (!hand(s, by).some((c) => setOf(c) === set)) return 'You can only ask for a set you hold.';
    return null;
  }

  /** apply "by asks target for set"; returns a new state (input untouched) */
  function ask(prev, by, target, set) {
    const err = canAsk(prev, by, target, set);
    if (err) throw new Error(err);
    const s = norm(JSON.parse(JSON.stringify(prev)));
    delete s.autoDraw;
    delete s.autoDrawCard;
    if (s.skipped) delete s.skipped[by]; // they're playing again
    s.n = (s.n || 0) + 1;
    const got = s.hands[target].filter((c) => setOf(c) === set);
    const last = { kind: 'ask', n: s.n, by, target, set, got: got.length, drew: null, again: false, bonusTurn: false, sets: [] };
    if (got.length) {
      s.hands[target] = s.hands[target].filter((c) => setOf(c) !== set);
      s.hands[by] = s.hands[by].concat(got);
      last.cards = got;
      last.again = true;
    } else if (s.deck.length) {
      const c = s.deck.pop();
      s.hands[by].push(c);
      last.drew = setOf(c);
      last.drewCard = c;
      last.again = last.drew === set;
    }
    last.sets = collectSets(s, by);
    if (!last.again && s.extraTurns[by] > 0) {
      s.extraTurns[by]--;
      if (!s.extraTurns[by]) delete s.extraTurns[by];
      last.again = true;
      last.bonusTurn = true;
    }
    s.last = last;
    settleTurn(s, last.again ? by : s.order[(s.order.indexOf(by) + 1) % s.order.length]);
    return s;
  }

  function canPlayAction(s, by, actionId, target) {
    if (s.phase !== 'playing') return 'The game is over.';
    if (!arr(s.order).includes(by)) return 'You’re not in this game.';
    if (s.turn !== by) return 'It’s not your turn.';
    if (!isAction(actionId)) return 'Not an Action card.';
    if (!hand(s, by).some((c) => setOf(c) === actionId)) return 'You don’t hold that Action card.';
    if (actionId === 'act_take') {
      if (!s.order.includes(target) || target === by) return 'Pick another player to take cards from.';
      if (!hand(s, target).length) return 'That player has no cards right now.';
    }
    return null;
  }

  /** apply playing an Action card from `by`'s hand; returns a new state (input untouched) */
  function playAction(prev, by, actionId, target = null, rnd = Math.random) {
    const err = canPlayAction(prev, by, actionId, target);
    if (err) throw new Error(err);
    const s = norm(JSON.parse(JSON.stringify(prev)));
    delete s.autoDraw;
    delete s.autoDrawCard;
    if (s.skipped) delete s.skipped[by];
    s.n = (s.n || 0) + 1;
    const idx = s.hands[by].findIndex((c) => setOf(c) === actionId);
    s.hands[by].splice(idx, 1);

    if (actionId === 'act_turn') {
      s.extraTurns[by] = (s.extraTurns[by] || 0) + 1;
      s.last = { kind: 'action', n: s.n, by, action: 'act_turn', sets: [] };
      settleTurn(s, by);
      return s;
    }

    // act_take: steal up to 2 random cards from target
    const pool = s.hands[target].slice();
    const takeCount = Math.min(2, pool.length);
    const taken = [];
    for (let k = 0; k < takeCount; k++) {
      const pick = Math.floor(rnd() * pool.length);
      taken.push(pool.splice(pick, 1)[0]);
    }
    s.hands[target] = pool;
    s.hands[by] = s.hands[by].concat(taken);
    const sets = collectSets(s, by);
    s.last = { kind: 'action', n: s.n, by, action: 'act_take', target, took: taken.length, takenCards: taken, sets };
    settleTurn(s, by);
    return s;
  }

  /** host skips the current player (they're away). Skipped twice in a row (still gone), their
      cards go back into the Help Stack, so the sets they were holding can still be won. */
  function skip(prev, rnd = Math.random) {
    if (prev.phase !== 'playing') throw new Error('The game is over.');
    const s = norm(JSON.parse(JSON.stringify(prev)));
    delete s.autoDraw;
    delete s.autoDrawCard;
    s.n = (s.n || 0) + 1;
    const by = s.turn;
    s.skipped = s.skipped || {};
    s.skipped[by] = (s.skipped[by] || 0) + 1;
    if (s.extraTurns) delete s.extraTurns[by];
    s.last = { kind: 'skip', n: s.n, by, returned: 0 };
    if (s.skipped[by] >= 2 && s.hands[by].length) {
      s.last.returned = s.hands[by].length;
      s.deck = shuffle(s.deck.concat(s.hands[by]), rnd);
      s.hands[by] = [];
    }
    settleTurn(s, s.order[(s.order.indexOf(by) + 1) % s.order.length]);
    return s;
  }

  /** a player who sat out (skipped while away) is back online: deal them back in at their next turn */
  function rejoin(prev, pid) {
    if (!prev.skipped || !prev.skipped[pid]) return prev;
    const s = JSON.parse(JSON.stringify(prev));
    delete s.skipped[pid];
    return s;
  }

  /** what every player is allowed to see. Private draws and stolen cards never leak to third parties. */
  function publicView(s) {
    const counts = {}, w = {}, extra = {};
    s.order.forEach((p) => {
      counts[p] = hand(s, p).length;
      w[p] = won(s, p);
      if (s.extraTurns && s.extraTurns[p] > 0) extra[p] = s.extraTurns[p];
    });
    let last = s.last || null;
    if (last && last.kind === 'ask') {
      const drewAsked = last.drew && last.drew === last.set;
      last = Object.assign({}, last, { drew: !!last.drew, drewSet: drewAsked ? last.drew : null });
      delete last.drewCard;
    } else if (last && last.kind === 'action') {
      last = Object.assign({}, last);
      delete last.takenCards;
    }
    return { order: s.order, counts, won: w, extraTurns: extra, turn: s.turn, phase: s.phase, deck: arr(s.deck).length, n: s.n || 0, last, autoDraw: s.autoDraw || null };
  }

  /** the private note a player gets with their hand: which card they just drew (if any) */
  function privateDraw(s, pid) {
    const l = s.last;
    if (l && l.kind === 'ask' && l.by === pid && l.drewCard) return l.drewCard;
    if (s.autoDraw === pid && s.autoDrawCard) return s.autoDrawCard;
    return null;
  }
  /** cards `pid` just stole via Take 2 Cards */
  function privateTaken(s, pid) {
    const l = s.last;
    return l && l.kind === 'action' && l.action === 'act_take' && l.by === pid && l.takenCards && l.takenCards.length ? l.takenCards.slice() : null;
  }
  /** cards just stolen from `pid` via Take 2 Cards */
  function privateLost(s, pid) {
    const l = s.last;
    return l && l.kind === 'action' && l.action === 'act_take' && l.target === pid && l.takenCards && l.takenCards.length ? l.takenCards.slice() : null;
  }

  function winners(s) {
    const best = Math.max(...s.order.map((p) => won(s, p).length));
    return s.order.filter((p) => won(s, p).length === best);
  }

  const Engine = {
    SET_IDS, ACTION_IDS, setOf, isAction, newGame, ask, playAction, skip, rejoin,
    canAsk, canPlayAction, publicView, privateDraw, privateTaken, privateLost, winners, hand, won,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = Engine;
  else (root.BL = root.BL || {}).Engine = Engine;
})(typeof window !== 'undefined' ? window : globalThis);
