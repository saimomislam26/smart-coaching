import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { AppError, JwtClaims, fromPaisa, notFound, paged, parsePage, toPaisa } from '../lib';
import { PG_POOL } from '../fees/fee-plans.service';
import { splitInstallments } from '../fees/pricing';
import { ENROLLMENT_COLS, assignOne, rulesOf } from './assign';
import { NONE, Row, UUID, addDays, assertStaff, ownStudents, audit, bad, branchWhere, inTenant, nextNumber, post, registerBilling, reverseEntries, tell, today } from './common';
import { DISCOUNTABLE, DiscountLine, applyDiscounts, discountsFor } from './discounts';

export const INVOICE_COLS = `i.id, i.invoice_no, i.student_id, to_char(i.period_start,'YYYY-MM-DD') AS period_start, to_char(i.period_end,'YYYY-MM-DD') AS period_end,
  to_char(i.issue_date,'YYYY-MM-DD') AS issue_date, to_char(i.due_date,'YYYY-MM-DD') AS due_date, i.subtotal, i.discount_total, i.late_fee_total, i.waiver_total, i.total, i.paid_total, i.balance, i.status, i.notes,
  (SELECT string_agg(it.description, ', ') FROM invoice_items it WHERE it.invoice_id=i.id AND it.item_type NOT IN ('discount','late_fee','waiver')) AS description,
  coalesce((SELECT sum(p.amount) FROM payments p WHERE p.invoice_id=i.id AND p.status='pending_verification'), 0)::numeric(12,2)::text AS pending_total`;
/** `overdue` is worked out when read, so it is never a day behind. */
export const withOverdue = (r: Row): Row => ({ ...r, overdue: (r.status === 'issued' || r.status === 'partially_paid') && r.due_date < today() });

/** Lets the event handler (a plain function) ask for the one-time invoices of a student who just joined. */
export const joinInvoicer: { run: null | ((db: PoolClient, t: string, enrollmentId: string) => Promise<void>) } = { run: null };

@Injectable()
export class InvoicesService {
  constructor(@Inject(PG_POOL) private pool: Pool) { joinInvoicer.run = (db, t, e) => this.invoiceOnJoin(db, t, e); }

  // ================= who pays which fee =================

