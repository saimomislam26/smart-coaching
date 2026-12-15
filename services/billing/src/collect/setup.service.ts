import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { AppError, JwtClaims, fromPaisa, notFound, toPaisa } from '../lib';
import { DISCOUNTABLE, applyDiscounts, discountsFor } from './discounts';
import { PG_POOL } from '../fees/fee-plans.service';
import { NONE, Row, UUID, assertStaff, audit, bad, branchWhere, inTenant, ownStudents, today } from './common';

const COLS = `r.id, r.name, r.kind, r.value_type, r.value, r.stackable, to_char(r.valid_from,'YYYY-MM-DD') AS valid_from, to_char(r.valid_to,'YYYY-MM-DD') AS valid_to, r.promo_code, r.max_uses, (SELECT count(*)::int FROM student_discounts u WHERE u.discount_rule_id=r.id) AS uses`;
const id = (v: string) => (UUID.test(v) ? v : NONE);

/** Discounts, automatic invoicing and the fees that follow a batch. */
@Injectable()
export class SetupService {
  constructor(@Inject(PG_POOL) private pool: Pool) {}

  // ================= discounts =================
  discounts(c: JwtClaims) {
    return inTenant(this.pool, c, async (db) => {
      assertStaff(c);
      const args: unknown[] = [];
      const scope = branchWhere(c, 'd.student_id', args);
      const rows = (await db.query(
        `SELECT ${COLS}, coalesce((SELECT json_agg(json_build_object('student_id', d.student_id, 'name', s.full_name, 'student_code', s.student_code) ORDER BY s.full_name)
                  FROM student_discounts d LEFT JOIN student_refs s ON s.student_id=d.student_id WHERE d.discount_rule_id=r.id AND ${scope}), '[]') AS students
           FROM discount_rules r WHERE r.deleted_at IS NULL AND r.is_active ORDER BY lower(r.name)`, args)).rows;
      return { data: rows };
    });
  }

  createDiscount(c: JwtClaims, d: Row) {
    return inTenant(this.pool, c, async (db, t) => {
      assertStaff(c);
      if (!(toPaisa(d.value) > 0)) throw bad('value', 'Enter a value above zero');
      if (d.value_type === 'percent' && toPaisa(d.value) > 10000) throw bad('value', 'A percentage cannot be more than 100');
      if (d.valid_from && d.valid_to && d.valid_to < d.valid_from) throw bad('valid_to', 'The end is before the start');
      const name = String(d.name).trim();
      const code = d.kind === 'promo' ? String(d.promo_code ?? '').trim().toUpperCase() : null;
      if (d.kind === 'promo' && !code) throw bad('promo_code', 'Enter the promo code');
      if (code && (await db.query('SELECT 1 FROM discount_rules WHERE upper(promo_code)=$1 AND deleted_at IS NULL', [code])).rowCount) throw new AppError('PROMO_CODE_EXISTS', 409, 'This promo code is already used');
      if ((await db.query('SELECT 1 FROM discount_rules WHERE lower(name)=lower($1) AND deleted_at IS NULL', [name])).rowCount) throw new AppError('DISCOUNT_EXISTS', 409, 'A discount with this name already exists');
      const row = (await db.query(
        `INSERT INTO discount_rules AS r (tenant_id, name, kind, value_type, value, stackable, valid_from, valid_to, promo_code, max_uses) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING ${COLS}`,
        [t, name, d.kind, d.value_type, d.value, d.stackable ?? false, d.valid_from ?? null, d.valid_to ?? null, code, code ? d.max_uses ?? null : null])).rows[0];
      await audit(db, t, c.sub, 'fees.discount.created', { name, kind: d.kind, value_type: d.value_type, value: row.value });
      return { ...row, students: [] };
    });
  }

  /** Switches a discount off for new invoices; invoices already made keep it. */
  async removeDiscount(c: JwtClaims, ruleId: string) {
    await inTenant(this.pool, c, async (db, t) => {
      assertStaff(c);
      const r = (await db.query('UPDATE discount_rules SET deleted_at=now(), is_active=false, updated_at=now() WHERE id=$1 AND deleted_at IS NULL RETURNING name', [id(ruleId)])).rows[0];
      if (!r) throw notFound('Discount');
      await audit(db, t, c.sub, 'fees.discount.removed', { name: r.name });
    });
  }

