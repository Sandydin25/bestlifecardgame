// MEDHAJ — application bootstrap & multiplayer routing:
// Password Gate -> Title (or ?room=CODE deep link) -> Create/Join -> Lobby -> Online Round -> Results.

import { AudioEngine } from './audio.js';
import { InputManager } from './input.js';
import { mountGate } from './ui/gate.js';
import { MenuUI, loadSettings, saveSettings } from './ui/menu.js';
import { HudUI } from './ui/hud.js';
import { LobbyUI } from './ui/lobby.js';
import { Game } from './game.js';
import { createTransport } from './net/transport.js';
import {
  createSession,
  DEFAULT_ROUND_MINUTES,
  DEFAULT_PAR_PER_REAL,
} from './net/session.js';

const canvas = document.getElementById('game-canvas');
const gateRoot = document.getElementById('gate-root');
const menuRoot = document.getElementById('menu-root');
const hudRoot = document.getElementById('hud-root');

const urlParams = new URLSearchParams(window.location.search);
const transportKind = urlParams.get('net') === 'local' ? 'local' : 'firebase';
// FIXES_R1 §A.12: window.__MEDHAJ debug handle only exists with ?net=local or ?debug.
const debugParam = urlParams.get('debug');
const debugEnabled =
  transportKind === 'local' ||
  (urlParams.has('debug') && debugParam !== '0' && debugParam !== 'false');

let pendingDeepLinkCode = (urlParams.get('room') || '')
  .trim()
  .toUpperCase()
  .replace(/[^A-Z]/g, '')
  .slice(0, 4);

const audio = new AudioEngine();
let game = null;
let menu = null;
let lobby = null;
let hud = null;
let input = null;
let initialized = false;

let activeTransport = null;
let activeSession = null;
let sessionUnsubs = [];
let roundEventUnsubs = [];
let lastRoundStart = null;
let roundStarting = false;
let resultsFallbackTimer = null;

// Connection-status overlay banner ("Reconnecting…" / "Waiting for host…", FIXES_R1 §A.3 & §A.4).
let netBannerEl = null;
let isReconnectingBanner = false;
let isHostStalledBanner = false;

function ensureNetBanner() {
  if (netBannerEl || typeof document === 'undefined') return netBannerEl;
  const el = document.createElement('div');
  el.id = 'net-status-banner';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.style.cssText = [
    'position:fixed',
    'top:14px',
    'left:50%',
    'transform:translateX(-50%)',
    'z-index:950',
    'padding:8px 18px',
    'border-radius:999px',
    'background:rgba(23,24,74,0.92)',
    'color:#FFE31A',
    'border:2px solid #FFC62F',
    'font-family:"Archivo Black","Asap Condensed",system-ui,sans-serif',
    'font-size:13px',
    'letter-spacing:0.06em',
    'text-transform:uppercase',
    'box-shadow:0 8px 24px rgba(0,0,0,0.45)',
    'pointer-events:none',
    'display:none',
  ].join(';');
  document.body.appendChild(el);
  netBannerEl = el;
  return el;
}

function updateNetBanner() {
  const el = ensureNetBanner();
  if (!el) return;
  if (isReconnectingBanner) {
    el.textContent = 'Reconnecting…';
    el.dataset.netState = 'reconnecting';
    el.style.display = 'block';
  } else if (isHostStalledBanner) {
    el.textContent = 'Waiting for host…';
    el.dataset.netState = 'waiting-host';
    el.style.display = 'block';
  } else {
    el.textContent = '';
    el.dataset.netState = '';
    el.style.display = 'none';
  }
}

function ensureAudioUnlocked() {
  audio.unlock();
}

function clearResultsFallback() {
  if (resultsFallbackTimer !== null) {
    clearTimeout(resultsFallbackTimer);
    resultsFallbackTimer = null;
  }
}

