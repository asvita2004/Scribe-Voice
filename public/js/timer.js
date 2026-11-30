// Exam countdown. The server is the source of truth; this ticks locally between syncs
// and fires warnings only when a threshold is crossed live (so a refresh never repeats them).

export const WARNINGS = [600, 300, 60];

export class ExamTimer {
  constructor({ onTick, onWarning, onExpire }) {
    this.onTick = onTick || (() => {});
    this.onWarning = onWarning || (() => {});
    this.onExpire = onExpire || (() => {});
    this.remaining = 0;
    this.syncedAt = 0;
    this.running = false;
    this.last = null;
    this.expired = false;
    this.interval = null;
  }

  sync(timing, status) {
    this.remaining = Math.max(0, timing.remaining);
    this.syncedAt = performance.now();
    this.running = status === 'active';
    if (this.last === null) this.last = this.remaining;
    if (!this.interval) this.interval = setInterval(() => this.tick(), 500);
    this.tick();
  }

  current() {
    if (!this.running) return this.remaining;
    return Math.max(0, this.remaining - Math.floor((performance.now() - this.syncedAt) / 1000));
  }

  tick() {
    const r = this.current();
    if (r === this.last && this.lastTicked) return;
    this.lastTicked = true;
    for (const w of WARNINGS) if (this.last > w && r <= w && this.running) this.onWarning(w);
    this.last = r;
    this.onTick(r);
    if (r === 0 && this.running && !this.expired) {
      this.expired = true;
      this.onExpire();
    }
  }

  stop() {
    clearInterval(this.interval);
    this.interval = null;
  }
}

export function formatClock(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${String(m).padStart(2, '0')}:${ss}`;
}
