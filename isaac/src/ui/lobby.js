// MEDHAJ — Multiplayer lobby UI: Create, Join, Lobby (with ISAAC / COLTIN rig portrait picker &
// Par length preset), Results (variant-named), and Error screens.

import CONFIG from '../config.js';
import {
  loadPlayerName,
  MIN_PLAYERS,
  MAX_PLAYERS,
  MIN_ROUND_MINUTES,
  MAX_ROUND_MINUTES,
} from '../net/session.js';
import {
  getMarshalPortraits,
  loadMarshalPref,
  saveMarshalPref,
  normalizeMarshalVariant,
  marshalTitle,
} from './portraits.js';

const STYLE_ID = 'medhaj-lobby-styles';

const MARSHAL_CARDS = [
  { id: 'isaac', label: 'MARSHAL ISAAC', desc: 'Navy Cap · Aviators' },
  { id: 'coltin', label: 'MARSHAL COLTIN', desc: 'Bucket Hat · Mustache' },
];

const PAR_PRESETS = [
  { value: 2, label: 'Quick' },
  { value: 3, label: 'Normal' },
  { value: 4, label: 'Long' },
];

const LOBBY_CSS = `
#lobby-root {
  z-index: 420;
  pointer-events: auto;
  overflow-y: auto;
  touch-action: pan-y;
}

#lobby-root .screen {
  touch-action: pan-y;
}

.lobby-panel {
  width: min(600px, 100%);
  max-height: 94vh;
  overflow-y: auto;
  touch-action: pan-y;
  background: var(--cream, #fbf6ea);
  color: var(--night, #17184a);
  border-radius: 20px;
  border: 4px solid var(--vikings-gold, #FFC62F);
  box-shadow: 0 22px 60px rgba(0, 0, 0, 0.65);
  padding: 14px 18px;
  text-align: left;
}

.lobby-panel.compact {
  width: min(450px, 100%);
}

.lobby-panel.wide {
  width: min(650px, 100%);
}

.lobby-field {
  margin-bottom: 14px;
}

.lobby-label {
  display: block;
  font-family: var(--font-cond, 'Asap Condensed', sans-serif);
  font-weight: 700;
  font-size: 13px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--indigo, #3b3d92);
  margin-bottom: 6px;
}

.lobby-input {
  width: 100%;
  min-height: 46px;
  padding: 10px 14px;
  font-family: var(--font-body, 'Archivo', sans-serif);
  font-size: 16px;
  font-weight: 700;
  color: var(--night, #17184a);
  background: #ffffff;
  border: 2.5px solid rgba(59, 61, 146, 0.34);
  border-radius: 12px;
  outline: none;
  user-select: text;
  -webkit-user-select: text;
  touch-action: manipulation;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.lobby-input:focus {
  border-color: var(--vikings-purple, #4F2683);
  box-shadow: 0 0 0 3px rgba(79, 38, 131, 0.18);
}

.lobby-input.code-input {
  font-family: var(--font-display, 'Anton', Impact, sans-serif);
  font-size: 34px;
  letter-spacing: 0.28em;
  text-align: center;
  text-transform: uppercase;
  padding: 10px 12px 10px 20px;
  color: var(--vikings-purple, #4F2683);
  background: #fffdf6;
}

.lobby-deeplink-pill {
  display: inline-block;
  margin-bottom: 12px;
  padding: 5px 12px;
  border-radius: 999px;
  background: var(--vikings-purple, #4F2683);
  color: var(--vikings-gold, #FFC62F);
  font-family: var(--font-cond, 'Asap Condensed', sans-serif);
  font-weight: 700;
  font-size: 13px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
}

.lobby-error {
  margin: 12px 0;
  padding: 11px 14px;
  border-radius: 12px;
  background: rgba(255, 59, 79, 0.12);
  border: 2px solid var(--danger, #ff3b4f);
  color: #8f0f1e;
  font-family: var(--font-body, 'Archivo', sans-serif);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.4;
}

.lobby-error strong {
  display: block;
  font-family: var(--font-heavy, 'Archivo Black', sans-serif);
  font-size: 13px;
  letter-spacing: 0.04em;
  margin-bottom: 2px;
  color: #b51225;
}

.lobby-code-card {
  background: linear-gradient(155deg, var(--indigo, #3b3d92) 0%, var(--night, #17184a) 100%);
  border: 3px solid var(--vikings-gold, #FFC62F);
  border-radius: 14px;
  padding: 8px 14px;
  text-align: center;
  margin-bottom: 10px;
  box-shadow: 0 8px 24px rgba(23, 24, 74, 0.24);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.lobby-code-eyebrow {
  font-family: var(--font-cond, 'Asap Condensed', sans-serif);
  font-weight: 700;
  font-size: 11px;
  letter-spacing: 0.22em;
  color: rgba(251, 246, 234, 0.78);
  text-transform: uppercase;
}

.lobby-code-value {
  font-family: var(--font-display, 'Anton', Impact, sans-serif);
  font-size: clamp(32px, 6vw, 44px);
  line-height: 1;
  letter-spacing: 0.22em;
  padding-left: 0.22em;
  color: var(--yellow, #ffe31a);
  text-shadow: 0 3px 0 var(--vikings-purple, #4F2683), 0 6px 14px rgba(0, 0, 0, 0.45);
  margin: 0;
  user-select: text;
  -webkit-user-select: text;
}

.lobby-share-row {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  flex-wrap: wrap;
}

.lobby-share-btn {
  padding: 6px 14px;
  min-height: 34px;
  font-size: 13px;
  flex-direction: row;
  gap: 6px;
}

.lobby-share-btn.copied {
  background: var(--ok, #2ecc71);
  color: var(--night, #17184a);
  border-color: #ffffff;
  box-shadow: 0 4px 0 #1b8c4b;
}

/* Marshal Variant Rig Portrait Picker (§D.1) */
.marshal-picker-wrap {
  margin-bottom: 10px;
}

.marshal-picker-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.marshal-pick-btn {
  position: relative;
  appearance: none;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 10px;
  border-radius: 14px;
  border: 3px solid rgba(59, 61, 146, 0.24);
  background: #ffffff;
  color: var(--night, #17184a);
  cursor: pointer;
  text-align: left;
  transition: transform 0.12s ease, border-color 0.14s ease, box-shadow 0.14s ease, background-color 0.14s ease;
}

.marshal-pick-btn:hover {
  transform: translateY(-2px);
  border-color: var(--indigo, #3b3d92);
}

.marshal-pick-btn.selected {
  background: linear-gradient(145deg, #282468 0%, #17184a 100%);
  color: var(--cream, #fbf6ea);
  border-color: var(--vikings-gold, #FFC62F);
  box-shadow: 0 6px 20px rgba(79, 38, 131, 0.34), 0 0 0 2px rgba(255, 198, 47, 0.38);
}

.marshal-pick-avatar {
  width: 68px;
  height: 68px;
  border-radius: 12px;
  overflow: hidden;
  flex-shrink: 0;
  border: 2.5px solid rgba(23, 24, 74, 0.2);
  background: linear-gradient(180deg, #5AA8F0 0%, #B8DFFF 68%, #63AE45 70%, #437D2E 100%);
  display: flex;
  align-items: center;
  justify-content: center;
}

.marshal-pick-btn.selected .marshal-pick-avatar {
  border-color: var(--yellow, #ffe31a);
}

.marshal-pick-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.marshal-pick-fallback {
  font-family: var(--font-display, 'Anton', Impact, sans-serif);
  font-size: 28px;
  color: #17184a;
}

.marshal-pick-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.marshal-pick-name {
  font-family: var(--font-display, 'Anton', Impact, sans-serif);
  font-size: 21px;
  letter-spacing: 0.04em;
  line-height: 1.05;
  color: var(--indigo, #3b3d92);
}

.marshal-pick-btn.selected .marshal-pick-name {
  color: var(--yellow, #ffe31a);
}

.marshal-pick-desc {
  font-family: var(--font-cond, 'Asap Condensed', sans-serif);
  font-weight: 700;
  font-size: 12.5px;
  color: rgba(23, 24, 74, 0.72);
}

.marshal-pick-btn.selected .marshal-pick-desc {
  color: rgba(251, 246, 234, 0.85);
}

.marshal-pick-check {
  display: inline-block;
  margin-top: 4px;
  font-family: var(--font-cond, 'Asap Condensed', sans-serif);
  font-weight: 800;
  font-size: 11px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  padding: 2px 7px;
  border-radius: 6px;
  background: rgba(23, 24, 74, 0.08);
  color: rgba(23, 24, 74, 0.55);
  align-self: flex-start;
}

.marshal-pick-btn.selected .marshal-pick-check {
  background: var(--vikings-gold, #FFC62F);
  color: var(--night, #17184a);
}

.lobby-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}

.lobby-section-title {
  font-family: var(--font-heavy, 'Archivo Black', sans-serif);
  font-size: 13.5px;
  letter-spacing: 0.05em;
  color: var(--indigo, #3b3d92);
  text-transform: uppercase;
}

.lobby-section-sub {
  font-family: var(--font-cond, 'Asap Condensed', sans-serif);
  font-weight: 700;
  font-size: 12px;
  color: rgba(23, 24, 74, 0.6);
}

.lobby-count-pill {
  font-family: var(--font-cond, 'Asap Condensed', sans-serif);
  font-weight: 700;
  font-size: 13px;
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--night, #17184a);
  color: var(--yellow, #ffe31a);
}

.lobby-player-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-bottom: 8px;
  max-height: 148px;
  overflow-y: auto;
  touch-action: pan-y;
}

.lobby-player-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border-radius: 10px;
  background: rgba(59, 61, 146, 0.08);
  border: 1.5px solid rgba(59, 61, 146, 0.18);
  font-weight: 700;
  font-size: 14px;
}

.lobby-player-row.is-me {
  background: rgba(79, 38, 131, 0.12);
  border-color: rgba(79, 38, 131, 0.42);
}

.lobby-player-left,
.lobby-player-right {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.lobby-crown {
  font-size: 16px;
  line-height: 1;
  flex-shrink: 0;
}

.lobby-player-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--night, #17184a);
}

.lobby-you-tag {
  font-family: var(--font-cond, 'Asap Condensed', sans-serif);
  font-weight: 700;
  font-size: 12px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--vikings-purple, #4F2683);
  background: rgba(255, 198, 47, 0.36);
  padding: 2px 7px;
  border-radius: 6px;
  flex-shrink: 0;
}

.lobby-variant-tag {
  font-family: var(--font-cond, 'Asap Condensed', sans-serif);
  font-weight: 700;
  font-size: 11px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--indigo, #3b3d92);
  background: rgba(59, 61, 146, 0.12);
  padding: 2px 7px;
  border-radius: 6px;
  flex-shrink: 0;
}

.lobby-host-tag {
  font-family: var(--font-cond, 'Asap Condensed', sans-serif);
  font-weight: 700;
  font-size: 11px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--vikings-gold, #FFC62F);
  background: var(--night, #17184a);
  padding: 2px 7px;
  border-radius: 6px;
  flex-shrink: 0;
}

.lobby-balance-bar {
  background: var(--night, #17184a);
  color: var(--cream, #fbf6ea);
  border-radius: 10px;
  padding: 8px 12px;
  margin-bottom: 10px;
  font-family: var(--font-cond, 'Asap Condensed', sans-serif);
  font-weight: 700;
  font-size: 13.5px;
  letter-spacing: 0.03em;
  display: flex;
  justify-content: space-around;
  flex-wrap: wrap;
  gap: 6px 12px;
}

.lobby-balance-bar b {
  color: var(--yellow, #ffe31a);
}

.lobby-hint {
  margin: 8px 0 0;
  padding: 8px 12px;
  border-radius: 10px;
  background: rgba(255, 198, 47, 0.24);
  border: 1.5px solid rgba(180, 128, 0, 0.45);
  color: #5b3f00;
  font-family: var(--font-cond, 'Asap Condensed', sans-serif);
  font-weight: 700;
  font-size: 14px;
  text-align: center;
}

.lobby-waiting {
  font-family: var(--font-cond, 'Asap Condensed', sans-serif);
  font-weight: 700;
  font-size: 15px;
  letter-spacing: 0.03em;
  color: var(--indigo, #3b3d92);
  padding: 10px 14px;
  border-radius: 10px;
  background: rgba(59, 61, 146, 0.09);
  text-align: center;
  margin-top: 10px;
}

.lobby-actions {
  display: flex;
  gap: 10px;
  margin-top: 14px;
  flex-wrap: wrap;
  justify-content: flex-end;
}

.lobby-actions.spread {
  justify-content: space-between;
}

.lobby-actions .btn {
  min-height: 44px;
  flex: 1 1 130px;
}

.lobby-actions .btn:disabled {
  opacity: 0.48;
  cursor: not-allowed;
  transform: none;
  filter: grayscale(0.25);
}

/* Results screen */
.lobby-results-head {
  text-align: center;
}

.lobby-marshal-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 5px 14px 5px 8px;
  border-radius: 999px;
  background: var(--night, #17184a);
  color: var(--cream, #fbf6ea);
  border: 2px solid var(--yellow, #ffe31a);
  font-family: var(--font-cond, 'Asap Condensed', sans-serif);
  font-weight: 700;
  font-size: 15px;
  letter-spacing: 0.04em;
  margin-bottom: 14px;
}

.lobby-marshal-pill img {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  border: 1.5px solid var(--yellow, #ffe31a);
  object-fit: cover;
}

.lobby-marshal-pill b {
  color: var(--yellow, #ffe31a);
}

.lobby-summary-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  margin-bottom: 14px;
}

.lobby-summary-box {
  background: rgba(59, 61, 146, 0.08);
  border: 1.5px solid rgba(59, 61, 146, 0.18);
  border-radius: 11px;
  padding: 8px 8px;
  text-align: center;
}

.lobby-summary-box .k {
  font-family: var(--font-cond, 'Asap Condensed', sans-serif);
  font-weight: 700;
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.07em;
  color: rgba(23, 24, 74, 0.65);
}

.lobby-summary-box .v {
  font-family: var(--font-display, 'Anton', Impact, sans-serif);
  font-size: 22px;
  color: var(--night, #17184a);
  line-height: 1.15;
}

.lobby-table-wrap {
  width: 100%;
  overflow-x: auto;
  border-radius: 12px;
  border: 1.5px solid rgba(59, 61, 146, 0.2);
  background: #ffffff;
  margin-bottom: 14px;
}

.lobby-stat-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
}

.lobby-stat-table th {
  background: var(--indigo, #3b3d92);
  color: var(--cream, #fbf6ea);
  font-family: var(--font-cond, 'Asap Condensed', sans-serif);
  font-weight: 700;
  font-size: 12px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  padding: 8px 10px;
  text-align: left;
  white-space: nowrap;
}

.lobby-stat-table th.num,
.lobby-stat-table td.num {
  text-align: center;
}

.lobby-stat-table td {
  padding: 8px 10px;
  border-top: 1px solid rgba(23, 24, 74, 0.1);
  font-weight: 600;
  color: var(--night, #17184a);
  vertical-align: middle;
}

.lobby-stat-table tr.role-marshal td {
  background: rgba(255, 227, 26, 0.14);
}

.lobby-stat-table tr.is-me td {
  font-weight: 800;
}

.lobby-role-badge {
  display: inline-block;
  padding: 2px 7px;
  border-radius: 6px;
  font-family: var(--font-cond, 'Asap Condensed', sans-serif);
  font-weight: 700;
  font-size: 11px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  white-space: nowrap;
}

.lobby-role-badge.marshal {
  background: var(--night, #17184a);
  color: var(--yellow, #ffe31a);
}

.lobby-role-badge.medhaj {
  background: var(--vikings-purple, #4F2683);
  color: var(--vikings-gold, #FFC62F);
}

.lobby-tagged-badge {
  display: inline-block;
  margin-left: 4px;
  padding: 1px 5px;
  border-radius: 5px;
  background: rgba(255, 59, 79, 0.16);
  color: #b51225;
  font-family: var(--font-cond, 'Asap Condensed', sans-serif);
  font-weight: 700;
  font-size: 10px;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}

@media (max-width: 520px) {
  .lobby-panel {
    padding: 15px 14px;
    border-radius: 16px;
  }
  .marshal-pick-btn {
    flex-direction: column;
    align-items: center;
    text-align: center;
    padding: 10px 8px;
    gap: 7px;
  }
  .marshal-pick-avatar {
    width: 64px;
    height: 64px;
  }
  .marshal-pick-check {
    align-self: center;
  }
  .marshal-pick-name {
    font-size: 17px;
  }
  .panel-header h2 {
    font-size: 28px;
  }
  .lobby-summary-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .lobby-stat-table th,
  .lobby-stat-table td {
    padding: 7px 6px;
    font-size: 13px;
  }
  .lobby-actions {
    flex-direction: column;
  }
  .lobby-actions .btn {
    width: 100%;
    flex: none;
  }
}

@media (max-height: 500px) {
  .lobby-panel {
    padding: 12px 14px;
    max-height: 94vh;
  }
  .lobby-code-card {
    padding: 8px 12px;
    margin-bottom: 10px;
  }
  .lobby-code-value {
    font-size: 36px;
    margin: 2px 0 6px;
  }
  .marshal-pick-avatar {
    width: 48px;
    height: 48px;
  }
  .marshal-pick-name {
    font-size: 16px;
  }
}
`;

