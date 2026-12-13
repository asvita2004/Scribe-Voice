// What the log entries mean, in words. Shared by the exam room (helper) and the admin / board page.
import { languageLabel } from './ui.js';

// A student's exam events.
export const EVENT_TEXT = {
  session_created: 'Session created',
  exam_started: 'Exam started',
  question_accessed: (d) => `Opened question ${d?.question}`,
  answer_saved: (d) => `Answer saved – question ${d?.question} (${d?.action?.replace(/_/g, ' ')})`,
  answer_edited: (d) => `Answer edited – question ${d?.question} (${d?.action?.replace(/_/g, ' ')})`,
  language_switched: (d) => `Language changed ${languageLabel(d?.from)} → ${languageLabel(d?.to)}`,
  help_requested: 'Student asked for help',
  help_acknowledged: 'Helper acknowledged help request',
  exam_paused: 'Exam paused',
  exam_resumed: 'Exam resumed',
  exam_submitted: (d) => (d?.reason === 'time_up' ? 'Submitted automatically (time up)' : 'Submitted by student'),
  exam_ended: 'Exam ended by helper',
  time_expired: 'Time expired',
  opened_on_device: (d) => (d?.via === 'join_code' ? 'Opened on student device (join code)' : 'Opened on helper device'),
  helper_pin_failed: (d) => `Wrong helper PIN entered (${d?.action})`,
  session_removed: 'Removed from the exam room',
  left_fullscreen: '⚠ Left full screen',
  left_exam_window: '⚠ Switched to another window',
  returned_to_exam: 'Returned to the exam screen',
  blocked_action: (d) => `Blocked: ${d?.kind || 'shortcut'}`,
  face_verified: 'Face matched the registered photo',
  face_mismatch: '⚠ Face did not match the registered photo',
  face_missing: '⚠ No face seen by the camera',
  multiple_faces: (d) => `⚠ ${d?.faces || 'Several'} faces seen by the camera`,
  face_not_registered: 'No registered photo for this student',
  face_override: 'Helper let the student in after a failed face check (PIN)',
};

// Helper log: logins, logouts and every exit from the locked exam room.
export const HELPER_LOG = {
  logged_in: 'Logged in',
  logged_out: 'Logged out',
  login_failed: '⚠ Wrong password',
  room_locked: '🔒 Exam room locked (students writing)',
  room_unlocked: 'Exam room unlocked (everyone submitted)',
  left_fullscreen: '⚠ Left full screen',
  left_exam_window: '⚠ Left the exam room window',
  returned_to_exam: 'Returned to the exam room',
  blocked_action: (d) => `Blocked: ${d?.kind || 'shortcut'}`,
  opened_exam_here: (d) => `Opened ${d?.kind || 'a student'}'s exam on this laptop`,
  student_registered: (d) => `Registered ${d?.identifier || 'a student'}`,
  student_face_deleted: (d) => `Deleted the face of ${d?.identifier || 'a student'}`,
  paper_key_released: 'Unlocked a board paper (key released at the exam time)',
  paper_key_refused: '⚠ Tried to unlock a board paper too early',
};

/** One log entry in words. */
export function describeEvent(map, e) {
  const t = map[e.event];
  return typeof t === 'function' ? t(e.detail) : t || e.event;
}
