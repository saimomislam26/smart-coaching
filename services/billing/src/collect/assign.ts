import type { PoolClient } from 'pg';
import { PriceRule, TARGETS, resolvePrice } from '../fees/pricing';
import { Row, today } from './common';

export const ENROLLMENT_COLS = `e.enrollment_id, e.student_id, e.class_id, e.batch_id, e.teacher_id, e.session_id, e.branch_id, e.subject_ids::text[] AS subject_ids, to_char(e.start_date,'YYYY-MM-DD') AS start_date`;
export const rulesOf = async (db: PoolClient, planId: string): Promise<PriceRule[]> => (await db.query(`SELECT id, ${TARGETS.join(', ')}, amount, priority FROM fee_plan_rules WHERE fee_plan_id=$1`, [planId])).rows;

/** Fixes the price of one enrollment for one plan. Returns false when it already has that fee (ended ones count only when `again` is false). */
export async function assignOne(db: PoolClient, t: string, plan: Row, rules: PriceRule[], e: Row, again: boolean): Promise<boolean> {
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`assign:${e.enrollment_id}:${plan.id}`]);
  if ((await db.query(`SELECT 1 FROM fee_assignments WHERE enrollment_id=$1 AND fee_plan_id=$2 ${again ? "AND status <> 'ended'" : ''}`, [e.enrollment_id, plan.id])).rowCount) return false;
  const price = resolvePrice(plan as any, rules, e as any);
  await db.query('INSERT INTO fee_assignments(tenant_id, student_id, enrollment_id, fee_plan_id, base_amount, start_date) VALUES ($1,$2,$3,$4,$5,$6)',
    [t, e.student_id, e.enrollment_id, plan.id, price.amount, e.start_date ?? today()]);
  return true;
}

const OVER = ['withdrawn', 'transferred', 'cancelled', 'completed', 'rejected'];

/**
 * Runs after an enrollment changed: someone who joined a batch gets the batch's fees; someone who left stops being billed.
 * A fee a staff member stopped by hand is not put back.
 */
export async function syncEnrollmentFees(db: PoolClient, t: string, enrollmentId: string) {
  const e = (await db.query(`SELECT ${ENROLLMENT_COLS}, e.status FROM enrollment_refs e WHERE e.enrollment_id=$1`, [enrollmentId])).rows[0];
  if (!e) return;
  if (OVER.includes(e.status)) {
    await db.query("UPDATE fee_assignments SET status='ended', end_date=$2, updated_at=now() WHERE enrollment_id=$1 AND status <> 'ended'", [enrollmentId, today()]);
    return;
  }
  if (e.status !== 'approved' || !e.batch_id) return;
  const plans = (await db.query('SELECT f.id, f.model, f.amount FROM batch_fees b JOIN fee_plans f ON f.id=b.fee_plan_id AND f.is_active AND f.deleted_at IS NULL WHERE b.batch_id=$1', [e.batch_id])).rows;
  for (const plan of plans) await assignOne(db, t, plan, await rulesOf(db, plan.id), e, false);
}
