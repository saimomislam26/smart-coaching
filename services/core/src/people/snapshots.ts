import type { PoolClient } from 'pg';
import { enqueueEvent } from '../lib';
import { DB } from '../db-schema';

/**
 * What other services (Billing) keep as their own copy of a student or an enrollment: always the FULL current state, so a consumer
 * can simply overwrite. `as_of` is the moment the state was read; a consumer ignores a snapshot older than the one it already has
 * (deliveries can arrive out of order after a retry).
 */
const AS_OF = `to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

export async function emitStudentSnapshot(db: PoolClient, t: string, actorId: string, studentId: string) {
  // lock first, read second: two changes to one student cannot both read the old state and stamp it as the newest
  await db.query('SELECT 1 FROM students WHERE id=$1 FOR NO KEY UPDATE', [studentId]);
  const s = (await db.query(
    `SELECT s.id AS student_id, s.student_code, s.name, s.phone, s.status, s.branch_id, s.class_id, (s.deleted_at IS NOT NULL) AS deleted,
            (SELECT g.phone FROM student_guardians sg JOIN guardians g ON g.id=sg.guardian_id AND g.deleted_at IS NULL
              WHERE sg.student_id=s.id ORDER BY sg.is_primary DESC, g.id LIMIT 1) AS primary_guardian_phone,
            ${AS_OF} AS as_of
       FROM students s WHERE s.id=$1`, [studentId])).rows[0];
  if (s) await enqueueEvent(db, { type: 'student.updated', tenantId: t, actorId, payload: { tenant_id: t, ...s } }, DB.schema);
}

export async function enrollmentSnapshot(db: PoolClient, enrollmentId: string) {
  return (await db.query(
    `SELECT e.id AS enrollment_id, e.student_id, e.batch_id, e.kind, e.status,
            to_char(e.start_date,'YYYY-MM-DD') AS start_date, to_char(e.end_date,'YYYY-MM-DD') AS end_date,
            b.class_id, b.branch_id, b.session_id,
            (SELECT bt.teacher_id FROM batch_teachers bt WHERE bt.batch_id=b.id AND bt.role='primary' ORDER BY bt.teacher_id LIMIT 1) AS teacher_id,
            ARRAY(SELECT bs.subject_id::text FROM batch_subjects bs WHERE bs.batch_id=b.id ORDER BY 1) AS subject_ids,
            ${AS_OF} AS as_of
       FROM enrollments e JOIN batches b ON b.id=e.batch_id WHERE e.id=$1`, [enrollmentId])).rows[0];
}
