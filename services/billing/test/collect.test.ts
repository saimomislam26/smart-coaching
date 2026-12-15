import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import 'reflect-metadata';
import * as path from 'node:path';
import { Module, ValidationPipe } from '@nestjs/common';
import { ModulesContainer, NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { loadEnv, runMigrations, AuthModule, JwtVerifier, ProblemFilter, createTestKeys, dispatchEvent, newEventId, withTenant, IS_PUBLIC } from '../src/lib';
import { FeePlansModule } from '../src/fees/fee-plans.module';
import { CollectModule } from '../src/collect/collect.module';
import { DB } from '../src/collect/common';
import { applyDiscounts } from '../src/collect/discounts';
import { projectionHandlers } from '../src/projections';

loadEnv();
const SCHEMA = 'billingtest_collect';
DB.schema = SCHEMA;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${SCHEMA}` });
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let base = ''; let app: any; let sign: Awaited<ReturnType<typeof createTestKeys>>['sign'];
let tenants = 0;
const now = () => new Date().toISOString();
const PORTAL_PERMS = ['fees.invoice.read', 'fees.payment.read'];                      // what the real student / guardian roles carry

type Who = { sub?: string; type?: string; perms?: string[]; students?: string[]; me?: string; branches?: string[] };
/** A fresh center with its own caller helpers. */
function center() {
  const t = `33333333-3333-4333-8333-${String(++tenants).padStart(12, '0')}`;
  const call = async (method: string, p: string, body?: unknown, who: Who = {}) => {
    const token = await sign({ sub: who.sub ?? id(1), tenant_id: t, user_type: (who.type ?? 'staff') as any, perms: who.perms ?? ['fees.*'], linked_student_ids: who.students, profile_ref_id: who.me, branch_ids: who.branches });
    const r = await fetch(`${base}/billing${p}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { s: r.status, b: r.status === 204 ? null : ((await r.json()) as any) };
  };
  /** A download: the status and the body as text. */
  const text = async (p: string) => {
    const token = await sign({ sub: id(1), tenant_id: t, user_type: 'staff' as any, perms: ['fees.*'] });
    const r = await fetch(`${base}/billing${p}`, { headers: { authorization: `Bearer ${token}` } });
    return { s: r.status, ct: r.headers.get('content-type') ?? '', t: await r.text() };
  };
  const send = (type: string, payload: object) => dispatchEvent(pool, 'billing', projectionHandlers, { event_id: newEventId(), type, version: 1, tenant_id: t, occurred_at: now(), actor: null, request_id: null, payload }, undefined, SCHEMA);
  const student = async (n: number, extra: object = {}) => {
    await send('student.updated', { student_id: id(n), student_code: `STU-${n}`, name: `Student ${n}`, status: 'active', deleted: false, as_of: now(), ...extra });
    await send('enrollment.approved', { snapshot: { enrollment_id: id(n + 1000), student_id: id(n), batch_id: id(500), class_id: id(900), subject_ids: [], kind: 'regular', status: 'approved', start_date: '2026-01-01', as_of: now() } });
    return id(n);
  };
  const plan = async (body: object = {}) => (await call('POST', '/fee-plans', { name: `Plan ${Math.random()}`, model: 'monthly', amount: '1000', due_day: 10, ...body })).b;
  const ledger = async () => (await withTenant(pool, t, (db) => db.query("SELECT account, sum(CASE direction WHEN 'debit' THEN amount ELSE -amount END)::text AS net FROM ledger_entries GROUP BY account ORDER BY account"))).rows;
  const refunds = async () => (await withTenant(pool, t, (db) => db.query('SELECT amount::text AS amount, method FROM refunds ORDER BY created_at, amount'))).rows;
  /** One student billed for one month; returns the invoice. */
  const billed = async (n = 1, planBody: object = {}) => {
    await student(n);
    const p = await plan(planBody);
    await call('POST', '/fee-assignments', { fee_plan_id: p.id, enrollment_ids: [id(n + 1000)] });
    await call('POST', '/invoices/generate', { period: '2026-12' });
    return (await call('GET', `/invoices?student_id=${id(n)}`)).b.data[0];
  };
  return { t, call, text, send, student, plan, ledger, refunds, billed };
}

