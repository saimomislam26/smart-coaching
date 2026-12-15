import type { Pool, PoolClient } from 'pg';
import { AppError, JwtClaims, enqueueEvent, studentIdFilter, withTenant } from '../lib';

export type Row = Record<string, any>;
/** Schema holding this service's tables: 'public' at runtime; tests point it at a throw-away one. */
export const DB = { schema: 'public' };
export const NONE = '00000000-0000-0000-0000-000000000000';
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const bad = (field: string, message: string) => new AppError('VALIDATION_ERROR', 422, message, [{ field, message }]);
/** "Today" in Bangladesh, as YYYY-MM-DD. */
export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
export const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400_000).toISOString().slice(0, 10);

export function inTenant<T>(pool: Pool, c: JwtClaims, fn: (db: PoolClient, t: string) => Promise<T>): Promise<T> {
  if (!c.tenant_id) throw new AppError('TENANT_ONLY', 403, 'This is for a coaching center account');
  const t = c.tenant_id;
  return withTenant(pool, t, (db) => fn(db, t));
}
/**
 * Students and guardians carry `fees.invoice.read` / `fees.payment.read` too (for their OWN records), so a permission check alone would
 * show them everyone's money. Center-wide endpoints are for staff accounts only.
 */
export function assertStaff(c: JwtClaims) {
  if (c.user_type !== 'staff') throw new AppError('FORBIDDEN', 403, 'This is for center staff');
}
/** The students a student or guardian account may see. */
export function ownStudents(c: JwtClaims): string[] {
  if (c.user_type !== 'student' && c.user_type !== 'guardian') throw new AppError('FORBIDDEN', 403, 'This is for student and guardian accounts');
  return studentIdFilter(c) ?? [];
}
/** SQL condition limiting branch-scoped staff to their branches; `column` is a student id. */
export function branchWhere(c: JwtClaims, column: string, args: unknown[]): string {
  if (!(c.branch_ids ?? []).length) return 'true';
  args.push(c.branch_ids);
  return `EXISTS (SELECT 1 FROM student_refs br WHERE br.student_id = ${column} AND br.branch_id = ANY($${args.length}))`;
}

/** Next number of a kind for this month: INV-202612-00001. The row lock makes two requests take different numbers. */
export async function nextNumber(db: PoolClient, t: string, prefix: 'INV' | 'PAY' | 'RCT'): Promise<string> {
  const month = today().slice(0, 7).replace('-', '');
  const n = (await db.query(
    `INSERT INTO number_sequences(tenant_id, kind, year, last_value) VALUES ($1,$2,$3,1)
     ON CONFLICT (tenant_id, kind, year) DO UPDATE SET last_value = number_sequences.last_value + 1 RETURNING last_value`, [t, prefix, Number(month)])).rows[0].last_value;
  return `${prefix}-${month}-${String(n).padStart(5, '0')}`;
}

/** One business event in the ledger: the same amount debited to one account and credited to another. */
export async function post(db: PoolClient, t: string, e: { debit: string; credit: string; amount: string; student_id: string; invoice_id: string; payment_id?: string; memo: string; by: string | null }) {
  await db.query(
    `INSERT INTO ledger_entries(tenant_id, account, direction, amount, student_id, invoice_id, payment_id, memo, created_by)
     VALUES ($1,$2,'debit',$4,$5,$6,$7,$8,$9), ($1,$3,'credit',$4,$5,$6,$7,$8,$9)`,
    [t, e.debit, e.credit, e.amount, e.student_id, e.invoice_id, e.payment_id ?? null, e.memo, e.by]);
}

/** Undoes every not-yet-undone ledger entry of an invoice or a payment with an opposite entry (the ledger is never edited). */
export async function reverseEntries(db: PoolClient, column: 'invoice_id' | 'payment_id', id: string, memo: string, by: string) {
  await db.query(
    `INSERT INTO ledger_entries(tenant_id, account, direction, amount, student_id, invoice_id, payment_id, memo, created_by, reverses_entry_id)
     SELECT e.tenant_id, e.account, CASE e.direction WHEN 'debit' THEN 'credit' ELSE 'debit' END, e.amount, e.student_id, e.invoice_id, e.payment_id, $2, $3, e.id
       FROM ledger_entries e WHERE e.${column} = $1 AND e.reverses_entry_id IS NULL AND NOT EXISTS (SELECT 1 FROM ledger_entries r WHERE r.reverses_entry_id = e.id)`,
    [id, memo, by]);
}

/** Something a student's family should hear about; Core knows who they are and passes it on to Notify. */
export const tell = (db: PoolClient, t: string, type: 'fees.invoiced' | 'fees.paid' | 'fees.rejected' | 'fees.reversed' | 'fees.overdue', payload: Row) =>
  enqueueEvent(db, { type, tenantId: t, payload: { tenant_id: t, ...payload } }, DB.schema);

/** One line in the center's activity log (kept by Core). */
export const audit = (db: PoolClient, t: string, actorId: string | null, action: string, detail: Row) =>
  enqueueEvent(db, { type: 'audit.recorded', tenantId: t, actorId, payload: { action, detail } }, DB.schema);

/** Remembers that this center bills, so the hourly job looks at it. */
export const registerBilling = (db: PoolClient, t: string) => db.query('INSERT INTO billing_settings(tenant_id) VALUES ($1) ON CONFLICT (tenant_id) DO NOTHING', [t]);
