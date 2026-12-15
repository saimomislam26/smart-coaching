import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { AppError, JwtClaims, fromPaisa, hasPermission, keysetPage, keysetWhere, notFound, paged, parseKeyset, parsePage, toPaisa } from '../lib';
import { PG_POOL } from '../fees/fee-plans.service';
import { NONE, Row, UUID, assertStaff, audit, bad, branchWhere, inTenant, nextNumber, ownStudents, post, registerBilling, reverseEntries, tell } from './common';
import { INVOICE_COLS, withOverdue } from './invoices.service';

export const STAFF_METHODS = ['cash', 'bank_transfer', 'bkash', 'nagad', 'rocket'];
export const PORTAL_METHODS = ['bank_transfer', 'bkash', 'nagad', 'rocket'];       // cash is only taken at the counter
const LEDGER: Record<string, string> = { cash: 'cash', bank_transfer: 'bank', bkash: 'mobile_wallet', nagad: 'mobile_wallet', rocket: 'mobile_wallet', sslcommerz: 'gateway_clearing' };
const ACCOUNT_FIELDS = ['bkash', 'nagad', 'rocket', 'bank', 'instructions'];
/** The ways money can be given back for now. */
export const REFUND_METHODS = ['cash', 'bkash', 'nagad', 'rocket'];
const PAYMENT_COLS = `p.id, p.payment_no, p.student_id, p.invoice_id, p.amount, p.method, p.status, p.transaction_ref, p.payer_phone, p.paid_at, p.verification_note, p.created_at, p.group_id, p.group_seq, p.refunded_total`;

@Injectable()
export class PaymentsService {
  constructor(@Inject(PG_POOL) private pool: Pool) {}

  // ================= where to pay =================
  private async account(db: PoolClient) {
    const r = (await db.query(`SELECT ${ACCOUNT_FIELDS.join(', ')} FROM payment_accounts`)).rows[0];
    return r ?? Object.fromEntries(ACCOUNT_FIELDS.map((k) => [k, null]));
  }
  accounts(c: JwtClaims) { return inTenant(this.pool, c, (db) => { assertStaff(c); return this.account(db); }); }
  saveAccounts(c: JwtClaims, d: Row) {
    return inTenant(this.pool, c, async (db, t) => {
      assertStaff(c);
      const v = ACCOUNT_FIELDS.map((k) => (typeof d[k] === 'string' && d[k].trim() ? d[k].trim() : null));
      await db.query(
        `INSERT INTO payment_accounts(tenant_id, ${ACCOUNT_FIELDS.join(', ')}, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (tenant_id) DO UPDATE SET ${ACCOUNT_FIELDS.map((k) => `${k}=EXCLUDED.${k}`).join(', ')}, updated_by=EXCLUDED.updated_by, updated_at=now()`, [t, ...v, c.sub]);
      await audit(db, t, c.sub, 'fees.account.updated', { values: Object.fromEntries(ACCOUNT_FIELDS.map((k, n) => [k, v[n]])) });
      return this.account(db);
    });
  }

  // ================= taking money =================

  /** Locks the invoice, so two payments for it are checked one after the other. */
  private async lockInvoice(db: PoolClient, invoiceId: string, scope: string, args: unknown[]) {
    const i = (await db.query(`SELECT i.id, i.student_id, i.balance, i.status FROM invoices i WHERE i.id=$1 AND ${scope} FOR UPDATE OF i`, args)).rows[0];
    if (!i) throw notFound('Invoice');
    return i;
  }

