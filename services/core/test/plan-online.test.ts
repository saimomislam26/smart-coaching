import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import 'reflect-metadata';
import * as path from 'node:path';
import { createServer, type Server } from 'node:http';
import { Module, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { loadEnv, runMigrations, AuthModule, JwtVerifier, ProblemFilter, createTestKeys, withTenant } from '../src/lib';
import { TenantModule } from '../src/tenant/tenant.module';
import { AuthProvisioner } from '../src/tenant/auth-provisioner';
import { PlanOnlineService } from '../src/tenant/plan-online.service';
import { PlatformService } from '../src/tenant/platform.service';
import { DB, withPlatform } from '../src/db-schema';
import { FakeStorage } from './fake-storage';

loadEnv();
const SCHEMA = 'coretest_planonline';
DB.schema = SCHEMA;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${SCHEMA}` });
const sfx = Math.floor(Math.random() * 1e6).toString(36);
let n = 0; const statusCalls: { id: string; status: string }[] = [];
const fakeAuth: AuthProvisioner = {
  async provision() { return { owner_user_id: '00000000-0000-4000-8000-' + String(++n).padStart(12, '0') }; },
  async rollback() {}, async setStatus(id, status) { statusCalls.push({ id, status }); }, async inviteUser() { throw new Error('not faked'); },
};
let base = ''; let app: any; let sign: Awaited<ReturnType<typeof createTestKeys>>['sign']; let fake: Server;

/** The stand-in SSLCommerz: sessions it opened and what each transaction ended up as. */
const sessions = new Map<string, Record<string, string>>(); const result = new Map<string, { status: string; amount?: string }>();
const record = (t: string) => ({ status: result.get(t)!.status, tran_id: t, val_id: `VAL-${t}`, currency_amount: result.get(t)!.amount ?? sessions.get(t)!.total_amount, currency_type: 'BDT', risk_level: '0', bank_tran_id: 'B1', card_no: '4111XXXX' });

const tok = (tenant: string, perms = ['tenant.*'], type: any = 'staff') => sign({ sub: '00000000-0000-4000-8000-0000000000aa', tenant_id: tenant, user_type: type, perms });
const call = async (method: string, p: string, token?: string, body?: unknown) => {
  const r = await fetch(base + p, { method, redirect: 'manual', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { s: r.status, b: r.status === 204 || r.status === 303 ? null : ((await r.json()) as any) };
};
const back = async (t: string, kind: string, form: Record<string, string>) => {
  const r = await fetch(`${base}/plan/payments/callback/${t}/${kind}`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form) });
  return { s: r.status, to: r.headers.get('location') ?? '' };
};
const row = async (id: string) => (await withPlatform(pool, (db) => db.query('SELECT * FROM tenants WHERE id=$1', [id]))).rows[0];
const days = (d: Date | string) => (new Date(d).getTime() - Date.now()) / 86_400_000;
let seq = 0;
async function center(plan = 'basic') {
  process.env.TENANT_AUTO_APPROVE = 'true';
  const keep = process.env.PLATFORM_SSLCZ_STORE_ID; process.env.PLATFORM_SSLCZ_STORE_ID = '';          // an already-running center: it got its first period at sign-up
  const r = await fetch(base + '/tenants/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tenant_type: 'coaching_center', name: `Online Plan ${sfx} ${++seq}`, plan_code: plan, owner: { display_name: 'Owner', phone: '01711' + String(Math.floor(Math.random() * 1e6)).padStart(6, '0'), password: 'Owner12345x' } }) });
  process.env.PLATFORM_SSLCZ_STORE_ID = keep;
  return ((await r.json()) as any).tenant.id as string;
}
const tranOf = (url: string) => url.split('/').pop()!;

beforeAll(async () => {
  fake = createServer((req, res) => {
    let raw = ''; req.on('data', (d) => (raw += d));
    req.on('end', () => {
      const url = new URL(req.url!, 'http://x');
      const q = Object.fromEntries(req.method === 'POST' ? new URLSearchParams(raw) : url.searchParams);
      const ok = q.store_id === 'platformstore' && q.store_passwd === 'platformpass';
      let body: unknown;
      if (url.pathname.endsWith('/api.php')) { if (!ok) body = { status: 'FAILED', failedreason: 'Store Credential Error' }; else { sessions.set(q.tran_id, q); body = { status: 'SUCCESS', sessionkey: 'S', GatewayPageURL: `https://pay.test/${q.tran_id}` }; } }
      else if (url.pathname.endsWith('/validationserverAPI.php')) { const t = String(q.val_id).replace('VAL-', ''); body = ok && result.get(t)?.status === 'VALID' ? record(t) : { status: 'INVALID_TRANSACTION' }; }
      else body = { APIConnect: ok ? 'DONE' : 'FAILED', element: result.has(q.tran_id) ? [record(q.tran_id)] : [] };
      res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body));
    });
  });
  await new Promise<void>((r) => fake.listen(0, r));
  process.env.SSLCZ_SANDBOX_URL = `http://127.0.0.1:${(fake.address() as any).port}`;
  process.env.PLATFORM_SSLCZ_STORE_ID = 'platformstore'; process.env.PLATFORM_SSLCZ_STORE_PASSWORD = 'platformpass';
  process.env.ADMIN_APP_URL = 'http://localhost:3100';

  await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`); await pool.query(`CREATE SCHEMA ${SCHEMA}`);
  await runMigrations(pool, SCHEMA, path.join(__dirname, '..', 'migrations'));
  const keys = await createTestKeys(); sign = keys.sign;
  class T {}
  (Module({ imports: [AuthModule.forRoot(await JwtVerifier.fromPublicKeyPem(keys.publicPem)), TenantModule.register(pool, fakeAuth, new FakeStorage())] }) as any)(T);
  app = await NestFactory.create(T, { logger: false, rawBody: true });
  app.useGlobalFilters(new ProblemFilter({ warn() {}, error() {}, info() {}, debug() {} } as any));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.listen(0);
  base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
});
afterAll(async () => { await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`); await app.close(); await pool.end(); fake.close(); });