beforeAll(async () => {
  await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await pool.query(`CREATE SCHEMA ${SCHEMA}`);
  await runMigrations(pool, SCHEMA, path.join(__dirname, '..', 'migrations'));
  const keys = await createTestKeys(); sign = keys.sign;
  class T {}
  (Module({ imports: [AuthModule.forRoot(await JwtVerifier.fromPublicKeyPem(keys.publicPem)), FeePlansModule.register(pool), CollectModule.register(pool)] }) as any)(T);
  app = await NestFactory.create(T, { logger: false });
  app.useGlobalFilters(new ProblemFilter({ warn() {}, error() {}, info() {}, debug() {} } as any));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.listen(0);
  base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
});
afterAll(async () => { await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`); await app.close(); await pool.end(); });

describe('billing a batch and creating invoices', () => {
  it('assigns once, creates one invoice per month however often it is run', async () => {
    const c = center(); await c.student(1); await c.student(2);
    const p = await c.plan();
    expect((await c.call('POST', '/fee-assignments', { fee_plan_id: p.id, batch_id: id(500) })).b).toEqual({ created: 2, already_assigned: 0 });
    expect((await c.call('POST', '/fee-assignments', { fee_plan_id: p.id, batch_id: id(500) })).b).toEqual({ created: 0, already_assigned: 2 });
    expect((await c.call('POST', '/invoices/generate', { period: '2026-12' })).b).toMatchObject({ created: 2, already_there: 0 });
    expect((await c.call('POST', '/invoices/generate', { period: '2026-12' })).b).toMatchObject({ created: 0, already_there: 2 });
    expect((await c.call('POST', '/invoices/generate', { period: '2027-01' })).b).toMatchObject({ created: 2 });
    const list = (await c.call('GET', '/invoices')).b;
    expect(list.meta.total).toBe(4);
    expect(list.total_due).toBe('4000.00');
    expect(new Set(list.data.map((i: any) => i.invoice_no)).size).toBe(4);
    expect(list.data[0]).toMatchObject({ total: '1000.00', status: 'issued' });
  });
  it('two runs at the same moment do not bill twice', async () => {
    const c = center(); await c.student(1);
    await c.call('POST', '/fee-assignments', { fee_plan_id: (await c.plan()).id, batch_id: id(500) });
    const runs = await Promise.all([1, 2, 3].map(() => c.call('POST', '/invoices/generate', { period: '2026-12' })));
    expect(runs.map((r) => r.b.created).reduce((a, b) => a + b)).toBe(1);
  });
  it('a one-time fee is billed once ever; a withdrawn student is not billed; the price is fixed when assigned', async () => {
    const c = center(); await c.student(1); await c.student(2);
    const once = await c.plan({ model: 'admission', amount: '500' }); const monthly = await c.plan();
    await c.call('POST', '/fee-assignments', { fee_plan_id: once.id, enrollment_ids: [id(1001)] });
    await c.call('POST', '/fee-assignments', { fee_plan_id: monthly.id, batch_id: id(500) });
    await c.call('PATCH', `/fee-plans/${monthly.id}`, { amount: '9999' });
    await c.send('enrollment.withdrawn', { snapshot: { enrollment_id: id(1002), student_id: id(2), batch_id: id(500), status: 'withdrawn', subject_ids: [], as_of: now() } });
    expect((await c.call('POST', '/invoices/generate', { period: '2026-12' })).b.created).toBe(2);
    expect((await c.call('POST', '/invoices/generate', { period: '2027-01' })).b.created).toBe(1);
    expect((await c.call('GET', '/invoices')).b.data.map((i: any) => i.total).sort()).toEqual(['1000.00', '1000.00', '500.00']);
  });
});

describe('payments', () => {
  it('cash by someone who may approve is accepted at once, with a receipt and a balanced ledger', async () => {
    const c = center(); const inv = await c.billed();
    const part = await c.call('POST', '/payments', { invoice_id: inv.id, amount: '400', method: 'cash' });
    expect(part.b).toMatchObject({ status: 'completed', amount: '400.00' });
    expect(part.b.receipt_no).toMatch(/^RCT-\d{6}-00001$/);
    expect((await c.call('GET', '/invoices')).b.data[0]).toMatchObject({ status: 'partially_paid', balance: '600.00' });
    expect((await c.call('POST', '/payments', { invoice_id: inv.id, amount: '600.01', method: 'cash' })).b.code).toBe('PAYMENT_EXCEEDS_DUE');
    await c.call('POST', '/payments', { invoice_id: inv.id, amount: '600', method: 'cash' });
    expect((await c.call('GET', '/invoices')).b.data[0]).toMatchObject({ status: 'paid', balance: '0.00' });
    expect((await c.call('POST', '/payments', { invoice_id: inv.id, amount: '1', method: 'cash' })).b.code).toBe('INVOICE_NOT_PAYABLE');
    expect(await c.ledger()).toEqual([{ account: 'cash', net: '1000.00' }, { account: 'receivable', net: '0.00' }, { account: 'revenue', net: '-1000.00' }]);
    expect((await c.call('GET', `/payments/${part.b.id}/receipt`)).b).toMatchObject({ student_name: 'Student 1', amount: '400.00' });
  });
  it('pressing the button twice takes the money once', async () => {
    const c = center(); const inv = await c.billed();
    const body = { invoice_id: inv.id, amount: '300', method: 'cash', idempotency_key: 'k1' };
    const [a, b] = await Promise.all([c.call('POST', '/payments', body), c.call('POST', '/payments', body)]);
    expect(a.b.id).toBe(b.b.id);
    expect((await c.call('GET', '/invoices')).b.data[0].balance).toBe('700.00');
  });
  it('without approval rights the entry waits; verify accepts it once', async () => {
    const c = center(); const inv = await c.billed();
    const desk: Who = { perms: ['fees.payment.create', 'fees.invoice.read'] };
    const p = await c.call('POST', '/payments', { invoice_id: inv.id, amount: '1000', method: 'cash' }, desk);
    expect(p.b.status).toBe('pending_verification');
    expect((await c.call('POST', `/payments/${p.b.id}/verify`, {}, desk)).s).toBe(403);
    expect((await c.call('POST', '/payments', { invoice_id: inv.id, amount: '1', method: 'cash' })).b.code).toBe('PAYMENT_EXCEEDS_DUE');   // the waiting amount is held
    expect((await c.call('POST', `/payments/${p.b.id}/verify`, {})).b.status).toBe('completed');
    expect((await c.call('POST', `/payments/${p.b.id}/verify`, {})).b.code).toBe('PAYMENT_ALREADY_DECIDED');
  });
  it('a guardian reports a bKash payment; the center checks it; a transaction id is used once', async () => {
    const c = center(); const inv = await c.billed();
    const guardian: Who = { type: 'guardian', perms: PORTAL_PERMS, students: [id(1)] };
    await c.call('PUT', '/payment-accounts', { bkash: '01700000000', instructions: 'Write the student ID' });
    const view = await c.call('GET', '/me/fees', undefined, guardian);
    expect(view.b).toMatchObject({ total_due: '1000.00', pay_to: { bkash: '01700000000' } });
    expect((await c.call('POST', '/me/payments', { invoice_id: inv.id, amount: '1000', method: 'cash', transaction_ref: 'X1' }, guardian)).s).toBe(400);
    expect((await c.call('POST', '/me/payments', { invoice_id: inv.id, amount: '1000', method: 'bkash' }, guardian)).s).toBe(422);
    const p = await c.call('POST', '/me/payments', { invoice_id: inv.id, amount: '500', method: 'bkash', transaction_ref: ' abc123 ' }, guardian);
    expect(p.b).toMatchObject({ status: 'pending_verification', transaction_ref: 'ABC123', receipt_no: null });
    expect((await c.call('POST', '/me/payments', { invoice_id: inv.id, amount: '500', method: 'bkash', transaction_ref: 'ABC123' }, guardian)).b.code).toBe('DUPLICATE_TRANSACTION');
    expect((await c.call('POST', `/payments/${p.b.id}/reject`, { reason: 'Not found in bKash' })).b.status).toBe('failed');
    const again = await c.call('POST', '/me/payments', { invoice_id: inv.id, amount: '1000', method: 'bkash', transaction_ref: 'ABC123' }, guardian);
    expect(again.s).toBe(201);                                                     // a rejected id may be sent again
    await c.call('POST', `/payments/${again.b.id}/verify`, {});
    expect((await c.call('GET', `/me/payments/${again.b.id}/receipt`, undefined, guardian)).b.amount).toBe('1000.00');
    expect(await c.ledger()).toContainEqual({ account: 'mobile_wallet', net: '1000.00' });
  });

  it('the family fee page pages bills and payments, and the amount due covers every open bill', async () => {
    const c = center(); await c.billed();
    const guardian: Who = { type: 'guardian', perms: PORTAL_PERMS, students: [id(1)] };
    const plain = (await c.call('GET', '/me/fees', undefined, guardian)).b;
    expect(plain.invoices.length).toBeGreaterThan(0); expect(plain.invoices_meta.has_more).toBe(false);
    const paged = (await c.call('GET', '/me/fees?limit=1&invoices_page=1&payments_page=1', undefined, guardian)).b;
    expect(paged.invoices).toHaveLength(1); expect(paged.total_due).toBe(plain.total_due);
    expect((await c.call('GET', '/me/fees?limit=1&invoices_page=99999', undefined, guardian)).b.code).toBe('PAGE_TOO_DEEP');
  });
  it('students and guardians never see or pay anything that is not theirs', async () => {
    const c = center(); const inv = await c.billed(1); await c.student(2);
    const paid = await c.call('POST', '/payments', { invoice_id: inv.id, amount: '100', method: 'cash' });
    const other: Who = { type: 'guardian', perms: PORTAL_PERMS, students: [id(2)] };
    expect((await c.call('GET', '/me/fees', undefined, other)).b).toMatchObject({ total_due: '0.00', invoices: [], payments: [] });
    expect((await c.call('POST', '/me/payments', { invoice_id: inv.id, amount: '1', method: 'bkash', transaction_ref: 'Z1' }, other)).s).toBe(404);
    expect((await c.call('GET', `/me/payments/${paid.b.id}/receipt`, undefined, other)).s).toBe(404);
    // they carry fees.*.read, so the staff endpoints must refuse them by account type
    for (const [m, url] of [['GET', '/invoices'], ['GET', '/payments'], ['GET', `/payments/${paid.b.id}/receipt`], ['GET', '/payment-accounts'], ['GET', '/fee-assignments']])
      expect((await c.call(m, url, undefined, other)).s, url).toBe(403);
    expect((await c.call('GET', '/me/fees')).s).toBe(403);
    expect((await c.call('GET', '/me/fees', undefined, { type: 'student', perms: PORTAL_PERMS, me: id(1) })).b.invoices).toHaveLength(1);
  });
  it('another center and another branch see nothing', async () => {
    const c = center(); const inv = await c.billed();
    const d = center();
    expect((await d.call('GET', '/invoices')).b.meta.total).toBe(0);
    expect((await d.call('POST', '/payments', { invoice_id: inv.id, amount: '1', method: 'cash' })).s).toBe(404);
    expect((await d.call('POST', `/invoices/${inv.id}/void`, { reason: 'test' })).s).toBe(404);
    const branch: Who = { branches: [id(77)] };
    expect((await c.call('GET', '/invoices', undefined, branch)).b.meta.total).toBe(0);
    expect((await c.call('POST', '/payments', { invoice_id: inv.id, amount: '1', method: 'cash' }, branch)).s).toBe(404);
  });
  it('fills installments oldest first', async () => {
    const c = center();
    const inv = await c.billed(1, { model: 'installment', amount: '900', installment_template: [{ percent: 50, due_offset_days: 0 }, { percent: 50, due_offset_days: 30 }] });
    await c.call('POST', '/payments', { invoice_id: inv.id, amount: '600', method: 'cash' });
    const parts = (await withTenant(pool, c.t, (db) => db.query('SELECT paid_amount, status FROM installments ORDER BY seq'))).rows;
    expect(parts).toEqual([{ paid_amount: '450.00', status: 'paid' }, { paid_amount: '150.00', status: 'partial' }]);
  });
});

describe('cancelling an invoice', () => {
  it('only before money is recorded; the ledger is reversed and the month can be billed again', async () => {
    const c = center(); const inv = await c.billed();
    expect((await c.call('POST', `/invoices/${inv.id}/void`, { reason: 'Wrong student' })).b.status).toBe('void');
    expect((await c.ledger()).every((l: any) => l.net === '0.00')).toBe(true);
    expect((await c.call('POST', '/invoices/generate', { period: '2026-12' })).b.created).toBe(1);
    const fresh = (await c.call('GET', '/invoices?status=unpaid')).b.data[0];
    await c.call('POST', '/payments', { invoice_id: fresh.id, amount: '1', method: 'cash' });
    expect((await c.call('POST', `/invoices/${fresh.id}/void`, { reason: 'Too late' })).b.code).toBe('INVOICE_HAS_PAYMENTS');
  });
});

const sent = async (t: string, type: string) => (await pool.query(`SELECT payload FROM ${SCHEMA}.outbox WHERE tenant_id=$1 AND event_type=$2 ORDER BY occurred_at`, [t, type])).rows.map((r) => r.payload);
const net = (rows: any[]) => Object.fromEntries(rows.filter((r) => Number(r.net) !== 0).map((r) => [r.account, r.net]));
const invoiceOf = async (c: ReturnType<typeof center>, n = 1) => (await c.call('GET', `/invoices?student_id=${id(n)}`)).b.data[0];

describe('taking a payment back', () => {
  it('a mistake reopens the invoice, balances the ledger and frees the transaction id', async () => {
    const c = center(); const inv = await c.billed();
    const pay = { invoice_id: inv.id, amount: '1000', method: 'bkash', transaction_ref: 'BK-1' };
    const p = (await c.call('POST', '/payments', pay)).b;
    expect((await c.call('POST', `/payments/${p.id}/reverse`, { kind: 'mistake', reason: 'Wrong student' })).b).toMatchObject({ status: 'cancelled' });
    expect(await invoiceOf(c)).toMatchObject({ status: 'issued', paid_total: '0.00', balance: '1000.00' });
    expect(net(await c.ledger())).toEqual({ receivable: '1000.00', revenue: '-1000.00' });
    expect((await c.call('GET', `/payments/${p.id}/receipt`)).b.status).toBe('cancelled');
    expect((await c.call('POST', `/payments/${p.id}/reverse`, { kind: 'mistake', reason: 'again' })).b.code).toBe('PAYMENT_NOT_REVERSIBLE');
    expect((await c.call('POST', '/payments', pay)).s).toBe(201);
    expect(await sent(c.t, 'fees.reversed')).toHaveLength(1);
  });
  it('a refund keeps the transaction id reserved; needs the approval right', async () => {
    const c = center(); const inv = await c.billed();
    const pay = { invoice_id: inv.id, amount: '400', method: 'nagad', transaction_ref: 'NG-1' };
    const p = (await c.call('POST', '/payments', pay)).b;
    expect((await c.call('POST', `/payments/${p.id}/reverse`, { kind: 'refund', reason: 'Left' }, { perms: ['fees.payment.create'] })).s).toBe(403);
    expect((await c.call('POST', `/payments/${p.id}/reverse`, { kind: 'refund', reason: 'Left' })).b.status).toBe('refunded');
    expect((await c.call('POST', '/payments', pay)).b.code).toBe('DUPLICATE_TRANSACTION');
  });
});

describe('discounts', () => {
  it('combinable ones add up, a stand-alone one wins only when it is worth more', () => {
    const d = (i: string, value: string, stackable: boolean, value_type: 'flat' | 'percent' = 'percent') => ({ id: i, name: i, value, value_type, stackable });
    expect(applyDiscounts(100000, [d('a', '10', true), d('b', '50', true, 'flat'), d('c', '12', false)]).map((x) => x.paisa)).toEqual([10000, 5000]);
    expect(applyDiscounts(100000, [d('a', '10', true), d('c', '30', false)])).toEqual([{ id: 'c', name: 'c', paisa: 30000 }]);
    expect(applyDiscounts(10000, [d('a', '500', true, 'flat'), d('b', '50', true)]).reduce((n, x) => n + x.paisa, 0)).toBe(10000);
  });
  it('a given discount and the sibling discount lower new invoices only', async () => {
    const c = center();
    await c.student(1, { primary_guardian_phone: '+8801811000000' }); await c.student(2, { primary_guardian_phone: '+8801811000000' }); await c.student(3);
    const p = await c.plan(); await c.call('POST', '/fee-assignments', { fee_plan_id: p.id, batch_id: id(500) });
    expect((await c.call('POST', '/discounts', { name: 'Sibling', kind: 'sibling', value_type: 'percent', value: '20' })).s).toBe(201);
    const sch = (await c.call('POST', '/discounts', { name: 'Merit', kind: 'scholarship', value_type: 'flat', value: '300' })).b;
    expect((await c.call('POST', `/discounts/${sch.id}/students`, { student_id: id(3) })).s).toBe(200);
    await c.call('POST', '/invoices/generate', { period: '2026-12' });
    expect(await invoiceOf(c, 1)).toMatchObject({ discount_total: '0.00', total: '1000.00' });          // the first child pays in full
    expect(await invoiceOf(c, 2)).toMatchObject({ subtotal: '1000.00', discount_total: '200.00', total: '800.00' });
    expect(await invoiceOf(c, 3)).toMatchObject({ discount_total: '300.00', total: '700.00' });
    expect(net(await c.ledger())).toEqual({ discount: '500.00', receivable: '2500.00', revenue: '-3000.00' });
    expect((await c.call('GET', '/discounts')).b.data.find((x: any) => x.id === sch.id).students).toHaveLength(1);
    const inv = await invoiceOf(c, 3);
    await c.call('POST', `/invoices/${inv.id}/void`, { reason: 'test it' });
    expect(net(await c.ledger())).toEqual({ discount: '200.00', receivable: '1800.00', revenue: '-2000.00' });
  });
  it('a full discount makes an invoice that is already settled', async () => {
    const c = center(); await c.student(1);
    const p = await c.plan(); await c.call('POST', '/fee-assignments', { fee_plan_id: p.id, batch_id: id(500) });
    const d = (await c.call('POST', '/discounts', { name: 'Free', kind: 'scholarship', value_type: 'percent', value: '100' })).b;
    await c.call('POST', `/discounts/${d.id}/students`, { student_id: id(1) });
    await c.call('POST', '/invoices/generate', { period: '2026-12' });
    expect(await invoiceOf(c)).toMatchObject({ status: 'paid', total: '0.00' });
  });
});

describe('late fees, forgiving and overdue messages', () => {
  it('adds the late fee once, tells the family once, and it can be forgiven', async () => {
    const c = center(); await c.student(1);
    const p = await c.plan({ late_fee_type: 'percent', late_fee_value: '10', grace_days: 3 });
    await c.call('POST', '/fee-assignments', { fee_plan_id: p.id, batch_id: id(500) });
    await c.call('POST', '/invoices/generate', { period: '2026-01' });
    expect((await c.call('POST', '/jobs/run')).b).toEqual({ invoices_created: 0, late_fees_added: 1, overdue_notices: 1 });
    expect((await c.call('POST', '/jobs/run')).b).toEqual({ invoices_created: 0, late_fees_added: 0, overdue_notices: 0 });
    const inv = await invoiceOf(c);
    expect(inv).toMatchObject({ late_fee_total: '100.00', total: '1100.00', overdue: true });
    expect(await sent(c.t, 'fees.overdue')).toMatchObject([{ amount: '1100.00', late_fee: '100.00' }]);
    expect((await c.call('POST', `/invoices/${inv.id}/waive`, { amount: '1200', reason: 'too much' })).b.code).toBe('WAIVER_EXCEEDS_DUE');
    expect((await c.call('POST', `/invoices/${inv.id}/waive`, { amount: '100', reason: 'First time' })).b).toMatchObject({ total: '1000.00', waiver_total: '100.00', status: 'issued' });
    expect((await c.call('POST', '/jobs/run')).b.late_fees_added).toBe(0);
    expect(net(await c.ledger())).toEqual({ late_fee_income: '-100.00', receivable: '1000.00', revenue: '-1000.00', waiver: '100.00' });
    expect((await c.call('POST', `/invoices/${inv.id}/waive`, { amount: '1000', reason: 'Hardship' })).b.status).toBe('paid');
  });
  it('a per-day fee stops at the size of the fee; nothing is added while the money waits to be checked', async () => {
    const c = center(); await c.student(1); await c.student(2);
    const p = await c.plan({ late_fee_type: 'per_day', late_fee_value: '50' });
    await c.call('POST', '/fee-assignments', { fee_plan_id: p.id, batch_id: id(500) });
    await c.call('POST', '/invoices/generate', { period: '2026-01' });
    const second = await invoiceOf(c, 2);
    await c.call('POST', '/me/payments', { invoice_id: second.id, amount: '1000', method: 'bkash', transaction_ref: 'W1' }, { type: 'student', perms: PORTAL_PERMS, me: id(2) });
    expect((await c.call('POST', '/jobs/run')).b).toMatchObject({ late_fees_added: 1, overdue_notices: 1 });
    expect(await invoiceOf(c, 1)).toMatchObject({ late_fee_total: '1000.00', total: '2000.00' });
    expect(await invoiceOf(c, 2)).toMatchObject({ late_fee_total: '0.00' });
  });
});

describe('money edge cases (6.16)', () => {
  /** Every debit has its credit, and what the ledger says customers owe equals the open balances of the invoices. */
  const sound = async (c: ReturnType<typeof center>) => {
    const rows = await c.ledger();
    const total = rows.reduce((n: number, r: any) => n + Math.round(Number(r.net) * 100), 0);
    expect(total, 'debits and credits cancel out').toBe(0);
    const owed = Math.round(Number(rows.find((r: any) => r.account === 'receivable')?.net ?? 0) * 100);
    const open = (await c.call('GET', '/invoices?limit=100')).b.data.filter((i: any) => i.status !== 'void').reduce((n: number, i: any) => n + Math.round(Number(i.balance) * 100), 0);
    expect(owed, 'the ledger agrees with the invoices').toBe(open);
  };
  it('percent discounts round to whole paisa and never add up to more than the fee', () => {
    const lines = (subtotal: number, pcts: number[]) => applyDiscounts(subtotal, pcts.map((p, i) => ({ id: 'd' + i, name: 'd' + i, value_type: 'percent', value: String(p), stackable: true })));
    expect(lines(33333, [10])[0].paisa).toBe(3333);                // 10% of 333.33
    expect(lines(1, [50])).toHaveLength(1);                         // half a paisa rounds to one, never a fraction
    expect(lines(100000, [100, 50]).reduce((n, l) => n + l.paisa, 0)).toBe(100000);   // a free ride is capped at the fee
    let seed = 7; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let k = 0; k < 500; k++) {
      const sub = 1 + Math.floor(rnd() * 5_000_000); const ps = [1, 2, 3].slice(0, 1 + Math.floor(rnd() * 3)).map(() => Math.round(rnd() * 10000) / 100);
      const out = lines(sub, ps);
      for (const l of out) expect(Number.isInteger(l.paisa) && l.paisa > 0).toBe(true);
      expect(out.reduce((n, l) => n + l.paisa, 0)).toBeLessThanOrEqual(sub);
    }
  });
  it('amounts with more than two decimals, zero, negative or text are refused; the smallest amount works', async () => {
    const c = center(); const inv = await c.billed();
    for (const amount of ['100.555', '0', '-5', '1e3', 'abc', '']) expect((await c.call('POST', '/payments', { invoice_id: inv.id, amount, method: 'cash' })).s, amount).toBeGreaterThanOrEqual(400);
    expect((await c.call('POST', '/payments', { invoice_id: inv.id, amount: '0.01', method: 'cash' })).s).toBe(201);
    expect(await invoiceOf(c)).toMatchObject({ status: 'partially_paid', paid_total: '0.01', balance: '999.99' });
    expect((await c.call('POST', '/payments', { invoice_id: inv.id, amount: '999.99', method: 'cash' })).s).toBe(201);
    expect(await invoiceOf(c)).toMatchObject({ status: 'paid', paid_total: '1000.00', balance: '0.00' });
    await sound(c);
  });
  it('many small partial payments add up exactly (no floating-point drift)', async () => {
    const c = center(); const inv = await c.billed();
    for (let k = 0; k < 10; k++) expect((await c.call('POST', '/payments', { invoice_id: inv.id, amount: '0.10', method: 'cash' })).s).toBe(201);
    for (let k = 0; k < 3; k++) await c.call('POST', '/payments', { invoice_id: inv.id, amount: '33.33', method: 'cash' });
    expect(await invoiceOf(c)).toMatchObject({ paid_total: '100.99', balance: '899.01', status: 'partially_paid' });
    await sound(c);
  });
  it('taking back one of two payments leaves the other, and the invoice can be paid again', async () => {
    const c = center(); const inv = await c.billed();
    const first = (await c.call('POST', '/payments', { invoice_id: inv.id, amount: '400', method: 'cash' })).b;
    const second = (await c.call('POST', '/payments', { invoice_id: inv.id, amount: '600', method: 'cash' })).b;
    expect(await invoiceOf(c)).toMatchObject({ status: 'paid' });
    await c.call('POST', `/payments/${second.id}/reverse`, { kind: 'refund', reason: 'Refund of the second' });
    expect(await invoiceOf(c)).toMatchObject({ status: 'partially_paid', paid_total: '400.00', balance: '600.00' });
    await sound(c);
    expect((await c.call('POST', '/payments', { invoice_id: inv.id, amount: '600.01', method: 'cash' })).b.code).toBe('PAYMENT_EXCEEDS_DUE');
    expect((await c.call('POST', '/payments', { invoice_id: inv.id, amount: '600', method: 'cash' })).s).toBe(201);
    await c.call('POST', `/payments/${first.id}/reverse`, { kind: 'mistake', reason: 'Wrong student' });
    expect(await invoiceOf(c)).toMatchObject({ paid_total: '600.00', balance: '400.00' });
    await sound(c);
  });
  it('a waiver after a partial payment, then the rest, settles exactly; the ledger stays sound at every step', async () => {
    const c = center(); const inv = await c.billed();
    await c.call('POST', '/payments', { invoice_id: inv.id, amount: '250.50', method: 'cash' }); await sound(c);
    expect((await c.call('POST', `/invoices/${inv.id}/waive`, { amount: '749.50', reason: 'Scholarship granted' })).b).toMatchObject({ status: 'paid', total: '250.50', balance: '0.00' });
    await sound(c);
    expect((await c.call('POST', `/invoices/${inv.id}/waive`, { amount: '0.01', reason: 'Nothing left to forgive' })).s).toBeGreaterThanOrEqual(400);
    expect((await c.call('POST', '/payments', { invoice_id: inv.id, amount: '1', method: 'cash' })).b.code).toBe('INVOICE_NOT_PAYABLE');
  });
  it('two payments at the same moment cannot take more than is owed', async () => {
    const c = center(); const inv = await c.billed();
    const rs = await Promise.all([1, 2, 3, 4].map(() => c.call('POST', '/payments', { invoice_id: inv.id, amount: '600', method: 'cash' })));
    expect(rs.filter((r) => r.s === 201)).toHaveLength(1);
    expect(rs.filter((r) => r.b?.code === 'PAYMENT_EXCEEDS_DUE')).toHaveLength(3);
    expect(await invoiceOf(c)).toMatchObject({ paid_total: '600.00', balance: '400.00' });
    await sound(c);
  });
  it('paying while a waiver and a late fee are added at the same moment keeps every number consistent', async () => {
    const c = center(); const inv = await c.billed();
    await Promise.all([
      c.call('POST', '/payments', { invoice_id: inv.id, amount: '300', method: 'cash' }),
      c.call('POST', `/invoices/${inv.id}/waive`, { amount: '200', reason: 'Concession' }),
      c.call('POST', '/jobs/run'),
    ]);
    const i = await invoiceOf(c);
    expect(Number(i.paid_total) + Number(i.balance)).toBeCloseTo(Number(i.total), 2);
    expect(i.total).toBe('800.00');
    await sound(c);
  });
  it('a reported payment waiting for a check holds its amount; accepting it keeps the books sound', async () => {
    const c = center(); const inv = await c.billed();
    const waiting = (await c.call('POST', '/payments', { invoice_id: inv.id, amount: '700', method: 'bkash', transaction_ref: 'BK-77', payer_phone: '01711111111' }, { perms: ['fees.payment.create'] })).b;
    expect(waiting.status).toBe('pending_verification');
    expect((await c.call('POST', '/payments', { invoice_id: inv.id, amount: '300.01', method: 'cash' })).b.code).toBe('PAYMENT_EXCEEDS_DUE');
    await sound(c);
    expect((await c.call('POST', `/payments/${waiting.id}/verify`)).s).toBe(200);
    expect(await invoiceOf(c)).toMatchObject({ paid_total: '700.00', balance: '300.00' });
    await sound(c);
  });
});

describe('promo codes', () => {
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const promo = (c: ReturnType<typeof center>, o: object = {}) => c.call('POST', '/discounts', { name: `Promo ${Math.random()}`, kind: 'promo', promo_code: 'EID10', value_type: 'percent', value: '10', ...o });
  it('a code lowers the next invoice once per student; staff or the family can enter it', async () => {
    const c = center(); await c.student(1); await c.student(2);
    const made = await promo(c);
    expect(made.s).toBe(201); expect(made.b).toMatchObject({ kind: 'promo', promo_code: 'EID10', uses: 0 });
    expect((await promo(c, { promo_code: 'eid10' })).b.code).toBe('PROMO_CODE_EXISTS');
    expect((await promo(c, { promo_code: undefined })).s).toBeGreaterThanOrEqual(400);
    const family = { type: 'guardian', perms: PORTAL_PERMS, students: [id(1)] };
    expect((await c.call('POST', '/me/promo', { student_id: id(1), code: ' eid10 ' }, family)).b).toMatchObject({ name: made.b.name, student_name: 'Student 1' });
    expect((await c.call('POST', '/me/promo', { student_id: id(1), code: 'EID10' }, family)).b.code).toBe('PROMO_ALREADY_USED');
    expect((await c.call('POST', '/me/promo', { student_id: id(2), code: 'EID10' }, family)).b.code).toBe('PROMO_INVALID');       // not their child
    expect((await c.call('POST', '/me/promo', { student_id: id(1), code: 'NOPE99' }, family)).b.code).toBe('PROMO_INVALID');
    expect((await c.call('POST', '/promo/redeem', { student_id: id(2), code: 'eid10' })).s).toBe(200);
    const p = await c.plan(); await c.call('POST', '/fee-assignments', { fee_plan_id: p.id, batch_id: id(500) });
    await c.call('POST', '/invoices/generate', { period: '2026-12' });
    const totals = (await c.call('GET', '/invoices')).b.data.map((i: any) => i.total);
    expect(totals).toEqual(['900.00', '900.00']);
    expect((await c.call('GET', '/discounts')).b.data.find((d: any) => d.promo_code === 'EID10').uses).toBe(2);
    expect((await sent(c.t, 'audit.recorded')).filter((x: any) => x.action === 'fees.promo.redeemed')).toHaveLength(2);
  });
  it('refuses a code that has not started, has expired or is switched off', async () => {
    const c = center(); await c.student(1);
    await promo(c, { promo_code: 'LATER', valid_from: day(5) }); await promo(c, { promo_code: 'GONE', valid_to: day(-1) });
    expect((await c.call('POST', '/promo/redeem', { student_id: id(1), code: 'later' })).b.code).toBe('PROMO_NOT_STARTED');
    expect((await c.call('POST', '/promo/redeem', { student_id: id(1), code: 'GONE' })).b.code).toBe('PROMO_EXPIRED');
    const off = (await promo(c, { promo_code: 'OFF1' })).b;
    await c.call('DELETE', `/discounts/${off.id}`);
    expect((await c.call('POST', '/promo/redeem', { student_id: id(1), code: 'OFF1' })).b.code).toBe('PROMO_INVALID');
  });
  it('a code with a limit runs out, even when two students try at the same moment', async () => {
    const c = center(); await c.student(1); await c.student(2); await c.student(3);
    await promo(c, { promo_code: 'ONLY2', max_uses: 2 });
    const rs = await Promise.all([1, 2, 3].map((n) => c.call('POST', '/promo/redeem', { student_id: id(n), code: 'ONLY2' })));
    expect(rs.filter((r) => r.s === 200)).toHaveLength(2);
    expect(rs.filter((r) => r.b?.code === 'PROMO_USED_UP')).toHaveLength(1);
  });
  it('is not open to a family without the code route, and a stranger or another center gets nothing', async () => {
    const c = center(); await c.student(1); await promo(c); const other = center();
    const family = { type: 'guardian', perms: PORTAL_PERMS, students: [id(1)] };
    expect((await c.call('POST', '/promo/redeem', { student_id: id(1), code: 'EID10' }, family)).s).toBe(403);
    expect((await other.call('POST', '/promo/redeem', { student_id: id(1), code: 'EID10' })).b.code).toBe('PROMO_INVALID');
  });
});

describe('one payment for several invoices', () => {
  const later = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  /** Student 1 owes: the monthly 1000, an exam fee 300 and a book fee 200. */
  async function owing() {
    const c = center(); const first = await c.billed();
    await c.call('POST', '/invoices/one-off', { kind: 'exam', description: 'Model test', amount: '300', due_date: later(10), student_ids: [id(1)] });
    await c.call('POST', '/invoices/one-off', { kind: 'material', description: 'Guide book', amount: '200', due_date: later(20), student_ids: [id(1)] });
    return { c, first };
  }
  const open = async (c: ReturnType<typeof center>) => (await c.call('GET', '/invoices?student_id=' + id(1) + '&limit=50')).b.data;
  const sound = async (c: ReturnType<typeof center>) => {
    const rows = await c.ledger();
    expect(rows.reduce((n: number, r: any) => n + Math.round(Number(r.net) * 100), 0)).toBe(0);
    const owed = Math.round(Number(rows.find((r: any) => r.account === 'receivable')?.net ?? 0) * 100);
    expect(owed).toBe((await open(c)).reduce((n: number, i: any) => n + Math.round(Number(i.balance) * 100), 0));
  };
  it('spreads one amount over the invoices, oldest due date first, with a receipt for each', async () => {
    const { c } = await owing();
    const r = await c.call('POST', '/payments/group', { student_id: id(1), amount: '1100', method: 'bkash', transaction_ref: 'bk-grp-1' });
    expect(r.s).toBe(201);
    expect(r.b).toMatchObject({ total: '1100.00', status: 'completed' });
    expect(r.b.payments.map((p: any) => p.amount)).toEqual(['1000.00', '100.00']);
    expect(r.b.payments.every((p: any) => p.receipt_no && p.group_id === r.b.group_id)).toBe(true);
    const inv = await open(c);
    expect(inv.filter((i: any) => i.status === 'paid')).toHaveLength(1);
    expect(inv.find((i: any) => i.status === 'partially_paid')).toMatchObject({ paid_total: '100.00', balance: '200.00' });
    expect(inv.reduce((n: number, i: any) => n + Number(i.balance), 0)).toBe(400);
    await sound(c);
    const rc = (await c.call('GET', `/payments/groups/${r.b.group_id}/receipt`)).b;
    expect(rc).toMatchObject({ total: '1100.00', student_name: 'Student 1', transaction_ref: 'BK-GRP-1' });
    expect(rc.parts).toHaveLength(2);
    expect((await c.call('POST', '/payments', { invoice_id: inv[0].id, amount: '10', method: 'bkash', transaction_ref: 'BK-GRP-1' })).b.code).toBe('DUPLICATE_TRANSACTION');   // the id is used once
  });
  it('only the chosen invoices are paid, and more than they owe is refused with nothing recorded', async () => {
    const { c } = await owing();
    const all = await open(c); const book = all.find((i: any) => i.description === 'Guide book'); const exam = all.find((i: any) => i.description === 'Model test');
    const over = await c.call('POST', '/payments/group', { student_id: id(1), amount: '500.01', method: 'cash', invoice_ids: [book.id, exam.id] });
    expect(over.b.code).toBe('PAYMENT_EXCEEDS_DUE');
    expect((await c.call('GET', '/payments')).b.meta.total).toBe(0);
    const ok = await c.call('POST', '/payments/group', { student_id: id(1), amount: '500', method: 'cash', invoice_ids: [book.id, exam.id] });
    expect(ok.s).toBe(201);
    expect((await open(c)).filter((i: any) => i.status === 'paid').map((i: any) => i.description).sort()).toEqual(['Guide book', 'Model test']);
    expect((await c.call('POST', '/payments/group', { student_id: id(1), amount: '1', method: 'cash', invoice_ids: [book.id] })).b.code).toBe('INVOICE_NOT_PAYABLE');
    await c.student(2);
    const other = (await c.call('GET', '/invoices?student_id=' + id(2))).b.data;
    expect(other).toHaveLength(0);
    expect((await c.call('POST', '/payments/group', { student_id: id(2), amount: '5', method: 'cash' })).b.code).toBe('NO_OPEN_INVOICES');
    await sound(c);
  });
  it('pressing the button twice takes the money once', async () => {
    const { c } = await owing();
    const body = { student_id: id(1), amount: '1250', method: 'cash', idempotency_key: 'press-1' };
    const [x, y] = await Promise.all([c.call('POST', '/payments/group', body), c.call('POST', '/payments/group', body)]);
    expect([x.s, y.s].filter((v) => v === 201).length).toBeGreaterThanOrEqual(1);
    const again = await c.call('POST', '/payments/group', body);
    expect(again.s).toBe(201);
    expect((await c.call('GET', '/payments?limit=50')).b.meta.total).toBe(2);
    expect((await open(c)).reduce((n: number, i: any) => n + Number(i.paid_total), 0)).toBe(1250);
    await sound(c);
  });
  it('without approval rights the parts wait together; they are accepted or refused together', async () => {
    const { c } = await owing();
    const clerk = { perms: ['fees.payment.create', 'fees.payment.read', 'fees.invoice.read'] };
    const w = await c.call('POST', '/payments/group', { student_id: id(1), amount: '1100', method: 'nagad', transaction_ref: 'ng-9' }, clerk);
    expect(w.b.status).toBe('pending_verification');
    expect((await open(c)).reduce((n: number, i: any) => n + Number(i.paid_total), 0)).toBe(0);
    expect((await c.call('POST', `/payments/groups/${w.b.group_id}/verify`, undefined, clerk)).s).toBe(403);
    expect((await c.call('POST', `/payments/groups/${w.b.group_id}/verify`)).b.status).toBe('completed');
    expect((await c.call('POST', `/payments/groups/${w.b.group_id}/verify`)).b.code).toBe('PAYMENT_ALREADY_DECIDED');
    const w2 = await c.call('POST', '/payments/group', { student_id: id(1), amount: '300', method: 'nagad', transaction_ref: 'ng-10' }, clerk);
    expect((await c.call('POST', `/payments/groups/${w2.b.group_id}/reject`, { reason: 'Not received' })).b.status).toBe('failed');
    await sound(c);
  });
  it('taking it back reopens every invoice at once and frees the transaction id when it was a mistake', async () => {
    const { c } = await owing();
    const r = (await c.call('POST', '/payments/group', { student_id: id(1), amount: '1500', method: 'bkash', transaction_ref: 'bk-grp-2' })).b;
    expect((await open(c)).every((i: any) => i.status === 'paid')).toBe(true);
    expect((await c.call('POST', `/payments/groups/${r.group_id}/reverse`, { kind: 'mistake', reason: 'Wrong student' }, { perms: ['fees.payment.create'] })).s).toBe(403);
    const back = await c.call('POST', `/payments/groups/${r.group_id}/reverse`, { kind: 'mistake', reason: 'Wrong student' });
    expect(back.b.status).toBe('cancelled');
    expect((await open(c)).every((i: any) => i.status === 'issued' && i.paid_total === '0.00')).toBe(true);
    await sound(c);
    expect((await c.call('POST', `/payments/groups/${r.group_id}/reverse`, { kind: 'mistake', reason: 'Again' })).b.code).toBe('PAYMENT_NOT_REVERSIBLE');
    expect((await c.call('POST', '/payments/group', { student_id: id(1), amount: '1500', method: 'bkash', transaction_ref: 'bk-grp-2' })).s).toBe(201);
  });
  it('is for staff only, and another center or branch sees nothing', async () => {
    const { c } = await owing(); const other = center();
    const r = (await c.call('POST', '/payments/group', { student_id: id(1), amount: '100', method: 'cash' })).b;
    const family = { type: 'guardian', perms: PORTAL_PERMS, students: [id(1)] };
    for (const [m, p, b] of [['POST', '/payments/group', { student_id: id(1), amount: '1', method: 'cash' }], ['GET', `/payments/groups/${r.group_id}/receipt`], ['POST', `/payments/groups/${r.group_id}/verify`]] as [string, string, object?][]) expect((await c.call(m, p, b, family)).s, p).toBe(403);
    expect((await other.call('GET', `/payments/groups/${r.group_id}/receipt`)).s).toBe(404);
    expect((await c.call('GET', `/payments/groups/${r.group_id}/receipt`, undefined, { branches: [id(999)] })).s).toBe(404);
    expect((await c.call('POST', '/payments/group', { student_id: id(1), amount: '1', method: 'cash' }, { branches: [id(999)] })).b.code).toBe('NO_OPEN_INVOICES');
  });
});

describe('fees that follow the batch, and automatic invoices', () => {
  const enrollment = (n: number, status: string) => ({ snapshot: { enrollment_id: id(n + 1000), student_id: id(n), batch_id: id(500), class_id: id(900), subject_ids: [], kind: 'regular', status, start_date: '2026-01-01', as_of: now() } });
  it('a later joiner gets the batch fee; someone who leaves stops paying', async () => {
    const c = center(); await c.student(1);
    const p = await c.plan(); await c.call('POST', '/fee-assignments', { fee_plan_id: p.id, batch_id: id(500) });
    await c.student(2);
    const who = async () => (await c.call('GET', '/fee-assignments')).b.data.map((a: any) => a.student_id).sort();
    expect(await who()).toEqual([id(1), id(2)]);
    await c.send('enrollment.withdrawn', enrollment(2, 'withdrawn'));
    expect(await who()).toEqual([id(1)]);
    await c.call('DELETE', `/batch-fees/${id(500)}/${p.id}`);
    await c.student(3);
    expect(await who()).toEqual([id(1)]);
  });
  it('a fee stopped by hand is not put back by a later change of the enrollment', async () => {
    const c = center(); await c.student(1);
    const p = await c.plan(); await c.call('POST', '/fee-assignments', { fee_plan_id: p.id, batch_id: id(500) });
    await c.call('DELETE', `/fee-assignments/${(await c.call('GET', '/fee-assignments')).b.data[0].id}`);
    await c.send('enrollment.updated', enrollment(1, 'approved'));
    expect((await c.call('GET', '/fee-assignments')).b.meta.total).toBe(0);
  });
  it('creates this month by itself only when switched on', async () => {
    const c = center(); await c.student(1);
    const p = await c.plan(); await c.call('POST', '/fee-assignments', { fee_plan_id: p.id, batch_id: id(500) });
    expect((await c.call('POST', '/jobs/run')).b.invoices_created).toBe(0);
    await c.call('PUT', '/settings', { auto_invoice: true, invoice_day: 1 });
    expect((await c.call('POST', '/jobs/run')).b.invoices_created).toBe(1);
    expect((await c.call('POST', '/jobs/run')).b.invoices_created).toBe(0);
    expect(await sent(c.t, 'fees.invoiced')).toHaveLength(1);
    expect((await sent(c.t, 'audit.recorded')).map((a: any) => a.action)).toContain('fees.invoice.generated');
  });
  it('an admission fee is invoiced when the student joins; a monthly fee is not; a cancelled invoice is not made again', async () => {
    const c = center(); await c.student(1);
    const adm = await c.plan({ model: 'admission', amount: '500' }); const monthly = await c.plan();
    await c.call('POST', '/fee-assignments', { fee_plan_id: adm.id, batch_id: id(500) }); await c.call('POST', '/fee-assignments', { fee_plan_id: monthly.id, batch_id: id(500) });
    await c.student(2);
    const list = async () => (await c.call('GET', '/invoices')).b.data;
    const first = await list();
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ total: '500.00', status: 'issued' });
    await c.send('enrollment.updated', enrollment(2, 'approved'));
    expect(await list()).toHaveLength(1);
    await c.call('POST', `/invoices/${first[0].id}/void`, { reason: 'mistake' });
    await c.send('enrollment.updated', enrollment(2, 'approved'));
    expect((await list()).filter((i: any) => i.status !== 'void')).toHaveLength(0);
  });
  it('can be switched off in the settings', async () => {
    const c = center();
    expect((await c.call('GET', '/settings')).b.invoice_on_join).toBe(true);
    await c.call('PUT', '/settings', { auto_invoice: false, invoice_day: 1, invoice_on_join: false });
    await c.student(1);
    const adm = await c.plan({ model: 'admission', amount: '500' });
    await c.call('POST', '/fee-assignments', { fee_plan_id: adm.id, batch_id: id(500) });
    await c.student(2);
    expect((await c.call('GET', '/invoices')).b.meta.total).toBe(0);
  });
  it('the money dashboard and reports add up, and only staff can read them', async () => {
    const c = center();
    const one = await c.billed(1); const two = await c.billed(2);
    await c.call('POST', '/payments', { invoice_id: one.id, amount: '400', method: 'cash' });
    await c.call('POST', '/payments', { invoice_id: two.id, amount: '1000', method: 'bkash', transaction_ref: 'TX1', payer_phone: '01700000000' });
    const o = (await c.call('GET', '/reports/overview')).b;
    expect(o.totals, JSON.stringify(o.totals)).toMatchObject({ outstanding: '600.00', open_count: 1, collected_this_month: '1400.00', collection_rate_pct: 70 });
    
    expect(o.monthly).toHaveLength(6);
    expect(o.aging).toHaveLength(4);
    expect(o.top_dues[0].balance).toBe('600.00');
    const col = (await c.call('GET', '/reports/collections')).b;
    expect(col).toMatchObject({ count: 2, total: '1400.00' });
    expect((await c.call('GET', '/reports/collections?from=2026-12-31&to=2026-01-01')).s).toBe(422);
    const dues = (await c.call('GET', '/reports/dues')).b;
    expect(dues.count).toBe(1);
    expect(dues.total).toBe('600.00');
    const who = { type: 'guardian', perms: PORTAL_PERMS, students: [id(1)] };
    for (const p of ['/reports/overview', '/reports/collections', '/reports/dues']) expect((await c.call('GET', p, undefined, who)).s, p).toBe(403);
  });
  it('a waiver is asked for by one person and decided by another', async () => {
    const c = center(); const inv = await c.billed(1);
    const clerk = { sub: id(50), perms: ['fees.invoice.read', 'fees.invoice.update'] };
    const asked = await c.call('POST', `/invoices/${inv.id}/waiver-requests`, { amount: '200', reason: 'Family in hardship' }, clerk);
    expect(asked.s).toBe(200);
    expect((await c.call('POST', `/invoices/${inv.id}/waiver-requests`, { amount: '100', reason: 'Again please' }, clerk)).b.code).toBe('WAIVER_REQUEST_EXISTS');
    expect((await c.call('GET', `/invoices?student_id=${id(1)}`)).b.data[0].total).toBe('1000.00');          // nothing changed yet
    const waiting = (await c.call('GET', '/waiver-requests')).b.data;
    expect(waiting).toHaveLength(1);
    expect(waiting[0]).toMatchObject({ amount: '200.00', reason: 'Family in hardship', student_name: 'Student 1' });
    expect((await c.call('POST', `/waiver-requests/${asked.b.id}/approve`, undefined, clerk)).s).toBe(403);   // no approval rights
    const ok = await c.call('POST', `/waiver-requests/${asked.b.id}/approve`);
    expect(ok.s).toBe(200);
    expect(ok.b).toMatchObject({ total: '800.00', waiver_total: '200.00' });
    expect((await c.call('POST', `/waiver-requests/${asked.b.id}/approve`)).b.code).toBe('REQUEST_DECIDED');
    expect((await c.call('GET', '/waiver-requests')).b.data).toHaveLength(0);
    expect((await c.call('GET', '/waiver-requests?status=decided')).b.data[0].status).toBe('approved');
    expect((await sent(c.t, 'audit.recorded')).map((x: any) => x.action)).toEqual(expect.arrayContaining(['fees.waiver.requested', 'fees.invoice.waived']));
  });
  it('a request can be refused with a reason, and nobody decides their own request', async () => {
    const c = center(); const inv = await c.billed(1);
    const boss = { perms: ['fees.*'] };
    const mine = await c.call('POST', `/invoices/${inv.id}/waiver-requests`, { amount: '100', reason: 'Because I say so' }, boss);
    expect((await c.call('POST', `/waiver-requests/${mine.b.id}/approve`, undefined, boss)).b.code).toBe('OWN_REQUEST');
    expect((await c.call('POST', `/waiver-requests/${mine.b.id}/reject`, { reason: 'x' }, boss)).s).toBe(400);
    expect((await c.call('POST', `/waiver-requests/${mine.b.id}/reject`, { reason: 'Not this month' }, { sub: id(77) })).b.status).toBe('rejected');
    expect((await c.call('GET', '/waiver-requests?status=decided')).b.data[0]).toMatchObject({ status: 'rejected', decision_note: 'Not this month' });
    expect((await c.call('GET', `/invoices?student_id=${id(1)}`)).b.data[0].total).toBe('1000.00');
    expect((await c.call('POST', `/invoices/${inv.id}/waiver-requests`, { amount: '5000', reason: 'Too much' }, boss)).b.code).toBe('WAIVER_EXCEEDS_DUE');
  });
  it('one invoice can be read with its lines and payments, by staff or by the family it belongs to', async () => {
    const c = center(); const mine = await c.billed(1); const other = await c.billed(2);
    await c.call('POST', '/payments', { invoice_id: mine.id, amount: '300', method: 'cash' });
    const d = await c.call('GET', `/invoices/${mine.id}`);
    expect(d.s).toBe(200);
    expect(d.b).toMatchObject({ invoice_no: mine.invoice_no, student_name: 'Student 1', paid_total: '300.00', balance: '700.00' });
    expect(d.b.items.length).toBeGreaterThanOrEqual(1);
    expect(d.b.payments).toHaveLength(1);
    const family = { type: 'guardian', perms: PORTAL_PERMS, students: [id(1)] };
    expect((await c.call('GET', `/me/invoices/${mine.id}`, undefined, family)).b.invoice_no).toBe(mine.invoice_no);
    expect((await c.call('GET', `/me/invoices/${other.id}`, undefined, family)).s).toBe(404);
    expect((await c.call('GET', `/invoices/${mine.id}`, undefined, family)).s).toBe(403);
    expect((await c.call('GET', `/invoices/${id(9)}`)).s).toBe(404);
  });
  it('students and guardians cannot reach any of the new center endpoints', async () => {
    const c = center(); const who = { type: 'guardian', perms: PORTAL_PERMS, students: [id(1)] };
    for (const [m, path, body] of [['GET', '/batch-fees'], ['GET', '/settings'], ['GET', '/discounts'], ['POST', '/jobs/run'], ['POST', `/payments/${id(7)}/reverse`, { kind: 'mistake', reason: 'abc' }], ['POST', `/invoices/${id(7)}/waive`, { amount: '1', reason: 'abc' }]] as [string, string, object?][]) {
      expect((await c.call(m, path, body, who)).s, path).toBe(403);
    }
  });
});

describe('giving back part of a payment', () => {
  it('part is refunded, the rest stays paid; further parts and the rest follow; never more than was paid', async () => {
    const c = center(); const inv = await c.billed();
    const p = (await c.call('POST', '/payments', { invoice_id: inv.id, amount: '1000', method: 'cash' })).b;
    expect((await c.call('POST', `/payments/${p.id}/reverse`, { kind: 'refund', amount: '1200', reason: 'Too much' })).b.code).toBe('REFUND_EXCEEDS_PAID');
    expect((await c.call('POST', `/payments/${p.id}/reverse`, { kind: 'mistake', amount: '300', reason: 'Wrong' })).s).toBe(422);
    const r1 = (await c.call('POST', `/payments/${p.id}/reverse`, { kind: 'refund', amount: '300', reason: 'Skipped a class' })).b;
    expect(r1).toMatchObject({ status: 'partially_refunded', refunded_total: '300.00', amount: '1000.00' });
    expect(await invoiceOf(c)).toMatchObject({ status: 'partially_paid', paid_total: '700.00', balance: '300.00' });
    expect(net(await c.ledger())).toEqual({ cash: '700.00', revenue: '-1000.00', receivable: '300.00' });
    expect((await c.call('POST', `/payments/${p.id}/reverse`, { kind: 'mistake', reason: 'Wrong' })).b.code).toBe('PAYMENT_NOT_REVERSIBLE');
    expect((await c.call('POST', `/payments/${p.id}/reverse`, { kind: 'refund', amount: '800', reason: 'More' })).b.code).toBe('REFUND_EXCEEDS_PAID');
    expect((await c.call('POST', `/payments/${p.id}/reverse`, { kind: 'refund', amount: '200', reason: 'More' })).b.refunded_total).toBe('500.00');
    const last = (await c.call('POST', `/payments/${p.id}/reverse`, { kind: 'refund', reason: 'The rest' })).b;
    expect(last).toMatchObject({ status: 'refunded', refunded_total: '1000.00' });
    expect(await invoiceOf(c)).toMatchObject({ status: 'issued', paid_total: '0.00', balance: '1000.00' });
    expect(net(await c.ledger())).toEqual({ receivable: '1000.00', revenue: '-1000.00' });
    expect(await sent(c.t, 'fees.reversed')).toHaveLength(3);
  });
  it('reports count only what is still kept, and a partial refund needs the approval right', async () => {
    const c = center(); const inv = await c.billed();
    const p = (await c.call('POST', '/payments', { invoice_id: inv.id, amount: '1000', method: 'bkash', transaction_ref: 'BK-P' })).b;
    expect((await c.call('POST', `/payments/${p.id}/reverse`, { kind: 'refund', amount: '100', reason: 'Left' }, { perms: ['fees.payment.create'] })).s).toBe(403);
    await c.call('POST', `/payments/${p.id}/reverse`, { kind: 'refund', amount: '250', reason: 'Left early' });
    expect((await c.call('GET', '/reports/overview')).b.totals.collected_this_month).toBe('750.00');
    const col = (await c.call('GET', '/reports/collections')).b;
    expect(col.rows[0]).toMatchObject({ amount: '1000.00', refunded: '250.00' });
  });
});

describe('how money is given back', () => {
  it('by cash or mobile banking, chosen at the time; online is not a way back; the ledger follows', async () => {
    const c = center(); const inv = await c.billed();
    const p = (await c.call('POST', '/payments', { invoice_id: inv.id, amount: '1000', method: 'bank_transfer', transaction_ref: 'BT-1' })).b;
    expect((await c.call('POST', `/payments/${p.id}/reverse`, { kind: 'refund', method: 'sslcommerz', reason: 'Left' })).s).toBe(400);
    expect((await c.call('POST', `/payments/${p.id}/reverse`, { kind: 'refund', method: 'bkash', amount: '200', reason: 'Skipped' })).b.status).toBe('partially_refunded');
    expect((await c.call('POST', `/payments/${p.id}/reverse`, { kind: 'refund', reason: 'The rest' })).b.status).toBe('refunded');
    expect(net(await c.ledger())).toEqual({ bank: '1000.00', mobile_wallet: '-200.00', cash: '-800.00', receivable: '1000.00', revenue: '-1000.00' });
    expect(await c.refunds()).toEqual([{ amount: '200.00', method: 'bkash' }, { amount: '800.00', method: 'cash' }]);
  });
});

describe('seeing the price before the invoice', () => {
  it('shows the fee, the discounts that would apply and the total; nothing is saved; scope is respected', async () => {
    const c = center(); await c.student(1); await c.student(2);
    const p = await c.plan({ amount: '1000' });
    await c.call('POST', '/fee-assignments', { fee_plan_id: p.id, enrollment_ids: [id(1001), id(1002)] });
    const family = { type: 'guardian', perms: PORTAL_PERMS, students: [id(1)] };
    expect((await c.call('GET', `/students/${id(1)}/fee-preview`)).b).toMatchObject({ student_name: 'Student 1', subtotal: '1000.00', discount_total: '0.00', total: '1000.00' });
    await c.call('POST', '/discounts', { name: 'Eid', kind: 'promo', promo_code: 'EID10', value_type: 'percent', value: '10' });
    await c.call('POST', '/me/promo', { student_id: id(1), code: 'EID10' }, family);
    const mine = (await c.call('GET', `/me/fee-preview?student_id=${id(1)}`, undefined, family)).b;
    expect(mine).toMatchObject({ subtotal: '1000.00', discount_total: '100.00', total: '900.00' });
    expect(mine.items[0]).toMatchObject({ fee: p.name, already_billed: false, total: '900.00', discounts: [{ name: 'Eid', amount: '100.00' }] });
    expect((await c.call('GET', `/students/${id(2)}/fee-preview`)).b.total).toBe('1000.00');
    expect((await c.call('GET', `/me/fee-preview?student_id=${id(2)}`, undefined, family)).s).toBe(404);   // not their child
    expect((await c.call('GET', `/students/${id(1)}/fee-preview`, undefined, family)).s).toBe(403);
    await c.call('POST', '/invoices/generate', { period: new Date().toISOString().slice(0, 7) });
    const after = (await c.call('GET', `/students/${id(1)}/fee-preview`)).b;
    expect(after).toMatchObject({ total: '0.00' }); expect(after.items[0].already_billed).toBe(true);
    expect((await c.call('GET', `/invoices?student_id=${id(1)}`)).b.data[0].total).toBe('900.00');
  });
});

describe('revenue and cash reports', () => {
  it('revenue by batch and subject, cash summary with refunds, and an audit line when a report is exported', async () => {
    const c = center(); const inv = await c.billed(1);
    await c.student(2); await c.call('POST', '/invoices/one-off', { kind: 'custom', description: 'Exam fee', amount: '200', due_date: '2026-12-30', student_ids: [id(2)] });
    const p = (await c.call('POST', '/payments', { invoice_id: inv.id, amount: '1000', method: 'cash' })).b;
    await c.call('POST', `/payments/${p.id}/reverse`, { kind: 'refund', amount: '150', method: 'bkash', reason: 'Left early' });
    const yr = new Date().getFullYear(); const range = `from=${yr}-01-01&to=${yr}-12-31`;
    const byBatch = (await c.call('GET', `/reports/revenue?${range}&by=batch`)).b;
    expect(byBatch.by).toBe('batch');
    expect(byBatch.rows.find((r: any) => r.id === id(500))).toMatchObject({ invoices: 1, net: '1000.00', collected: '850.00' });
    expect(byBatch.rows.find((r: any) => r.id === null)).toMatchObject({ invoices: 1, net: '200.00', collected: '0.00' });
    const bySubject = (await c.call('GET', `/reports/revenue?${range}&by=subject`)).b;
    expect(bySubject.rows.reduce((n: number, r: any) => n + Number(r.net), 0)).toBe(1200);
    const cash = (await c.call('GET', `/reports/cash?${range}`)).b;
    expect(cash.by_method).toEqual([{ method: 'bkash', received: '0.00', refunded: '150.00', net: '-150.00' }, { method: 'cash', received: '1000.00', refunded: '0.00', net: '1000.00' }]);
    expect(cash.totals).toMatchObject({ received: '1000.00', refunded: '150.00', net: '850.00', billed: '1200.00' });
    expect((await c.call('GET', `/reports/cash?from=2026-12-31&to=2026-01-01`)).s).toBe(422);
    const who = { type: 'guardian', perms: PORTAL_PERMS, students: [id(1)] };
    for (const path of [`/reports/revenue?${range}`, `/reports/cash?${range}`]) expect((await c.call('GET', path, undefined, who)).s, path).toBe(403);
    expect((await c.call('POST', '/reports/exported', { report: 'cash', rows: 2, format: 'xlsx' })).s).toBe(200);
    expect((await c.call('POST', '/reports/exported', { report: 'secrets', rows: 2, format: 'xlsx' })).s).toBe(400);
    expect((await sent(c.t, 'audit.recorded')).map((x: any) => x.action)).toContain('fees.report.exported');
  });
});

describe('long lists: dues, collections, payments', () => {
  it('pages and searches who owes and what was received, with totals worked out over every match', async () => {
    const c = center(); const a = await c.billed(1); await c.billed(2); await c.billed(3);
    await c.call('POST', '/payments', { invoice_id: a.id, amount: '400', method: 'cash' });
    const all = (await c.call('GET', '/reports/dues')).b; expect(all.count).toBe(3); expect(all.total).toBe('2600.00');   // no limit: the plain list as before
    const p1 = (await c.call('GET', '/reports/dues?limit=2&page=1')).b; const p2 = (await c.call('GET', '/reports/dues?limit=2&page=2')).b;
    expect(p1.data).toHaveLength(2); expect(p2.data).toHaveLength(1); expect(p1.meta).toMatchObject({ total: 3, has_more: true }); expect(p1.total).toBe('2600.00');   // the sum covers all pages
    const one = (await c.call('GET', '/reports/dues?limit=10&q=student 2')).b; expect(one.data.map((r: any) => r.student_name)).toEqual(['Student 2']); expect(one.total).toBe('1000.00');
    expect((await c.call('GET', '/reports/dues?limit=10&q=INV-')).b.meta.total).toBe(3);                 // an invoice number fragment also finds rows
    const yr = new Date().getFullYear(); const range = `from=${yr}-01-01&to=${yr}-12-31`;
    const got = (await c.call('GET', `/reports/collections?${range}&limit=5`)).b; expect(got.data).toHaveLength(1); expect(got.total).toBe('400.00'); expect(got.meta.total).toBe(1);
    expect((await c.call('GET', `/reports/collections?${range}&limit=5&q=nobody`)).b.data).toEqual([]);
    expect((await c.call('GET', '/reports/dues?limit=10&page=1002')).b.code).toBe('PAGE_TOO_DEEP');
  });
  it('downloads the whole dues and collections lists as CSV, 1 000 rows at a time, and writes an audit line', async () => {
    const c = center(); const a = await c.billed(1); await c.billed(2);
    await c.call('POST', '/payments', { invoice_id: a.id, amount: '400', method: 'cash' });
    const dues = await c.text('/reports/dues/export'); expect(dues.s).toBe(200); expect(dues.ct).toContain('text/csv');
    const lines = dues.t.replace(/^\uFEFF/, '').split('\r\n'); expect(lines).toHaveLength(3); expect(lines[0]).toMatch(/^invoice_no,student_name,/); expect(dues.t).toContain('Student 2');
    const yr = new Date().getFullYear();
    const got = await c.text(`/reports/collections/export?from=${yr}-01-01&to=${yr}-12-31`); expect(got.s).toBe(200); expect(got.t.replace(/^\uFEFF/, '').split('\r\n')).toHaveLength(2);
    expect((await sent(c.t, 'audit.recorded')).filter((x: any) => x.action === 'fees.report.exported').length).toBeGreaterThanOrEqual(2);
  });
  it('walks the payments list with a cursor and searches it by student or reference', async () => {
    const c = center(); const invs = [await c.billed(1), await c.billed(2), await c.billed(3)];
    for (const [i, inv] of invs.entries()) await c.call('POST', '/payments', { invoice_id: inv.id, amount: '100', method: 'cash' });
    const seen: string[] = []; let cursor: string | null = null; let pages = 0;
    do {
      const r: any = (await c.call('GET', `/payments?paging=cursor&limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)).b;
      seen.push(...r.data.map((x: any) => x.payment_no)); cursor = r.meta.next_cursor; pages++; expect(r.meta.total).toBeUndefined();
    } while (cursor && pages < 5);
    expect(pages).toBe(2); expect(new Set(seen).size).toBe(3);
    expect((await c.call('GET', '/payments?limit=10&q=student 3')).b.data.map((x: any) => x.student_name)).toEqual(['Student 3']);
    expect((await c.call('GET', `/payments?limit=10&q=${seen[0]}`)).b.data).toHaveLength(1);              // a payment number finds exactly that payment
    expect((await c.call('GET', '/payments?paging=cursor&cursor=bad')).b.code).toBe('BAD_CURSOR');
  });
});

