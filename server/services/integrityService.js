// Append-only integrity log: every important event in an exam session, with a timestamp and actor.

export const EVENTS = Object.freeze([
  'session_created',
  'exam_started',
  'question_accessed',
  'answer_saved',
  'answer_edited',
  'language_switched',
  'help_requested',
  'help_acknowledged',
  'exam_paused',
  'exam_resumed',
  'exam_submitted',
  'exam_ended',
  'time_expired',
  'opened_on_device',
  'helper_pin_failed',
  'session_removed',
  // Proctoring: the exam screen must stay in full screen until the student submits.
  'left_fullscreen',
  'left_exam_window',
  'returned_to_exam',
  'blocked_action',
  // Face checks during the exam (the live camera compared with the registered photo).
  'face_verified',
  'face_mismatch',
  'face_missing',
  'multiple_faces',
  'face_not_registered', 'face_override',
]);

export function createIntegrityService(db) {
  const insert = db.prepare(
    'INSERT INTO integrity_logs (session_id, event, detail, actor, created_at) VALUES (?, ?, ?, ?, ?)',
  );
  const list = db.prepare(
    'SELECT id, event, detail, actor, created_at FROM integrity_logs WHERE session_id = ? ORDER BY id',
  );

  return {
    log(sessionId, event, detail = null, actor = 'system', at = Date.now()) {
      if (!EVENTS.includes(event)) throw new Error(`Unknown integrity event: ${event}`);
      insert.run(sessionId, event, detail == null ? null : JSON.stringify(detail), actor, at);
    },
    list(sessionId) {
      return list.all(sessionId).map((r) => ({
        id: r.id,
        event: r.event,
        detail: r.detail ? JSON.parse(r.detail) : null,
        actor: r.actor,
        at: r.created_at,
      }));
    },
  };
}
