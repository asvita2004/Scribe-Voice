// Guided product tour: dims the page, spotlights one real element at a time and shows a small card next to it
// ("End tour" / "Back" / "Continue"). Keyboard: → / Enter continue, ← back, Esc ends. Focus stays in the card.
//
// step = {
//   el: CSS selector of the element to spotlight (missing or invisible → card in the centre),
//   title, text (plain text),
//   before?: async () => {}   – e.g. open the editor so the element exists,
//   optional?: true           – skip the step when the element is not on the page,
//   also?: CSS selector       – a second element shown undimmed (e.g. the box to read from),
//   focusTarget?: true        – put the cursor in the element (a field the visitor types into),
//   done?: () => boolean      – Continue stays disabled until this is true; when it becomes true the tour
//                               moves on by itself (e.g. "type the username"),
// }

const PAD = 6;
const GAP = 14;

export function startTour(steps, { onEnd, finishLabel = 'Finish', onFinish } = {}) {
  if (document.querySelector('.cm-tip')) return; // already running
  const shade = el('div', 'cm-shade');
  const dim = el('div', 'cm-dim'); // the darkening, with cut-outs for the spotlighted element(s)
  const hole = el('div', 'cm-hole');
  const ring2 = el('div', 'cm-ring2');
  const tip = el('div', 'cm-tip');
  tip.setAttribute('role', 'dialog');
  tip.setAttribute('aria-modal', 'true');
  tip.setAttribute('aria-labelledby', 'cm-title');
  tip.setAttribute('aria-describedby', 'cm-text');
  tip.innerHTML = `
    <div class="cm-arrow" aria-hidden="true"></div>
    <button type="button" class="cm-close" aria-label="End tour">×</button>
    <p class="cm-count" aria-live="polite"></p>
    <h2 id="cm-title" class="cm-title"></h2>
    <p id="cm-text" class="cm-text"></p>
    <div class="cm-actions">
      <button type="button" class="cm-btn cm-end">End tour</button>
      <span class="cm-space"></span>
      <button type="button" class="cm-btn cm-back">Back</button>
      <button type="button" class="cm-btn cm-next">Continue</button>
    </div>`;
  document.body.append(shade, dim, hole, ring2, tip);
  const returnFocus = document.activeElement;
  let i = 0;
  let target = null;
  let also = null;
  let dir = 1;
  let check = null; // re-evaluates the current step's done() while the visitor types

  const visible = (node) => {
    if (!node) return false;
    const r = node.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(node).visibility !== 'hidden';
  };

  async function show(n) {
    if (n < 0) n = 0;
    if (n >= steps.length) return end(true);
    i = n;
    const step = steps[i];
    try {
      await step.before?.();
    } catch {
      /* the step still shows, centred */
    }
    await frame();
    const node = step.el ? document.querySelector(step.el) : null;
    if (step.optional && !visible(node)) return show(i + dir);
    target = visible(node) ? node : null;
    const second = step.also ? document.querySelector(step.also) : null;
    also = visible(second) ? second : null;
    target?.scrollIntoView({ block: 'center', inline: 'nearest' });
    tip.querySelector('.cm-count').textContent = steps.length > 1 ? `${i + 1} of ${steps.length}` : '';
    tip.querySelector('.cm-title').textContent = step.title;
    tip.querySelector('.cm-text').textContent = step.text;
    tip.querySelector('.cm-back').hidden = i === 0;
    const last = i === steps.length - 1;
    const next = tip.querySelector('.cm-next');
    next.textContent = last ? finishLabel : 'Continue';
    check = null;
    next.disabled = false;
    if (step.done) {
      let moved = false;
      check = () => {
        const ok = Boolean(step.done());
        next.disabled = !ok;
        tip.querySelector('.cm-text').textContent = ok ? `✓ ${step.okText || 'Correct.'}` : step.text;
        if (ok && !moved && !last) {
          moved = true;
          setTimeout(() => steps[i] === step && show(i + 1), 700);
        }
      };
      check();
    }
    await frame();
    place();
    (step.focusTarget && target ? target : next).focus();
  }

  function place() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    tip.classList.remove('cm-right', 'cm-left', 'cm-top', 'cm-bottom', 'cm-center');
    // Darken everything except the spotlighted element(s).
    const cut = (r) => `M${r.left - PAD} ${r.top - PAD}h${r.width + PAD * 2}v${r.height + PAD * 2}h${-(r.width + PAD * 2)}Z`;
    const holes = [target, also].filter(Boolean).map((n) => cut(n.getBoundingClientRect()));
    dim.style.clipPath = holes.length ? `path(evenodd, "M0 0H${vw}V${vh}H0Z ${holes.join(' ')}")` : 'none';
    if (also) {
      const a = also.getBoundingClientRect();
      ring2.hidden = false;
      ring2.style.cssText = `top:${a.top - PAD}px;left:${a.left - PAD}px;width:${a.width + PAD * 2}px;height:${a.height + PAD * 2}px`;
    } else ring2.hidden = true;
    if (!target) {
      hole.style.cssText = 'top:50%;left:50%;width:0;height:0';
      tip.classList.add('cm-center');
      tip.style.left = `${Math.max(12, (vw - tip.offsetWidth) / 2)}px`;
      tip.style.top = `${Math.max(12, (vh - tip.offsetHeight) / 2)}px`;
      return;
    }
    const r = target.getBoundingClientRect();
    hole.style.cssText = `top:${r.top - PAD}px;left:${r.left - PAD}px;width:${r.width + PAD * 2}px;height:${r.height + PAD * 2}px`;
    const tw = tip.offsetWidth;
    const th = tip.offsetHeight;
    // Right of the element if it fits (like the reference design), else below, above, left.
    let side;
    if (r.right + PAD + GAP + tw <= vw - 8) side = 'right';
    else if (r.bottom + PAD + GAP + th <= vh - 8) side = 'bottom';
    else if (r.top - PAD - GAP - th >= 8) side = 'top';
    else if (r.left - PAD - GAP - tw >= 8) side = 'left';
    else side = 'bottom';
    let left;
    let top;
    if (side === 'right' || side === 'left') {
      left = side === 'right' ? r.right + PAD + GAP : r.left - PAD - GAP - tw;
      top = clamp(r.top + r.height / 2 - th / 2, 8, vh - th - 8);
    } else {
      top = side === 'bottom' ? r.bottom + PAD + GAP : r.top - PAD - GAP - th;
      left = clamp(r.left + r.width / 2 - tw / 2, 8, vw - tw - 8);
    }
    top = clamp(top, 8, Math.max(8, vh - th - 8));
    tip.classList.add(`cm-${side}`);
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
    // Arrow points at the middle of the element.
    const arrow = tip.querySelector('.cm-arrow');
    if (side === 'right' || side === 'left') {
      arrow.style.top = `${clamp(r.top + r.height / 2 - top - 8, 12, th - 28)}px`;
      arrow.style.left = '';
    } else {
      arrow.style.left = `${clamp(r.left + r.width / 2 - left - 8, 12, tw - 28)}px`;
      arrow.style.top = '';
    }
  }

  function end(finished = false) {
    window.removeEventListener('resize', onMove);
    window.removeEventListener('scroll', onMove, true);
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('input', onInput, true);
    shade.remove();
    dim.remove();
    ring2.remove();
    hole.remove();
    tip.remove();
    if (returnFocus?.isConnected) returnFocus.focus?.();
    onEnd?.(finished);
    if (finished) onFinish?.();
  }

  const onMove = () => place();
  const onInput = () => check?.();
  function onKey(e) {
    // Typing in the spotlighted field (e.g. the username) works normally.
    if (e.key !== 'Escape' && target && target.contains(document.activeElement)) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      end(false);
    } else if (e.key === 'ArrowRight' && !tip.querySelector('.cm-next').disabled) {
      e.preventDefault();
      dir = 1;
      show(i + 1);
    } else if (e.key === 'ArrowLeft' && i > 0) {
      e.preventDefault();
      dir = -1;
      show(i - 1);
    } else if (e.key === 'Tab') {
      // Keep focus inside the card.
      const items = [...tip.querySelectorAll('button:not([hidden])')];
      const at = items.indexOf(document.activeElement);
      e.preventDefault();
      items[(at + (e.shiftKey ? -1 : 1) + items.length) % items.length].focus();
    }
  }

  tip.querySelector('.cm-next').addEventListener('click', () => {
    dir = 1;
    show(i + 1);
  });
  tip.querySelector('.cm-back').addEventListener('click', () => {
    dir = -1;
    show(i - 1);
  });
  tip.querySelector('.cm-end').addEventListener('click', () => end(false));
  tip.querySelector('.cm-close').addEventListener('click', () => end(false));
  // The spotlighted element itself stays usable (click a button, type in a field); clicks elsewhere are blocked.
  shade.addEventListener('click', (e) => {
    const r = target?.getBoundingClientRect();
    if (r && e.clientX >= r.left - PAD && e.clientX <= r.right + PAD && e.clientY >= r.top - PAD && e.clientY <= r.bottom + PAD) {
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) target.focus();
      else target.click();
      return;
    }
    tip.querySelector('.cm-next').focus();
  });
  window.addEventListener('resize', onMove);
  window.addEventListener('scroll', onMove, true);
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('input', onInput, true);
  show(0);
  return { end };
}

function el(tag, cls) {
  const n = document.createElement(tag);
  n.className = cls;
  return n;
}
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
