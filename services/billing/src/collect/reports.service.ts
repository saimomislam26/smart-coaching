import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { COUNT_CAP, JwtClaims, paged, parsePage } from '../lib';
import { PG_POOL } from '../fees/fee-plans.service';
import { Row, assertStaff, audit, bad, branchWhere, inTenant, today } from './common';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const OPEN = "i.status IN ('issued','partially_paid')";
/** Money received counts payments that are complete; reversed and failed ones are left out. */
const RECEIVED = "p.status IN ('completed','partially_refunded')";
const PAID_AT = 'coalesce(p.paid_at, p.verified_at, p.created_at)';

/** Numbers for the owner's money screens (M8). Everything is read-only and limited to the staff member's branches. */
@Injectable()
export class ReportsService {
  constructor(@Inject(PG_POOL) private pool: Pool) {}

  /** The billing dashboard: this month at a glance, six months of invoiced vs received, who owes how long, and the biggest dues. */
  overview(c: JwtClaims) {
    return inTenant(this.pool, c, async (db) => {
      assertStaff(c);
      const month = today().slice(0, 7); const start = `${month}-01`;
      const ia: unknown[] = [start, today()]; const iw = branchWhere(c, 'i.student_id', ia);
      const t = (await db.query(
        `SELECT coalesce(sum(i.total) FILTER (WHERE i.status <> 'void' AND i.issue_date >= $1::date),0)::numeric(14,2)::text AS invoiced_this_month,
                coalesce(sum(i.balance) FILTER (WHERE ${OPEN}),0)::numeric(14,2)::text AS outstanding,
                coalesce(sum(i.balance) FILTER (WHERE ${OPEN} AND i.due_date < $2::date),0)::numeric(14,2)::text AS overdue,
                count(*) FILTER (WHERE ${OPEN} AND i.due_date < $2::date)::int AS overdue_count,
                count(*) FILTER (WHERE ${OPEN})::int AS open_count
           FROM invoices i WHERE ${iw}`, ia)).rows[0];
      const pa: unknown[] = [start]; const pw = branchWhere(c, 'p.student_id', pa);
      const p = (await db.query(
        `SELECT coalesce(sum(p.amount - p.refunded_total) FILTER (WHERE ${RECEIVED} AND ${PAID_AT} >= $1::date),0)::numeric(14,2)::text AS collected_this_month,
                coalesce(sum(p.amount) FILTER (WHERE p.status='pending_verification'),0)::numeric(14,2)::text AS waiting_check,
                count(*) FILTER (WHERE p.status='pending_verification')::int AS waiting_count
           FROM payments p WHERE ${pw}`, pa)).rows[0];
      const ma: unknown[] = [start]; const mi = branchWhere(c, 'i.student_id', ma);
      const invoiced = (await db.query(
        `SELECT to_char(date_trunc('month', i.issue_date),'YYYY-MM') AS month, sum(i.total)::numeric(14,2)::text AS amount
           FROM invoices i WHERE i.status <> 'void' AND i.issue_date >= ($1::date - interval '5 months') AND ${mi} GROUP BY 1`, ma)).rows;
      const ma2: unknown[] = [start]; const mp = branchWhere(c, 'p.student_id', ma2);
      const received = (await db.query(
        `SELECT to_char(date_trunc('month', ${PAID_AT}),'YYYY-MM') AS month, sum(p.amount - p.refunded_total)::numeric(14,2)::text AS amount
           FROM payments p WHERE ${RECEIVED} AND ${PAID_AT} >= ($1::date - interval '5 months') AND ${mp} GROUP BY 1`, ma2)).rows;
      const monthly: { month: string; invoiced: string; collected: string }[] = [];
      for (let k = 5; k >= 0; k--) {
        const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 - k, 1)).toISOString().slice(0, 7);
        monthly.push({ month: d, invoiced: invoiced.find((r) => r.month === d)?.amount ?? '0.00', collected: received.find((r) => r.month === d)?.amount ?? '0.00' });
      }
      const ba: unknown[] = [start]; const bw = branchWhere(c, 'p.student_id', ba);
      const by_method = (await db.query(
        `SELECT p.method, sum(p.amount - p.refunded_total)::numeric(14,2)::text AS amount, count(*)::int AS count FROM payments p
          WHERE ${RECEIVED} AND ${PAID_AT} >= $1::date AND ${bw} GROUP BY p.method ORDER BY sum(p.amount - p.refunded_total) DESC`, ba)).rows;
      const aa: unknown[] = [today()]; const aw = branchWhere(c, 'i.student_id', aa);
      const aging = (await db.query(
        `SELECT CASE WHEN i.due_date >= $1::date THEN 'not_due' WHEN $1::date - i.due_date <= 30 THEN 'd1_30' WHEN $1::date - i.due_date <= 60 THEN 'd31_60' ELSE 'd61_plus' END AS bucket,
                sum(i.balance)::numeric(14,2)::text AS amount, count(*)::int AS count
           FROM invoices i WHERE ${OPEN} AND ${aw} GROUP BY 1`, aa)).rows;
      const order = ['not_due', 'd1_30', 'd31_60', 'd61_plus'];
      const ta: unknown[] = [today()]; const tw = branchWhere(c, 'i.student_id', ta);
      const top_dues = (await db.query(
        `SELECT i.student_id, s.full_name AS student_name, s.student_code, sum(i.balance)::numeric(14,2)::text AS balance, count(*)::int AS invoices,
                to_char(min(i.due_date),'YYYY-MM-DD') AS oldest_due, greatest(0, $1::date - min(i.due_date))::int AS days_overdue
           FROM invoices i LEFT JOIN student_refs s ON s.student_id=i.student_id WHERE ${OPEN} AND ${tw}
          GROUP BY i.student_id, s.full_name, s.student_code ORDER BY sum(i.balance) DESC, min(i.due_date) LIMIT 10`, ta)).rows;
      const invoicedN = Number(t.invoiced_this_month); const collectedN = Number(p.collected_this_month);
      return {
        as_of: today(),
        totals: { ...t, ...p, collection_rate_pct: invoicedN > 0 ? Math.min(100, Math.round((collectedN / invoicedN) * 100)) : null },
        monthly, by_method,
        aging: order.map((b) => aging.find((r) => r.bucket === b) ?? { bucket: b, amount: '0.00', count: 0 }),
        top_dues,
      };
    });
  }

  private range(q: Row) {
    const to = q.to && DATE.test(q.to) ? q.to : today();
    const from = q.from && DATE.test(q.from) ? q.from : `${to.slice(0, 7)}-01`;
    if (from > to) throw bad('from', 'The start date is after the end date');
    if ((Date.parse(to) - Date.parse(from)) / 86_400_000 > 400) throw bad('from', 'Choose at most about a year');
    return { from, to };
  }

  /**
   * Money by batch or by subject for invoices issued in a period: gross, discounts, forgiven, net billed and what has been paid so far.
   * Billing keeps only ids (names live in Core), so rows carry `id`; a one-off invoice has no batch and is grouped as id null.
   * A subject-based invoice is split equally between its subjects.
   */
  revenue(c: JwtClaims, q: Row) {
    return inTenant(this.pool, c, async (db) => {
      assertStaff(c);
      const { from, to } = this.range(q);
      const by = q.by === 'subject' ? 'subject' : 'batch';
      const args: unknown[] = [from, to]; const w = branchWhere(c, 'i.student_id', args);
      const cols = (share: string) => `count(*)::int AS invoices,
        round(sum(i.subtotal ${share}),2)::text AS billed, round(sum(i.discount_total ${share}),2)::text AS discounts, round(sum(i.waiver_total ${share}),2)::text AS forgiven,
        round(sum(i.total ${share}),2)::text AS net, round(sum(i.paid_total ${share}),2)::text AS collected`;
      const base = `FROM invoices i LEFT JOIN fee_assignments a ON a.id=i.fee_assignment_id LEFT JOIN enrollment_refs e ON e.enrollment_id=a.enrollment_id
          WHERE i.status <> 'void' AND i.issue_date >= $1::date AND i.issue_date <= $2::date AND ${w}`;
      const rows = by === 'batch'
        ? (await db.query(`SELECT e.batch_id AS id, ${cols('')} ${base} GROUP BY e.batch_id ORDER BY sum(i.total) DESC`, args)).rows
        : (await db.query(
          `SELECT x.id, count(*)::int AS invoices, round(sum(x.subtotal),2)::text AS billed, round(sum(x.discount_total),2)::text AS discounts, round(sum(x.waiver_total),2)::text AS forgiven,
                  round(sum(x.total),2)::text AS net, round(sum(x.paid_total),2)::text AS collected
             FROM (SELECT s.id, i.subtotal / s.n AS subtotal, i.discount_total / s.n AS discount_total, i.waiver_total / s.n AS waiver_total, i.total / s.n AS total, i.paid_total / s.n AS paid_total
                     ${base.replace('WHERE', 'CROSS JOIN LATERAL (SELECT u AS id, greatest(1, cardinality(e.subject_ids)) AS n FROM unnest(CASE WHEN cardinality(e.subject_ids) > 0 THEN e.subject_ids ELSE ARRAY[NULL::uuid] END) u) s WHERE')}) x
            GROUP BY x.id ORDER BY sum(x.total) DESC`, args)).rows;
      return { from, to, by, rows };
    });
  }

  /** Cash summary of a period: money received and given back by way (cash, bKash, …), what is left, and the discounts and forgiven amounts of invoices issued. */
  cash(c: JwtClaims, q: Row) {
    return inTenant(this.pool, c, async (db) => {
      assertStaff(c);
      const { from, to } = this.range(q);
      const pa: unknown[] = [from, to]; const pw = branchWhere(c, 'p.student_id', pa);
      const received = (await db.query(
        `SELECT p.method, sum(p.amount)::numeric(14,2)::text AS amount, count(*)::int AS count FROM payments p
          WHERE ${RECEIVED} AND ${PAID_AT} >= $1::date AND ${PAID_AT} < ($2::date + 1) AND ${pw} GROUP BY p.method ORDER BY p.method`, pa)).rows;
      const ra: unknown[] = [from, to]; const rw = branchWhere(c, 'p.student_id', ra);
      const refunded = (await db.query(
        `SELECT r.method, sum(r.amount)::numeric(14,2)::text AS amount, count(*)::int AS count FROM refunds r JOIN payments p ON p.id=r.payment_id
          WHERE r.status='completed' AND coalesce(r.processed_at, r.created_at) >= $1::date AND coalesce(r.processed_at, r.created_at) < ($2::date + 1) AND ${rw} GROUP BY r.method ORDER BY r.method`, ra)).rows;
      const ia: unknown[] = [from, to]; const iw = branchWhere(c, 'i.student_id', ia);
      const inv = (await db.query(
        `SELECT coalesce(sum(i.discount_total),0)::numeric(14,2)::text AS discounts, coalesce(sum(i.waiver_total),0)::numeric(14,2)::text AS forgiven, coalesce(sum(i.total),0)::numeric(14,2)::text AS billed
           FROM invoices i WHERE i.status <> 'void' AND i.issue_date >= $1::date AND i.issue_date <= $2::date AND ${iw}`, ia)).rows[0];
      const sum = (rows: Row[]) => rows.reduce((n, r) => n + Math.round(Number(r.amount) * 100), 0);
      const ways = [...new Set([...received.map((r) => r.method), ...refunded.map((r) => r.method)])].sort();
      const by_method = ways.map((m) => {
        const rec = Math.round(Number(received.find((r) => r.method === m)?.amount ?? 0) * 100); const ref = Math.round(Number(refunded.find((r) => r.method === m)?.amount ?? 0) * 100);
        return { method: m, received: (rec / 100).toFixed(2), refunded: (ref / 100).toFixed(2), net: ((rec - ref) / 100).toFixed(2) };
      });
      const rec = sum(received); const ref = sum(refunded);
      return { from, to, by_method, totals: { received: (rec / 100).toFixed(2), refunded: (ref / 100).toFixed(2), net: ((rec - ref) / 100).toFixed(2), ...inv } };
    });
  }

  /** Writes the audit line for a report that was downloaded or printed (the file itself is made in the browser). */
  exported(c: JwtClaims, d: { report: string; rows: number; format: string }) {
    return inTenant(this.pool, c, async (db, t) => {
      assertStaff(c);
      await audit(db, t, c.sub, 'fees.report.exported', { report: d.report, rows: d.rows, format: d.format });
      return { ok: true };
    });
  }

  /** `q` finds a student by name or code, or an invoice / payment number. */
  private search(q: Row, args: unknown[], where: string[], studentCol: string, noCol: string, exact = false) {
    const raw = String(q.q ?? '').trim(); if (!raw) return;
    args.push(`%${raw.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`); const like = args.length;
    const by = exact ? (args.push(raw), `${noCol} = $${args.length}`) : `lower(${noCol}) LIKE $${like} ESCAPE '\\'`;
    where.push(`(${studentCol} = ANY(ARRAY(SELECT student_id FROM student_refs WHERE lower(full_name) LIKE $${like} ESCAPE '\\' OR lower(student_code) LIKE $${like} ESCAPE '\\')) OR ${by})`);
  }

  private static readonly COLLECTION_COLS = `p.payment_no, to_char(${PAID_AT},'YYYY-MM-DD') AS date, s.full_name AS student_name, s.student_code, p.method, p.channel, p.amount::text AS amount, p.refunded_total::text AS refunded, p.status, p.transaction_ref,
                (SELECT string_agg(i.invoice_no, ' ') FROM payment_allocations a JOIN invoices i ON i.id=a.invoice_id WHERE a.payment_id=p.id) AS invoices`;
  private static readonly DUES_COLS = `i.invoice_no, s.full_name AS student_name, s.student_code, s.primary_guardian_phone AS guardian_phone,
                (SELECT string_agg(it.description, ', ') FROM invoice_items it WHERE it.invoice_id=i.id AND it.item_type NOT IN ('discount','late_fee','waiver')) AS description,
                to_char(i.due_date,'YYYY-MM-DD') AS due_date, i.total::text AS total, i.paid_total::text AS paid_total, i.balance::text AS balance, greatest(0, $1::date - i.due_date)::int AS days_overdue`;

  /**
   * Payments received in a period. With `limit` (+ `page`, `q`) it is a page for the screen: the sum is worked out in the database over every match,
   * the count stops at 10 000. Without `limit` it is the plain list (at most 5 000).
   */
  collections(c: JwtClaims, q: Row) {
    return inTenant(this.pool, c, async (db) => {
      assertStaff(c);
      const { from, to } = this.range(q);
      const args: unknown[] = [from, to]; const where = [RECEIVED, `${PAID_AT} >= $1::date`, `${PAID_AT} < ($2::date + 1)`, branchWhere(c, 'p.student_id', args)];
      this.search(q, args, where, 'p.student_id', 'p.payment_no', true);
      const from_ = `FROM payments p LEFT JOIN student_refs s ON s.student_id=p.student_id WHERE ${where.join(' AND ')}`;
      if (q.limit === undefined) {
        const rows = (await db.query(`SELECT ${ReportsService.COLLECTION_COLS} ${from_} ORDER BY ${PAID_AT}, p.payment_no LIMIT 5000`, args)).rows;
        const total = rows.reduce((n, r) => n + Math.round((Number(r.amount) - Number(r.refunded)) * 100), 0);
        return { from, to, count: rows.length, total: (total / 100).toFixed(2), rows };
      }
      const pg = parsePage(q, 50);
      const sum = (await db.query(`SELECT coalesce(sum(p.amount - p.refunded_total),0)::numeric(14,2)::text AS total ${from_}`, args)).rows[0].total;
      const n = (await db.query(`SELECT count(*)::int n FROM (SELECT 1 ${from_} LIMIT 10001) c`, args)).rows[0].n;
      const rows = (await db.query(`SELECT ${ReportsService.COLLECTION_COLS} ${from_} ORDER BY ${PAID_AT}, p.payment_no LIMIT ${pg.limit} OFFSET ${pg.offset}`, args)).rows;
      return { from, to, total: sum, ...paged(rows, n, pg), count: Math.min(n, COUNT_CAP) };
    });
  }

  /** Every invoice still open, oldest first. Same two shapes as `collections`: a page for the screen (`limit`, `page`, `q`) or the plain list (at most 5 000). */
  dues(c: JwtClaims, q: Row = {}) {
    return inTenant(this.pool, c, async (db) => {
      assertStaff(c);
      const args: unknown[] = [today()]; const where = ['$1::date IS NOT NULL', OPEN, branchWhere(c, 'i.student_id', args)];   // $1 (today) is used by the select list; the sum / count queries need it mentioned too
      this.search(q, args, where, 'i.student_id', 'i.invoice_no');
      const from_ = `FROM invoices i LEFT JOIN student_refs s ON s.student_id=i.student_id WHERE ${where.join(' AND ')}`;
      if (q.limit === undefined) {
        const rows = (await db.query(`SELECT ${ReportsService.DUES_COLS} ${from_} ORDER BY i.due_date, i.invoice_no LIMIT 5000`, args)).rows;
        const total = rows.reduce((n, r) => n + Math.round(Number(r.balance) * 100), 0);
        return { as_of: today(), count: rows.length, total: (total / 100).toFixed(2), rows };
      }
      const pg = parsePage(q, 50);
      const sum = (await db.query(`SELECT coalesce(sum(i.balance),0)::numeric(14,2)::text AS total ${from_}`, args)).rows[0].total;
      const n = (await db.query(`SELECT count(*)::int n FROM (SELECT 1 ${from_} LIMIT 10001) c`, args)).rows[0].n;
      const rows = (await db.query(`SELECT ${ReportsService.DUES_COLS} ${from_} ORDER BY i.due_date, i.invoice_no LIMIT ${pg.limit} OFFSET ${pg.offset}`, args)).rows;
      return { as_of: today(), total: sum, ...paged(rows, n, pg), count: Math.min(n, COUNT_CAP) };
    });
  }

  /** The whole dues list as CSV, read 1 000 rows at a time with "after this row" paging (up to 100 000 rows), so memory and query cost stay flat. */
  duesCsv(c: JwtClaims) {
    return inTenant(this.pool, c, async (db, t) => {
      assertStaff(c);
      const out: string[] = []; let last: [string, string] | null = null;
      for (let n = 0; n < 100; n++) {
        const args: unknown[] = [today()]; const where = [OPEN, branchWhere(c, 'i.student_id', args)];
        if (last) { args.push(last[0], last[1]); where.push(`(i.due_date, i.invoice_no) > ($${args.length - 1}::date, $${args.length})`); }
        const rows = (await db.query(`SELECT ${ReportsService.DUES_COLS}, i.due_date::text AS _d FROM invoices i LEFT JOIN student_refs s ON s.student_id=i.student_id WHERE ${where.join(' AND ')} ORDER BY i.due_date, i.invoice_no LIMIT 1000`, args)).rows;
        if (n === 0 && rows.length) out.push(Object.keys(rows[0]).filter((k) => k !== '_d').join(','));
        for (const r of rows) out.push(csvLine(Object.entries(r).filter(([k]) => k !== '_d').map(([, v]) => v)));
        if (rows.length < 1000) break;
        last = [rows[rows.length - 1]._d, rows[rows.length - 1].invoice_no];
      }
      await audit(db, t, c.sub, 'fees.report.exported', { report: 'dues', rows: Math.max(0, out.length - 1), format: 'csv' });
      return out.join('\r\n');
    });
  }

  /** Payments received in a period as CSV, in the same flat 1 000-row steps. */
  collectionsCsv(c: JwtClaims, q: Row) {
    return inTenant(this.pool, c, async (db, t) => {
      assertStaff(c);
      const { from, to } = this.range(q);
      const out: string[] = []; let last: [string, string] | null = null;
      for (let n = 0; n < 100; n++) {
        const args: unknown[] = [from, to]; const where = [RECEIVED, `${PAID_AT} >= $1::date`, `${PAID_AT} < ($2::date + 1)`, branchWhere(c, 'p.student_id', args)];
        if (last) { args.push(last[0], last[1]); where.push(`(${PAID_AT}, p.payment_no) > ($${args.length - 1}::timestamptz, $${args.length})`); }
        const rows = (await db.query(`SELECT ${ReportsService.COLLECTION_COLS}, ${PAID_AT}::text AS _t FROM payments p LEFT JOIN student_refs s ON s.student_id=p.student_id WHERE ${where.join(' AND ')} ORDER BY ${PAID_AT}, p.payment_no LIMIT 1000`, args)).rows;
        if (n === 0 && rows.length) out.push(Object.keys(rows[0]).filter((k) => k !== '_t').join(','));
        for (const r of rows) out.push(csvLine(Object.entries(r).filter(([k]) => k !== '_t').map(([, v]) => v)));
        if (rows.length < 1000) break;
        last = [rows[rows.length - 1]._t, rows[rows.length - 1].payment_no];
      }
      await audit(db, t, c.sub, 'fees.report.exported', { report: 'collections', rows: Math.max(0, out.length - 1), format: 'csv' });
      return out.join('\r\n');
    });
  }
}

/** One CSV line; a cell that starts like a formula is written as text (so Excel does not run it). */
function csvLine(cells: unknown[]): string {
  return cells.map((v) => { const s = String(v ?? ''); return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; }).join(',');
}