  private async create(db: PoolClient, t: string, c: JwtClaims, i: Row, d: Row, byStaff: boolean): Promise<string> {
    if (d.idempotency_key) {                                  // the same button pressed twice gives the same payment
      const again = (await db.query('SELECT id FROM payments WHERE idempotency_key=$1 AND invoice_id=$2', [d.idempotency_key, i.id])).rows[0];
      if (again) return again.id;
    }
    if (i.status === 'void' || i.status === 'paid') throw new AppError('INVOICE_NOT_PAYABLE', 422, `This invoice is ${i.status}`);
    const pending = (await db.query("SELECT coalesce(sum(amount),0)::text AS n FROM payments WHERE invoice_id=$1 AND status='pending_verification'", [i.id])).rows[0].n;
    const open = toPaisa(i.balance) - toPaisa(pending);
    const amount = toPaisa(d.amount);
    if (amount <= 0) throw bad('amount', 'Enter an amount above zero');
    if (amount > open) throw new AppError('PAYMENT_EXCEEDS_DUE', 422, `Only ${fromPaisa(Math.max(open, 0))} is still open on this invoice`);
    const ref = d.transaction_ref?.trim().toUpperCase() || null;
    if (d.method !== 'cash' && !ref) throw bad('transaction_ref', 'Enter the transaction id or bank reference');
    const r = await db.query(
      `INSERT INTO payments(tenant_id, payment_no, student_id, invoice_id, amount, method, channel, status, transaction_ref, payer_phone, received_by, submitted_by, idempotency_key, group_id, group_seq)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'pending_verification',$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
      [t, await nextNumber(db, t, 'PAY'), i.student_id, i.id, fromPaisa(amount), d.method, d.method === 'cash' || byStaff ? 'counter' : 'manual_mobile_wallet', d.method === 'cash' ? null : ref,
        d.payer_phone?.trim() || null, byStaff ? c.sub : null, c.sub, d.idempotency_key ?? null, d.group_id ?? null, d.group_seq ?? 1],
    ).catch((e) => {
      if (e?.constraint === 'payments_trxref') throw new AppError('DUPLICATE_TRANSACTION', 409, 'This transaction id has already been used');
      throw e;
    });
    return r.rows[0].id;
  }

  /** Money is accepted: it is put against the invoice, written to the ledger and gets a receipt. `by` is null when the gateway confirmed it. */
  async complete(db: PoolClient, t: string, by: string | null, paymentId: string) {
    const p = (await db.query('SELECT id, payment_no, student_id, invoice_id, amount, method FROM payments WHERE id=$1', [paymentId])).rows[0];
    const i = (await db.query('SELECT balance, status FROM invoices WHERE id=$1 FOR UPDATE', [p.invoice_id])).rows[0];
    if (i.status === 'void' || toPaisa(p.amount) > toPaisa(i.balance)) throw new AppError('PAYMENT_EXCEEDS_DUE', 422, `Only ${i.status === 'void' ? '0.00' : i.balance} is still open on this invoice`);
    await db.query("UPDATE payments SET status='completed', paid_at=now(), verified_by=$2, verified_at=now(), updated_at=now() WHERE id=$1", [p.id, by]);
    await db.query('INSERT INTO payment_allocations(tenant_id, payment_id, invoice_id, amount) VALUES ($1,$2,$3,$4)', [t, p.id, p.invoice_id, p.amount]);
    await db.query(
      `UPDATE invoices SET paid_total = paid_total + $2::numeric, status = CASE WHEN paid_total + $2::numeric >= total THEN 'paid' ELSE 'partially_paid' END, updated_at=now() WHERE id=$1`, [p.invoice_id, p.amount]);
    let left = toPaisa(p.amount);                                // installments are filled oldest first
    for (const part of (await db.query("SELECT id, amount, paid_amount FROM installments WHERE invoice_id=$1 AND status <> 'paid' ORDER BY seq", [p.invoice_id])).rows) {
      if (left <= 0) break;
      const take = Math.min(left, toPaisa(part.amount) - toPaisa(part.paid_amount));
      left -= take;
      await db.query(`UPDATE installments SET paid_amount = paid_amount + $2::numeric, status = CASE WHEN paid_amount + $2::numeric >= amount THEN 'paid' ELSE 'partial' END WHERE id=$1`, [part.id, fromPaisa(take)]);
    }
    await post(db, t, { debit: LEDGER[p.method] ?? 'cash', credit: 'receivable', amount: p.amount, student_id: p.student_id, invoice_id: p.invoice_id, payment_id: p.id, memo: p.payment_no, by });
    const receiptNo = await nextNumber(db, t, 'RCT');
    await db.query('INSERT INTO receipts(tenant_id, receipt_no, payment_id) VALUES ($1,$2,$3)', [t, receiptNo, p.id]);
    await registerBilling(db, t);
    const after = (await db.query('SELECT invoice_no, balance FROM invoices WHERE id=$1', [p.invoice_id])).rows[0];
    await tell(db, t, 'fees.paid', { student_id: p.student_id, invoice_no: after.invoice_no, amount: p.amount, balance: after.balance, receipt_no: receiptNo });
    await audit(db, t, by, 'fees.payment.accepted', { payment_no: p.payment_no, invoice_no: after.invoice_no, student_id: p.student_id, amount: p.amount, method: p.method });
  }

  private async one(db: PoolClient, id: string) {
    return (await db.query(`SELECT ${PAYMENT_COLS}, r.receipt_no FROM payments p LEFT JOIN receipts r ON r.payment_id=p.id WHERE p.id=$1`, [id])).rows[0];
  }

  /** At the counter. Someone who may approve payments records and accepts in one step; anyone else's entry waits for approval. */
  record(c: JwtClaims, d: Row) {
    return inTenant(this.pool, c, async (db, t) => {
      assertStaff(c);
      const args: unknown[] = [d.invoice_id];
      const i = await this.lockInvoice(db, d.invoice_id, branchWhere(c, 'i.student_id', args), args);
      const id = await this.create(db, t, c, i, d, true);
      if (hasPermission(c.perms ?? [], 'fees.payment.approve') && (await this.one(db, id)).status === 'pending_verification') await this.complete(db, t, c.sub, id);
      return this.one(db, id);
    });
  }

  /** A student or guardian reports money they sent: always waits until the center has checked it. */
  submit(c: JwtClaims, d: Row) {
    return inTenant(this.pool, c, async (db, t) => {
      const i = await this.lockInvoice(db, d.invoice_id, 'i.student_id = ANY($2)', [d.invoice_id, ownStudents(c)]);
      return this.one(db, await this.create(db, t, c, i, d, false));
    });
  }

  private async pendingPayment(db: PoolClient, c: JwtClaims, id: string) {
    const args: unknown[] = [UUID.test(id) ? id : NONE];
    const p = (await db.query(`SELECT p.id, p.status, p.invoice_id FROM payments p WHERE p.id=$1 AND ${branchWhere(c, 'p.student_id', args)} FOR UPDATE OF p`, args)).rows[0];
    if (!p) throw notFound('Payment');
    if (p.status !== 'pending_verification') throw new AppError('PAYMENT_ALREADY_DECIDED', 409, `This payment is already ${p.status}`);
    return p;
  }
  verify(c: JwtClaims, id: string) {
    return inTenant(this.pool, c, async (db, t) => {
      assertStaff(c);
      await this.pendingPayment(db, c, id);
      await this.complete(db, t, c.sub, id);
      return this.one(db, id);
    });
  }
  reject(c: JwtClaims, id: string, note: string) {
    return inTenant(this.pool, c, async (db, t) => {
      assertStaff(c);
      await this.pendingPayment(db, c, id);
      await db.query("UPDATE payments SET status='failed', verified_by=$2, verified_at=now(), verification_note=$3, updated_at=now() WHERE id=$1", [id, c.sub, note]);
      const p = await this.one(db, id);
      const no = (await db.query('SELECT invoice_no FROM invoices WHERE id=$1', [p.invoice_id])).rows[0].invoice_no;
      await tell(db, t, 'fees.rejected', { student_id: p.student_id, invoice_no: no, amount: p.amount, reason: note });
      await audit(db, t, c.sub, 'fees.payment.rejected', { payment_no: p.payment_no, invoice_no: no, student_id: p.student_id, amount: p.amount, reason: note });
      return p;
    });
  }

  /**
   * Takes back an accepted payment: `mistake` (it never happened; its transaction id can be used again) or `refund` (the money was
   * given back). The invoice becomes due again, the ledger gets opposite entries, and the receipt stays but is marked.
   */
  reverse(c: JwtClaims, id: string, kind: 'mistake' | 'refund', reason: string, amount?: string, method?: string) {
    return inTenant(this.pool, c, async (db, t) => {
      assertStaff(c);
      return this.reverseIn(db, t, c, id, kind, reason, amount, method);
    });
  }

  private async reverseIn(db: PoolClient, t: string, c: JwtClaims, id: string, kind: 'mistake' | 'refund', reason: string, amountIn?: string, methodIn?: string) {
    {
      const args: unknown[] = [UUID.test(id) ? id : NONE];
      const p = (await db.query(`SELECT p.id, p.payment_no, p.student_id, p.invoice_id, p.amount, p.refunded_total, p.method, p.status FROM payments p WHERE p.id=$1 AND ${branchWhere(c, 'p.student_id', args)} FOR UPDATE OF p`, args)).rows[0];
      if (!p) throw notFound('Payment');
      const remaining = toPaisa(p.amount) - toPaisa(p.refunded_total);
      const part = amountIn !== undefined && amountIn !== '' ? toPaisa(amountIn) : remaining;
      if (part <= 0) throw bad('amount', 'Amount must be more than zero');
      if (part > remaining) throw new AppError('REFUND_EXCEEDS_PAID', 422, `Only ${fromPaisa(remaining)} of this payment can still be given back`);
      const partial = kind === 'refund' && (part < remaining || toPaisa(p.refunded_total) > 0);
      const back = this.backMethod(p.method, methodIn);
      if (partial) return this.refundPart(db, t, c, p, part, reason, back);
      if (kind === 'mistake' && amountIn !== undefined && amountIn !== '' && part < remaining) throw bad('amount', 'Only a refund can be partial');
      if (p.status === 'partially_refunded' && kind === 'mistake') throw new AppError('PAYMENT_NOT_REVERSIBLE', 409, 'Part of this payment was already given back; only the rest can be refunded');
      if (p.status !== 'completed') throw new AppError('PAYMENT_NOT_REVERSIBLE', 409, `Only an accepted payment can be taken back; this one is ${p.status}`);
      if (kind === 'mistake' && p.method === 'sslcommerz') throw new AppError('ONLINE_PAYMENT_REFUND_ONLY', 422, 'An online payment can only be recorded as money returned');
      const inv = (await db.query('SELECT invoice_no FROM invoices WHERE id=$1 FOR UPDATE', [p.invoice_id])).rows[0];
      const status = kind === 'refund' ? 'refunded' : 'cancelled';
      await db.query('UPDATE payments SET status=$2, verification_note=$3, updated_at=now() WHERE id=$1', [id, status, reason]);
      await db.query(`UPDATE invoices SET paid_total = paid_total - $2::numeric, status = CASE WHEN paid_total - $2::numeric <= 0 THEN 'issued' ELSE 'partially_paid' END, updated_at=now() WHERE id=$1`, [p.invoice_id, p.amount]);
      let left = toPaisa(p.amount);                              // installments are emptied newest first
      for (const part of (await db.query('SELECT id, paid_amount FROM installments WHERE invoice_id=$1 AND paid_amount > 0 ORDER BY seq DESC', [p.invoice_id])).rows) {
        if (left <= 0) break;
        const take = Math.min(left, toPaisa(part.paid_amount));
        left -= take;
        await db.query("UPDATE installments SET paid_amount = paid_amount - $2::numeric, status = CASE WHEN paid_amount - $2::numeric <= 0 THEN 'pending' ELSE 'partial' END WHERE id=$1", [part.id, fromPaisa(take)]);
      }
      if (kind === 'refund') await db.query("INSERT INTO refunds(tenant_id, payment_id, amount, reason, method, status, requested_by, approved_by, processed_at) VALUES ($1,$2,$3,$4,$5,'completed',$6,$6,now())", [t, id, p.amount, reason, back, c.sub]);
      if (kind === 'refund') await post(db, t, { debit: 'receivable', credit: LEDGER[back], amount: p.amount, student_id: p.student_id, invoice_id: p.invoice_id, payment_id: id, memo: `Refunded ${p.payment_no}: ${reason}`, by: c.sub });
      else await reverseEntries(db, 'payment_id', id, `Cancelled ${p.payment_no}: ${reason}`, c.sub);
      await tell(db, t, 'fees.reversed', { student_id: p.student_id, invoice_no: inv.invoice_no, amount: p.amount, kind, reason });
      await audit(db, t, c.sub, kind === 'refund' ? 'fees.payment.refunded' : 'fees.payment.cancelled', { payment_no: p.payment_no, invoice_no: inv.invoice_no, student_id: p.student_id, amount: p.amount, reason });
      return this.one(db, id);
    }
  }

  /** Gives back part of an accepted payment: the payment stays (marked partly refunded), the invoice owes that amount again. */
  /** Money goes back by hand: cash or mobile banking (never through the online gateway). Without a choice: the way it came, or cash. */
  private backMethod(paid: string, chosen?: string) {
    if (chosen) return chosen;
    return REFUND_METHODS.includes(paid) ? paid : 'cash';
  }

  private async refundPart(db: PoolClient, t: string, c: JwtClaims, p: Row, part: number, reason: string, back: string) {
    if (!['completed', 'partially_refunded'].includes(p.status)) throw new AppError('PAYMENT_NOT_REVERSIBLE', 409, `Only an accepted payment can be taken back; this one is ${p.status}`);
    const inv = (await db.query('SELECT invoice_no FROM invoices WHERE id=$1 FOR UPDATE', [p.invoice_id])).rows[0];
    const amount = fromPaisa(part);
    const full = part === toPaisa(p.amount) - toPaisa(p.refunded_total);
    await db.query('UPDATE payments SET refunded_total = refunded_total + $2::numeric, status=$3, verification_note=$4, updated_at=now() WHERE id=$1', [p.id, amount, full ? 'refunded' : 'partially_refunded', reason]);
    await db.query(`UPDATE invoices SET paid_total = paid_total - $2::numeric, status = CASE WHEN paid_total - $2::numeric <= 0 THEN 'issued' ELSE 'partially_paid' END, updated_at=now() WHERE id=$1`, [p.invoice_id, amount]);
    let left = part;
    for (const row of (await db.query('SELECT id, paid_amount FROM installments WHERE invoice_id=$1 AND paid_amount > 0 ORDER BY seq DESC', [p.invoice_id])).rows) {
      if (left <= 0) break;
      const take = Math.min(left, toPaisa(row.paid_amount));
      left -= take;
      await db.query("UPDATE installments SET paid_amount = paid_amount - $2::numeric, status = CASE WHEN paid_amount - $2::numeric <= 0 THEN 'pending' ELSE 'partial' END WHERE id=$1", [row.id, fromPaisa(take)]);
    }
    await db.query("INSERT INTO refunds(tenant_id, payment_id, amount, reason, method, status, requested_by, approved_by, processed_at) VALUES ($1,$2,$3,$4,$5,'completed',$6,$6,now())", [t, p.id, amount, reason, back, c.sub]);
    await post(db, t, { debit: 'receivable', credit: LEDGER[back], amount, student_id: p.student_id, invoice_id: p.invoice_id, payment_id: p.id, memo: `Refunded ${amount} of ${p.payment_no}: ${reason}`, by: c.sub });
    await tell(db, t, 'fees.reversed', { student_id: p.student_id, invoice_no: inv.invoice_no, amount, kind: 'refund', reason });
    await audit(db, t, c.sub, 'fees.payment.refunded', { payment_no: p.payment_no, invoice_no: inv.invoice_no, student_id: p.student_id, amount, reason, partial: !full });
    return this.one(db, p.id);
  }

  // ================= one payment for several invoices =================

  /**
   * One amount of money for several invoices of one student, spread over them oldest due date first (or over the ones chosen).
   * It is kept as one payment per invoice (each with its own receipt) tied together by a group, so every invoice, receipt and
   * reversal keeps working as before. The parts are accepted, refused or taken back together.
   */
  recordGroup(c: JwtClaims, d: Row) {
    return inTenant(this.pool, c, async (db, t) => {
      assertStaff(c);
      if (!UUID.test(String(d.student_id))) throw notFound('Student');
      const key = d.idempotency_key ? String(d.idempotency_key) : null;
      if (key) {                                              // the same button pressed twice: the second press gets the first answer
        await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`group:${t}:${key}`]);
        const done = (await db.query('SELECT group_id FROM payments WHERE idempotency_key=$1 AND group_id IS NOT NULL', [`${key}#1`])).rows[0];
        if (done) return this.groupOf(db, done.group_id);
      }
      const want: string[] | null = Array.isArray(d.invoice_ids) && d.invoice_ids.length ? [...new Set<string>(d.invoice_ids)] : null;
      if (want && want.some((x) => !UUID.test(x))) throw notFound('Invoice');
      const args: unknown[] = [d.student_id]; const scope = branchWhere(c, 'i.student_id', args);
      let filter = '';
      if (want) { args.push(want); filter = `AND i.id = ANY($${args.length})`; }
      const invoices = (await db.query(
        `SELECT i.id, i.student_id, i.invoice_no, i.balance, i.status FROM invoices i WHERE i.student_id=$1 AND i.status IN ('issued','partially_paid') ${filter} AND ${scope}
          ORDER BY i.due_date, i.invoice_no FOR UPDATE OF i`, args)).rows;
      if (want && invoices.length !== want.length) throw new AppError('INVOICE_NOT_PAYABLE', 422, 'One of the chosen invoices is not open for payment');
      if (!invoices.length) throw new AppError('NO_OPEN_INVOICES', 422, 'This student has no invoice waiting for payment');
      const group = randomUUID();
      const total = toPaisa(d.amount);
      if (total <= 0) throw bad('amount', 'Enter an amount above zero');
      let left = total; const ids: string[] = []; let seq = 0;
      for (const i of invoices) {
        if (left <= 0) break;
        const pending = (await db.query("SELECT coalesce(sum(amount),0)::text AS n FROM payments WHERE invoice_id=$1 AND status='pending_verification'", [i.id])).rows[0].n;
        const open = toPaisa(i.balance) - toPaisa(pending);
        if (open <= 0) continue;
        const part = Math.min(left, open); left -= part; seq++;
        ids.push(await this.create(db, t, c, i, { ...d, amount: fromPaisa(part), idempotency_key: key ? `${key}#${seq}` : null, group_id: group, group_seq: seq }, true));
      }
      if (left > 0) throw new AppError('PAYMENT_EXCEEDS_DUE', 422, `Only ${fromPaisa(total - left)} is open on these invoices`);
      if (hasPermission(c.perms ?? [], 'fees.payment.approve')) for (const id of ids) if ((await this.one(db, id)).status === 'pending_verification') await this.complete(db, t, c.sub, id);
      await audit(db, t, c.sub, 'fees.payment.group', { group_id: group, student_id: d.student_id, amount: fromPaisa(total), invoices: ids.length });
      return this.groupOf(db, group);
    });
  }

  private async groupParts(db: PoolClient, c: JwtClaims, groupId: string) {
    const args: unknown[] = [UUID.test(groupId) ? groupId : NONE];
    const parts = (await db.query(`SELECT p.id, p.status FROM payments p WHERE p.group_id=$1 AND ${branchWhere(c, 'p.student_id', args)} ORDER BY p.group_seq FOR UPDATE OF p`, args)).rows;
    if (!parts.length) throw notFound('Payment');
    return parts as { id: string; status: string }[];
  }

  private async groupOf(db: PoolClient, groupId: string) {
    const parts = (await db.query(`SELECT ${PAYMENT_COLS}, r.receipt_no, i.invoice_no FROM payments p JOIN invoices i ON i.id=p.invoice_id LEFT JOIN receipts r ON r.payment_id=p.id WHERE p.group_id=$1 ORDER BY p.group_seq`, [groupId])).rows;
    const total = parts.reduce((n: number, p: Row) => n + toPaisa(p.amount), 0);
    return { group_id: groupId, student_id: parts[0]?.student_id, method: parts[0]?.method, transaction_ref: parts[0]?.transaction_ref, total: fromPaisa(total), status: parts.every((p: Row) => p.status === parts[0].status) ? parts[0].status : 'mixed', payments: parts };
  }

  verifyGroup(c: JwtClaims, groupId: string) {
    return inTenant(this.pool, c, async (db, t) => {
      assertStaff(c);
      const parts = await this.groupParts(db, c, groupId);
      if (parts.some((p) => p.status !== 'pending_verification')) throw new AppError('PAYMENT_ALREADY_DECIDED', 409, 'This payment is already decided');
      for (const p of parts) await this.complete(db, t, c.sub, p.id);
      return this.groupOf(db, groupId);
    });
  }

  rejectGroup(c: JwtClaims, groupId: string, note: string) {
    return inTenant(this.pool, c, async (db, t) => {
      assertStaff(c);
      const parts = await this.groupParts(db, c, groupId);
      if (parts.some((p) => p.status !== 'pending_verification')) throw new AppError('PAYMENT_ALREADY_DECIDED', 409, 'This payment is already decided');
      for (const part of parts) {
        await db.query("UPDATE payments SET status='failed', verified_by=$2, verified_at=now(), verification_note=$3, updated_at=now() WHERE id=$1", [part.id, c.sub, note]);
        const p = await this.one(db, part.id);
        const no = (await db.query('SELECT invoice_no FROM invoices WHERE id=$1', [p.invoice_id])).rows[0].invoice_no;
        await tell(db, t, 'fees.rejected', { student_id: p.student_id, invoice_no: no, amount: p.amount, reason: note });
        await audit(db, t, c.sub, 'fees.payment.rejected', { payment_no: p.payment_no, invoice_no: no, student_id: p.student_id, amount: p.amount, reason: note });
      }
      return this.groupOf(db, groupId);
    });
  }

  reverseGroup(c: JwtClaims, groupId: string, kind: 'mistake' | 'refund', reason: string, method?: string) {
    return inTenant(this.pool, c, async (db, t) => {
      assertStaff(c);
      const parts = (await this.groupParts(db, c, groupId)).filter((p) => p.status === 'completed' || (kind === 'refund' && p.status === 'partially_refunded'));
      if (!parts.length) throw new AppError('PAYMENT_NOT_REVERSIBLE', 409, 'No accepted payment in this group can be taken back');
      for (const p of parts) await this.reverseIn(db, t, c, p.id, kind, reason, undefined, method);
      return this.groupOf(db, groupId);
    });
  }

  /** One receipt page for a combined payment: every invoice it paid, with each receipt number. */
  groupReceipt(c: JwtClaims, groupId: string) {
    return inTenant(this.pool, c, async (db) => {
      assertStaff(c);
      await this.groupParts(db, c, groupId);
      const g = await this.groupOf(db, groupId);
      const who = (await db.query('SELECT full_name, student_code FROM student_refs WHERE student_id=$1', [g.student_id])).rows[0];
      const rows = (await db.query(
        `SELECT p.payment_no, p.amount::text AS amount, p.status, p.invoice_id, i.invoice_no, i.balance::text AS invoice_balance, r.receipt_no, r.issued_at,
                (SELECT string_agg(it.description, ', ') FROM invoice_items it WHERE it.invoice_id=i.id AND it.item_type NOT IN ('discount','late_fee','waiver')) AS description
           FROM payments p JOIN invoices i ON i.id=p.invoice_id LEFT JOIN receipts r ON r.payment_id=p.id WHERE p.group_id=$1 ORDER BY p.group_seq`, [groupId])).rows;
      return { group_id: groupId, student_name: who?.full_name, student_code: who?.student_code, method: g.method, transaction_ref: g.transaction_ref, total: g.total, status: g.status, issued_at: rows.find((x) => x.issued_at)?.issued_at ?? null, parts: rows };
    });
  }

  list(c: JwtClaims, q: Row = {}) {
    return inTenant(this.pool, c, async (db) => {
      assertStaff(c);
      const cursor = q.paging === 'cursor';
      const p = cursor ? ({ page: 1, limit: 0, offset: 0 }) : parsePage(q, 100); const args: unknown[] = []; const where = [branchWhere(c, 'p.student_id', args)];
      if (q.status === 'decided') where.push("p.status IN ('completed','cancelled','refunded','partially_refunded')");
      else if (q.status) { args.push(String(q.status)); where.push(`p.status=$${args.length}`); }
      if (q.method) { args.push(String(q.method)); where.push(`p.method=$${args.length}`); }
      if (q.student_id) { if (!UUID.test(String(q.student_id))) return cursor ? { data: [], meta: { limit: 0, has_more: false, next_cursor: null } } : paged([], 0, parsePage(q)); args.push(String(q.student_id)); where.push(`p.student_id=$${args.length}`); }
      if (q.from && /^\d{4}-\d{2}-\d{2}$/.test(String(q.from))) { args.push(String(q.from)); where.push(`p.created_at >= ($${args.length}::date::timestamp AT TIME ZONE 'Asia/Dhaka')`); }
      if (q.to && /^\d{4}-\d{2}-\d{2}$/.test(String(q.to))) { args.push(String(q.to)); where.push(`p.created_at < (($${args.length}::date + 1)::timestamp AT TIME ZONE 'Asia/Dhaka')`); }
      if (q.q && String(q.q).trim()) {
        const raw = String(q.q).trim(); args.push(`%${raw.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`); const like = args.length; args.push(raw); const ex = args.length;
        where.push(`(p.student_id = ANY(ARRAY(SELECT student_id FROM student_refs WHERE lower(full_name) LIKE $${like} OR lower(student_code) LIKE $${like})) OR p.transaction_ref = $${ex} OR p.payment_no = $${ex})`);
      }
      if (cursor) {
        const k = parseKeyset(q, 100); const w2 = [...where]; const order = keysetWhere(k, args, w2, 'p.created_at', 'p.id');
        const rows = (await db.query(
          `SELECT ${PAYMENT_COLS}, p.created_at::text AS _ts, r.receipt_no, s.full_name AS student_name, s.student_code, i.invoice_no, i.balance AS invoice_balance
             FROM payments p JOIN invoices i ON i.id=p.invoice_id LEFT JOIN receipts r ON r.payment_id=p.id LEFT JOIN student_refs s ON s.student_id=p.student_id
            WHERE ${w2.join(' AND ')} ${order}`, args)).rows;
        return keysetPage(rows, k);
      }
      const total = (await db.query(`SELECT count(*)::int n FROM (SELECT 1 FROM payments p WHERE ${where.join(' AND ')} LIMIT 10001) c`, args)).rows[0].n;
      const rows = (await db.query(
        `SELECT ${PAYMENT_COLS}, r.receipt_no, s.full_name AS student_name, s.student_code, i.invoice_no, i.balance AS invoice_balance
           FROM payments p JOIN invoices i ON i.id=p.invoice_id LEFT JOIN receipts r ON r.payment_id=p.id LEFT JOIN student_refs s ON s.student_id=p.student_id
          WHERE ${where.join(' AND ')} ORDER BY (p.status='pending_verification') DESC, p.created_at DESC LIMIT ${p.limit} OFFSET ${p.offset}`, args)).rows;
      return paged(rows, total, p);
    });
  }

  /** What a printed receipt shows. Staff see any receipt of the center; students and guardians only their own. */
  receipt(c: JwtClaims, paymentId: string, own: boolean) {
    return inTenant(this.pool, c, async (db) => {
      const args: unknown[] = [UUID.test(paymentId) ? paymentId : NONE];
      let scope: string;
      if (own) { args.push(ownStudents(c)); scope = `p.student_id = ANY($${args.length})`; } else { assertStaff(c); scope = branchWhere(c, 'p.student_id', args); }
      const r = (await db.query(
        `SELECT r.receipt_no, r.issued_at, p.amount, p.method, p.status, p.transaction_ref, p.payment_no, i.invoice_no, i.total AS invoice_total, i.balance AS invoice_balance,
                (SELECT string_agg(it.description, ', ') FROM invoice_items it WHERE it.invoice_id=i.id AND it.item_type NOT IN ('discount','late_fee','waiver')) AS description, s.full_name AS student_name, s.student_code
           FROM payments p JOIN receipts r ON r.payment_id=p.id JOIN invoices i ON i.id=p.invoice_id LEFT JOIN student_refs s ON s.student_id=p.student_id
          WHERE p.id=$1 AND ${scope}`, args)).rows[0];
      if (!r) throw notFound('Receipt');
      return r;
    });
  }

  /** The signed-in student's or guardian's own invoices and payments, and where to pay.
   *  Both lists are paged (`limit` ≤ 50, `invoices_page`, `payments_page`); without `limit` the older fixed sizes are used.
   *  The amount due is summed in SQL over every open invoice, not over the page that happens to be loaded. */
  mine(c: JwtClaims, q: Record<string, string | undefined> = {}) {
    return inTenant(this.pool, c, async (db) => {
      const ids = ownStudents(c);
      const sized = q.limit !== undefined; const lim = sized ? Math.min(50, Math.max(1, Number(q.limit) || 5)) : 0;
      const ip = Math.max(1, Number(q.invoices_page ?? 1) || 1); const pp = Math.max(1, Number(q.payments_page ?? 1) || 1);
      if ((Math.max(ip, pp) - 1) * (lim || 1) > 10000) throw new AppError('PAGE_TOO_DEEP', 422, 'Use a smaller page number.');
      const invoices = (await db.query(
        `SELECT ${INVOICE_COLS}, s.full_name AS student_name FROM invoices i LEFT JOIN student_refs s ON s.student_id=i.student_id
          WHERE i.student_id = ANY($1) AND i.status <> 'void' ORDER BY (i.status='paid'), i.due_date, i.invoice_no, i.id LIMIT ${sized ? lim + 1 : 100} OFFSET ${sized ? (ip - 1) * lim : 0}`, [ids])).rows.map(withOverdue);
      const payments = (await db.query(
        `SELECT ${PAYMENT_COLS}, r.receipt_no, i.invoice_no FROM payments p JOIN invoices i ON i.id=p.invoice_id LEFT JOIN receipts r ON r.payment_id=p.id
          WHERE p.student_id = ANY($1) AND (p.method <> 'sslcommerz' OR p.status = 'pending_verification' OR r.id IS NOT NULL) ORDER BY p.created_at DESC, p.id LIMIT ${sized ? lim + 1 : 50} OFFSET ${sized ? (pp - 1) * lim : 0}`, [ids])).rows;
      const due = (await db.query("SELECT COALESCE(sum(balance),0)::text AS d FROM invoices WHERE student_id = ANY($1) AND status NOT IN ('void','paid')", [ids])).rows[0].d;
      const students = (await db.query('SELECT s.student_id AS id, s.full_name AS name FROM student_refs s WHERE s.student_id = ANY($1) AND NOT s.deleted ORDER BY s.full_name', [ids])).rows;
      const cut = <T,>(rows: T[], page: number) => (sized ? { rows: rows.slice(0, lim), meta: { page, limit: lim, has_more: rows.length > lim } } : { rows, meta: { page: 1, limit: rows.length, has_more: false } });
      const inv = cut(invoices, ip); const pay = cut(payments, pp);
      return { total_due: fromPaisa(toPaisa(due)), invoices: inv.rows, invoices_meta: inv.meta, payments: pay.rows, payments_meta: pay.meta, students, pay_to: await this.account(db) };
    });
  }
}
