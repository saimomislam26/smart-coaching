import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import 'reflect-metadata';
import * as path from 'node:path';
import { createServer, type Server } from 'node:http';
import { Module, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { loadEnv, runMigrations, AuthModule, JwtVerifier, ProblemFilter, createTestKeys, dispatchEvent, newEventId, withTenant } from '../src/lib';
import { FeePlansModule } from '../src/fees/fee-plans.module';
import { CollectModule } from '../src/collect/collect.module';
import { DB } from '../src/collect/common';
import { open, seal } from '../src/payments/secrets';
import { projectionHandlers } from '../src/projections';

loadEnv();
const SCHEMA = 'billingtest_online';
DB.schema = SCHEMA;
process.env.BILLING_SECRET_KEY = 'test-secret-key-0123456789';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${SCHEMA}` });
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const now = () => new Date().toISOString();
let base = ''; let app: any; let sign: Awaited<ReturnType<typeof createTestKeys>>['sign']; let fake: Server; let tenants = 0;

/** What the stand-in SSLCommerz knows: sessions it opened and what happened to each transaction. */
const sessions = new Map<string, Record<string, string>>();
const paid = new Map<string, { status: string; amount?: string; risk?: string }>();
const record = (tran: string) => {
  const p = paid.get(tran)!; const s = sessions.get(tran)!;
  return { status: p.status, tran_id: tran, val_id: `VAL-${tran}`, amount: p.amount ?? s.total_amount, currency_amount: p.amount ?? s.total_amount, currency_type: 'BDT', currency: 'BDT', risk_level: p.risk ?? '0', bank_tran_id: 'BANK1', card_no: '4111XXXXXXXX1111' };
};

beforeAll(async () => {
  fake = createServer((req, res) => {
    let raw = ''; req.on('data', (d) => (raw += d));
    req.on('end', () => {
      const url = new URL(req.url!, 'http://x');
      const q = Object.fromEntries(req.method === 'POST' ? new URLSearchParams(raw) : url.searchParams);
      const ok = q.store_id === 'goodstore' && q.store_passwd === 'goodpass';
      let body: unknown;
      if (url.pathname.endsWith('/api.php')) {
        if (!ok) body = { status: 'FAILED', failedreason: 'Store Credential Error' };
        else { sessions.set(q.tran_id, q); body = { status: 'SUCCESS', sessionkey: 'SESSION1', GatewayPageURL: `https://pay.test/${q.tran_id}` }; }
      } else if (url.pathname.endsWith('/validationserverAPI.php')) {
        const tran = String(q.val_id).replace('VAL-', '');
        body = ok && paid.get(tran)?.status === 'VALID' ? record(tran) : { status: 'INVALID_TRANSACTION' };
      } else body = ok ? { APIConnect: 'DONE', no_of_trans_found: paid.has(q.tran_id) ? 1 : 0, element: paid.has(q.tran_id) ? [record(q.tran_id)] : [] } : { APIConnect: 'FAILED' };
      res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body));
    });
  });
  await new Promise<void>((r) => fake.listen(0, r));
  process.env.SSLCZ_SANDBOX_URL = `http://127.0.0.1:${(fake.address() as any).port}`;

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
afterAll(async () => { await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`); await app.close(); await pool.end(); fake.close(); });

/** A center with one billed student (1000 taka). */
async function center(connect = true) {
  const t = `44444444-4444-4444-8444-${String(++tenants).padStart(12, '0')}`;
  const student = id(tenants * 10);
  const call = async (method: string, p: string, body?: unknown, who: { type?: string; perms?: string[]; me?: string; branches?: string[] } = {}) => {
    const token = await sign({ sub: id(1), tenant_id: t, user_type: (who.type ?? 'staff') as any, perms: who.perms ?? ['fees.*'], profile_ref_id: who.me, branch_ids: who.branches });
    const r = await fetch(`${base}/billing${p}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { s: r.status, b: r.status === 204 ? null : ((await r.json()) as any) };
  };
  const send = (type: string, payload: object) => dispatchEvent(pool, 'billing', projectionHandlers, { event_id: newEventId(), type, version: 1, tenant_id: t, occurred_at: now(), actor: null, request_id: null, payload }, undefined, SCHEMA);
  await send('student.updated', { student_id: student, student_code: 'STU-1', name: 'Anika', status: 'active', deleted: false, primary_guardian_phone: '+8801811000000', as_of: now() });
  await send('enrollment.approved', { snapshot: { enrollment_id: id(tenants * 10 + 1), student_id: student, batch_id: id(500), class_id: id(900), subject_ids: [], kind: 'regular', status: 'approved', start_date: '2026-01-01', as_of: now() } });
  const plan = (await call('POST', '/fee-plans', { name: 'Tuition', model: 'monthly', amount: '1000', due_day: 10 })).b;
  await call('POST', '/fee-assignments', { fee_plan_id: plan.id, batch_id: id(500) });
  await call('POST', '/invoices/generate', { period: '2026-12' });
  if (connect) await call('PUT', '/gateway', { store_id: 'goodstore', store_password: 'goodpass', mode: 'sandbox', enabled: true });
  const me = { type: 'student', perms: ['fees.invoice.read', 'fees.payment.read'], me: student };
  const invoice = async () => (await call('GET', '/invoices')).b.data[0];
  const start = async (amount?: string) => {
    const r = await call('POST', '/online-payments/initiate', { invoice_id: (await invoice()).id, amount }, me);
    return { ...r, tran: String(r.b.redirect_url ?? '').split('/').pop()! };
  };
  const back = async (kind: string, form: Record<string, string>) => {
    const r = await fetch(`${base}/billing/online-payments/callback/${t}/${kind}`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form) });
    return { s: r.status, to: r.headers.get('location') ?? '' };
  };
  return { t, call, me, invoice, start, back };
}

