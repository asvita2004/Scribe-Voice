// Shared UI helpers.
import { PROFILES } from './profiles.js';
import { languageLabel } from './languages.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** Create an element: el('button', { class: 'btn', onclick }, 'Text', child) – text is never parsed as HTML. */
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (k === 'class') node.className = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (v === true) node.setAttribute(k, '');
    else node.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

let toastRegion;
export function toast(message, { error = false, ms = 4000 } = {}) {
  if (!toastRegion) {
    toastRegion = el('div', { class: 'toast-region', role: 'status', 'aria-live': 'polite' });
    document.body.append(toastRegion);
  }
  const t = el('div', { class: `toast${error ? ' error' : ''}` }, message);
  toastRegion.append(t);
  setTimeout(() => t.remove(), ms);
}

export function showError(box, message) {
  box.textContent = message;
  box.hidden = !message;
  if (message) box.focus?.();
}

export const STATUS_LABELS = {
  ready: 'Waiting to start',
  active: 'In progress',
  paused: 'Paused',
  submitted: 'Submitted',
  ended: 'Ended by helper',
};

export const END_REASONS = {
  submitted_by_student: 'Submitted by the student',
  time_up: 'Time ran out (submitted automatically)',
  ended_by_helper: 'Ended by the helper',
};

export const statusChip = (status) => el('span', { class: `chip chip-${status}` }, STATUS_LABELS[status] || status);
export const profileLabel = (id) => PROFILES[id]?.label || id;
export { languageLabel };

export function formatDateTime(ms) {
  if (!ms) return '—';
  return new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}
export function formatTime(ms) {
  if (!ms) return '—';
  return new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
export function formatDuration(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return s ? `${m} min ${s} s` : `${m} min`;
}

// ---------- Alert sound / vibration ----------
let audioCtx;
/** Must be called once from a user gesture (tap/click) so later beeps are allowed. */
export function unlockAudio() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return true;
  } catch {
    return false;
  }
}
export function beep({ times = 2, freq = 880, ms = 180 } = {}) {
  if (!audioCtx) return false;
  const t0 = audioCtx.currentTime;
  for (let i = 0; i < times; i++) {
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.frequency.value = freq;
    o.connect(g);
    g.connect(audioCtx.destination);
    const start = t0 + i * (ms / 1000) * 1.6;
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(0.35, start + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, start + ms / 1000);
    o.start(start);
    o.stop(start + ms / 1000 + 0.05);
  }
  return true;
}
export function vibrate(pattern = [200, 100, 200]) {
  // Browsers block vibration until the user has interacted with the page.
  if (navigator.vibrate && navigator.userActivation?.hasBeenActive !== false) navigator.vibrate(pattern);
}

export function brandMark() {
  const span = el('span', { class: 'brand-mark', 'aria-hidden': 'true' });
  span.innerHTML = MIC_SVG;
  return span;
}

export const MIC_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/><path d="M12 18v4"/><path d="M8 22h8"/></svg>';
