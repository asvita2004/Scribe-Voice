// Student face registration (in advance) and the face check during the exam. Also the staff activity log.
//
// Privacy: we never receive or keep a photo. The browser turns the photo or camera picture into a "face
// fingerprint" (128 numbers) on the device, and only that is sent here, stored, and compared. A student's
// fingerprint is registered only with a parent's or guardian's consent, and can be deleted at any time.
import { badRequest, HttpError } from '../util.js';

export const MATCH_THRESHOLD = 0.5; // distance below this = the same person (face-api's usual limit)

export function parseDescriptor(d) {
  if (!Array.isArray(d) || d.length !== 128 || !d.every((v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 2)) {
    throw badRequest('No usable face was found. Try again with the face clearly in view.');
  }
  return d;
}

export const distance = (a, b) => Math.sqrt(a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0));

export function createFaceService(db) {
  const q = {
    get: db.prepare('SELECT * FROM face_profiles WHERE person_type = ? AND person_id = ?'),
    upsert: db.prepare(
      `INSERT INTO face_profiles (person_type, person_id, descriptor, consent, registered_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (person_type, person_id) DO UPDATE SET descriptor = excluded.descriptor, consent = excluded.consent,
         registered_by = excluded.registered_by, created_at = excluded.created_at`,
    ),
    remove: db.prepare('DELETE FROM face_profiles WHERE person_type = ? AND person_id = ?'),
    findStudent: db.prepare(`SELECT * FROM students WHERE school_id = ? AND identifier = ? COLLATE NOCASE ORDER BY (NOT EXISTS (SELECT 1 FROM face_profiles f WHERE f.person_type = 'student' AND f.person_id = students.id)), id LIMIT 1`),
    addStudent: db.prepare('INSERT INTO students (school_id, identifier, created_at) VALUES (?, ?, ?)'),
    assign: db.prepare('UPDATE students SET helper_id = ? WHERE id = ?'),
    student: db.prepare('SELECT * FROM students WHERE id = ? AND school_id = ?'),
    staff: db.prepare('SELECT id, display_name, role FROM helpers WHERE school_id = ? ORDER BY display_name'),
    staffMember: db.prepare('SELECT id, role FROM helpers WHERE id = ? AND school_id = ?'),
    registered: db.prepare(
      `SELECT st.id, st.identifier, st.created_at, h.display_name AS helper_name, f.created_at AS face_at, f.consent
       FROM students st
       LEFT JOIN helpers h ON h.id = st.helper_id
       LEFT JOIN face_profiles f ON f.person_type = 'student' AND f.person_id = st.id
       WHERE st.school_id = ? AND (f.id IS NOT NULL OR st.helper_id IS NOT NULL)
       ORDER BY st.identifier`,
    ),
    log: db.prepare('INSERT INTO staff_activity (school_id, helper_id, event, detail, created_at) VALUES (?, ?, ?, ?, ?)'),
    activity: db.prepare(
      `SELECT a.event, a.detail, a.created_at, h.display_name FROM staff_activity a LEFT JOIN helpers h ON h.id = a.helper_id
       WHERE a.school_id = ? ORDER BY a.id DESC LIMIT ?`,
    ),
  };

  const stored = (type, id) => {
    const row = q.get.get(type, id);
    return row ? JSON.parse(row.descriptor) : null;
  };

  function logStaff(schoolId, helperId, event, detail = null) {
    q.log.run(schoolId, helperId ?? null, event, detail == null ? null : JSON.stringify(detail), Date.now());
  }

  return {
    logStaff,
    activity: (schoolId, limit = 100) =>
      q.activity.all(schoolId, Math.min(500, limit)).map((r) => ({ event: r.event, detail: r.detail ? JSON.parse(r.detail) : null, at: r.created_at, by: r.display_name })),

    // ---------- students ----------
    staffList: (schoolId) => q.staff.all(schoolId).map((s) => ({ id: s.id, name: s.display_name, role: s.role })),
    registeredStudents: (schoolId) =>
      q.registered.all(schoolId).map((r) => ({
        id: r.id,
        identifier: r.identifier,
        helper: r.helper_name,
        faceRegistered: Boolean(r.face_at),
        registeredAt: r.face_at,
      })),
    /** Register a student in advance: photo fingerprint (with consent) + their helper. */
    registerStudent(user, { identifier, descriptor, consent, helperId }) {
      if (consent !== true) throw badRequest('A parent’s or guardian’s consent is needed to register a student’s face.');
      const d = parseDescriptor(descriptor);
      const check = (id, role) => {
        if (id == null || id === '') return null;
        const s = q.staffMember.get(Number(id), user.schoolId);
        if (!s || (s.role !== role && s.role !== 'admin')) throw badRequest(`Choose a ${role} from your school.`);
        return s.id;
      };
      const hId = check(helperId, 'helper');
      return db.transaction(() => {
        let st = q.findStudent.get(user.schoolId, identifier);
        if (!st) {
          const id = q.addStudent.run(user.schoolId, identifier, Date.now()).lastInsertRowid;
          st = { id };
        }
        q.assign.run(hId, st.id);
        q.upsert.run('student', st.id, JSON.stringify(d), 1, user.id, Date.now());
        logStaff(user.schoolId, user.id, 'student_registered', { identifier });
        return st.id;
      })();
    },
    removeStudentFace(user, studentId) {
      const st = q.student.get(studentId, user.schoolId);
      if (!st) throw new HttpError(404, 'Student not found.');
      q.remove.run('student', st.id);
      logStaff(user.schoolId, user.id, 'student_face_deleted', { identifier: st.identifier });
    },
    studentRegistered: (studentId) => Boolean(q.get.get('student', studentId)),
    /** Compare the live camera with the registered face: match | mismatch | no_face | multiple | not_registered. */
    checkStudent(studentId, { count, descriptor }) {
      const ref = stored('student', studentId);
      if (!ref) return 'not_registered';
      const n = Number(count) || 0;
      if (n === 0) return 'no_face';
      if (n > 1) return 'multiple';
      return distance(parseDescriptor(descriptor), ref) < MATCH_THRESHOLD ? 'match' : 'mismatch';
    },
  };
}