function ensureStyles() {
  if (typeof document === 'undefined') return;
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = LOBBY_CSS;
  document.head.appendChild(style);
}

function ensureRoot(providedRoot) {
  if (providedRoot) return providedRoot;
  let el = document.getElementById('lobby-root');
  if (!el) {
    el = document.createElement('div');
    el.id = 'lobby-root';
    el.className = 'layer hidden';
    const menuRoot = document.getElementById('menu-root');
    if (menuRoot && menuRoot.parentNode) {
      menuRoot.parentNode.insertBefore(el, menuRoot.nextSibling);
    } else {
      document.body.appendChild(el);
    }
  }
  return el;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

function formatTime(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export function describeError(err) {
  const code = String(err?.code || err?.message || err || '').toUpperCase();
  if (code === 'RULES' || /PERMISSION[_\s-]?DENIED/i.test(code)) {
    return {
      code: 'RULES',
      title: 'ONLINE PLAY NOT ENABLED',
      message:
        "Online play isn't switched on yet. The site owner needs to add the MEDHAJ database rule (see FIREBASE_RULES.md).",
    };
  }
  if (code === 'NO_CONFIG') {
    return {
      code: 'NO_CONFIG',
      title: 'CONFIG MISSING',
      message:
        err?.friendly ||
        'Could not load Firebase config (../js/config.js). Check that js/config.js is served alongside /isaac/.',
    };
  }
  if (code === 'AUTH_DISABLED') {
    return {
      code: 'AUTH_DISABLED',
      title: 'ANONYMOUS SIGN-IN OFF',
      message:
        err?.friendly ||
        "Anonymous sign-in isn't enabled yet. The site owner needs to enable it in Firebase Auth (see FIREBASE_RULES.md).",
    };
  }
  if (code === 'AUTH_REFERER_BLOCKED') {
    return {
      code: 'AUTH_REFERER_BLOCKED',
      title: 'LIVE SITE ONLY',
      message:
        err?.friendly ||
        'Firebase sign-in is restricted to the live site domain (bestlifecards.com). Open with ?net=local for local testing.',
    };
  }
  if (code === 'NO_ROOM') {
    return {
      code: 'NO_ROOM',
      title: 'ROOM NOT FOUND',
      message: 'No game found with that 4-letter code. Check the letters and try again.',
    };
  }
  if (code === 'FULL') {
    return {
      code: 'FULL',
      title: 'ROOM FULL',
      message: `That room already has ${MAX_PLAYERS} players.`,
    };
  }
  if (code === 'CLOSED') {
    return {
      code: 'CLOSED',
      title: 'ROOM CLOSED',
      message: 'That game has already closed.',
    };
  }
  if (code === 'HOST_LEFT') {
    return {
      code: 'HOST_LEFT',
      title: 'HOST LEFT',
      message: err?.message && err.message !== 'HOST_LEFT' ? err.message : 'Host left the game.',
    };
  }
  if (code === 'MIN_PLAYERS') {
    return {
      code: 'MIN_PLAYERS',
      title: 'NEED MORE PLAYERS',
      message: 'Need at least 2 players to start.',
    };
  }
  return {
    code: code || 'ERROR',
    title: 'CONNECTION ERROR',
    message: err?.friendly || err?.message || 'Something went wrong. Please try again.',
  };
}

export function buildShareUrl(code) {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('room', String(code || '').toUpperCase());
  return url.toString();
}

async function shareOrCopyLink(code) {
  const url = buildShareUrl(code);

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title: 'MEDHAJ',
        text: `Join my MEDHAJ room (${code})!`,
        url,
      });
      return 'shared';
    } catch (err) {
      if (err && err.name === 'AbortError') return 'cancelled';
    }
  }

  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(url);
      return 'copied';
    }
  } catch (_) {}

  try {
    const ta = document.createElement('textarea');
    ta.value = url;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    return 'copied';
  } catch (_) {
    return 'failed';
  }
}

