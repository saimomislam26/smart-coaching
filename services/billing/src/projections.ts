import type { PoolClient } from 'pg';
import type { EventEnvelope, HandlerRegistration } from './lib';
import { syncEnrollmentFees } from './collect/assign';
import { joinInvoicer } from './collect/invoices.service';

/**
 * Billing's own copy of students and enrollments, built from Core's events (task 6.1). Each event carries the full state plus `as_of`,
 * so applying it is an overwrite that only happens when it is newer than what is already stored. The receiver has already set the
 * tenant for the transaction (row-level security) and skips an event id it has seen.
 */
async function applyStudent(evt: EventEnvelope, db: PoolClient) {
  const s = evt.payload as any;
  if (!evt.tenant_id || !s?.student_id || !s.as_of) return;
  await db.query(
    `INSERT INTO student_refs AS r (tenant_id, student_id, student_code, full_name, phone, primary_guardian_phone, sibling_group_key, branch_id, class_id, status, deleted, source_at)
     VALUES ($1,$2,$3,$4,$5,$6,$6,$7,$8,$9,$10,$11)
     ON CONFLICT (tenant_id, student_id) DO UPDATE SET student_code=EXCLUDED.student_code, full_name=EXCLUDED.full_name, phone=EXCLUDED.phone,
       primary_guardian_phone=EXCLUDED.primary_guardian_phone, sibling_group_key=EXCLUDED.sibling_group_key, branch_id=EXCLUDED.branch_id,
       class_id=EXCLUDED.class_id, status=EXCLUDED.status, deleted=EXCLUDED.deleted, source_at=EXCLUDED.source_at, updated_at=now()
     WHERE r.source_at <= EXCLUDED.source_at`,
    [evt.tenant_id, s.student_id, s.student_code ?? null, s.name, s.phone ?? null, s.primary_guardian_phone ?? null, s.branch_id ?? null, s.class_id ?? null, s.status ?? null, s.deleted === true, s.as_of]);
}

async function upsertEnrollment(db: PoolClient, tenantId: string, e: any) {
  if (!e?.enrollment_id || !e.as_of) return;
  await db.query(
    `INSERT INTO enrollment_refs AS r (tenant_id, enrollment_id, student_id, batch_id, subject_ids, class_id, session_id, teacher_id, branch_id, enrollment_kind, status, start_date, end_date, source_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     ON CONFLICT (tenant_id, enrollment_id) DO UPDATE SET student_id=EXCLUDED.student_id, batch_id=EXCLUDED.batch_id, subject_ids=EXCLUDED.subject_ids,
       class_id=EXCLUDED.class_id, session_id=EXCLUDED.session_id, teacher_id=EXCLUDED.teacher_id, branch_id=EXCLUDED.branch_id,
       enrollment_kind=EXCLUDED.enrollment_kind, status=EXCLUDED.status, start_date=EXCLUDED.start_date, end_date=EXCLUDED.end_date,
       source_at=EXCLUDED.source_at, updated_at=now()
     WHERE r.source_at <= EXCLUDED.source_at`,
    [tenantId, e.enrollment_id, e.student_id, e.batch_id ?? null, e.subject_ids ?? [], e.class_id ?? null, e.session_id ?? null, e.teacher_id ?? null, e.branch_id ?? null, e.kind ?? null, e.status ?? null, e.start_date ?? null, e.end_date ?? null, e.as_of]);
}

async function applyEnrollment(evt: EventEnvelope, db: PoolClient) {
  const p = evt.payload as any;
  if (!evt.tenant_id) return;
  await upsertEnrollment(db, evt.tenant_id, p?.snapshot);
  await upsertEnrollment(db, evt.tenant_id, p?.new_snapshot);            // a transfer closes one enrollment and opens another
  for (const id of [p?.snapshot?.enrollment_id, p?.new_snapshot?.enrollment_id]) if (id) { await syncEnrollmentFees(db, evt.tenant_id, id); await joinInvoicer.run?.(db, evt.tenant_id, id); }
}

export const projectionHandlers: HandlerRegistration[] = [
  { pattern: 'student.updated', handler: applyStudent },
  { pattern: 'enrollment.*', handler: applyEnrollment },
];
