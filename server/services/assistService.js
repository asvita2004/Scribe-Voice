// "Scribe, help" – assistance requests from a student to the helper.
import { conflict, notFound } from '../util.js';

export function createAssistService(db, integrity) {
  const q = {
    pending: db.prepare(
      'SELECT * FROM assistance_requests WHERE session_id = ? AND acknowledged_at IS NULL ORDER BY requested_at LIMIT 1',
    ),
    latest: db.prepare('SELECT * FROM assistance_requests WHERE session_id = ? ORDER BY id DESC LIMIT 1'),
    insert: db.prepare('INSERT INTO assistance_requests (session_id, requested_at) VALUES (?, ?)'),
    ack: db.prepare(
      'UPDATE assistance_requests SET acknowledged_at = ?, acknowledged_by = ? WHERE session_id = ? AND acknowledged_at IS NULL',
    ),
    count: db.prepare('SELECT COUNT(*) AS n FROM assistance_requests WHERE session_id = ?'),
  };

  return {
    request(session) {
      if (!['active', 'paused', 'ready'].includes(session.status)) throw conflict('This exam is finished.');
      const existing = q.pending.get(session.id);
      if (existing) return { id: existing.id, requestedAt: existing.requested_at, duplicate: true };
      const now = Date.now();
      const id = db.transaction(() => {
        const rid = q.insert.run(session.id, now).lastInsertRowid;
        integrity.log(session.id, 'help_requested', null, 'student', now);
        return rid;
      })();
      return { id, requestedAt: now, duplicate: false };
    },
    acknowledge(session, helperId) {
      const now = Date.now();
      const changed = db.transaction(() => {
        const n = q.ack.run(now, helperId, session.id).changes;
        if (n) integrity.log(session.id, 'help_acknowledged', null, `helper:${helperId}`, now);
        return n;
      })();
      if (!changed) throw notFound('There is no open help request for this student.');
      return { acknowledgedAt: now };
    },
    /** Status shown on the student's screen. */
    status(sessionId) {
      const r = q.latest.get(sessionId);
      if (!r) return { state: 'none' };
      return r.acknowledged_at
        ? { state: 'acknowledged', requestedAt: r.requested_at, acknowledgedAt: r.acknowledged_at }
        : { state: 'pending', requestedAt: r.requested_at };
    },
    count: (sessionId) => q.count.get(sessionId).n,
  };
}