  /** Puts a fee plan on one batch's approved students, or on chosen enrollments. The price is fixed at this moment. */
  assign(c: JwtClaims, d: Row) {
    return inTenant(this.pool, c, async (db, t) => {
      assertStaff(c);
      const plan = (await db.query('SELECT id, model, amount, is_active FROM fee_plans WHERE id=$1 AND deleted_at IS NULL', [d.fee_plan_id])).rows[0];
      if (!plan) throw bad('fee_plan_id', 'Fee plan not found');
      if (!plan.is_active) throw bad('fee_plan_id', 'This fee plan is switched off');
      if (!d.batch_id && !d.enrollment_ids?.length) throw bad('batch_id', 'Choose a batch or the enrollments');
      const args: unknown[] = [d.batch_id ?? null, d.enrollment_ids ?? null];
      const enrollments = (await db.query(
        `SELECT ${ENROLLMENT_COLS}
           FROM enrollment_refs e JOIN student_refs s ON s.student_id = e.student_id AND NOT s.deleted
          WHERE e.status='approved' AND (e.batch_id = $1 OR e.enrollment_id = ANY($2)) AND ${branchWhere(c, 'e.student_id', args)}`, args)).rows;
      const rules = await rulesOf(db, plan.id);
      let created = 0; let already = 0;
      for (const e of enrollments) { if (await assignOne(db, t, plan, rules, e, true)) created++; else already++; }
      // a fee put on a whole batch also applies to students who join it later
      if (d.batch_id && (!(c.branch_ids ?? []).length || enrollments.length)) await db.query('INSERT INTO batch_fees(tenant_id, batch_id, fee_plan_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [t, d.batch_id, plan.id]);
      await registerBilling(db, t);
      return { created, already_assigned: already };
    });
  }

  assignments(c: JwtClaims, q: Row = {}) {
    return inTenant(this.pool, c, async (db) => {
      assertStaff(c);
      const p = parsePage(q, 100); const args: unknown[] = [];
      const where = ["a.status <> 'ended'", branchWhere(c, 'a.student_id', args)].join(' AND ');
      const total = (await db.query(`SELECT count(*)::int n FROM (SELECT 1 FROM fee_assignments a WHERE ${where} LIMIT 10001) c`, args)).rows[0].n;
      const rows = (await db.query(
        `SELECT a.id, a.student_id, a.enrollment_id, a.fee_plan_id, a.base_amount, a.status, to_char(a.start_date,'YYYY-MM-DD') AS start_date,
                s.full_name AS student_name, s.student_code, f.name AS fee_plan_name, f.model, e.status AS enrollment_status
           FROM fee_assignments a JOIN fee_plans f ON f.id=a.fee_plan_id
           LEFT JOIN student_refs s ON s.student_id=a.student_id LEFT JOIN enrollment_refs e ON e.enrollment_id=a.enrollment_id
          WHERE ${where} ORDER BY s.full_name, f.name, a.id LIMIT ${p.limit} OFFSET ${p.offset}`, args)).rows;
      return paged(rows, total, p);
    });
  }

  async endAssignment(c: JwtClaims, id: string) {
    await inTenant(this.pool, c, async (db) => {
      assertStaff(c);
      const args: unknown[] = [UUID.test(id) ? id : '00000000-0000-0000-0000-000000000000'];
      const r = await db.query(`UPDATE fee_assignments SET status='ended', end_date=$${args.push(today())}, updated_at=now() WHERE id=$1 AND status <> 'ended' AND ${branchWhere(c, 'fee_assignments.student_id', args)}`, args);
      if (!r.rowCount) throw notFound('Fee assignment');
    });
  }

  // ================= invoices =================

  /**
   * Creates the invoices of one month. Running it again creates nothing new: a monthly fee has one invoice per month, a one-time fee
   * one invoice ever. Per-class and custom fees need counting or typing and are left out (reported as `skipped`).
   */
  generate(c: JwtClaims, period: string) {
    return inTenant(this.pool, c, async (db, t) => {
      assertStaff(c);
      return this.generateMonth(db, t, c.sub, period, (args) => branchWhere(c, 'a.student_id', args));
    });
  }

  /** A student just joined a batch: the one-time fees that came with it (admission, registration...) are invoiced now, if the center wants that. */
  async invoiceOnJoin(db: PoolClient, t: string, enrollmentId: string) {
    const on = (await db.query('SELECT invoice_on_join FROM billing_settings WHERE tenant_id=$1', [t])).rows[0]?.invoice_on_join ?? true;
    if (!on) return;
    const fresh = (await db.query("SELECT a.id FROM fee_assignments a WHERE a.enrollment_id=$1 AND a.status='active' AND a.created_at = now()", [enrollmentId])).rows.map((r) => r.id);
    if (!fresh.length) return;
    await this.generateMonth(db, t, null, today().slice(0, 7), (args) => { args.push(fresh); return `a.id = ANY($${args.length})`; }, true);
  }

  /** The work behind `generate`, also used by the automatic monthly run (`by` is then null). */
  async generateMonth(db: PoolClient, t: string, by: string | null, period: string, scope: (args: unknown[]) => string = () => 'true', oneTimeOnly = false) {
    const start = `${period}-01`;
    const end = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5)), 0)).toISOString().slice(0, 10);
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`invoices:${t}`]);
    await registerBilling(db, t);
    const args: unknown[] = [start, end];
    const due = (await db.query(
      `SELECT a.id, a.student_id, a.fee_plan_id, a.base_amount, to_char(a.start_date,'YYYY-MM-DD') AS start_date, f.name, f.model, f.billing_cycle, f.due_day, f.installment_template
         FROM fee_assignments a JOIN fee_plans f ON f.id=a.fee_plan_id
         JOIN enrollment_refs e ON e.enrollment_id=a.enrollment_id AND e.status='approved'
         JOIN student_refs s ON s.student_id=a.student_id AND NOT s.deleted
        WHERE a.status='active' AND a.start_date <= $2 AND (e.end_date IS NULL OR e.end_date >= $1) AND ${scope(args)}
        ORDER BY a.created_at, a.id`, args)).rows;
    let created = 0; let existing = 0; let skipped = 0;
    for (const a of due) {
      const monthly = a.billing_cycle === 'monthly';
      if (oneTimeOnly && monthly) continue;
      if ((!monthly && a.billing_cycle !== 'one_time') || toPaisa(a.base_amount) === 0) { skipped++; continue; }
      const periodStart = monthly ? start : a.start_date;
      const dup = await db.query(`SELECT 1 FROM invoices WHERE fee_assignment_id=$1 AND status <> 'void' ${monthly ? 'AND period_start=$2' : ''}`, monthly ? [a.id, periodStart] : [a.id]);
      // moved to another batch in the middle of a month: the month was already billed under the old enrollment
      const moved = await db.query(
        `SELECT 1 FROM invoices i JOIN fee_assignments o ON o.id=i.fee_assignment_id JOIN enrollment_refs e ON e.enrollment_id=o.enrollment_id AND e.status='transferred'
          WHERE o.student_id=$1 AND o.fee_plan_id=$2 AND o.id <> $3 AND i.status <> 'void' ${monthly ? 'AND i.period_start=$4' : ''}`,
        monthly ? [a.student_id, a.fee_plan_id, a.id, periodStart] : [a.student_id, a.fee_plan_id, a.id]);
      if (dup.rowCount || moved.rowCount) { existing++; continue; }
      const dueDate = monthly && a.due_day ? `${period}-${String(a.due_day).padStart(2, '0')}` : addDays(today(), 7);
      const discounts = DISCOUNTABLE.includes(a.model)
        ? applyDiscounts(toPaisa(a.base_amount), await discountsFor(db, a.student_id, monthly ? start : today(), monthly ? end : today())) : [];
      const total = toPaisa(a.base_amount) - discounts.reduce((n, d) => n + d.paisa, 0);
      const parts = a.model === 'installment' && total > 0 ? splitInstallments(fromPaisa(total), a.installment_template) : [];
      const invoiceDue = parts.length ? addDays(today(), parts[parts.length - 1].due_offset_days) : dueDate;
      const description = monthly ? `${a.name} (${period})` : a.name;
      const id = await this.insert(db, t, by, { student_id: a.student_id, assignment_id: a.id, period_start: periodStart, period_end: monthly ? end : null, due_date: invoiceDue, amount: a.base_amount, total, discounts, description, item_type: ['admission', 'registration', 'exam', 'material'].includes(a.model) ? a.model : 'fee' });
      for (const p of parts) await db.query('INSERT INTO installments(tenant_id, invoice_id, seq, amount, due_date) VALUES ($1,$2,$3,$4,$5)', [t, id, p.seq, p.amount, addDays(today(), p.due_offset_days)]);
      created++;
    }
    if (created) await audit(db, t, by, 'fees.invoice.generated', { period, created });
    return { period, created, already_there: existing, skipped };
  }

  private async insert(db: PoolClient, t: string, by: string | null, v: { student_id: string; assignment_id: string | null; period_start: string | null; period_end: string | null; due_date: string; amount: string; total: number; discounts: DiscountLine[]; description: string; item_type: string }) {
    const no = await nextNumber(db, t, 'INV');
    const total = fromPaisa(v.total);
    const id: string = (await db.query(
      `INSERT INTO invoices(tenant_id, invoice_no, student_id, fee_assignment_id, period_start, period_end, issue_date, due_date, subtotal, discount_total, total, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [t, no, v.student_id, v.assignment_id, v.period_start, v.period_end, today(), v.due_date, v.amount, fromPaisa(toPaisa(v.amount) - v.total), total, v.total === 0 ? 'paid' : 'issued'])).rows[0].id;
    await db.query('INSERT INTO invoice_items(tenant_id, invoice_id, item_type, description, unit_amount, amount) VALUES ($1,$2,$3,$4,$5,$5)', [t, id, v.item_type, v.description, v.amount]);
    await post(db, t, { debit: 'receivable', credit: 'revenue', amount: v.amount, student_id: v.student_id, invoice_id: id, memo: no, by });
    for (const d of v.discounts) {
      await db.query("INSERT INTO invoice_items(tenant_id, invoice_id, item_type, description, unit_amount, amount, ref_type, ref_id) VALUES ($1,$2,'discount',$3,$4,$4,'discount_rule',$5)", [t, id, d.name, fromPaisa(-d.paisa), d.id]);
      await post(db, t, { debit: 'discount', credit: 'receivable', amount: fromPaisa(d.paisa), student_id: v.student_id, invoice_id: id, memo: `${no}: ${d.name}`, by });
    }
    if (v.total > 0) await tell(db, t, 'fees.invoiced', { student_id: v.student_id, invoice_no: no, description: v.description, amount: total, due_date: v.due_date });
    return id;
  }

  /**
   * One-off charges (exam, material, admission, registration, anything else) for chosen students or a whole batch, without a fee plan.
   * One invoice per student. The same description for the same student on the same day is not billed twice.
   */
  createOneOff(c: JwtClaims, d: { kind: string; description: string; amount: string; due_date: string; student_ids?: string[]; batch_id?: string }) {
    return inTenant(this.pool, c, async (db, t) => {
      assertStaff(c);
      const paisa = toPaisa(d.amount);
      if (paisa <= 0) throw bad('amount', 'The amount must be more than zero');
      if (d.due_date < today()) throw bad('due_date', 'The due date cannot be in the past');
      if (!!d.student_ids?.length === !!d.batch_id) throw bad('student_ids', 'Choose the students or one batch');
      await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`invoices:${t}`]);
      await registerBilling(db, t);
      const args: unknown[] = [];
      let who: string;
      if (d.batch_id) { args.push(d.batch_id); who = `s.student_id IN (SELECT e.student_id FROM enrollment_refs e WHERE e.batch_id=$1 AND e.status='approved' AND (e.end_date IS NULL OR e.end_date >= current_date))`; }
      else { args.push(d.student_ids); who = `s.student_id = ANY($1)`; }
      const students = (await db.query(`SELECT s.student_id FROM student_refs s WHERE NOT s.deleted AND ${who} AND ${branchWhere(c, 's.student_id', args)} ORDER BY s.full_name`, args)).rows;
      if (d.student_ids && students.length !== new Set(d.student_ids).size) throw new AppError('STUDENT_NOT_FOUND', 422, 'Some students were not found');
      if (!students.length) throw new AppError('NO_STUDENTS', 422, 'There is no student to bill');
      let created = 0; let existing = 0;
      for (const s of students) {
        const dup = await db.query(
          "SELECT 1 FROM invoices i JOIN invoice_items it ON it.invoice_id=i.id AND it.item_type=$3 WHERE i.student_id=$1 AND i.fee_assignment_id IS NULL AND i.issue_date=$2 AND i.status <> 'void' AND it.description=$4",
          [s.student_id, today(), d.kind, d.description]);
        if (dup.rowCount) { existing++; continue; }
        await this.insert(db, t, c.sub, { student_id: s.student_id, assignment_id: null, period_start: null, period_end: null, due_date: d.due_date, amount: fromPaisa(paisa), total: paisa, discounts: [], description: d.description, item_type: d.kind });
        created++;
      }
      if (created) await audit(db, t, c.sub, 'fees.invoice.one_off', { kind: d.kind, description: d.description, amount: fromPaisa(paisa), created });
      return { created, already_there: existing };
    });
  }

  list(c: JwtClaims, q: Row = {}) {
    return inTenant(this.pool, c, async (db) => {
      assertStaff(c);
      const p = parsePage(q, 100); const args: unknown[] = []; const where = [branchWhere(c, 'i.student_id', args)]; let m = 'invoices i';
      if (q.student_id) { if (!UUID.test(q.student_id)) return paged([], 0, p); args.push(q.student_id); where.push(`i.student_id=$${args.length}`); }
      if (q.status === 'unpaid') where.push("i.status IN ('issued','partially_paid')");
      else if (q.status === 'overdue') { args.push(today()); where.push(`i.status IN ('issued','partially_paid') AND i.due_date < $${args.length}`); }
      else if (q.status) { args.push(String(q.status)); where.push(`i.status=$${args.length}`); }
      if (q.q && String(q.q).trim()) { args.push(`%${String(q.q).trim().toLowerCase().replace(/[\\%_]/g, '\\$&')}%`); m = `(SELECT id FROM invoices WHERE student_id = ANY(ARRAY(SELECT student_id FROM student_refs WHERE lower(full_name) LIKE $${args.length} OR lower(student_code) LIKE $${args.length})) UNION SELECT id FROM invoices WHERE lower(invoice_no) LIKE $${args.length}) m JOIN invoices i ON i.id = m.id`; }
      // search first (matching ids from the student index and from the number), then join: at 1 000 000 invoices ~0.3 s; letting the planner walk the newest-first index and filter took up to 4 s
      const from = `FROM ${m} LEFT JOIN student_refs s ON s.student_id=i.student_id WHERE ${where.join(' AND ')}`;
      // the count stops at 10,000 ("10,000+"); the amount due is summed over the open invoices only, which the partial index on status/due_date serves
      const n = (await db.query(`SELECT count(*)::int n FROM (SELECT 1 ${from} LIMIT 10001) c`, args)).rows[0].n;
      const due = (await db.query(`SELECT coalesce(sum(i.balance),0)::numeric(14,2)::text AS due ${from} AND i.status IN ('issued','partially_paid')`, args)).rows[0].due;
      const rows = (await db.query(`SELECT ${INVOICE_COLS}, s.full_name AS student_name, s.student_code ${from} ORDER BY i.created_at DESC, i.invoice_no DESC LIMIT ${p.limit} OFFSET ${p.offset}`, args)).rows;
      return { ...paged(rows.map(withOverdue), n, p), total_due: due };
    });
  }

  /** One invoice with its lines and the payments made against it, for printing. `own`: a student or guardian reading their own. */
  detail(c: JwtClaims, id: string, own: boolean) {
    return inTenant(this.pool, c, async (db) => {
      const args: unknown[] = [UUID.test(id) ? id : NONE];
      let scope: string;
      if (own) { args.push(ownStudents(c)); scope = `i.student_id = ANY($${args.length}) AND i.status <> 'void'`; } else { assertStaff(c); scope = branchWhere(c, 'i.student_id', args); }
      const inv = (await db.query(`SELECT ${INVOICE_COLS}, s.full_name AS student_name, s.student_code, s.primary_guardian_phone AS guardian_phone FROM invoices i LEFT JOIN student_refs s ON s.student_id=i.student_id WHERE i.id=$1 AND ${scope}`, args)).rows[0];
      if (!inv) throw notFound('Invoice');
      const items = (await db.query("SELECT item_type, description, quantity::text AS quantity, unit_amount::text AS unit_amount, amount::text AS amount FROM invoice_items WHERE invoice_id=$1 ORDER BY (item_type IN ('discount','late_fee','waiver')), id", [id])).rows;
      const payments = (await db.query(
        `SELECT p.payment_no, p.method, p.status, p.amount::text AS amount, to_char(coalesce(p.paid_at, p.verified_at, p.created_at),'YYYY-MM-DD') AS date, r.receipt_no
           FROM payments p LEFT JOIN receipts r ON r.payment_id=p.id WHERE p.invoice_id=$1 AND p.status IN ('completed','partially_refunded') ORDER BY p.created_at`, [id])).rows;
      return { ...withOverdue(inv), items, payments };
    });
  }

  private async lock(db: PoolClient, c: JwtClaims, id: string) {
    const args: unknown[] = [UUID.test(id) ? id : NONE];
    const i = (await db.query(`SELECT i.id, i.invoice_no, i.student_id, i.total, i.paid_total, i.balance, i.status FROM invoices i WHERE i.id=$1 AND ${branchWhere(c, 'i.student_id', args)} FOR UPDATE OF i`, args)).rows[0];
    if (!i) throw notFound('Invoice');
    if (i.status === 'void') throw new AppError('INVOICE_VOID', 422, 'This invoice is already cancelled');
    return i;
  }

  /** Cancels an invoice raised by mistake. Only while no money has been received or is waiting; the ledger gets reversing entries. */
  voidInvoice(c: JwtClaims, id: string, reason: string) {
    return inTenant(this.pool, c, async (db, t) => {
      assertStaff(c);
      const i = await this.lock(db, c, id);
      if (toPaisa(i.paid_total) > 0 || (await db.query("SELECT 1 FROM payments WHERE invoice_id=$1 AND status='pending_verification'", [id])).rowCount) throw new AppError('INVOICE_HAS_PAYMENTS', 409, 'Money is already recorded against this invoice');
      await db.query("UPDATE invoices SET status='void', notes=$2, updated_at=now() WHERE id=$1", [id, reason]);
      await reverseEntries(db, 'invoice_id', id, `Cancelled ${i.invoice_no}: ${reason}`, c.sub);
      await audit(db, t, c.sub, 'fees.invoice.voided', { invoice_no: i.invoice_no, student_id: i.student_id, amount: i.total, reason });
      return { id, status: 'void' };
    });
  }

  /** Forgives part or all of what is still open (a late fee, hardship ...). */
  /** What is still open on an invoice that no waiver or waiting payment has claimed; throws when `amount` is more than that. */
  private async checkWaiver(db: PoolClient, i: Row, id: string, amount: string) {
    const pending = (await db.query("SELECT coalesce(sum(amount),0)::text AS n FROM payments WHERE invoice_id=$1 AND status='pending_verification'", [id])).rows[0].n;
    const open = toPaisa(i.balance) - toPaisa(pending);
    const off = toPaisa(amount);
    if (off <= 0) throw bad('amount', 'Enter an amount above zero');
    if (off > open) throw new AppError('WAIVER_EXCEEDS_DUE', 422, `Only ${fromPaisa(Math.max(open, 0))} is still open on this invoice`);
    return off;
  }

  waive(c: JwtClaims, id: string, amount: string, reason: string) {
    return inTenant(this.pool, c, async (db, t) => {
      assertStaff(c);
      const i = await this.lock(db, c, id);
      return this.applyWaiver(db, t, c.sub, i, id, await this.checkWaiver(db, i, id, amount), reason, null);
    });
  }

  /** Lowers what is owed; `requestId` is the waiver request being approved (that row is then marked approved instead of a new one added). */
  private async applyWaiver(db: PoolClient, t: string, by: string, i: Row, id: string, off: number, reason: string, requestId: string | null) {
    {
      const money = fromPaisa(off);
      await db.query(
        `UPDATE invoices SET waiver_total = waiver_total + $2::numeric, total = total - $2::numeric,
                status = CASE WHEN total - $2::numeric <= paid_total THEN 'paid' ELSE status END, updated_at=now() WHERE id=$1`, [id, money]);
      let left = off;                                            // the latest installments shrink first
      for (const p of (await db.query("SELECT id, amount, paid_amount FROM installments WHERE invoice_id=$1 AND status <> 'paid' ORDER BY seq DESC", [id])).rows) {
        if (left <= 0) break;
        const take = Math.min(left, toPaisa(p.amount) - toPaisa(p.paid_amount));
        left -= take;
        await db.query("UPDATE installments SET amount = amount - $2::numeric, status = CASE WHEN amount - $2::numeric <= paid_amount THEN 'paid' ELSE status END WHERE id=$1", [p.id, fromPaisa(take)]);
      }
      if (requestId) await db.query("UPDATE waivers SET status='approved', approved_by=$2, decided_at=now() WHERE id=$1", [requestId, by]);
      else await db.query("INSERT INTO waivers(tenant_id, invoice_id, amount, reason, status, requested_by, approved_by, decided_at) VALUES ($1,$2,$3,$4,'approved',$5,$5,now())", [t, id, money, reason, by]);
      await db.query("INSERT INTO invoice_items(tenant_id, invoice_id, item_type, description, unit_amount, amount) VALUES ($1,$2,'waiver',$3,$4,$4)", [t, id, reason, fromPaisa(-off)]);
      await post(db, t, { debit: 'waiver', credit: 'receivable', amount: money, student_id: i.student_id, invoice_id: id, memo: `${i.invoice_no}: ${reason}`, by });
      await audit(db, t, by, 'fees.invoice.waived', { invoice_no: i.invoice_no, student_id: i.student_id, amount: money, reason, ...(requestId ? { request_id: requestId } : {}) });
      return (await db.query(`SELECT ${INVOICE_COLS} FROM invoices i WHERE i.id=$1`, [id])).rows.map(withOverdue)[0];
    }
  }

  // ================= waiver requests (ask, then someone else decides) =================

  /** Anyone who may edit invoices can ask; nothing changes until a person with approval rights agrees. */
  requestWaiver(c: JwtClaims, id: string, amount: string, reason: string) {
    return inTenant(this.pool, c, async (db, t) => {
      assertStaff(c);
      const i = await this.lock(db, c, id);
      const off = await this.checkWaiver(db, i, id, amount);
      if ((await db.query("SELECT 1 FROM waivers WHERE invoice_id=$1 AND status='pending_approval'", [id])).rowCount) throw new AppError('WAIVER_REQUEST_EXISTS', 409, 'A request for this invoice is already waiting');
      const r = (await db.query("INSERT INTO waivers(tenant_id, invoice_id, amount, reason, status, requested_by) VALUES ($1,$2,$3,$4,'pending_approval',$5) RETURNING id", [t, id, fromPaisa(off), reason, c.sub])).rows[0];
      await audit(db, t, c.sub, 'fees.waiver.requested', { invoice_no: i.invoice_no, amount: fromPaisa(off), reason });
      return { id: r.id, status: 'pending_approval' };
    });
  }

  waiverRequests(c: JwtClaims, q: Row = {}) {
    return inTenant(this.pool, c, async (db) => {
      assertStaff(c);
      const args: unknown[] = [q.status === 'decided' ? 'decided' : 'pending_approval']; const w = branchWhere(c, 'i.student_id', args);
      const rows = (await db.query(
        `SELECT w.id, w.invoice_id, i.invoice_no, s.full_name AS student_name, s.student_code, w.amount::text AS amount, i.balance::text AS invoice_balance, w.reason, w.status, w.decision_note,
                w.requested_by, w.approved_by, to_char(w.created_at,'YYYY-MM-DD HH24:MI') AS requested_at
           FROM waivers w JOIN invoices i ON i.id=w.invoice_id LEFT JOIN student_refs s ON s.student_id=i.student_id
          WHERE CASE WHEN $1='decided' THEN w.status IN ('approved','rejected') ELSE w.status='pending_approval' END AND w.requested_by <> coalesce(w.approved_by, '00000000-0000-0000-0000-000000000000') AND ${w}
          ORDER BY w.created_at DESC LIMIT 100`, args)).rows;
      return { data: rows };
    });
  }

  /** `own`: the person who asked may withdraw (refuse) their request, but never approve it. */
  private async lockRequest(db: PoolClient, c: JwtClaims, requestId: string, own = false) {
    const args: unknown[] = [UUID.test(requestId) ? requestId : NONE];
    const w = (await db.query(`SELECT w.* FROM waivers w JOIN invoices i ON i.id=w.invoice_id WHERE w.id=$1 AND ${branchWhere(c, 'i.student_id', args)} FOR UPDATE OF w`, args)).rows[0];
    if (!w) throw notFound('Waiver request');
    if (w.status !== 'pending_approval') throw new AppError('REQUEST_DECIDED', 409, 'This request was already decided');
    if (!own && w.requested_by === c.sub) throw new AppError('OWN_REQUEST', 403, 'Someone else has to decide your request');
    return w;
  }

  approveWaiver(c: JwtClaims, requestId: string) {
    return inTenant(this.pool, c, async (db, t) => {
      assertStaff(c);
      const w = await this.lockRequest(db, c, requestId);
      const i = await this.lock(db, c, w.invoice_id);
      const off = await this.checkWaiver(db, i, w.invoice_id, w.amount);   // the invoice may have been paid since the request
      return this.applyWaiver(db, t, c.sub, i, w.invoice_id, off, w.reason, w.id);
    });
  }

  rejectWaiver(c: JwtClaims, requestId: string, note: string) {
    return inTenant(this.pool, c, async (db, t) => {
      assertStaff(c);
      const w = await this.lockRequest(db, c, requestId, true);
      await db.query("UPDATE waivers SET status='rejected', approved_by=$2, decision_note=$3, decided_at=now() WHERE id=$1", [w.id, c.sub, note]);
      await audit(db, t, c.sub, 'fees.waiver.rejected', { invoice_id: w.invoice_id, amount: w.amount, note });
      return { id: w.id, status: 'rejected' };
    });
  }
}