// ====== tenant isolation over every route (task 9.2) ======
describe('every billing route is closed to other centers', () => {
  const METHODS: Record<number, string> = { 0: 'GET', 1: 'POST', 2: 'PUT', 3: 'DELETE', 4: 'PATCH' };
  const PUBLIC_ALLOWED = ['POST billing/online-payments/callback/:tenant/:kind'];             // the payment gateway; billing asks the gateway before believing it
  const found = () => {
    const out: { method: string; path: string; pub: boolean }[] = [];
    for (const mod of app.get(ModulesContainer).values()) for (const w of mod.controllers.values()) {
      const ctrl = w.metatype; if (!ctrl) continue;
      const prefix = String(Reflect.getMetadata('path', ctrl) ?? '').replace(/^\/|\/$/g, '');
      for (const name of Object.getOwnPropertyNames(ctrl.prototype)) {
        const h = ctrl.prototype[name]; if (typeof h !== 'function' || name === 'constructor') continue;
        const m = Reflect.getMetadata('method', h); if (m === undefined) continue;
        const sub = String(Reflect.getMetadata('path', h) ?? '').replace(/^\/|\/$/g, '');
        out.push({ method: METHODS[m], path: [prefix, sub].filter(Boolean).join('/'), pub: !!(Reflect.getMetadata(IS_PUBLIC, h) || Reflect.getMetadata(IS_PUBLIC, ctrl)) });
      }
    }
    return out;
  };
  const raw = async (method: string, p: string, token?: string, body?: unknown) => {
    const r = await fetch(`${base}/${p}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
    return { s: r.status, b: await r.json().catch(() => null) as any };
  };
  it('finds the routes, and only the reviewed ones are open without a token', () => {
    const all = found();
    expect(all.length).toBeGreaterThan(50);
    const open = all.filter((r) => r.pub && !r.path.startsWith('internal')).map((r) => `${r.method} ${r.path}`);
    expect(open.sort()).toEqual(PUBLIC_ALLOWED);
  });
  it('every other route answers 401 without a token and never 5xx', async () => {
    for (const r of found().filter((x) => !x.pub && !x.path.startsWith('internal'))) {
      const res = await raw(r.method, r.path.replace(/:\w+/g, id(9)));
      expect(res.s, `${r.method} ${r.path}`).toBe(401);
    }
  });
  it('another center cannot read or change this center\'s records through any id route', async () => {
    const A = center(); const B = center();
    const inv = await A.billed(1); const inv2 = await A.billed(2);
    const pay = (await A.call('POST', '/payments', { invoice_id: inv.id, amount: '300', method: 'cash' })).b;
    const grp = (await A.call('POST', '/payments/group', { student_id: id(2), amount: '100', method: 'cash', idempotency_key: 'iso-1' })).b;
    const disc = (await A.call('POST', '/discounts', { name: 'Iso', kind: 'student', value_type: 'flat', value: '10' })).b;
    const wr = (await A.call('POST', `/invoices/${inv2.id}/waiver-requests`, { amount: '5', reason: 'Because' }, { sub: id(70) })).b;
    const plan = (await A.plan()).id; const asg = (await A.call('GET', '/fee-assignments')).b.data?.[0]?.id ?? id(9);
    const groupId = grp.group_id ?? grp.payments?.[0]?.group_id ?? id(9);
    const before = JSON.stringify([(await A.call('GET', `/invoices/${inv.id}`)).b, (await A.call('GET', '/discounts')).b.length, (await A.call('GET', '/fee-plans')).b.meta?.total]);
    const toKen = await sign({ sub: id(1), tenant_id: B.t, user_type: 'staff' as any, perms: ['fees.*', 'accounts.*'] });
    const fill = (path: string) => {
      let p = path;
      if (p.startsWith('billing/fee-plans')) return p.replace(':id', plan);
      if (p.includes('discounts/:id/students/:studentId')) return p.replace(':id', disc.id).replace(':studentId', id(1));
      if (p.includes('discounts/:id')) return p.replace(':id', disc.id);
      if (p.includes('fee-assignments/:id')) return p.replace(':id', asg);
      if (p.includes('batch-fees/:batchId/:planId')) return p.replace(':batchId', id(500)).replace(':planId', plan);
      if (p.includes('students/:id/fee-preview')) return p.replace(':id', id(1));
      if (p.includes('waiver-requests/:id')) return p.replace(':id', wr.id);
      if (p.includes('payments/groups/:id')) return p.replace(':id', groupId);
      if (p.includes('payments/:id')) return p.replace(':id', pay.id);
      if (p.includes('invoices/:id')) return p.replace(':id', inv.id);
      throw new Error(`unclassified id route: ${path} — give it a fixture in the isolation test`);
    };
    const body = { reason: 'abcdef', note: 'abcdef', amount: '1', kind: 'refund', method: 'cash', student_ids: [id(1)], student_id: id(1), invoice_id: inv.id, rules: [], name: 'x', value_type: 'flat', value: '1' };
    for (const r of found().filter((x) => !x.pub && !x.path.startsWith('internal') && /:\w+/.test(x.path))) {
      const res = await raw(r.method, fill(r.path), toKen, body);
      expect(res.s, `${r.method} ${r.path}`).toBeGreaterThanOrEqual(400);
      expect(res.s, `${r.method} ${r.path}`).toBeLessThan(500);
      if (r.method === 'GET' && !r.path.includes('fee-preview')) expect(res.s, `${r.method} ${r.path}`).toBe(r.path.includes('/me/') ? 403 : 404);
    }
    // lists of the other center are empty, and nothing of ours changed
    for (const p of ['invoices', 'payments', 'discounts', 'waiver-requests']) { const l = (await raw('GET', `billing/${p}`, toKen)).b; expect((l.meta?.total ?? l.data?.length ?? l.length ?? 0), p).toBe(0); }
    expect(JSON.stringify([(await A.call('GET', `/invoices/${inv.id}`)).b, (await A.call('GET', '/discounts')).b.length, (await A.call('GET', '/fee-plans')).b.meta?.total])).toBe(before);
    expect((await A.call('GET', `/payments/${pay.id}/receipt`)).b.status).toBe('completed');
  });
});