function clearRoundEventBindings() {
  isHostStalledBanner = false;
  updateNetBanner();
  const list = roundEventUnsubs;
  roundEventUnsubs = [];
  for (const fn of list) {
    try {
      if (typeof fn === 'function') fn();
    } catch (_) {}
  }
}

function clearSessionBindings() {
  clearResultsFallback();
  clearRoundEventBindings();
  isReconnectingBanner = false;
  updateNetBanner();
  const list = sessionUnsubs;
  sessionUnsubs = [];
  for (const fn of list) {
    try {
      if (typeof fn === 'function') fn();
    } catch (_) {}
  }
}

function getLobbyViewState(extra = {}) {
  return {
    code: activeSession?.code || '----',
    playerList: activeSession?.playerList || [],
    isHost: Boolean(activeSession?.isHost),
    roundMinutes: activeSession?.settings?.roundMinutes ?? DEFAULT_ROUND_MINUTES,
    parPerReal: activeSession?.settings?.parPerReal ?? DEFAULT_PAR_PER_REAL,
    marshalPref: activeSession?.marshalPref || 'isaac',
    renderer: game?.renderer || null,
    starting: roundStarting,
    error: null,
    ...extra,
  };
}

function endGameRound() {
  clearResultsFallback();
  clearRoundEventBindings();
  if (!game) return;
  if (typeof game.endNetRound === 'function') {
    game.endNetRound();
  } else {
    game.enterAttract();
  }
  hud?.hide();
  input?.setActive(false);
  input?.exitPointerLock(true);
}

async function teardownSession() {
  roundStarting = false;
  clearSessionBindings();
  const sess = activeSession;
  activeSession = null;
  activeTransport = null;
  if (sess) {
    try {
      await sess.leave();
    } catch (_) {}
  }
}

async function leaveAndReturnToTitle() {
  await teardownSession();
  endGameRound();
  lobby?.hide();
  game?.enterAttract();
  menu?.showTitle();
}

function openCreate(extra = {}) {
  menu.hide();
  lobby.showCreate(extra);
}

function openJoin(code = '', extra = {}) {
  menu.hide();
  lobby.showJoin({ code, ...extra });
}

function bindActiveRoundEvents() {
  clearRoundEventBindings();
  const ev = game?.world?.events;
  if (!ev || typeof ev.on !== 'function') return;

  roundEventUnsubs.push(
    ev.on('hostStalled', ({ stalled } = {}) => {
      isHostStalledBanner = Boolean(stalled);
      updateNetBanner();
    })
  );

  roundEventUnsubs.push(
    ev.on('swingRejected', ({ reason } = {}) => {
      const msg =
        reason === 'clock' ? 'TIME EXPIRED — NO NEW SWINGS!'
        : reason === 'cooldown' ? 'SWING ON COOLDOWN!'
        : reason === 'no_ball' ? 'BALL ALREADY HIT!'
        : 'TOO FAR FROM BALL — SWING CANCELLED!';
      hud?.showToast?.(msg, 1.8);
    })
  );
}