export class LobbyUI {
  constructor(root, callbacks = {}) {
    ensureStyles();
    this.root = ensureRoot(root);
    this.cb = callbacks;
    // callbacks: { onCreateSubmit, onJoinSubmit, onRoundMinutesChange, onParPerRealChange,
    //              onMarshalPrefChange, onStartGame, onNextRound, onBackToLobby, onLeave, onBackToTitle, onClickSound }
    this.mode = 'none'; // 'none' | 'create' | 'join' | 'lobby' | 'results' | 'error'
    this._copiedTimer = null;
    this._lobbyState = null;
    this._resultsState = null;
    this._selectedMarshal = loadMarshalPref();
  }

  hide() {
    this._clearCopiedTimer();
    this.mode = 'none';
    this.root.classList.add('hidden');
    this.root.innerHTML = '';
  }

  _clearCopiedTimer() {
    if (this._copiedTimer !== null) {
      clearTimeout(this._copiedTimer);
      this._copiedTimer = null;
    }
  }

  _renderErrorBanner(error) {
    if (!error) return '';
    const info = typeof error === 'string' ? { title: 'NOTICE', message: error } : describeError(error);
    return `
      <div class="lobby-error" role="alert" data-error-code="${escapeHtml(info.code || '')}">
        <strong>${escapeHtml(info.title)}</strong>
        <span>${escapeHtml(info.message)}</span>
      </div>
    `;
  }