  giveDiscount(c: JwtClaims, ruleId: string, studentId: string, note?: string) {
    return inTenant(this.pool, c, async (db, t) => {
      assertStaff(c);
      const r = (await db.query('SELECT name, kind FROM discount_rules WHERE id=$1 AND deleted_at IS NULL', [id(ruleId)])).rows[0];
      if (!r) throw notFound('Discount');
      if (r.kind === 'sibling') throw bad('student_id', 'A sibling discount is applied by itself');
      const args: unknown[] = [studentId];
      const s = (await db.query(`SELECT s.full_name FROM student_refs s WHERE s.student_id=$1 AND NOT s.deleted AND ${branchWhere(c, 's.student_id', args)}`, args)).rows[0];
      if (!s) throw bad('student_id', 'Student not found');
      const added = await db.query('INSERT INTO student_discounts(tenant_id, student_id, discount_rule_id, approved_by, note) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (tenant_id, student_id, discount_rule_id) DO NOTHING', [t, studentId, ruleId, c.sub, note ?? null]);
      if (added.rowCount) await audit(db, t, c.sub, 'fees.discount.given', { name: r.name, student_id: studentId, student_name: s.full_name });
      return { discount_id: ruleId, student_id: studentId };
    });
  }

  /**
   * What a student pays for the current month if invoiced now: each active fee, the discounts that would apply (the same rules the invoice
   * run uses) and the total. Nothing is saved. Staff see any student of their branches; a family only its own children.
   */
  preview(c: JwtClaims, studentId: string) {
    return inTenant(this.pool, c, async (db) => {
      const own = c.user_type === 'student' || c.user_type === 'guardian';
      const args: unknown[] = [id(studentId)];
      let scope: string;
      if (own) { if (!ownStudents(c).includes(studentId)) throw notFound('Student'); scope = 'true'; } else { assertStaff(c); scope = branchWhere(c, 's.student_id', args); }
      const who = (await db.query(`SELECT s.student_id, s.full_name, s.student_code FROM student_refs s WHERE s.student_id=$1 AND NOT s.deleted AND ${scope}`, args)).rows[0];
      if (!who) throw notFound('Student');
      const month = today().slice(0, 7);
      const start = `${month}-01`; const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);
      const fees = (await db.query(
        `SELECT a.id, a.base_amount, f.name, f.model, f.billing_cycle,
                EXISTS (SELECT 1 FROM invoices i WHERE i.fee_assignment_id=a.id AND i.status <> 'void' AND (f.billing_cycle <> 'monthly' OR i.period_start=$2::date)) AS billed
           FROM fee_assignments a JOIN fee_plans f ON f.id=a.fee_plan_id
           JOIN enrollment_refs e ON e.enrollment_id=a.enrollment_id AND e.status='approved'
          WHERE a.student_id=$1 AND a.status='active' AND a.start_date <= $3 AND (e.end_date IS NULL OR e.end_date >= $2) AND f.billing_cycle IN ('monthly','one_time')
          ORDER BY a.created_at, a.id`, [studentId, start, end])).rows;
      const rules = await discountsFor(db, studentId, start, end);
      let sub = 0; let off = 0;
      const items = fees.map((a) => {
        const base = toPaisa(a.base_amount);
        const lines = DISCOUNTABLE.includes(a.model) ? applyDiscounts(base, rules) : [];
        const cut = lines.reduce((n, d) => n + d.paisa, 0);
        if (!a.billed) { sub += base; off += cut; }
        return { fee: a.name, cycle: a.billing_cycle, already_billed: a.billed, amount: fromPaisa(base), discounts: lines.map((d) => ({ name: d.name, amount: fromPaisa(d.paisa) })), total: fromPaisa(base - cut) };
      });
      return { student_id: who.student_id, student_name: who.full_name, student_code: who.student_code, month, items, subtotal: fromPaisa(sub), discount_total: fromPaisa(off), total: fromPaisa(sub - off) };
    });
  }

  /**
   * A promo code entered for a student, by staff or by the student's own family. It works from the next invoice on. Checked here: the
   * code exists and is on, today is inside its dates, this student has not used it, and it has not run out (counted under a lock).
   */
  redeemPromo(c: JwtClaims, studentId: string, rawCode: string) {
    return inTenant(this.pool, c, async (db, t) => {
      const own = c.user_type === 'student' || c.user_type === 'guardian';
      if (!own) assertStaff(c);
      const code = String(rawCode ?? '').trim().toUpperCase();
      const args: unknown[] = [studentId];
      let scope: string;
      if (own) { args.push(ownStudents(c)); scope = `s.student_id = ANY($${args.length})`; } else scope = branchWhere(c, 's.student_id', args);
      const s = (await db.query(`SELECT s.full_name FROM student_refs s WHERE s.student_id=$1 AND NOT s.deleted AND ${scope}`, args)).rows[0];
      if (!s) throw new AppError('PROMO_INVALID', 422, 'This code cannot be used');                        // the same answer for a wrong code and a wrong student
      const r = (await db.query(`SELECT r.id, r.name, r.value_type, r.value, to_char(r.valid_from,'YYYY-MM-DD') AS valid_from, to_char(r.valid_to,'YYYY-MM-DD') AS valid_to, r.max_uses
                                   FROM discount_rules r WHERE upper(r.promo_code)=$1 AND r.deleted_at IS NULL AND r.is_active FOR UPDATE`, [code])).rows[0];
      if (!r) throw new AppError('PROMO_INVALID', 422, 'This code cannot be used');
      const day = today();
      if (r.valid_from && day < r.valid_from) throw new AppError('PROMO_NOT_STARTED', 422, `This code starts on ${r.valid_from}`);
      if (r.valid_to && day > r.valid_to) throw new AppError('PROMO_EXPIRED', 422, 'This code has expired');
      if ((await db.query('SELECT 1 FROM student_discounts WHERE discount_rule_id=$1 AND student_id=$2', [r.id, studentId])).rowCount) throw new AppError('PROMO_ALREADY_USED', 409, 'This code is already used for this student');
      if (r.max_uses && (await db.query('SELECT count(*)::int n FROM student_discounts WHERE discount_rule_id=$1', [r.id])).rows[0].n >= r.max_uses) throw new AppError('PROMO_USED_UP', 409, 'This code has been used the most times it allows');
      await db.query('INSERT INTO student_discounts(tenant_id, student_id, discount_rule_id, approved_by, note) VALUES ($1,$2,$3,$4,$5)', [t, studentId, r.id, own ? null : c.sub, 'Promo code']);
      await audit(db, t, own ? null : c.sub, 'fees.promo.redeemed', { name: r.name, student_id: studentId, student_name: s.full_name, by: own ? 'family' : 'staff' });
      return { name: r.name, value_type: r.value_type, value: r.value, valid_to: r.valid_to, student_name: s.full_name };
    });
  }

  async takeDiscount(c: JwtClaims, ruleId: string, studentId: string) {
    await inTenant(this.pool, c, async (db, t) => {
      assertStaff(c);
      const args: unknown[] = [id(ruleId), id(studentId)];
      const r = await db.query(`DELETE FROM student_discounts d WHERE d.discount_rule_id=$1 AND d.student_id=$2 AND ${branchWhere(c, 'd.student_id', args)}`, args);
      if (!r.rowCount) throw notFound('Discount of this student');
      await audit(db, t, c.sub, 'fees.discount.taken', { discount_id: ruleId, student_id: studentId });
    });
  }

  // ================= fees that follow a batch =================
  batchFees(c: JwtClaims) {
    return inTenant(this.pool, c, async (db) => {
      assertStaff(c);
      return { data: (await db.query('SELECT b.batch_id, b.fee_plan_id, f.name AS fee_plan_name FROM batch_fees b JOIN fee_plans f ON f.id=b.fee_plan_id AND f.deleted_at IS NULL ORDER BY lower(f.name), b.batch_id')).rows };
    });
  }
  /** New students of the batch stop getting the fee; those who already have it keep it. */
  async removeBatchFee(c: JwtClaims, batchId: string, planId: string) {
    await inTenant(this.pool, c, async (db) => {
      assertStaff(c);
      const args: unknown[] = [id(batchId), id(planId)];
      let scope = 'true';
      if ((c.branch_ids ?? []).length) { args.push(c.branch_ids); scope = `EXISTS (SELECT 1 FROM enrollment_refs e WHERE e.batch_id=b.batch_id AND e.branch_id = ANY($${args.length}))`; }
      if (!(await db.query(`DELETE FROM batch_fees b WHERE b.batch_id=$1 AND b.fee_plan_id=$2 AND ${scope}`, args)).rowCount) throw notFound('Batch fee');
    });
  }

  // ================= automatic invoices =================
  settings(c: JwtClaims) {
    return inTenant(this.pool, c, async (db) => {
      assertStaff(c);
      return (await db.query('SELECT auto_invoice, invoice_day, invoice_on_join FROM billing_settings')).rows[0] ?? { auto_invoice: false, invoice_day: 1, invoice_on_join: true };
    });
  }
  saveSettings(c: JwtClaims, d: { auto_invoice: boolean; invoice_day: number; invoice_on_join?: boolean }) {
    return inTenant(this.pool, c, async (db, t) => {
      assertStaff(c);
      await db.query('INSERT INTO billing_settings(tenant_id, auto_invoice, invoice_day, invoice_on_join) VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id) DO UPDATE SET auto_invoice=EXCLUDED.auto_invoice, invoice_day=EXCLUDED.invoice_day, invoice_on_join=EXCLUDED.invoice_on_join, updated_at=now()', [t, d.auto_invoice, d.invoice_day, d.invoice_on_join ?? true]);
      await audit(db, t, c.sub, 'fees.settings.updated', { auto_invoice: d.auto_invoice, invoice_day: d.invoice_day, invoice_on_join: d.invoice_on_join ?? true });
      return { auto_invoice: d.auto_invoice, invoice_day: d.invoice_day, invoice_on_join: d.invoice_on_join ?? true };
    });
  }
}
