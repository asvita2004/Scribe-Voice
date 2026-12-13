// Structured answer sheet data, rendered by /sheet.html and printed to PDF by the browser
// (browser printing renders every Indian script correctly with the Noto fonts).
import { resolveProfile } from '../../public/js/profiles.js';

export function buildAnswerSheet(services, s) {
  const d = services.exams.details(s);
  const answers = services.answers.forSession(s.id);
  const school = services.db.prepare('SELECT name FROM schools WHERE id = ?').get(s.school_id);
  const log = services.integrity.list(s.id);
  return {
    school: school?.name || '',
    student: d.session.studentIdentifier,
    exam: d.exam,
    session: {
      id: s.id,
      mode: s.mode,
      status: s.status,
      language: s.language,
      profiles: resolveProfile(JSON.parse(s.profiles), JSON.parse(s.options)).labels,
      startedAt: s.started_at,
      submittedAt: s.submitted_at,
      endedAt: s.ended_at,
      endReason: s.end_reason,
      baseDurationSec: s.base_duration_sec,
      extraTimeSec: s.extra_time_sec,
      timeUsedSec: d.timing.elapsed,
    },
    questions: d.questions.map((q) => ({ number: q.number, text: q.text, marks: q.marks, type: q.type, options: q.options, figure: q.figure, answerKind: q.answerKind, answer: answers[q.id] || '' })),
    integrity: {
      edits: services.answers.editCount(s.id),
      helpRequests: services.assists.count(s.id),
      pauses: log.filter((e) => e.event === 'exam_paused').length,
    },
    generatedAt: Date.now(),
  };
}