  showCreate({ defaultName, loading = false, error = null } = {}) {
    this._clearCopiedTimer();
    this.mode = 'create';
    this.root.classList.remove('hidden');
    const nameVal = defaultName !== undefined ? defaultName : loadPlayerName();

    this.root.innerHTML = `
      <div class="screen dim-backdrop">
        <div class="lobby-panel compact">
          <div class="panel-header">
            <h2>CREATE GAME</h2>
            <button class="icon-close" data-act="back" aria-label="Back">✕</button>
          </div>

          <form id="lobby-create-form" novalidate>
            <div class="lobby-field">
              <label class="lobby-label" for="lobby-name-input">YOUR NAME</label>
              <input
                id="lobby-name-input"
                class="lobby-input"
                type="text"
                maxlength="16"
                placeholder="Enter your name"
                value="${escapeHtml(nameVal)}"
                autocomplete="nickname"
                ${loading ? 'disabled' : ''}
              />
            </div>

            ${this._renderErrorBanner(error)}

            <div class="lobby-actions">
              <button type="button" class="btn btn-secondary" data-act="back" ${loading ? 'disabled' : ''}>BACK</button>
              <button type="submit" class="btn btn-purple" data-act="submit-create" ${loading ? 'disabled' : ''}>
                ${loading ? 'CREATING…' : 'CREATE ROOM'}
              </button>
            </div>
          </form>
        </div>
      </div>
    `;

    const form = this.root.querySelector('#lobby-create-form');
    const nameInput = this.root.querySelector('#lobby-name-input');
    if (!loading && nameInput) {
      requestAnimationFrame(() => nameInput.focus());
    }

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (loading) return;
      this.cb.onClickSound?.();
      this.cb.onCreateSubmit?.({ name: nameInput.value });
    });

    this.root.querySelectorAll('[data-act="back"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.cb.onClickSound?.();
        this.cb.onBackToTitle?.();
      });
    });
  }

  showJoin({ code = '', defaultName, loading = false, error = null, fromDeepLink = false } = {}) {
    this._clearCopiedTimer();
    this.mode = 'join';
    this.root.classList.remove('hidden');
    const cleanCode = String(code || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    const nameVal = defaultName !== undefined ? defaultName : loadPlayerName();

    this.root.innerHTML = `
      <div class="screen dim-backdrop">
        <div class="lobby-panel compact">
          <div class="panel-header">
            <h2>JOIN GAME</h2>
            <button class="icon-close" data-act="back" aria-label="Back">✕</button>
          </div>

          ${fromDeepLink && cleanCode ? `<div class="lobby-deeplink-pill">INVITED TO ROOM ${escapeHtml(cleanCode)}</div>` : ''}

          <form id="lobby-join-form" novalidate>
            <div class="lobby-field">
              <label class="lobby-label" for="lobby-code-input">4-LETTER ROOM CODE</label>
              <input
                id="lobby-code-input"
                class="lobby-input code-input"
                type="text"
                maxlength="4"
                placeholder="ABCD"
                value="${escapeHtml(cleanCode)}"
                autocomplete="off"
                autocorrect="off"
                autocapitalize="characters"
                spellcheck="false"
                ${loading ? 'disabled' : ''}
              />
            </div>

            <div class="lobby-field">
              <label class="lobby-label" for="lobby-name-input">YOUR NAME</label>
              <input
                id="lobby-name-input"
                class="lobby-input"
                type="text"
                maxlength="16"
                placeholder="Enter your name"
                value="${escapeHtml(nameVal)}"
                autocomplete="nickname"
                ${loading ? 'disabled' : ''}
              />
            </div>

            ${this._renderErrorBanner(error)}

            <div class="lobby-actions">
              <button type="button" class="btn btn-secondary" data-act="back" ${loading ? 'disabled' : ''}>BACK</button>
              <button type="submit" class="btn btn-primary" data-act="submit-join" ${loading ? 'disabled' : ''}>
                ${loading ? 'JOINING…' : 'JOIN ROOM'}
              </button>
            </div>
          </form>
        </div>
      </div>
    `;

    const form = this.root.querySelector('#lobby-join-form');
    const codeInput = this.root.querySelector('#lobby-code-input');
    const nameInput = this.root.querySelector('#lobby-name-input');

    codeInput.addEventListener('input', () => {
      const cleaned = codeInput.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
      if (codeInput.value !== cleaned) codeInput.value = cleaned;
    });

    if (!loading) {
      requestAnimationFrame(() => {
        if (cleanCode.length === 4 && nameInput) nameInput.focus();
        else if (codeInput) codeInput.focus();
      });
    }

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (loading) return;
      const enteredCode = codeInput.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
      if (enteredCode.length < 4) {
        this.showJoin({
          code: enteredCode,
          defaultName: nameInput.value,
          fromDeepLink,
          error: { code: 'NO_ROOM', title: 'ENTER CODE', message: 'Enter all 4 letters of the room code.' },
        });
        return;
      }
      this.cb.onClickSound?.();
      this.cb.onJoinSubmit?.({ code: enteredCode, name: nameInput.value });
    });

    this.root.querySelectorAll('[data-act="back"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.cb.onClickSound?.();
        this.cb.onBackToTitle?.();
      });
    });
  }

  _resolveSelectedMarshal(state) {
    if (state?.marshalPref) return normalizeMarshalVariant(state.marshalPref);
    const me = (state?.playerList || []).find((p) => p.isMe);
    if (me?.marshal) return normalizeMarshalVariant(me.marshal);
    return normalizeMarshalVariant(this._selectedMarshal || loadMarshalPref());
  }

  _buildMarshalPickerHtml(selectedVariant) {
    const portraits = getMarshalPortraits();
    return MARSHAL_CARDS.map((card) => {
      const sel = card.id === selectedVariant;
      const src = portraits?.[card.id] || '';
      return `
        <button
          type="button"
          class="marshal-pick-btn ${sel ? 'selected' : ''}"
          data-marshal="${card.id}"
          aria-pressed="${sel ? 'true' : 'false'}"
        >
          <div class="marshal-pick-avatar">
            ${src
              ? `<img class="marshal-pick-img" src="${src}" alt="${card.label}">`
              : `<span class="marshal-pick-fallback">${card.id === 'coltin' ? 'C' : 'I'}</span>`}
          </div>
          <div class="marshal-pick-meta">
            <span class="marshal-pick-name">${card.label}</span>
            <span class="marshal-pick-desc">${card.desc}</span>
            <span class="marshal-pick-check">${sel ? '✓ SELECTED' : 'CHOOSE'}</span>
          </div>
        </button>
      `;
    }).join('');
  }

  _buildPlayersHtml(playerList) {
    return (playerList || [])
      .map((p) => {
        const cls = ['lobby-player-row', p.isMe ? 'is-me' : '', p.isHost ? 'is-host' : ''].filter(Boolean).join(' ');
        const vName = p.marshal ? normalizeMarshalVariant(p.marshal).toUpperCase() : '';
        return `
          <div class="${cls}" data-uid="${escapeHtml(p.uid)}">
            <div class="lobby-player-left">
              ${p.isHost ? '<span class="lobby-crown" title="Room Host">👑</span>' : ''}
              <span class="lobby-player-name">${escapeHtml(p.name)}</span>
              ${p.isMe ? '<span class="lobby-you-tag">(you)</span>' : ''}
            </div>
            <div class="lobby-player-right">
              ${vName ? `<span class="lobby-variant-tag" title="Preferred Marshal">${escapeHtml(vName)}</span>` : ''}
              ${p.isHost ? '<span class="lobby-host-tag">HOST</span>' : ''}
            </div>
          </div>
        `;
      })
      .join('');
  }

  _buildBalanceHtml(count, parPerReal = CONFIG.round.parPerRealDefault ?? 3) {
    const reals = Math.max(1, count - 1);
    const clones = CONFIG.clones(reals);
    const par = CONFIG.par(reals, parPerReal);
    const shots = CONFIG.shots(reals);
    const holes = reals <= (CONFIG.round.smallRoomMaxReals ?? 2) ? 2 : 3;
    return `
      <span>1 Marshal · <b>${reals}</b> Medhaj${reals === 1 ? '' : 's'}</span>
      <span>Clones: <b>${clones}</b></span>
      <span>Par: <b>${par}</b></span>
      <span>Shots: <b>${shots}</b></span>
      <span>Holes: <b>${holes}</b></span>
    `;
  }

  showLobby(state) {
    this._clearCopiedTimer();
    this.mode = 'lobby';
    this._lobbyState = { ...state };
    this._selectedMarshal = this._resolveSelectedMarshal(state);
    this.root.classList.remove('hidden');

    const {
      code = '----',
      playerList = [],
      isHost = false,
      roundMinutes = 4,
      parPerReal = CONFIG.round.parPerRealDefault ?? 3,
      starting = false,
      error = null,
    } = state;

    const count = playerList.length;
    const canStart = isHost && count >= MIN_PLAYERS && !starting;
    const parLabel = PAR_PRESETS.find((p) => p.value === parPerReal)?.label || 'Normal';

    this.root.innerHTML = `
      <div class="screen dim-backdrop">
        <div class="lobby-panel">
          <div class="panel-header">
            <h2>GAME LOBBY</h2>
            <button class="icon-close" data-act="leave" aria-label="Leave Lobby">✕</button>
          </div>

          <div class="lobby-code-card">
            <div class="lobby-code-eyebrow">ROOM CODE</div>
            <div class="lobby-code-value" id="lobby-code-text">${escapeHtml(code)}</div>
            <div class="lobby-share-row">
              <button type="button" class="btn btn-primary lobby-share-btn" id="lobby-share-btn" data-act="share">
                SHARE LINK
              </button>
            </div>
          </div>

          <div class="marshal-picker-wrap">
            <div class="lobby-section-head">
              <span class="lobby-section-title">YOUR MARSHAL LOOK</span>
              <span class="lobby-section-sub">Used when it's your turn to hunt</span>
            </div>
            <div class="marshal-picker-grid" id="lobby-marshal-picker">
              ${this._buildMarshalPickerHtml(this._selectedMarshal)}
            </div>
          </div>

          <div class="lobby-section-head">
            <span class="lobby-section-title">PLAYERS</span>
            <span class="lobby-count-pill" id="lobby-count-pill">${count} / ${MAX_PLAYERS}</span>
          </div>

          <div class="lobby-player-list" id="lobby-player-list">
            ${this._buildPlayersHtml(playerList)}
          </div>

          <div class="lobby-balance-bar" id="lobby-balance-bar">
            ${this._buildBalanceHtml(count, parPerReal)}
          </div>

          <div class="setting-row">
            <div class="setting-label">
              Round Length
              <span class="setting-sub">Golden Pin at 1:00 left · Marshal rotates each round</span>
            </div>
            ${
              isHost
                ? `<div class="range-wrap">
                    <input id="lobby-mins" type="range" min="${MIN_ROUND_MINUTES}" max="${MAX_ROUND_MINUTES}" step="1" value="${roundMinutes}">
                    <span class="range-val" id="lobby-mins-val">${roundMinutes} min</span>
                  </div>`
                : `<span class="range-val" id="lobby-mins-val">${roundMinutes} min</span>`
            }
          </div>

          <div class="setting-row">
            <div class="setting-label">
              Par Target
              <span class="setting-sub">3 + preset × Medhajs (Quick 2 · Normal 3 · Long 4)</span>
            </div>
            ${
              isHost
                ? `<div class="seg-group" id="lobby-par-seg">
                    ${PAR_PRESETS.map(
                      (p) => `<button type="button" class="seg-btn ${parPerReal === p.value ? 'active' : ''}" data-par="${p.value}">${p.label}</button>`
                    ).join('')}
                  </div>`
                : `<span class="range-val" id="lobby-par-val">${parLabel}</span>`
            }
          </div>

          <div id="lobby-error-slot">${this._renderErrorBanner(error)}</div>

          <div id="lobby-min-hint" class="lobby-hint ${count >= MIN_PLAYERS ? 'hidden' : ''}">
            Need at least 2 players
          </div>

          ${
            !isHost
              ? `<div class="lobby-waiting">Waiting for host to start the round…</div>`
              : ''
          }

          <div class="lobby-actions spread">
            <button type="button" class="btn btn-secondary" data-act="leave">LEAVE</button>
            ${
              isHost
                ? `<button type="button" class="btn btn-purple" id="lobby-start-btn" data-act="start" ${canStart ? '' : 'disabled'}>
                    ${starting ? 'STARTING…' : 'START GAME'}
                  </button>`
                : ''
            }
          </div>
        </div>
      </div>
    `;

    this._wireLobbyEvents();
  }

  _applyMarshalPick(variant) {
    const clean = saveMarshalPref(variant);
    this._selectedMarshal = clean;
    if (this._lobbyState) this._lobbyState.marshalPref = clean;

    this.root.querySelectorAll('#lobby-marshal-picker .marshal-pick-btn').forEach((btn) => {
      const sel = btn.dataset.marshal === clean;
      btn.classList.toggle('selected', sel);
      btn.setAttribute('aria-pressed', sel ? 'true' : 'false');
      const chk = btn.querySelector('.marshal-pick-check');
      if (chk) chk.textContent = sel ? '✓ SELECTED' : 'CHOOSE';
    });

    // Call callback if main.js wired it; otherwise guard-call session.setMarshalPref directly
    if (typeof this.cb.onMarshalPrefChange === 'function') {
      this.cb.onMarshalPrefChange(clean);
    } else {
      const sess = this._lobbyState?.session || (typeof window !== 'undefined' ? window.__MEDHAJ?.session : null);
      if (typeof sess?.setMarshalPref === 'function') {
        Promise.resolve(sess.setMarshalPref(clean)).catch(() => {});
      }
    }
  }

  _wireLobbyEvents() {
    this.root.querySelectorAll('#lobby-marshal-picker .marshal-pick-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.cb.onClickSound?.();
        this._applyMarshalPick(btn.dataset.marshal);
      });
    });

    const shareBtn = this.root.querySelector('#lobby-share-btn');
    if (shareBtn) {
      shareBtn.addEventListener('click', async () => {
        this.cb.onClickSound?.();
        const code = this._lobbyState?.code;
        if (!code) return;
        const outcome = await shareOrCopyLink(code);
        if (outcome === 'copied' || outcome === 'shared') {
          this._clearCopiedTimer();
          shareBtn.textContent = outcome === 'shared' ? 'LINK SHARED!' : 'Link copied!';
          shareBtn.classList.add('copied');
          this._copiedTimer = setTimeout(() => {
            this._copiedTimer = null;
            if (shareBtn.isConnected) {
              shareBtn.textContent = 'SHARE LINK';
              shareBtn.classList.remove('copied');
            }
          }, 2400);
        }
      });
    }

    const minsInput = this.root.querySelector('#lobby-mins');
    const minsVal = this.root.querySelector('#lobby-mins-val');
    if (minsInput) {
      minsInput.addEventListener('input', () => {
        const val = Number(minsInput.value);
        if (minsVal) minsVal.textContent = `${val} min`;
        if (this._lobbyState) this._lobbyState.roundMinutes = val;
        this.cb.onRoundMinutesChange?.(val);
      });
    }

    this.root.querySelectorAll('#lobby-par-seg .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.cb.onClickSound?.();
        const val = Number(btn.dataset.par);
        this.root.querySelectorAll('#lobby-par-seg .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
        if (this._lobbyState) this._lobbyState.parPerReal = val;
        const balEl = this.root.querySelector('#lobby-balance-bar');
        if (balEl) balEl.innerHTML = this._buildBalanceHtml(this._lobbyState?.playerList?.length || 1, val);
        if (typeof this.cb.onParPerRealChange === 'function') {
          this.cb.onParPerRealChange(val);
        } else {
          const sess = this._lobbyState?.session || (typeof window !== 'undefined' ? window.__MEDHAJ?.session : null);
          if (sess?.isHost && typeof sess?.setSettings === 'function') {
            Promise.resolve(sess.setSettings({ parPerReal: val })).catch(() => {});
          }
        }
      });
    });

    const startBtn = this.root.querySelector('#lobby-start-btn');
    if (startBtn) {
      startBtn.addEventListener('click', () => {
        if (startBtn.disabled) return;
        this.cb.onClickSound?.();
        this.cb.onStartGame?.();
      });
    }

    this.root.querySelectorAll('[data-act="leave"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.cb.onClickSound?.();
        this.cb.onLeave?.();
      });
    });
  }

  updateLobby(state) {
    if (this.mode !== 'lobby') {
      this.showLobby(state);
      return;
    }
    const prevHost = Boolean(this._lobbyState?.isHost);
    const nextHost = Boolean(state.isHost);
    if (prevHost !== nextHost) {
      this.showLobby(state);
      return;
    }

    this._lobbyState = { ...this._lobbyState, ...state };
    const {
      code = '----',
      playerList = [],
      isHost = false,
      roundMinutes = 4,
      parPerReal = CONFIG.round.parPerRealDefault ?? 3,
      starting = false,
      error = null,
    } = this._lobbyState;

    const nextMarshal = this._resolveSelectedMarshal(this._lobbyState);
    if (nextMarshal !== this._selectedMarshal) {
      this._selectedMarshal = nextMarshal;
      this.root.querySelectorAll('#lobby-marshal-picker .marshal-pick-btn').forEach((btn) => {
        const sel = btn.dataset.marshal === nextMarshal;
        btn.classList.toggle('selected', sel);
        btn.setAttribute('aria-pressed', sel ? 'true' : 'false');
        const chk = btn.querySelector('.marshal-pick-check');
        if (chk) chk.textContent = sel ? '✓ SELECTED' : 'CHOOSE';
      });
    }

    const count = playerList.length;
    const codeEl = this.root.querySelector('#lobby-code-text');
    if (codeEl && codeEl.textContent !== code) codeEl.textContent = code;

    const countEl = this.root.querySelector('#lobby-count-pill');
    if (countEl) countEl.textContent = `${count} / ${MAX_PLAYERS}`;

    const listEl = this.root.querySelector('#lobby-player-list');
    if (listEl) listEl.innerHTML = this._buildPlayersHtml(playerList);

    const balEl = this.root.querySelector('#lobby-balance-bar');
    if (balEl) balEl.innerHTML = this._buildBalanceHtml(count, parPerReal);

    const minsInput = this.root.querySelector('#lobby-mins');
    const minsVal = this.root.querySelector('#lobby-mins-val');
    if (minsInput && document.activeElement !== minsInput) {
      minsInput.value = String(roundMinutes);
    }
    if (minsVal) minsVal.textContent = `${roundMinutes} min`;

    const parValEl = this.root.querySelector('#lobby-par-val');
    if (parValEl) {
      parValEl.textContent = PAR_PRESETS.find((p) => p.value === parPerReal)?.label || 'Normal';
    }
    this.root.querySelectorAll('#lobby-par-seg .seg-btn').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.par) === parPerReal);
    });

    const errSlot = this.root.querySelector('#lobby-error-slot');
    if (errSlot) errSlot.innerHTML = this._renderErrorBanner(error);

    const hintEl = this.root.querySelector('#lobby-min-hint');
    if (hintEl) hintEl.classList.toggle('hidden', count >= MIN_PLAYERS);

    const startBtn = this.root.querySelector('#lobby-start-btn');
    if (startBtn) {
      startBtn.disabled = !(isHost && count >= MIN_PLAYERS && !starting);
      startBtn.textContent = starting ? 'STARTING…' : 'START GAME';
    }
  }

  showResults({ results, isHost = false, myUid = null, playerList = [], starting = false } = {}) {
    this._clearCopiedTimer();
    this.mode = 'results';
    this._resultsState = { results, isHost, myUid, playerList, starting };
    this.root.classList.remove('hidden');

    // §D.1: "MARSHAL ISAAC WINS!" / "MARSHAL COLTIN WINS!" everywhere
    const variant = normalizeMarshalVariant(results?.marshalVariant);
    const mTitle = marshalTitle(variant);
    const portraits = getMarshalPortraits();
    const portraitUrl = portraits?.[variant] || '';

    const winner = results?.result?.winner === 'medhajs' ? 'medhajs' : 'marshal';
    const headline = winner === 'medhajs' ? 'MEDHAJS WIN!' : `${mTitle} WINS!`;
    const reason = results?.result?.reason || '';
    const marshalName = results?.marshalName || mTitle;
    const rows = Array.isArray(results?.players) ? results.players : [];
    const connectedCount = playerList.length;
    const canNext = isHost && connectedCount >= MIN_PLAYERS && !starting;

    const rowsHtml = rows
      .map((p) => {
        const isMarshal = p.role === 'marshal';
        const isMe = myUid && p.uid === myUid;
        const rowCls = [isMarshal ? 'role-marshal' : 'role-medhaj', isMe ? 'is-me' : ''].filter(Boolean).join(' ');
        const bonkDisplay = isMarshal
          ? `${p.bonks}${p.clonesBonked ? ` <small>(+${p.clonesBonked}c)</small>` : ''}`
          : String(p.bonks || 0);
        return `
          <tr class="${rowCls}">
            <td>
              ${escapeHtml(p.name)}
              ${isMe ? '<span class="lobby-you-tag">(you)</span>' : ''}
              ${p.tagged ? '<span class="lobby-tagged-badge">BONKED</span>' : ''}
            </td>
            <td><span class="lobby-role-badge ${isMarshal ? 'marshal' : 'medhaj'}">${isMarshal ? mTitle : 'MEDHAJ'}</span></td>
            <td class="num">${isMarshal ? '—' : p.points}</td>
            <td class="num">${isMarshal ? '—' : p.farts}</td>
            <td class="num">${bonkDisplay}</td>
          </tr>
        `;
      })
      .join('');

    this.root.innerHTML = `
      <div class="screen dim-backdrop">
        <div class="lobby-panel wide">
          <div class="lobby-results-head">
            <h2 class="end-banner ${winner}">${headline}</h2>
            <p class="end-reason">${escapeHtml(reason)}</p>
            <div class="lobby-marshal-pill">
              ${portraitUrl ? `<img src="${portraitUrl}" alt="${mTitle}">` : ''}
              <span>${mTitle}: <b>${escapeHtml(marshalName)}</b></span>
            </div>
          </div>

          <div class="lobby-summary-strip">
            <div class="lobby-summary-box">
              <div class="k">Score / Par</div>
              <div class="v">${results?.teamScore ?? 0} / ${results?.par ?? 0}</div>
            </div>
            <div class="lobby-summary-box">
              <div class="k">Time</div>
              <div class="v">${formatTime(results?.elapsedPlay)}</div>
            </div>
            <div class="lobby-summary-box">
              <div class="k">Shots Fired</div>
              <div class="v">${results?.shotsFired ?? 0}</div>
            </div>
            <div class="lobby-summary-box">
              <div class="k">Clones Bonked</div>
              <div class="v">${results?.clonesBonked ?? 0}</div>
            </div>
          </div>

          <div class="lobby-table-wrap">
            <table class="lobby-stat-table">
              <thead>
                <tr>
                  <th>Player</th>
                  <th>Role</th>
                  <th class="num">Pts</th>
                  <th class="num">Farts</th>
                  <th class="num">Bonks</th>
                </tr>
              </thead>
              <tbody>
                ${rowsHtml || '<tr><td colspan="5" style="text-align:center">No player stats recorded</td></tr>'}
              </tbody>
            </table>
          </div>

          ${
            isHost && connectedCount < MIN_PLAYERS
              ? `<div class="lobby-hint" id="results-min-hint">Need at least 2 players for the next round</div>`
              : ''
          }

          ${
            !isHost
              ? `<div class="lobby-waiting">Waiting for host to start the next round…</div>`
              : ''
          }

          <div class="lobby-actions">
            <button type="button" class="btn btn-secondary" data-act="leave">BACK TO TITLE</button>
            ${
              isHost
                ? `
                  <button type="button" class="btn btn-primary" data-act="back-lobby">LOBBY</button>
                  <button type="button" class="btn btn-purple" id="results-next-btn" data-act="next-round" ${canNext ? '' : 'disabled'}>
                    ${starting ? 'STARTING…' : 'NEXT ROUND'}
                  </button>
                `
                : ''
            }
          </div>
        </div>
      </div>
    `;

    this.root.querySelector('[data-act="leave"]')?.addEventListener('click', () => {
      this.cb.onClickSound?.();
      this.cb.onLeave?.();
    });
    this.root.querySelector('[data-act="back-lobby"]')?.addEventListener('click', () => {
      this.cb.onClickSound?.();
      this.cb.onBackToLobby?.();
    });
    this.root.querySelector('[data-act="next-round"]')?.addEventListener('click', () => {
      this.cb.onClickSound?.();
      this.cb.onNextRound?.();
    });
  }

  updateResultsPlayers(playerList) {
    if (this.mode !== 'results' || !this._resultsState) return;
    this._resultsState.playerList = playerList;
    if (this._resultsState.isHost) {
      this.showResults(this._resultsState);
    }
  }

  showError(err, { actionLabel = 'BACK TO TITLE' } = {}) {
    this._clearCopiedTimer();
    this.mode = 'error';
    this.root.classList.remove('hidden');
    const info = describeError(err);

    this.root.innerHTML = `
      <div class="screen dim-backdrop">
        <div class="lobby-panel compact" style="text-align:center">
          <div class="panel-header">
            <h2>${escapeHtml(info.title)}</h2>
            <button class="icon-close" data-act="dismiss" aria-label="Close">✕</button>
          </div>
          <p style="font-size:15px;line-height:1.5;margin:8px 0 18px;color:var(--night,#17184a);font-weight:600" data-error-code="${escapeHtml(info.code)}">
            ${escapeHtml(info.message)}
          </p>
          <div class="lobby-actions" style="justify-content:center">
            <button type="button" class="btn btn-primary" data-act="dismiss">${escapeHtml(actionLabel)}</button>
          </div>
        </div>
      </div>
    `;

    this.root.querySelectorAll('[data-act="dismiss"]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.cb.onClickSound?.();
        this.cb.onBackToTitle?.();
      });
    });
  }
}

export default LobbyUI;
