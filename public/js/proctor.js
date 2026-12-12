// Proctoring: the exam page stays in full screen until it is submitted, and the helper's exam room stays
// in full screen until every student has submitted.
//
// What a web page can and cannot do:
//   • It can open full screen (on a tap or key press), capture the Esc key in Chrome/Edge (Keyboard Lock),
//     block copy, paste and the right-click menu, and notice at once when the student leaves full screen
//     or switches to another window.
//   • It cannot stop Alt+Tab, the Windows key or a phone's home button. When that happens the exam is
//     covered until the student returns, and the exit is logged and shown to the helper. For a full
//     lockdown, run the exam in kiosk mode (see the README).
import { api } from './api.js';

const SHORTCUTS = new Set(['c', 'v', 'x', 'p', 's', 'u', 'f', 'o']);

export function createProctor({ token, report: send, enabled, isRunning, onLock, onUnlock, speak }) {
  const state = { armed: false, locked: false, lastBlocked: 0 };
  const overlay = document.getElementById('lock-overlay');
  const report = send || ((event, kind) => api('POST', '/api/student/proctor', { event, kind }, { token }).catch(() => {}));

  async function enterFullscreen() {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    } catch {
      return false; // needs a tap or key press; the lock screen asks for one
    }
    try {
      await navigator.keyboard?.lock?.(['Escape']); // Chrome/Edge: Esc no longer leaves full screen
    } catch {
      /* not supported: leaving is still caught below */
    }
    return Boolean(document.fullscreenElement);
  }

  function lock(reason) {
    if (!enabled || !state.armed || state.locked || !isRunning()) return;
    state.locked = true;
    overlay.hidden = false;
    overlay.focus();
    // The page may word the lock screen itself (and what is said) – e.g. "Your exam has started".
    const said = onLock?.(reason);
    // 'start' = not in full screen yet when the lock begins: ask for a tap, nothing to log.
    if (reason !== 'start') report(reason === 'fullscreen' ? 'left_fullscreen' : 'left_exam_window');
    speak?.(said || 'The exam is paused because you left the full screen. Press any key, or tap the screen, to go back.');
  }

  async function unlock() {
    if (!state.locked) return true;
    const ok = await enterFullscreen();
    if (!ok) return false;
    state.locked = false;
    overlay.hidden = true;
    onUnlock?.();
    report('returned_to_exam');
    return true;
  }

  function blocked(kind, e) {
    if (!enabled || !state.armed) return;
    e.preventDefault();
    if (Date.now() - state.lastBlocked > 15000) {
      state.lastBlocked = Date.now();
      report('blocked_action', kind);
    }
  }

  // Leaving full screen or the window.
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement) lock('fullscreen');
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) lock('window');
  });
  window.addEventListener('blur', () => {
    // Alt+Tab or a click on another window: confirm a moment later (dialogs inside the page keep focus).
    setTimeout(() => {
      if (!document.hasFocus()) lock('window');
    }, 500);
  });

  // While locked, any key or tap returns to full screen (a key press or tap is what browsers require).
  overlay.addEventListener('click', () => unlock());
  document.addEventListener(
    'keydown',
    (e) => {
      if (state.locked) {
        e.preventDefault();
        unlock();
        return;
      }
      if (!enabled || !state.armed) return;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && SHORTCUTS.has(k)) blocked(`ctrl_${k}`, e);
      else if (e.key === 'F12' || e.key === 'F5' || (e.ctrlKey && e.shiftKey && ['i', 'j', 'c'].includes(k))) blocked(e.key === 'F5' ? 'reload' : 'devtools', e);
    },
    true,
  );
  for (const ev of ['copy', 'cut', 'paste', 'contextmenu', 'drop', 'dragstart']) {
    document.addEventListener(ev, (e) => blocked(ev, e), true);
  }

  return {
    get enabled() {
      return enabled;
    },
    get locked() {
      return state.locked;
    },
    /** Call from the tap that begins the exam (browsers allow full screen only then). */
    enter() {
      if (!enabled) return Promise.resolve(false);
      return enterFullscreen();
    },
    /**
     * "Hey, full screen": try to go (back) to full screen. Browsers usually allow full screen only right
     * after a tap or key press, so this returns false when one is still needed.
     */
    async goFullscreen() {
      if (state.locked) return unlock();
      if (document.fullscreenElement) return true;
      return enterFullscreen();
    },
    /** Start watching once the exam is running (after microphone permission prompts are out of the way). */
    arm() {
      if (!enabled || state.armed) return;
      state.armed = true;
      if (!document.fullscreenElement) {
        // The exam started without a tap (by voice, or when the helper pressed Start): ask for one.
        state.locked = false;
        lock('start');
      }
    },
    /** After submitting: leave full screen and stop watching. */
    async release() {
      state.armed = false;
      state.locked = false;
      overlay.hidden = true;
      try {
        navigator.keyboard?.unlock?.();
      } catch {
        /* ignore */
      }
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    },
  };
}
