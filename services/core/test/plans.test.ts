import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import 'reflect-metadata';
import * as path from 'node:path';
import { Module, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { loadEnv, runMigrations, AuthModule, JwtVerifier, ProblemFilter, createTestKeys, withTenant } from '../src/lib';
import { TenantModule } from '../src/tenant/tenant.module';
import { AuthProvisioner } from '../src/tenant/auth-provisioner';
import { PlanCharge, PlanChargeResult, PlanPayments } from '../src/tenant/payments';
import { PlanExpiryService } from '../src/tenant/plan-expiry.service';
import { DB, withPlatform } from '../src/db-schema';
import { FakeStorage } from './fake-storage';

loadEnv();
const SCHEMA = 'coretest_plans';
DB.schema = SCHEMA;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${SCHEMA}` });
const sfx = Math.floor(Math.random() * 1e6).toString(36);

const authCalls: { id: string; status: string }[] = []; const rollbacks: string[] = [];
let n = 0;
const fakeAuth: AuthProvisioner = {
  async provision() { return { owner_user_id: '00000000-0000-4000-8000-' + String(++n).padStart(12, '0') }; },
  async rollback(id) { rollbacks.push(id); },
  async setStatus(id, status) { authCalls.push({ id, status }); },
  async inviteUser() { throw new Error('inviteUser not faked'); },
};
const charges: PlanCharge[] = []; let chargeResult: PlanChargeResult['status'] = 'succeeded';
const payments: PlanPayments = { async charge(c) { charges.push(c); return { status: chargeResult, provider: 'dummy', reference: 'ref_' + charges.length }; } };

let base = ''; let app: any; let sign: Awaited<ReturnType<typeof createTestKeys>>['sign']; let expiry: PlanExpiryService;
const call = (method: string, p: string, token?: string, body?: unknown) =>
  fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (r: Response) => (r.status === 204 ? null : r.json()) as Promise<any>;
const platformTok = () => sign({ sub: '00000000-0000-4000-8000-0000000000bb', tenant_id: null, user_type: 'platform', perms: ['platform.*'] });
const tenantTok = (id: string, perms = ['tenant.*'], type: any = 'staff') => sign({ sub: '00000000-0000-4000-8000-0000000000aa', tenant_id: id, user_type: type, perms });
const setGrace = (d: number) => withPlatform(pool, (db) => db.query(`INSERT INTO platform_settings(key,value) VALUES ('plan_grace_days',$1::jsonb) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(d)]));
const row = async (id: string) => (await withPlatform(pool, (db) => db.query('SELECT * FROM tenants WHERE id=$1', [id]))).rows[0];
const setRow = (id: string, sql: string, args: unknown[] = []) => withPlatform(pool, (db) => db.query(`UPDATE tenants SET ${sql} WHERE id=$1`, [id, ...args]));
const events = async (type: string, tenant: string) => (await pool.query('SELECT payload FROM outbox WHERE event_type=$1 AND tenant_id=$2 ORDER BY occurred_at', [type, tenant])).rows.map((r) => r.payload);
const days = (d: Date | string) => (new Date(d).getTime() - Date.now()) / 86_400_000;
let seq = 0;
async function register(extra: object = {}, autoApprove = true) {
  process.env.TENANT_AUTO_APPROVE = autoApprove ? 'true' : 'false';
  const r = await call('POST', '/tenants/register', undefined, { tenant_type: 'coaching_center', name: `Plan Center ${sfx} ${++seq}`, owner: { display_name: 'Owner', phone: '01711' + String(Math.floor(Math.random() * 1e6)).padStart(6, '0'), email: `owner${sfx}${seq}@example.test`, password: 'Passw0rd!x' }, ...extra });
  return { status: r.status, body: await json(r) };
}