describe('a center pays its plan through the platform SSLCommerz account', () => {
  it('only the plan price is charged, and the plan is extended only after SSLCommerz confirms', async () => {
    const t = await center('basic');
    const before = new Date((await row(t)).plan_expires_at);
    const r = await call('POST', '/plan/payments/initiate', await tok(t), {});
    expect(r.s).toBe(201);
    const tran = tranOf(r.b.redirect_url);
    expect(sessions.get(tran)).toMatchObject({ total_amount: '500.00', currency: 'BDT' });          // basic = 500 taka, not what the caller says
    // a browser claiming success proves nothing
    expect((await back(t, 'success', { tran_id: tran, status: 'VALID', val_id: `VAL-${tran}` })).to).toBe('http://localhost:3100/center?plan_payment=checking');
    expect(new Date((await row(t)).plan_expires_at).getTime()).toBe(before.getTime());
    result.set(tran, { status: 'VALID' });
    const done = await back(t, 'success', { tran_id: tran, val_id: `VAL-${tran}` });
    expect(done.s).toBe(303); expect(done.to).toContain('plan_payment=success');
    expect((await back(t, 'ipn', { tran_id: tran, val_id: `VAL-${tran}` })).s).toBe(200);          // a repeat changes nothing
    const after = new Date((await row(t)).plan_expires_at);
    expect((after.getTime() - before.getTime()) / 86_400_000).toBeCloseTo(30, 1);
    const list = (await call('GET', '/plan/payments', await tok(t))).b;
    expect(list.available).toBe(true);
    expect(list.data.filter((p: any) => p.status === 'succeeded' && p.provider === 'sslcommerz')).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain('4111');
  });
  it('cancelling or failing charges nothing, and a later real confirmation still counts', async () => {
    const t = await center('basic');
    const tran = tranOf((await call('POST', '/plan/payments/initiate', await tok(t), {})).b.redirect_url);
    const ends = (await row(t)).plan_expires_at;
    expect((await back(t, 'cancel', { tran_id: tran })).to).toContain('plan_payment=cancelled');
    expect((await row(t)).plan_expires_at).toEqual(ends);
    result.set(tran, { status: 'VALID' });
    await back(t, 'ipn', { tran_id: tran });
    expect(days((await row(t)).plan_expires_at) - days(ends)).toBeCloseTo(30, 1);
  });
  it('a wrong amount waits for the platform team and extends nothing', async () => {
    const t = await center('basic');
    const tran = tranOf((await call('POST', '/plan/payments/initiate', await tok(t), {})).b.redirect_url);
    const ends = (await row(t)).plan_expires_at;
    result.set(tran, { status: 'VALID', amount: '10.00' });
    expect((await back(t, 'success', { tran_id: tran, val_id: `VAL-${tran}` })).to).toContain('plan_payment=checking');
    expect((await row(t)).plan_expires_at).toEqual(ends);
    expect((await call('GET', '/plan/payments', await tok(t))).b.data[0]).toMatchObject({ status: 'needs_check' });
  });
  it('paying brings back a center whose plan ended', async () => {
    const t = await center('basic');
    await withPlatform(pool, (db) => db.query("UPDATE tenants SET status='suspended', suspended_reason='plan_expired', plan_expires_at = now() - interval '2 days' WHERE id=$1", [t]));
    const tran = tranOf((await call('POST', '/plan/payments/initiate', await tok(t), {})).b.redirect_url);
    result.set(tran, { status: 'VALID' });
    await back(t, 'ipn', { tran_id: tran, val_id: `VAL-${tran}` });
    expect((await row(t)).status).toBe('active');
    expect(days((await row(t)).plan_expires_at)).toBeGreaterThan(27);         // counted from now, not from the old end date
  });
  it('the hourly check finds money we were never told about', async () => {
    const t = await center('basic');
    const tran = tranOf((await call('POST', '/plan/payments/initiate', await tok(t), {})).b.redirect_url);
    result.set(tran, { status: 'VALID' });
    await withPlatform(pool, (db) => db.query("UPDATE plan_payments SET created_at = now() - interval '10 minutes'"));
    await app.get(PlanOnlineService).reconcile();
    expect((await call('GET', '/plan/payments', await tok(t))).b.data[0]).toMatchObject({ status: 'succeeded' });
  });
  it('refuses a free plan, an unknown plan, other people and a platform account that is not set up', async () => {
    const t = await center('basic');
    expect((await call('POST', '/plan/payments/initiate', await tok(t), { plan_code: 'trial' })).b.code).toBe('PLAN_IS_FREE');
    expect((await call('POST', '/plan/payments/initiate', await tok(t), { plan_code: 'nope' })).b.code).toBe('INVALID_PLAN');
    expect((await call('POST', '/plan/payments/initiate', await tok(t, ['tenant.profile.read']), {})).s).toBe(403);
    expect((await call('POST', '/plan/payments/initiate', await tok(t, ['tenant.*'], 'student'), {})).s).toBe(403);
    expect((await call('POST', '/plan/payments/initiate', undefined, {})).s).toBe(401);
    expect((await back(t, 'success', { tran_id: 'PLDOESNOTEXIST' })).to).toContain('plan_payment=failed');
    process.env.PLATFORM_SSLCZ_STORE_ID = '';
    expect((await call('POST', '/plan/payments/initiate', await tok(t), {})).b.code).toBe('PLAN_PAYMENT_NOT_SET_UP');
    expect((await call('GET', '/plan/payments', await tok(t))).b.available).toBe(false);
    process.env.PLATFORM_SSLCZ_STORE_ID = 'platformstore';
  });
  it('one center cannot settle or see another center\'s payment', async () => {
    const a = await center('basic'); const b = await center('basic');
    const tran = tranOf((await call('POST', '/plan/payments/initiate', await tok(a), {})).b.redirect_url);
    result.set(tran, { status: 'VALID' });
    expect((await back(b, 'ipn', { tran_id: tran, val_id: `VAL-${tran}` })).s).toBe(200);
    expect((await row(b)).plan_code).toBe('basic');
    expect((await call('GET', '/plan/payments', await tok(b))).b.data.filter((p: any) => p.reference === tran)).toHaveLength(0);
    void statusCalls; void withTenant;
  });
});