describe('connecting the center account', () => {
  it('checks the password with SSLCommerz, stores it encrypted and never gives it back', async () => {
    const c = await center(false);
    const wrong = (await c.call('PUT', '/gateway', { store_id: 'goodstore', store_password: 'nope', mode: 'sandbox', enabled: true })).b;
    expect(wrong).toMatchObject({ enabled: false, test_ok: false, connection: { ok: false } });
    expect((await c.call('GET', '/me/fees', undefined, c.me)).b.online.available).toBe(false);
    const good = (await c.call('PUT', '/gateway', { store_id: 'goodstore', store_password: 'goodpass', mode: 'sandbox', enabled: true })).b;
    expect(good).toMatchObject({ enabled: true, test_ok: true, store_id: 'goodstore' });
    expect(JSON.stringify(good)).not.toContain('goodpass');
    const stored = (await withTenant(pool, c.t, (db) => db.query('SELECT secrets_enc FROM payment_gateways'))).rows[0].secrets_enc;
    expect(stored).not.toContain('goodpass');
    expect((await c.call('PUT', '/gateway', { store_id: 'goodstore', mode: 'sandbox', enabled: true })).b.enabled).toBe(true);     // password kept
    expect((await c.call('GET', '/gateway', undefined, { branches: [id(5)] })).s).toBe(403);
    expect((await c.call('GET', '/gateway', undefined, c.me)).s).toBe(403);
  });
  it('a stored secret cannot be opened as another center', () => {
    const s = seal('secret', 'a:sslcommerz');
    expect(open(s, 'a:sslcommerz')).toBe('secret');
    expect(() => open(s, 'b:sslcommerz')).toThrow();
  });
});

