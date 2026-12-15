import type { PoolClient } from 'pg';
import { toPaisa } from '../lib';

export interface Discount { id: string; name: string; value_type: 'flat' | 'percent'; value: string; stackable: boolean }
export interface DiscountLine { id: string; name: string; paisa: number }
/** Discounts lower tuition; admission, registration, exam and material charges stay full. */
export const DISCOUNTABLE = ['monthly', 'subject_monthly', 'batch_monthly', 'one_time', 'installment'];

/**
 * Which discounts one invoice gets. Discounts marked "can be combined" add up; one that cannot be combined stands alone. The family
 * gets whichever of the two is worth more, and never more than the fee itself.
 */
export function applyDiscounts(subtotal: number, list: Discount[]): DiscountLine[] {
  const worth = list.map((d) => ({ d, paisa: Math.min(subtotal, d.value_type === 'percent' ? Math.round((subtotal * toPaisa(d.value)) / 10000) : toPaisa(d.value)) }))
    .sort((a, b) => b.paisa - a.paisa || a.d.id.localeCompare(b.d.id));
  let left = subtotal;
  const combined = worth.filter((w) => w.d.stackable).map((w) => { const paisa = Math.min(w.paisa, left); left -= paisa; return { id: w.d.id, name: w.d.name, paisa }; });
  const alone = worth.find((w) => !w.d.stackable);
  const chosen = alone && alone.paisa > subtotal - left ? [{ id: alone.d.id, name: alone.d.name, paisa: alone.paisa }] : combined;
  return chosen.filter((l) => l.paisa > 0);
}

/**
 * Discounts a student is entitled to between two dates: those given to them, plus sibling discounts. Siblings share a main guardian
 * phone; every billed child except the first (lowest student ID) gets the sibling discount.
 */
export async function discountsFor(db: PoolClient, studentId: string, from: string, to: string): Promise<Discount[]> {
  return (await db.query(
    `SELECT r.id, r.name, r.value_type, r.value, r.stackable FROM discount_rules r
      WHERE r.is_active AND r.deleted_at IS NULL AND (r.valid_from IS NULL OR r.valid_from <= $3) AND (r.valid_to IS NULL OR r.valid_to >= $2)
        AND (EXISTS (SELECT 1 FROM student_discounts d WHERE d.discount_rule_id = r.id AND d.student_id = $1)
          OR (r.kind = 'sibling' AND EXISTS (
                SELECT 1 FROM student_refs me JOIN student_refs o ON o.sibling_group_key = me.sibling_group_key AND o.student_id <> me.student_id AND NOT o.deleted
                 WHERE me.student_id = $1 AND (coalesce(o.student_code,''), o.student_id) < (coalesce(me.student_code,''), me.student_id)
                   AND EXISTS (SELECT 1 FROM fee_assignments a WHERE a.student_id = o.student_id AND a.status = 'active'))))`,
    [studentId, from, to])).rows;
}
