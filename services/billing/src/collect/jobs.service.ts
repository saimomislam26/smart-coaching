import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { fromPaisa, toPaisa, withTenant, withTransaction } from '../lib';
import { PG_POOL } from '../fees/fee-plans.service';
import { post, tell, today } from './common';
import { InvoicesService } from './invoices.service';
import { OnlineService } from './online.service';

const PENDING = "coalesce((SELECT sum(p.amount) FROM payments p WHERE p.invoice_id=i.id AND p.status='pending_verification'), 0)";
export interface RunResult { invoices_created: number; late_fees_added: number; overdue_notices: number }

/**
 * The work nobody should have to remember: the month's invoices (when the center switched that on), late fees, and one message about
 * each overdue invoice. Every part can run again and again without doing anything twice.
 */
@Injectable()
export class JobsService {
  private timer?: NodeJS.Timeout;
  constructor(@Inject(PG_POOL) private pool: Pool, @Inject(InvoicesService) private invoices: InvoicesService, @Inject(OnlineService) private online: OnlineService) {}

  async runTenant(db: PoolClient, t: string, now = today()): Promise<RunResult> {
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`invoices:${t}`]);
    const s = (await db.query('SELECT auto_invoice, invoice_day FROM billing_settings WHERE tenant_id=$1', [t])).rows[0];
    const created = s?.auto_invoice && Number(now.slice(8)) >= s.invoice_day ? (await this.invoices.generateMonth(db, t, null, now.slice(0, 7))).created : 0;
    return { invoices_created: created, late_fees_added: await this.lateFees(db, t, now), overdue_notices: await this.overdue(db, t, now) };
  }

  /** Flat and percentage fees are added once; a per-day fee grows daily, up to the size of the fee itself. */
  private async lateFees(db: PoolClient, t: string, now: string): Promise<number> {
    const rows = (await db.query(
      `SELECT i.id, i.invoice_no, i.student_id, i.subtotal, i.discount_total, i.late_fee_total, i.balance, ${PENDING}::text AS pending,
              ($1::date - (i.due_date + f.grace_days)) AS days_late, f.late_fee_type, f.late_fee_value
         FROM invoices i JOIN fee_assignments a ON a.id=i.fee_assignment_id JOIN fee_plans f ON f.id=a.fee_plan_id
        WHERE i.status IN ('issued','partially_paid') AND f.late_fee_type <> 'none' AND i.due_date + f.grace_days < $1::date
        FOR UPDATE OF i`, [now])).rows;
    let added = 0;
    for (const i of rows) {
      if (toPaisa(i.pending) >= toPaisa(i.balance)) continue;                 // fully paid and only waiting to be checked
      if (i.late_fee_type !== 'per_day' && toPaisa(i.late_fee_total) > 0) continue;
      const net = toPaisa(i.subtotal) - toPaisa(i.discount_total);
      const target = i.late_fee_type === 'flat' ? toPaisa(i.late_fee_value)
        : i.late_fee_type === 'percent' ? Math.round((net * toPaisa(i.late_fee_value)) / 10000)
          : Math.min(net, toPaisa(i.late_fee_value) * Number(i.days_late));
      const extra = target - toPaisa(i.late_fee_total);
      if (extra <= 0) continue;
      const money = fromPaisa(extra);
      await db.query('UPDATE invoices SET late_fee_total = late_fee_total + $2::numeric, total = total + $2::numeric, updated_at=now() WHERE id=$1', [i.id, money]);
      await db.query("UPDATE installments SET amount = amount + $2::numeric, status = CASE WHEN status='paid' THEN 'partial' ELSE status END WHERE id=(SELECT id FROM installments WHERE invoice_id=$1 ORDER BY seq DESC LIMIT 1)", [i.id, money]);
      await db.query("INSERT INTO invoice_items(tenant_id, invoice_id, item_type, description, unit_amount, amount) VALUES ($1,$2,'late_fee','Late fee',$3,$3)", [t, i.id, money]);
      await post(db, t, { debit: 'receivable', credit: 'late_fee_income', amount: money, student_id: i.student_id, invoice_id: i.id, memo: `${i.invoice_no}: late fee`, by: null });
      added++;
    }
    return added;
  }

  private async overdue(db: PoolClient, t: string, now: string): Promise<number> {
    const rows = (await db.query(
      `UPDATE invoices i SET overdue_notified_at=now()
        WHERE i.status IN ('issued','partially_paid') AND i.due_date < $1::date AND i.overdue_notified_at IS NULL AND ${PENDING} < i.balance
        RETURNING i.invoice_no, i.student_id, i.balance, i.late_fee_total, to_char(i.due_date,'YYYY-MM-DD') AS due_date`, [now])).rows;
    for (const i of rows) await tell(db, t, 'fees.overdue', { student_id: i.student_id, invoice_no: i.invoice_no, amount: i.balance, late_fee: i.late_fee_total, due_date: i.due_date });
    return rows.length;
  }

  /** Every center that bills, one transaction each, so one failure does not stop the others. */
  async runAll(onError: (tenantId: string, e: unknown) => void = () => undefined) {
    const tenants = await withTransaction(this.pool, async (db) => {
      await db.query("SELECT set_config('app.billing_job', 'on', true)");
      return (await db.query('SELECT tenant_id FROM billing_settings')).rows.map((r) => r.tenant_id as string);
    });
    for (const t of tenants) {
      await this.online.reconcile(t).catch((e) => onError(t, e));             // before late fees, so money already paid is counted
      await withTenant(this.pool, t, (db) => this.runTenant(db, t)).catch((e) => onError(t, e));
    }
  }

  /** Shortly after start, then every hour. */
  start(onError: (tenantId: string, e: unknown) => void) {
    const run = () => void this.runAll(onError).catch((e) => onError('*', e));
    setTimeout(run, 15_000).unref();
    this.timer = setInterval(run, 3600_000);
  }
  stop() { if (this.timer) clearInterval(this.timer); }
}
