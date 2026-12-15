import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import 'reflect-metadata';
import * as path from 'node:path';
import { Module, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { FakeStorage } from './fake-storage';
import { loadEnv, runMigrations, AuthModule, JwtVerifier, ProblemFilter, createTestKeys, AppError } from '../src/lib';
import { TenantModule } from '../src/tenant/tenant.module';
import { AuthProvisioner } from '../src/tenant/auth-provisioner';
import { DB, withPlatform } from '../src/db-schema';

loadEnv();
const SCHEMA = 'platftest';
DB.schema = SCHEMA;
process.env.TENANT_AUTO_APPROVE = 'false'; // registrations start pending, like production
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${SCHEMA}` });
const sfx = Math.floor(Math.random() * 1e6).toString(36);

// fake Auth: remembers the last status it was told, can be told to fail
const authStatus: Record<string, string> = {};
const statusCalls: [string, string][] = [];
let failStatus = false;
let n = 0;
const fakeAuth: AuthProvisioner = {
  async provision(i) { n++; authStatus[i.tenant_id] = i.status; return { owner_user_id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}` }; },
  async rollback() {},
  async setStatus(id, status) { if (failStatus) throw new AppError('INTERNAL_CALL_FAILED', 503, 'auth down'); statusCalls.push([id, status]); authStatus[id] = status; },
  async inviteUser() { throw new Error('inviteUser not faked'); },
};

let base = ''; let app: any; let sign: Awaited<ReturnType<typeof createTestKeys>>['sign'];
const call = (method: string, p: string, token?: string, body?: unknown) =>
  fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (r: Response) => (r.status === 204 ? null : r.json()) as Promise<any>;
const SUB = '00000000-0000-4000-8000-0000000000aa';
const platformToken = (perms: string[]) => sign({ sub: SUB, tenant_id: null, user_type: 'platform', perms });
const FULL = ['platform.*'];
const READONLY = ['platform.tenant.read', 'platform.support.*'];
const phone = () => '0171' + Math.floor(Math.random() * 1e7).toString().padStart(7, '0');
const register = async (name: string, extra: object = {}) => {
  const r = await call('POST', '/tenants/register', undefined, { tenant_type: 'coaching_center', name, owner: { display_name: 'Owner One', phone: phone(), password: 'Passw0rd!x' }, ...extra });
  expect(r.status).toBe(201);
  return json(r);
};
const events = async (type: string, id: string) => (await pool.query(`SELECT payload FROM outbox WHERE event_type=$1 AND tenant_id=$2`, [type, id])).rows;

let admin: string; let support: string; let A: any; let B: any; let C: any;