beforeAll(async () => {
  await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await pool.query(`CREATE SCHEMA ${SCHEMA}`);
  await runMigrations(pool, SCHEMA, path.join(__dirname, '..', 'migrations'));
  const keys = await createTestKeys(); sign = keys.sign;
  class T {}
  (Module({ imports: [AuthModule.forRoot(await JwtVerifier.fromPublicKeyPem(keys.publicPem)), TenantModule.register(pool, fakeAuth, new FakeStorage(), payments)] }) as any)(T);
  app = await NestFactory.create(T, { logger: false, rawBody: true });
  app.useGlobalFilters(new ProblemFilter({ warn() {}, error() {}, info() {}, debug() {} } as any));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.listen(0);
  base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  expiry = app.get(PlanExpiryService);
  await setGrace(0);                                   // most tests below expect the plan end to suspend at once
});
afterAll(async () => { await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`); await app.close(); await pool.end(); });

describe('plan catalog', () => {
  it('GET /plans is public and lists the plans with price and period', async () => {
    const r = await call('GET', '/plans'); expect(r.status).toBe(200);
    const { data } = await json(r);
    expect(data.map((p: any) => p.code)).toEqual(['trial', 'basic', 'standard', 'premium']);
    expect(data[0]).toMatchObject({ code: 'trial', price_bdt: 0, period_days: 14 });
    expect(data.slice(1).every((p: any) => p.price_bdt > 0 && p.period_days === 30)).toBe(true);
  });
});

describe('choosing a plan at sign-up', () => {
  it('free trial (the default): 14 days from activation, no payment taken; owner email becomes the center email', async () => {
    const before = charges.length;
    const { status, body } = await register();
    expect(status).toBe(201); expect(body.tenant.plan_code).toBe('trial');
    const t = await row(body.tenant.id);
    expect(t.plan_period_days).toBe(14); expect(days(t.plan_expires_at)).toBeGreaterThan(13.99); expect(days(t.plan_expires_at)).toBeLessThan(14.01);
    expect(charges.length).toBe(before);
    expect(t.email).toMatch(/^owner.*@example\.test$/);
  });

  it('paid plan: the (dummy) payment is taken once with the right amount, recorded, and the period is 30 days', async () => {
    const { status, body } = await register({ plan_code: 'premium' });
    expect(status).toBe(201);
    expect(charges.at(-1)).toMatchObject({ tenantId: body.tenant.id, planCode: 'premium', amountBdt: 3000, periodDays: 30 });
    const t = await row(body.tenant.id);
    expect(t.plan_code).toBe('premium'); expect(days(t.plan_expires_at)).toBeGreaterThan(29.99);
    const pay = (await withTenant(pool, body.tenant.id, (db) => db.query('SELECT * FROM plan_payments'))).rows;
    expect(pay).toHaveLength(1); expect(pay[0]).toMatchObject({ plan_code: 'premium', amount_bdt: 3000, provider: 'dummy', status: 'succeeded' });
  });

  it('the language the person used is kept (emails to the owner use it); Bangla is the default', async () => {
    const en = (await register({ default_locale: 'en' })).body.tenant.id; const def = (await register()).body.tenant.id;
    expect((await row(en)).default_locale).toBe('en'); expect((await row(def)).default_locale).toBe('bn');
    expect((await register({ default_locale: 'fr' })).status).toBe(400);
  });

  it('a failed payment creates nothing and undoes the login that was already provisioned', async () => {
    chargeResult = 'failed';
    const slug = `pay-fail-${sfx}`;
    const { status, body } = await register({ plan_code: 'basic', slug });
    chargeResult = 'succeeded';
    expect(status).toBe(402); expect(body.code).toBe('PAYMENT_FAILED');
    expect((await withPlatform(pool, (db) => db.query('SELECT 1 FROM tenants WHERE slug=$1', [slug]))).rowCount).toBe(0);
    expect(rollbacks.length).toBeGreaterThan(0);
  });

  it('an unknown plan is refused', async () => {
    expect((await register({ plan_code: 'platinum' })).status).toBe(422);
  });

  it('the end date is saved at sign-up even while the center waits for approval, is visible to the platform team, and approval keeps it', async () => {
    const { body } = await register({ plan_code: 'trial' }, false);
    const id = body.tenant.id;
    expect(body.tenant.status).toBe('pending'); expect(days(body.tenant.plan_expires_at)).toBeGreaterThan(13.99);       // returned to the sign-up screen
    let t = await row(id);
    expect(t.status).toBe('pending'); expect(days(t.plan_expires_at)).toBeGreaterThan(13.99); expect(days(t.plan_expires_at)).toBeLessThan(14.01);
    const seen = await json(await call('GET', `/platform/tenants/${id}`, await platformTok()));
    expect(seen.plan_expires_at).toBe(new Date(t.plan_expires_at).toISOString());                                       // reflected for the admin
    await setRow(id, `plan_expires_at = now() + interval '9 days'`);                                                    // the admin can change it while pending
    expect((await call('POST', `/platform/tenants/${id}/approve`, await platformTok())).status).toBe(200);
    t = await row(id);
    expect(t.status).toBe('active'); expect(days(t.plan_expires_at)).toBeGreaterThan(8.99); expect(days(t.plan_expires_at)).toBeLessThan(9.01);   // approval did not touch it
  });

  it('if the saved end date already passed while the center waited, approval restarts the period (never approve-then-suspend)', async () => {
    const id = (await register({ plan_code: 'trial' }, false)).body.tenant.id;
    await setRow(id, `plan_expires_at = now() - interval '2 days'`);
    expect((await call('POST', `/platform/tenants/${id}/approve`, await platformTok())).status).toBe(200);
    const t = await row(id);
    expect(days(t.plan_expires_at)).toBeGreaterThan(13.99); expect(days(t.plan_expires_at)).toBeLessThan(14.01);
    expect((await expiry.runOnce()).suspended).not.toContain(id);
  });

  it('a pending center is never ended or reminded by the job, even if its saved date passes', async () => {
    const id = (await register({ plan_code: 'trial' }, false)).body.tenant.id;
    await setRow(id, `plan_expires_at = now() - interval '1 minute'`);
    const r = await expiry.runOnce();
    expect(r.suspended).not.toContain(id); expect(r.reminded).not.toContain(id); expect((await row(id)).status).toBe('pending');
  });
});

describe('automatic end of plan (exact moment)', () => {
  it('suspends exactly the active centers whose end date has passed, like a manual suspend, with reason plan_expired', async () => {
    const due = (await register()).body.tenant.id; const later = (await register()).body.tenant.id; const manual = (await register()).body.tenant.id; const open = (await register()).body.tenant.id;
    await setRow(due, `plan_expires_at = now() - interval '1 minute'`);
    await setRow(later, `plan_expires_at = now() + interval '1 day'`);
    await setRow(manual, `status='suspended', suspended_reason='manual', plan_expires_at = now() - interval '1 day'`);
    await setRow(open, `plan_expires_at = NULL`);
    authCalls.length = 0;
    const r = await expiry.runOnce();
    expect(r.suspended).toContain(due);
    for (const other of [later, manual, open]) expect(r.suspended).not.toContain(other);
    expect(authCalls.filter((c) => c.id === due)).toEqual([{ id: due, status: 'suspended' }]);   // sign-in blocked at Auth
    expect(authCalls.some((c) => c.id === later || c.id === open)).toBe(false);
    const t = await row(due);
    expect(t.status).toBe('suspended'); expect(t.suspended_reason).toBe('plan_expired');
    expect((await row(later)).status).toBe('active'); expect((await row(open)).status).toBe('active'); expect((await row(manual)).suspended_reason).toBe('manual');
    expect((await events('tenant.suspended', due)).at(-1)).toMatchObject({ status: 'suspended', reason: 'plan_expired', plan_code: 'trial' });
    expect((await events('tenant.suspended', due)).at(-1).email).toMatch(/@example\.test$/);          // Notify emails the owner
    expect((await expiry.runOnce()).suspended).not.toContain(due);                            // nothing left to do
  });

  it('is exact: not a second early, suspended once the moment passes', async () => {
    const id = (await register()).body.tenant.id;
    await setRow(id, `plan_expires_at = now() + interval '2 seconds'`);
    expect((await expiry.runOnce()).suspended).not.toContain(id);
    await new Promise((r) => setTimeout(r, 2300));
    expect((await expiry.runOnce()).suspended).toContain(id);
  });

  it('keeps going if Auth is unreachable and retries next time (no half-suspended center)', async () => {
    const id = (await register()).body.tenant.id;
    await setRow(id, `plan_expires_at = now() - interval '1 minute'`);
    const original = fakeAuth.setStatus; (fakeAuth as any).setStatus = async () => { throw new Error('auth down'); };
    const r1 = await expiry.runOnce(); (fakeAuth as any).setStatus = original;
    expect(r1.suspended).not.toContain(id); expect((await row(id)).status).toBe('active');
    expect((await expiry.runOnce()).suspended).toContain(id);
  });

  it('only one instance runs at a time (advisory lock)', async () => {
    const other = await pool.connect();
    try {
      await other.query('SELECT pg_advisory_lock(hashtext($1))', [`plan-expiry:${SCHEMA}`]);
      expect((await expiry.runOnce()).skipped).toBe(true);
    } finally { await other.query('SELECT pg_advisory_unlock(hashtext($1))', [`plan-expiry:${SCHEMA}`]); other.release(); }
  });
});

describe('grace period (set by the platform owner)', () => {
  afterAll(() => setGrace(0));
  it('keeps the center working during the grace days, sends ONE grace notice, then suspends with reason plan_expired', async () => {
    await setGrace(2);
    const id = (await register()).body.tenant.id;
    await setRow(id, `plan_expires_at = now() - interval '1 day'`);
    const r = await expiry.runOnce();
    expect(r.suspended).not.toContain(id); expect((await row(id)).status).toBe('active');
    expect(await events('tenant.plan_grace', id)).toHaveLength(1);
    expect((await events('tenant.plan_grace', id))[0]).toMatchObject({ tenant_id: id, grace_days: 2 });
    await expiry.runOnce(); expect(await events('tenant.plan_grace', id)).toHaveLength(1);
    await setRow(id, `plan_expires_at = now() - interval '3 days'`);
    expect((await expiry.runOnce()).suspended).toContain(id);
    expect((await row(id)).suspended_reason).toBe('plan_expired');
  });
  it('platform settings: read, change (0-60 only), platform team only', async () => {
    const admin = await platformTok();
    expect((await (await call('GET', '/platform/settings', admin)).json()).plan_grace_days).toBe(2);
    expect((await call('PUT', '/platform/settings', admin, { plan_grace_days: 61 })).status).toBe(400);
    expect((await call('PUT', '/platform/settings', admin, { plan_grace_days: 5 })).status).toBe(200);
    expect((await (await call('GET', '/platform/settings', admin)).json()).plan_grace_days).toBe(5);
    const center = await tenantTok((await register()).body.tenant.id, ['tenant.profile.read']);
    expect((await call('GET', '/platform/settings', center)).status).toBe(403);
  });
});

describe('reminder before the end', () => {
  it('sends ONE reminder event when the end is within 3 days, with days left and the center email; a new end date re-arms it', async () => {
    const { body } = await register(); const id = body.tenant.id;
    await setRow(id, `plan_expires_at = now() + interval '2 days'`);
    expect((await expiry.runOnce()).reminded).toContain(id);
    const ev = await events('tenant.plan_expiring', id);
    expect(ev).toHaveLength(1); expect(ev[0]).toMatchObject({ tenant_id: id, days_left: 2, plan_code: 'trial', locale: 'bn' }); expect(ev[0].email).toMatch(/@example\.test$/);
    expect((await expiry.runOnce()).reminded).not.toContain(id);
    expect(await events('tenant.plan_expiring', id)).toHaveLength(1);
    await call('PUT', `/platform/tenants/${id}/plan`, await platformTok(), { plan_code: 'basic', plan_expires_at: new Date(Date.now() + 2 * 86_400_000).toISOString() });
    expect((await expiry.runOnce()).reminded).toContain(id);
    expect(await events('tenant.plan_expiring', id)).toHaveLength(2);
  });
  it('does not remind centers that end later than 3 days or never', async () => {
    const id = (await register()).body.tenant.id;                                           // ~14 days away
    expect((await expiry.runOnce()).reminded).not.toContain(id);
  });
});

describe('reactivating and extending', () => {
  async function expired() {
    const id = (await register()).body.tenant.id;
    await setRow(id, `plan_expires_at = now() - interval '1 minute'`); await expiry.runOnce();
    expect((await row(id)).suspended_reason).toBe('plan_expired'); return id;
  }
  it('reactivating a center whose plan has ended is refused until the end date is extended', async () => {
    const id = await expired();
    const r = await call('POST', `/platform/tenants/${id}/reactivate`, await platformTok());
    expect(r.status).toBe(422); expect((await json(r)).code).toBe('PLAN_EXPIRED');
    expect((await row(id)).status).toBe('suspended');
  });
  it('giving a plan-expired center a new future end date brings it back automatically', async () => {
    const id = await expired(); authCalls.length = 0;
    const r = await call('PUT', `/platform/tenants/${id}/plan`, await platformTok(), { plan_code: 'standard', plan_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString() });
    expect(r.status).toBe(200);
    const t = await row(id);
    expect(t.status).toBe('active'); expect(t.suspended_reason).toBeNull(); expect(t.plan_code).toBe('standard');
    expect(authCalls).toContainEqual({ id, status: 'active' });
  });
  it('a center suspended BY HAND stays suspended when its plan is extended', async () => {
    const id = (await register()).body.tenant.id;
    expect((await call('POST', `/platform/tenants/${id}/suspend`, await platformTok())).status).toBe(200);
    expect((await row(id)).suspended_reason).toBe('manual');
    await call('PUT', `/platform/tenants/${id}/plan`, await platformTok(), { plan_code: 'basic', plan_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString() });
    expect((await row(id)).status).toBe('suspended');
    expect((await call('POST', `/platform/tenants/${id}/reactivate`, await platformTok())).status).toBe(200);   // manual reactivate still works
    expect((await row(id)).suspended_reason).toBeNull();
  });
  it('the platform team can still suspend any active center manually, whatever its plan', async () => {
    const id = (await register({ plan_code: 'premium' })).body.tenant.id;
    expect((await call('POST', `/platform/tenants/${id}/suspend`, await platformTok())).status).toBe(200);
  });
});

describe('GET /me/center (any signed-in account type)', () => {
  it('a student-type account sees its center name/logo/contact but nothing private', async () => {
    const id = (await register()).body.tenant.id;
    const r = await call('GET', '/me/center', await tenantTok(id, ['schedule.session.read'], 'student'));
    expect(r.status).toBe(200);
    const c = await json(r);
    expect(c).toMatchObject({ id, tenant_type: 'coaching_center' }); expect(c.name).toMatch(/Plan Center/);
    for (const hidden of ['plan_code', 'plan_expires_at', 'status', 'owner_user_id', 'business_models', 'suspended_reason']) expect(Object.keys(c)).not.toContain(hidden);
    expect((await call('GET', '/me/center')).status).toBe(401);
  });
});