async function createFreshSession() {
  await teardownSession();
  const transport = await createTransport(transportKind);
  const session = createSession(transport);
  activeTransport = transport;
  activeSession = session;

  const sub = (ev, fn) => sessionUnsubs.push(session.on(ev, fn));

  sub('reconnecting', ({ active } = {}) => {
    if (activeSession !== session) return;
    isReconnectingBanner = Boolean(active);
    updateNetBanner();
  });

  sub('players', () => {
    if (activeSession !== session) return;
    if (lobby.mode === 'lobby') {
      lobby.updateLobby(getLobbyViewState());
    } else if (lobby.mode === 'results') {
      lobby.updateResultsPlayers(session.playerList);
    }
  });

  sub('meta', () => {
    if (activeSession !== session) return;
    if (lobby.mode === 'lobby') {
      lobby.updateLobby(getLobbyViewState());
    }
  });

  sub('lobby', () => {
    if (activeSession !== session) return;
    roundStarting = false;
    endGameRound();
    menu.hide();
    game.enterAttract();
    lobby.showLobby(getLobbyViewState());
  });

  sub('roundStart', (round, meta) => {
    if (activeSession !== session) return;
    roundStarting = false;
    clearResultsFallback();
    lastRoundStart = {
      round,
      meta,
      myUid: session.uid,
      code: session.code,
    };
    menu.hide();
    lobby.hide();
    if (typeof game.startNetRound === 'function') {
      game.startNetRound({
        session,
        transport,
        round,
        myUid: session.uid,
      });
      bindActiveRoundEvents();
    }
  });

  sub('results', (results) => {
    if (activeSession !== session) return;
    roundStarting = false;
    endGameRound();
    menu.hide();
    game.enterAttract();
    lobby.showResults({
      results,
      isHost: session.isHost,
      myUid: session.uid,
      playerList: session.playerList,
    });
  });

  sub('closed', ({ reason, message } = {}) => {
    if (activeSession !== session) return;
    roundStarting = false;
    clearSessionBindings();
    activeSession = null;
    activeTransport = null;
    endGameRound();
    menu.hide();
    game.enterAttract();
    lobby.showError({
      code: reason === 'duplicate_session' ? 'DUPLICATE_SESSION' : 'HOST_LEFT',
      message: message || 'Host left the game.',
    });
  });

  sub('error', (err) => {
    if (activeSession !== session) return;
    roundStarting = false;
    if (lobby.mode === 'lobby') {
      lobby.updateLobby(getLobbyViewState({ error: err }));
    } else if (lobby.mode === 'none') {
      const code = String(err?.code || err?.message || '').toUpperCase();
      if (code === 'RULES' || code === 'NO_CONFIG' || code === 'AUTH_DISABLED') {
        endGameRound();
        menu.hide();
        game.enterAttract();
        lobby.showError(err);
      }
    }
  });

  return session;
}

async function handleCreateRoom(name) {
  lobby.showCreate({ defaultName: name, loading: true });
  try {
    const session = await createFreshSession();
    const defaultMins = menu?.settings?.roundMinutes ?? DEFAULT_ROUND_MINUTES;
    await session.create(name, { roundMinutes: defaultMins });
    if (activeSession !== session) return;
    lobby.showLobby(getLobbyViewState());
  } catch (err) {
    await teardownSession();
    lobby.showCreate({ defaultName: name, loading: false, error: err });
  }
}

async function handleJoinRoom(code, name) {
  const cleanCode = String(code || '').trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
  lobby.showJoin({ code: cleanCode, defaultName: name, loading: true });
  try {
    const session = await createFreshSession();
    await session.join(cleanCode, name);
    if (activeSession !== session) return;
    if (session.phase === 'lobby') {
      lobby.showLobby(getLobbyViewState());
    }
  } catch (err) {
    await teardownSession();
    lobby.showJoin({ code: cleanCode, defaultName: name, loading: false, error: err });
  }
}

async function handleStartRound() {
  if (!activeSession || !activeSession.isHost || roundStarting) return;
  roundStarting = true;
  lobby.updateLobby(getLobbyViewState({ starting: true, error: null }));
  try {
    await activeSession.startRound();
  } catch (err) {
    roundStarting = false;
    lobby.updateLobby(getLobbyViewState({ starting: false, error: err }));
  }
}

async function handleNextRound() {
  if (!activeSession || !activeSession.isHost || roundStarting) return;
  roundStarting = true;
  if (lobby.mode === 'results' && activeSession.results) {
    lobby.showResults({
      results: activeSession.results,
      isHost: true,
      myUid: activeSession.uid,
      playerList: activeSession.playerList,
      starting: true,
    });
  }
  try {
    await activeSession.nextRound();
  } catch (err) {
    roundStarting = false;
    if (activeSession?.results) {
      lobby.showResults({
        results: activeSession.results,
        isHost: activeSession.isHost,
        myUid: activeSession.uid,
        playerList: activeSession.playerList,
        starting: false,
      });
    }
  }
}