beforeAll(async () => {
  await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await pool.query(`CREATE SCHEMA ${SCHEMA}`);
  await runMigrations(pool, SCHEMA, path.join(__dirname, '..', 'migrations'));
  const keys = await createTestKeys();
  sign = keys.sign;
  class T {}
  (Module({ imports: [AuthModule.forRoot(await JwtVerifier.fromPublicKeyPem(keys.publicPem)), TenantModule.register(pool, fakeAuth, new FakeStorage())] }) as any)(T);
  app = await NestFactory.create(T, { logger: false, rawBody: true });
  app.useGlobalFilters(new ProblemFilter({ warn() {}, error() {}, info() {}, debug() {} } as any));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.listen(0);
  base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  admin = await platformToken(FULL);
  support = await platformToken(READONLY);
  A = await register(`Alpha Coaching ${sfx}`);
  B = await register(`Beta Tutor ${sfx}`, { tenant_type: 'solo_tutor' });
  C = await register(`Gamma Care ${sfx}`);
});
afterAll(async () => { await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`); await app.close(); await pool.end(); });

describe('platform access control', () => {
  it('needs a token, the platform user type and the right permission', async () => {
    expect((await call('GET', '/platform/tenants')).status).toBe(401);
    const owner = await sign({ sub: SUB, tenant_id: A.tenant.id, user_type: 'staff', perms: ['*'] });   // even a center owner with "*" is refused
    const r = await call('GET', '/platform/tenants', owner);
    expect(r.status).toBe(403); expect((await r.json() as any).code).toBe('PLATFORM_ONLY');
    expect((await call('GET', '/platform/tenants', await platformToken(['users.*']))).status).toBe(403);
  });

  it('support can read but not approve, suspend or change plans', async () => {
    expect((await call('GET', '/platform/tenants', support)).status).toBe(200);
    expect((await call('POST', `/platform/tenants/${A.tenant.id}/approve`, support)).status).toBe(403);
    expect((await call('POST', `/platform/tenants/${A.tenant.id}/suspend`, support)).status).toBe(403);
    expect((await call('PUT', `/platform/tenants/${A.tenant.id}/plan`, support, { plan_code: 'basic' })).status).toBe(403);
  });
});

describe('listing, detail, stats', () => {
  it('lists every center across tenants, pending first, with filters and paging', async () => {
    const all = await json(await call('GET', '/platform/tenants?limit=50', admin));
    const mine = all.data.filter((t: any) => t.slug.endsWith(sfx));
    expect(mine).toHaveLength(3);
    expect(all.data[0].status).toBe('pending');
    expect(all.meta.total).toBeGreaterThanOrEqual(3);
    const solo = await json(await call('GET', '/platform/tenants?type=solo_tutor', admin));
    expect(solo.data.map((t: any) => t.id)).toContain(B.tenant.id);
    expect(solo.data.every((t: any) => t.tenant_type === 'solo_tutor')).toBe(true);
    const q = await json(await call('GET', `/platform/tenants?q=gamma%20care`, admin));
    expect(q.data.map((t: any) => t.id)).toEqual([C.tenant.id]);
    const page = await json(await call('GET', '/platform/tenants?limit=2&page=1', admin));
    expect(page.data).toHaveLength(2);
    expect(page.data[0]).not.toHaveProperty('address');
  });

  it('shows one center with usage numbers; unknown ids are 404', async () => {
    const d = await json(await call('GET', `/platform/tenants/${A.tenant.id}`, admin));
    expect(d.name).toBe(`Alpha Coaching ${sfx}`); expect(d.status).toBe('pending'); expect(d.plan_code).toBe('trial');
    expect(d.usage.branches).toBe(1); expect(d.usage.feature_flags).toHaveProperty('guardian_portal');
    expect((await call('GET', `/platform/tenants/00000000-0000-4000-8000-000000000999`, admin)).status).toBe(404);
    expect((await call('GET', '/platform/tenants/not-a-uuid', admin)).status).toBe(404);
  });

  it('reports analytics for the platform dashboard (platform team only)', async () => {
    const a = await json(await call('GET', '/platform/analytics?months=6', admin));
    expect(a.months).toHaveLength(6);
    expect(a.kpis.centers_total).toBeGreaterThanOrEqual(3);
    expect(a.series.new_centers).toHaveLength(6); expect(a.series.revenue).toHaveLength(6);
    expect(a.series.total_centers[5].count).toBe(a.kpis.centers_total);                 // the running total ends at today's number
    expect(a.breakdown.size.reduce((n: number, x: any) => n + x.n, 0)).toBeGreaterThanOrEqual(0);
    expect(a.tops.recent_payments).toBeInstanceOf(Array);
    const owner = await sign({ sub: SUB, tenant_id: A.tenant.id, user_type: 'staff', perms: ['*'] });
    expect((await call('GET', '/platform/analytics', owner)).status).toBe(403);
  });

  it('paged lists for the dashboard pages: payments, renewals, usage (filters + paging, platform team only)', async () => {
    const p = await json(await call('GET', '/platform/payments?limit=2&page=1&status=succeeded', admin));
    expect(p.data).toBeInstanceOf(Array); expect(p.meta.limit).toBe(2); expect(p.summary.paid_bdt).toBeGreaterThanOrEqual(0); expect(p.data.every((x: any) => x.status === 'succeeded')).toBe(true);
    const r = await json(await call('GET', '/platform/renewals?window=30', admin));
    expect(r.data).toBeInstanceOf(Array); expect(Object.keys(r.counts).sort()).toEqual(['d30', 'd60', 'd7', 'd90', 'grace', 'lapsed']);
    expect((await call('GET', '/platform/renewals?window=lapsed&limit=5&q=zzz-nothing', admin)).status).toBe(200);
    const u = await json(await call('GET', '/platform/usage?limit=2&q=Alpha', admin));
    expect(u.data.every((x: any) => typeof x.students === 'number' && 'attendance_rate' in x)).toBe(true);
    const owner = await sign({ sub: SUB, tenant_id: A.tenant.id, user_type: 'staff', perms: ['*'] });
    for (const path of ['payments', 'renewals', 'usage']) expect((await call('GET', '/platform/' + path, owner)).status).toBe(403);
  });

  it('reports platform stats', async () => {
    const s = await json(await call('GET', '/platform/stats', admin));
    expect(s.total).toBeGreaterThanOrEqual(3);
    expect(s.by_status.pending).toBeGreaterThanOrEqual(3);
    expect(s.by_type.solo_tutor).toBeGreaterThanOrEqual(1);
    expect(s.new_last_30_days).toBeGreaterThanOrEqual(3);
  });
});

describe('approve / suspend / reactivate', () => {
  it('approves a pending center: Core + Auth change, event emitted', async () => {
    expect(authStatus[A.tenant.id]).toBe('pending');
    const r = await json(await call('POST', `/platform/tenants/${A.tenant.id}/approve`, admin));
    expect(r.status).toBe('active');
    expect(authStatus[A.tenant.id]).toBe('active');
    expect((await events('tenant.approved', A.tenant.id))[0].payload).toMatchObject({ status: 'active', from: 'pending' });
  });

  it('enforces the allowed transitions', async () => {
    const again = await call('POST', `/platform/tenants/${A.tenant.id}/approve`, admin);
    expect(again.status).toBe(422); expect((await again.json() as any).code).toBe('INVALID_TRANSITION');
    expect((await call('POST', `/platform/tenants/${B.tenant.id}/suspend`, admin)).status).toBe(422);      // pending can't be suspended
    expect((await call('POST', `/platform/tenants/${A.tenant.id}/reactivate`, admin)).status).toBe(422);   // active can't be reactivated
    expect((await call('POST', `/platform/tenants/00000000-0000-4000-8000-000000000999/approve`, admin)).status).toBe(404);
  });

  it('suspends and reactivates, telling Auth each time', async () => {
    expect((await json(await call('POST', `/platform/tenants/${A.tenant.id}/suspend`, admin))).status).toBe('suspended');
    expect(authStatus[A.tenant.id]).toBe('suspended');
    expect((await json(await call('POST', `/platform/tenants/${A.tenant.id}/reactivate`, admin))).status).toBe('active');
    expect(authStatus[A.tenant.id]).toBe('active');
    expect(statusCalls.filter(([id]) => id === A.tenant.id).map(([, s]) => s)).toEqual(['active', 'suspended', 'active']);
    expect(await events('tenant.suspended', A.tenant.id)).toHaveLength(1);
    expect(await events('tenant.reactivated', A.tenant.id)).toHaveLength(1);
  });

  it('if Auth is down nothing changes in Core', async () => {
    failStatus = true;
    const r = await call('POST', `/platform/tenants/${B.tenant.id}/approve`, admin);
    failStatus = false;
    expect(r.status).toBe(503);
    const d = await json(await call('GET', `/platform/tenants/${B.tenant.id}`, admin));
    expect(d.status).toBe('pending');
    expect(await events('tenant.approved', B.tenant.id)).toHaveLength(0);
    expect(authStatus[B.tenant.id]).toBe('pending');
  });

  it('a concurrent change is detected and Auth is put back', async () => {
    // simulate someone else approving between our read and our write
    const orig = fakeAuth.setStatus;
    fakeAuth.setStatus = async (id, status) => {
      await orig(id, status);
      await withPlatform(pool, (db) => db.query(`UPDATE tenants SET status='closed' WHERE id=$1`, [id]));
    };
    const r = await call('POST', `/platform/tenants/${C.tenant.id}/approve`, admin);
    fakeAuth.setStatus = orig;
    expect(r.status).toBe(409);
    expect(authStatus[C.tenant.id]).toBe('pending');                       // reverted
    await withPlatform(pool, (db) => db.query(`UPDATE tenants SET status='pending' WHERE id=$1`, [C.tenant.id]));
  });
});

describe('plan assignment', () => {
  it('sets a plan with expiry, emits tenant.plan_changed, rejects unknown plans', async () => {
    const r = await json(await call('PUT', `/platform/tenants/${A.tenant.id}/plan`, admin, { plan_code: 'standard', plan_expires_at: '2027-06-30T00:00:00Z' }));
    expect(r.plan_code).toBe('standard'); expect(r.plan_expires_at).toContain('2027-06-30');
    expect((await events('tenant.plan_changed', A.tenant.id))[0].payload).toMatchObject({ plan_code: 'standard' });
    const bad = await call('PUT', `/platform/tenants/${A.tenant.id}/plan`, admin, { plan_code: 'platinum' });
    expect(bad.status).toBe(422); expect((await bad.json() as any).code).toBe('INVALID_PLAN');
    expect((await call('PUT', `/platform/tenants/${A.tenant.id}/plan`, admin, { plan_code: 'basic', plan_expires_at: 'soon' })).status).toBe(422);
    expect((await call('PUT', `/platform/tenants/00000000-0000-4000-8000-000000000999/plan`, admin, { plan_code: 'basic' })).status).toBe(404);
    const cleared = await json(await call('PUT', `/platform/tenants/${A.tenant.id}/plan`, admin, { plan_code: 'basic' }));
    expect(cleared.plan_expires_at).toBeNull();
  });
});
