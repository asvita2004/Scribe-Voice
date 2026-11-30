// Red banner on every page when the server has no Sarvam API key: the app still works, with basic features
// (the browser's own speech, exact commands, no scanned-paper upload). Closed with ×, for this browser tab.
import { api } from './api.js';

const DISMISSED = 'sv_keybanner_closed';

async function show() {
  if (sessionStorage.getItem(DISMISSED)) return;
  let cfg;
  try {
    cfg = await api('GET', '/api/config');
  } catch {
    return;
  }
  if (cfg?.cloudVoice?.enabled) return; // key set: full features, no banner

  const bar = document.createElement('div');
  bar.className = 'key-banner';
  bar.setAttribute('role', 'status');
  bar.innerHTML = `
    <div class="key-banner-inner">
      <span class="key-banner-icon" aria-hidden="true">⚠</span>
      <p><strong>No API key set – running with basic features.</strong>
        Everything works: voice uses the browser's built-in speech (best in <strong>Microsoft Edge</strong>),
        commands must be exact (e.g. “Hey, next question”), and scanned papers or photos can't be uploaded.
        Add <code>SARVAM_API_KEY</code> to <code>.env</code> for the full version.</p>
      <button type="button" class="key-banner-close" aria-label="Close this message">×</button>
    </div>`;
  bar.querySelector('.key-banner-close').addEventListener('click', () => {
    sessionStorage.setItem(DISMISSED, '1');
    bar.remove();
  });
  // Right under the top bar (or the exam bar); at the very top on pages without one.
  const header = document.querySelector('body > header');
  if (header) header.after(bar);
  else document.body.prepend(bar);

  // The top bar stays at the top while scrolling; keep the banner just below it, so it never slides under it
  // (the exam screen scrolls down to the speak button when it starts).
  if (header && ['sticky', 'fixed'].includes(getComputedStyle(header).position)) {
    const stick = () => {
      bar.style.position = 'sticky';
      bar.style.top = `${header.offsetHeight}px`;
      bar.style.zIndex = String((Number(getComputedStyle(header).zIndex) || 20) - 1);
    };
    stick();
    window.addEventListener('resize', stick);
  }
}

show();