/** Signing up on a paid plan: the center waits (pending) until SSLCommerz confirms the money. */
async function signUp(plan = 'basic', auto = 'true') {
  process.env.TENANT_AUTO_APPROVE = auto;
  const r = await fetch(base + '/tenants/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tenant_type: 'coaching_center', name: `Signup Pay ${sfx} ${++seq}`, plan_code: plan, owner: { display_name: 'Owner', phone: '01711' + String(Math.floor(Math.random() * 1e6)).padStart(6, '0'), password: 'Owner12345x' } }) });
  return { s: r.status, b: (await r.json()) as any };
}
const payRows = async (t: string) => (await withPlatform(pool, (db) => db.query('SELECT * FROM plan_payments WHERE tenant_id=$1 ORDER BY created_at', [t]))).rows;

describe('paying for the plan while signing up', () => {
  it('a paid plan waits for the money; the payment is recorded and nothing is approved early', async () => {
    const { s, b } = await signUp();
    expect(s).toBe(201);
    expect(b).toMatchObject({ next: 'await_payment', payment_required: true, tenant: { status: 'pending' }, payment: { amount_bdt: 500 } });
    const t = b.tenant.id; const tran = tranOf(b.payment.redirect_url);
    expect(sessions.get(tran)).toMatchObject({ total_amount: '500.00', currency: 'BDT' });
    expect(sessions.get(tran).success_url).toBe(`http://localhost:4100/api/v1/plan/payments/callback/${t}/success`);
    expect((await row(t)).signup_payment_due).toBe(true);
    const [p] = await payRows(t);
    expect(p).toMatchObject({ purpose: 'signup', status: 'initiated', reference: tran, amount_bdt: 500, provider: 'sslcommerz', mode: 'sandbox', session_key: 'S', currency: 'BDT' });
    expect(statusCalls.filter((x) => x.id === t && x.status === 'active')).toHaveLength(0);
    // the team cannot approve a center that has not paid
    await expect(app.get(PlatformService).change(t, 'approve', null)).rejects.toMatchObject({ code: 'SIGNUP_PAYMENT_PENDING' });
  });
  it('after SSLCommerz confirms: the plan starts, the center is approved, and every detail is stored', async () => {
    const { b } = await signUp();
    const t = b.tenant.id; const tran = tranOf(b.payment.redirect_url);
    expect((await back(t, 'success', { tran_id: tran, status: 'VALID', val_id: `VAL-${tran}` })).to).toContain('result=checking');       // a browser's word alone is not enough
    expect((await row(t)).signup_payment_due).toBe(true);
    result.set(tran, { status: 'VALID' });
    const done = await back(t, 'success', { tran_id: tran, val_id: `VAL-${tran}`, card_no: '4111111111111111' });
    expect(done.s).toBe(303);
    expect(done.to).toMatch(new RegExp(`^http://localhost:3200/register/payment\\?tenant=${t}&result=success&code=signup-pay-.+&ref=${tran}$`));
    const c = await row(t);
    expect(c).toMatchObject({ signup_payment_due: false, plan_code: 'basic' });
    expect(days(c.plan_expires_at)).toBeGreaterThan(29);
    expect(statusCalls.filter((x) => x.id === t && x.status === 'active')).toHaveLength(1);
    expect((await row(t)).status).toBe('active');
    const [p] = await payRows(t);
    expect(p).toMatchObject({ status: 'succeeded', val_id: `VAL-${tran}`, gateway_status: 'VALID', currency: 'BDT', risk_level: '0' });
    expect(p.paid_at).toBeTruthy(); expect(p.bank_tran_id).toBeTruthy(); expect(p.validation).toBeTruthy();
    expect(JSON.stringify(p)).not.toContain('4111111111111111');
    expect((await back(t, 'ipn', { tran_id: tran, val_id: `VAL-${tran}` })).s).toBe(200);                   // a repeat changes nothing
    expect(statusCalls.filter((x) => x.id === t && x.status === 'active')).toHaveLength(1);
    expect((await payRows(t)).filter((x) => x.status === 'succeeded')).toHaveLength(1);
  });
  it('without automatic approval the center stays pending after paying, ready for the team', async () => {
    const { b } = await signUp('basic', 'false');
    const t = b.tenant.id; const tran = tranOf(b.payment.redirect_url);
    result.set(tran, { status: 'VALID' });
    await back(t, 'ipn', { tran_id: tran, val_id: `VAL-${tran}` });
    expect(await row(t)).toMatchObject({ status: 'pending', signup_payment_due: false });
    expect(days((await row(t)).plan_expires_at)).toBeGreaterThan(29);
    process.env.TENANT_AUTO_APPROVE = 'true';
  });
  it('a failed or cancelled payment can be tried again, once; nothing is charged for the first try', async () => {
    const { b } = await signUp();
    const t = b.tenant.id; const first = tranOf(b.payment.redirect_url);
    expect((await back(t, 'cancel', { tran_id: first })).to).toContain('result=cancelled');
    const again = await call('POST', `/tenants/${t}/signup-payment`, undefined, {});
    expect(again.s).toBe(200);
    const second = tranOf(again.b.redirect_url);
    expect(second).not.toBe(first);
    expect((await payRows(t)).map((x) => x.status)).toEqual(['cancelled', 'initiated']);
    result.set(second, { status: 'VALID' });
    await back(t, 'ipn', { tran_id: second, val_id: `VAL-${second}` });
    expect((await row(t)).signup_payment_due).toBe(false);
    expect((await call('POST', `/tenants/${t}/signup-payment`, undefined, {})).b.code).toBe('NOTHING_TO_PAY');
    expect((await call('POST', '/tenants/not-an-id/signup-payment', undefined, {})).s).toBeGreaterThanOrEqual(400);
  });
  it('a free plan needs no payment, and with the account switched off the old path still works', async () => {
    const free = await signUp('trial');
    expect(free.b.payment_required).toBeFalsy();
    expect((await row(free.b.tenant.id)).signup_payment_due).toBe(false);
    const keep = process.env.PLATFORM_SSLCZ_STORE_ID; process.env.PLATFORM_SSLCZ_STORE_ID = '';
    const off = await signUp('basic');
    process.env.PLATFORM_SSLCZ_STORE_ID = keep;
    expect(off.b.payment_required).toBeFalsy();
    expect(off.b.tenant.status).toBe('active');
  });
});