async function handleBackToLobby() {
  if (!activeSession || !activeSession.isHost) return;
  try {
    await activeSession.returnToLobby();
  } catch (err) {
    lobby.showError(err);
  }
}

function isInActiveRound() {
  return Boolean(game && (game.mode === 'playing' || game.mode === 'spectate'));
}

function pauseGame() {
  if (!isInActiveRound()) return;
  // Online play: pause is just an overlay; world keeps running in Game's networked loop.
  if (typeof game.setPaused === 'function') {
    game.setPaused(true);
  } else {
    input?.setActive(false);
    input?.exitPointerLock(true);
  }
  menu.showPause();
}

function resumeGame() {
  if (!game) return;
  menu.hide();
  if (typeof game.setPaused === 'function') {
    game.setPaused(false);
  } else if (isInActiveRound()) {
    input?.setActive(true);
  }
}

function initApp() {
  if (initialized) return;
  initialized = true;
  const settings = loadSettings();
  audio.setMuted(!settings.sound);

  input = new InputManager(canvas, {
    onPauseToggle: () => {
      if (!isInActiveRound()) return;
      if (lobby && lobby.mode !== 'none') return;
      if (menu.mode === 'pause' || menu.mode === 'settings' || menu.mode === 'howto') {
        resumeGame();
      } else if (menu.mode === 'none') {
        pauseGame();
      }
    },
    onFirstInteraction: () => {
      ensureAudioUnlocked();
    },
  });
  input.setSensitivity(settings.sensitivity);

  hud = new HudUI(hudRoot, {
    input,
    audio,
    onPause: () => pauseGame(),
    onToggleMute: () => {
      ensureAudioUnlocked();
      const nextSound = audio.isMuted();
      audio.setMuted(!nextSound);
      if (menu) {
        menu.settings.sound = nextSound;
        saveSettings(menu.settings);
      }
      hud.syncMuteIcon();
    },
    onQuit: () => leaveAndReturnToTitle(),
    onSpectateNext: () => game?.cycleSpectateTarget?.(),
  });

  game = new Game(canvas, {
    input,
    audio,
    hud,
    settings,
    callbacks: {
      onHumanTagged: () => {
        if (game.mode !== 'spectate') {
          game.startSpectating?.();
        }
      },
      onRoundEnd: (stats) => {
        if (!activeSession) return;
        input?.setActive(false);
        input?.exitPointerLock(true);
        if (activeSession.isHost) {
          activeSession.endRound(stats).catch((err) => {
            console.error('[main] failed to publish results:', err);
          });
        } else {
          // Non-hosts normally receive authoritative results via session's 'results' event.
          // Keep a gentle late fallback in case the host dropped right at round end.
          clearResultsFallback();
          const roundN = activeSession.round?.n;
          const sessRef = activeSession;
          resultsFallbackTimer = setTimeout(() => {
            resultsFallbackTimer = null;
            if (activeSession === sessRef && lobby.mode === 'none' && sessRef.round?.n === roundN) {
              endGameRound();
              menu.hide();
              game.enterAttract();
              lobby.showResults({
                results: {
                  roundN,
                  result: stats?.result || { winner: 'marshal', reason: '' },
                  marshalUid: sessRef.round?.marshalUid,
                  marshalName: sessRef.getPlayerName(sessRef.round?.marshalUid),
                  marshalVariant: sessRef.round?.marshalVariant || 'isaac',
                  teamScore: stats?.teamScore ?? 0,
                  par: stats?.par ?? 0,
                  elapsedPlay: stats?.elapsedPlay ?? 0,
                  shotsFired: stats?.shotsFired ?? 0,
                  shotsLeft: stats?.shotsLeft ?? 0,
                  clonesBonked: stats?.clonesBonked ?? 0,
                  players: Array.isArray(stats?.players) ? stats.players : Object.values(stats?.players || {}),
                },
                isHost: false,
                myUid: sessRef.uid,
                playerList: sessRef.playerList,
              });
            }
          }, 6000);
        }
      },
    },
  });
  game.applySettings(settings);

  menu = new MenuUI(menuRoot, {
    onCreate: () => {
      ensureAudioUnlocked();
      openCreate();
    },
    onJoin: () => {
      ensureAudioUnlocked();
      openJoin();
    },
    onHowTo: () => {
      ensureAudioUnlocked();
      if (menu.mode !== 'howto') menu.showHowTo();
    },
    onSettings: () => {
      ensureAudioUnlocked();
      if (menu.mode !== 'settings') menu.showSettings();
    },
    onResume: () => resumeGame(),
    onQuitToTitle: () => leaveAndReturnToTitle(),
    onSettingsChange: (next) => {
      game.applySettings(next);
    },
    onClickSound: () => {
      ensureAudioUnlocked();
      audio.uiClick();
    },
  });

  lobby = new LobbyUI(document.getElementById('lobby-root'), {
    onCreateSubmit: ({ name }) => handleCreateRoom(name),
    onJoinSubmit: ({ code, name }) => handleJoinRoom(code, name),
    onRoundMinutesChange: (roundMinutes) => {
      if (!activeSession?.isHost) return;
      activeSession.setSettings({ roundMinutes }).catch((err) => {
        lobby.updateLobby(getLobbyViewState({ error: err }));
      });
    },
    onParPerRealChange: (parPerReal) => {
      if (!activeSession?.isHost) return;
      activeSession.setSettings({ parPerReal }).catch((err) => {
        lobby.updateLobby(getLobbyViewState({ error: err }));
      });
    },
    onSettingsChange: (patch) => {
      if (!activeSession?.isHost) return;
      activeSession.setSettings(patch).catch((err) => {
        lobby.updateLobby(getLobbyViewState({ error: err }));
      });
    },
    onMarshalPrefChange: (variant) => {
      if (!activeSession) return;
      activeSession.setMarshalPref(variant).catch((err) => {
        if (lobby.mode === 'lobby') {
          lobby.updateLobby(getLobbyViewState({ error: err }));
        }
      });
    },
    onStartGame: () => handleStartRound(),
    onNextRound: () => handleNextRound(),
    onBackToLobby: () => handleBackToLobby(),
    onLeave: () => leaveAndReturnToTitle(),
    onBackToTitle: () => leaveAndReturnToTitle(),
    onClickSound: () => {
      ensureAudioUnlocked();
      audio.uiClick();
    },
  });

  // NOTE (FIXES_R1 §A.4): Do NOT call activeSession.leave() on pagehide for Firebase.
  // Firebase relies on server-side onDisconnect + .info/connected reconnect within 12 s grace.
  // LocalTransport handles its own pagehide cleanup internally.

  // FIXES_R1 §A.12: Only expose debug handle with ?net=local or ?debug.
  if (debugEnabled) {
    window.__MEDHAJ = {
      get game() { return game; },
      get world() { return game?.world; },
      get menu() { return menu; },
      get lobby() { return lobby; },
      get session() { return activeSession; },
      get transport() { return activeTransport; },
      get transportKind() { return transportKind; },
      get lastRoundStart() { return lastRoundStart; },
      get audio() { return audio; },
      get input() { return input; },
      openCreate: (extra) => openCreate(extra),
      openJoin: (code, extra) => openJoin(code, extra),
    };
  }

  game.enterAttract();

  if (pendingDeepLinkCode) {
    const code = pendingDeepLinkCode;
    pendingDeepLinkCode = '';
    openJoin(code, { fromDeepLink: true });
  } else {
    menu.showTitle();
  }
}

// Mount password gate first; unlock Web Audio synchronously on valid submit tap
// and render the live title/join scene behind the gate as it fades out.
mountGate(gateRoot, {
  onBeforeUnlock: () => {
    audio.unlock();
    audio.uiUnlock();
    initApp();
  },
  onUnlocked: () => {
    initApp();
  },
});