describe('paying online', () => {
  it('is accepted only after SSLCommerz confirms it, once, with a receipt', async () => {
    const c = await center();
    const r = await c.start();
    expect(r.s).toBe(201);
    expect(sessions.get(r.tran)).toMatchObject({ total_amount: '1000.00', currency: 'BDT', cus_phone: '+8801811000000' });
    // a browser claiming success proves nothing
    expect((await c.back('success', { tran_id: r.tran, status: 'VALID', val_id: `VAL-${r.tran}`, amount: '1000.00' })).to).toContain('payment=checking');
    expect((await c.invoice()).status).toBe('issued');
    paid.set(r.tran, { status: 'VALID' });
    const done = await c.back('success', { tran_id: r.tran, val_id: `VAL-${r.tran}` });
    expect(done.s).toBe(303);
    expect(done.to).toBe('http://localhost:3200/student?payment=success#fees');
    expect((await c.back('ipn', { tran_id: r.tran, val_id: `VAL-${r.tran}` })).s).toBe(200);
    expect(await c.invoice()).toMatchObject({ status: 'paid', paid_total: '1000.00' });
    const mine = (await c.call('GET', '/me/fees', undefined, c.me)).b;
    expect(mine.payments).toHaveLength(1);
    expect(mine.payments[0]).toMatchObject({ method: 'sslcommerz', status: 'completed' });
    expect(mine.payments[0].receipt_no).toBeTruthy();
    expect((await c.call('POST', `/payments/${mine.payments[0].id}/reverse`, { kind: 'mistake', reason: 'abc' })).b.code).toBe('ONLINE_PAYMENT_REFUND_ONLY');
  });
  it('cancelling pays nothing; a later real confirmation still counts', async () => {
    const c = await center();
    const r = await c.start('400');
    expect((await c.back('cancel', { tran_id: r.tran })).to).toContain('payment=cancelled');
    expect((await c.call('GET', '/me/fees', undefined, c.me)).b.payments).toHaveLength(0);
    paid.set(r.tran, { status: 'VALID' });
    await c.back('ipn', { tran_id: r.tran });
    expect(await c.invoice()).toMatchObject({ status: 'partially_paid', paid_total: '400.00' });
  });
  it('a risky payment, a wrong amount or a second payment of the same fee waits for a person', async () => {
    const c = await center();
    const risky = await c.start('100'); paid.set(risky.tran, { status: 'VALID', risk: '1' });
    expect((await c.back('success', { tran_id: risky.tran, val_id: `VAL-${risky.tran}` })).to).toContain('payment=checking');
    const wrong = await c.start('100'); paid.set(wrong.tran, { status: 'VALID', amount: '10.00' });
    await c.back('success', { tran_id: wrong.tran, val_id: `VAL-${wrong.tran}` });
    const first = await c.start('800'); const second = await c.start('800');
    paid.set(first.tran, { status: 'VALID' }); paid.set(second.tran, { status: 'VALID' });
    await c.back('ipn', { tran_id: first.tran }); await c.back('ipn', { tran_id: second.tran });
    expect(await c.invoice()).toMatchObject({ paid_total: '800.00' });
    const waiting = (await c.call('GET', '/payments?status=pending_verification')).b.data;
    expect(waiting).toHaveLength(3);
    expect(waiting.every((p: any) => p.verification_note)).toBe(true);
  });
  it('hourly check finds money we were never told about', async () => {
    const c = await center();
    const r = await c.start(); paid.set(r.tran, { status: 'VALID' });
    await withTenant(pool, c.t, (db) => db.query("UPDATE gateway_transactions SET created_at = now() - interval '10 minutes'"));
    await c.call('POST', '/jobs/run');
    expect((await c.invoice()).status).toBe('paid');
  });
  it('a payment still being made is left open; only a final refusal closes it', async () => {
    const c = await center();
    const r = await c.start();
    const run = async () => {
      await withTenant(pool, c.t, (db) => db.query("UPDATE gateway_transactions SET created_at = now() - interval '10 minutes'"));
      await c.call('POST', '/jobs/run');
      return (await withTenant(pool, c.t, (db) => db.query('SELECT status FROM payments'))).rows[0].status;
    };
    paid.set(r.tran, { status: 'PROCESSING' });          // what the real sandbox says for a page not used yet
    expect(await run()).toBe('initiated');
    paid.set(r.tran, { status: 'FAILED' });
    expect(await run()).toBe('failed');
  });
  it('refuses other people, small amounts, over-payment and a center without online payment', async () => {
    const c = await center();
    const inv = await c.invoice();
    expect((await c.call('POST', '/online-payments/initiate', { invoice_id: inv.id }, { ...c.me, me: id(999) })).s).toBe(404);
    expect((await c.call('POST', '/online-payments/initiate', { invoice_id: inv.id })).s).toBe(403);
    expect((await c.start('5')).b.code).toBe('ONLINE_AMOUNT_LIMIT');
    expect((await c.start('2000')).b.code).toBe('PAYMENT_EXCEEDS_DUE');
    expect((await c.call('DELETE', '/gateway')).s).toBe(204);
    expect((await c.start()).b.code).toBe('ONLINE_PAYMENT_OFF');
    expect((await c.back('success', { tran_id: 'SCDOESNOTEXIST' })).to).toContain('payment=failed');
  });
});
