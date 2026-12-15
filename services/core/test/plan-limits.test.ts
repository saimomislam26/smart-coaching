import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import 'reflect-metadata';
import * as path from 'node:path';
import { Module, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { loadEnv, runMigrations, AuthModule, JwtVerifier, ProblemFilter, createTestKeys } from '../src/lib';
import { TenantModule } from '../src/tenant/tenant.module';
import { AuthProvisioner } from '../src/tenant/auth-provisioner';
import { DB, withPlatform } from '../src/db-schema';
import { PlanExpiryService } from '../src/tenant/plan-expiry.service';
import { PlatformService } from '../src/tenant/platform.service';
import { FakeStorage } from './fake-storage';

loadEnv();
const SCHEMA = 'planlimitstest';
DB.schema = SCHEMA;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${SCHEMA}` });
const sfx = Math.floor(Math.random() * 1e6).toString(36);
let n = 0;
const fakeAuth: AuthProvisioner = { async provision() { return { owner_user_id: '00000000-0000-4000-8000-' + String(++n).padStart(12, '0') }; }, async rollback() {}, async setStatus() {}, async inviteUser() { return { user_id: '00000000-0000-4000-8000-0000000000e1', status: 'invited', resent: false }; } };
let base = ''; let app: any; let sign: Awaited<ReturnType<typeof createTestKeys>>['sign'];
const raw = (method: string, p: string, token?: string, body?: unknown) =>
  fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
const call = (method: string) => async (c: { t: string }, p: string, b?: unknown) => { const r = await raw(method, p, c.t || undefined, b); const ty = r.headers.get('content-type') ?? ''; return { s: r.status, b: r.status === 204 ? null : ty.includes('json') ? await r.json() : await r.text() }; };
const post = call('POST'), get = call('GET'), put = call('PUT'), del = call('DELETE');
const PERMS = ['tenant.*', 'academic.*', 'students.*', 'teachers.*', 'guardians.*'];
const sub = '00000000-0000-4000-8000-0000000000aa';
let seq = 0;
/** `t` = the center owner (knows about plans); `staff` = a clerk with every permission but not the owner role (does not). */
async function center(plan: string) {
  const r = await (await raw('POST', '/tenants/register', undefined, { tenant_type: 'coaching_center', name: `Limits ${sfx} ${++seq}`, business_models: ['multi_branch'], plan_code: plan, owner: { display_name: 'Owner', phone: '01711' + String(Math.floor(Math.random() * 1e6)).padStart(6, '0'), password: 'Passw0rd!x' } })).json();
  const mk = (roles: string[]) => sign({ sub, tenant_id: r.tenant.id, user_type: 'staff', perms: PERMS, roles } as any);
  return { id: r.tenant.id as string, t: await mk(['owner']), staff: { t: await mk(['receptionist']) } };
}
let plat: { t: string }; let platformToken = '';
const setPlan = (id: string, code: string) => withPlatform(pool, (db) => db.query('UPDATE tenants SET plan_code=$2 WHERE id=$1', [id, code]));
/** Temporarily changes a plan row (restored after each test) so the numbers can be hit with a handful of records. */
const saved: any[] = [];
async function tweak(code: string, patch: { limits?: Record<string, number | null>; features?: string[] }) {
  const cur = (await withPlatform(pool, (db) => db.query('SELECT limits, features FROM plans WHERE code=$1', [code]))).rows[0];
  saved.push({ code, ...cur });
  await withPlatform(pool, (db) => db.query('UPDATE plans SET limits = limits || $2::jsonb, features = COALESCE($3::text[], features) WHERE code=$1', [code, JSON.stringify(patch.limits ?? {}), patch.features ?? null]));
}
const restore = async () => { while (saved.length) { const s = saved.pop(); await withPlatform(pool, (db) => db.query('UPDATE plans SET limits=$2, features=$3 WHERE code=$1', [s.code, JSON.stringify(s.limits), s.features])); } };
const before = process.env.PLAN_LIMITS_ENFORCED;
const outbox = async (tenant: string, type: string) => (await pool.query('SELECT payload FROM outbox WHERE tenant_id=$1 AND event_type=$2 ORDER BY occurred_at, id', [tenant, type])).rows.map((r) => r.payload);
const NEUTRAL = 'This center has reached a limit. Please contact the center owner.';

beforeAll(async () => {
  process.env.PLAN_LIMITS_ENFORCED = 'true';
  await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await pool.query(`CREATE SCHEMA ${SCHEMA}`);
  await runMigrations(pool, SCHEMA, path.join(__dirname, '..', 'migrations'));
  const keys = await createTestKeys(); sign = keys.sign;
  class T {}
  (Module({ imports: [AuthModule.forRoot(await JwtVerifier.fromPublicKeyPem(keys.publicPem)), TenantModule.register(pool, fakeAuth, new FakeStorage())] }) as any)(T);
  app = await NestFactory.create(T, { logger: false, rawBody: true });
  app.useGlobalFilters(new ProblemFilter({ warn() {}, error() {}, info() {}, debug() {} } as any));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.listen(0);
  base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  platformToken = await sign({ sub: '00000000-0000-4000-8000-0000000000ff', user_type: 'platform', perms: ['platform.*'], roles: ['platform_admin'] } as any);
  plat = { t: platformToken };
});
afterAll(async () => { await restore(); if (before === undefined) delete process.env.PLAN_LIMITS_ENFORCED; else process.env.PLAN_LIMITS_ENFORCED = before; await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`); await app.close(); await pool.end(); });

describe('the seeded catalog', () => {
  it('is public, lists limits, abilities and Bangla texts, hides the retired plan, and each plan is more generous than the one before', async () => {
    const r = await (await raw('GET', '/plans')).json();
    const by = Object.fromEntries(r.data.map((p: any) => [p.code, p]));
    expect(Object.keys(by)).toEqual(['trial', 'basic', 'standard', 'premium']);                 // "legacy" is hidden from sign-up
    expect(by.basic.limits.max_active_students).toBeLessThan(by.standard.limits.max_active_students);
    expect(by.premium.limits.max_active_students).toBeNull(); expect(by.premium.limits.max_teachers).toBeNull(); expect(by.premium.limits.max_branches).toBeNull();
    expect(by.basic.features).toEqual(['portal_logins']);
    expect(by.standard.features).toEqual(expect.arrayContaining(['export_csv', 'bulk_actions', 'waiting_list']));
    expect(by.premium.features).toContain('priority_support');
    expect(by.trial.features).toEqual(by.standard.features); expect(by.trial.price_bdt).toBe(0);
    expect(by.basic).toMatchObject({ name_bn: 'বেসিক', description: expect.stringContaining('solo') });
    expect(by.basic.is_active).toBeUndefined(); expect(by.basic.sort_order).toBeUndefined();
  });
});

describe('the platform team manages plans', () => {
  it('lists every plan (also the hidden one) with how many centers use it; only platform users with plan permission may', async () => {
    const c = await center('basic');
    const r = await get(plat, '/platform/plans');
    expect(r.s).toBe(200);
    const by = Object.fromEntries(r.b.data.map((p: any) => [p.code, p]));
    expect(by.legacy).toMatchObject({ is_active: false, centers: 0 }); expect(by.basic.centers).toBeGreaterThanOrEqual(1);
    expect((await get(c, '/platform/plans')).s).toBe(403);
    const support = { t: await sign({ sub, user_type: 'platform', perms: ['platform.tenant.read', 'platform.support.*'], roles: ['support'] } as any) };
    expect((await get(support, '/platform/plans')).s).toBe(403);
    expect((await get({ t: '' }, '/platform/plans')).s).toBe(401);
  });

  it('creates a plan, validates it, and it appears in the public catalog at once', async () => {
    const body = { code: `gold-${sfx}`.slice(0, 29), name: 'Gold', name_bn: 'গোল্ড', description: 'Between Standard and Premium', price_bdt: 2200, period_days: 30, limits: { max_active_students: 800, max_teachers: 40, max_active_batches: 60, max_branches: 5, max_import_rows: 8000 }, features: ['portal_logins', 'export_csv'], is_active: true, sort_order: 35 };
    const r = await post(plat, '/platform/plans', body);
    expect(r.s).toBe(201); expect(r.b).toMatchObject({ code: body.code, price_bdt: 2200, features: ['portal_logins', 'export_csv'] });
    const pub = (await (await raw('GET', '/plans')).json()).data.map((p: any) => p.code);
    expect(pub.indexOf(body.code)).toBe(pub.indexOf('standard') + 1);                          // sort_order 35 sits between Standard (30) and Premium (40)
    expect((await post(plat, '/platform/plans', body)).b.code).toBe('PLAN_EXISTS');
    for (const bad of [{ code: 'Bad Code' }, { code: 'x' }, { price_bdt: -1 }, { period_days: 0 }, { features: ['teleport'] }, { limits: { max_teachers: -5 } }, { name: 'a' }, { sort_order: 'x' }]) {
      expect((await post(plat, '/platform/plans', { ...body, code: `t-${sfx}-${Math.random().toString(36).slice(2, 5)}`, ...bad })).s, JSON.stringify(bad)).toBe(400);
    }
    expect((await put(plat, `/platform/plans/${body.code}`, { ...body, price_bdt: 2400, features: ['portal_logins', 'export_csv', 'bulk_actions'], limits: { ...body.limits, max_teachers: null } })).s).toBe(200);
    const upd = (await (await raw('GET', '/plans')).json()).data.find((p: any) => p.code === body.code);
    expect(upd).toMatchObject({ price_bdt: 2400, features: ['portal_logins', 'export_csv', 'bulk_actions'] }); expect(upd.limits.max_teachers).toBeNull();
    expect((await put(plat, '/platform/plans/nope', body)).s).toBe(404);
    expect((await del(plat, `/platform/plans/${body.code}`)).s).toBe(204);                       // nobody uses it
    expect((await del(plat, `/platform/plans/${body.code}`)).s).toBe(404);
  });

  it('a change applies to every center on that plan at once (numbers and abilities)', async () => {
    const code = `edit-${sfx}`.slice(0, 29);
    const plan = { name: 'Editable', price_bdt: 100, period_days: 30, limits: { max_active_students: 2 }, features: [] as string[], is_active: true, sort_order: 50 };
    await post(plat, '/platform/plans', { code, ...plan });
    const c = await center(code);
    await post(c, '/students', { name: 'Kid One' }); await post(c, '/students', { name: 'Kid Two' });
    expect((await post(c, '/students', { name: 'Kid Three' })).b.code).toBe('PLAN_LIMIT_REACHED');
    expect((await get(c, '/students/export')).b.code).toBe('PLAN_FEATURE_UNAVAILABLE');
    await put(plat, `/platform/plans/${code}`, { ...plan, limits: { max_active_students: 5 }, features: ['export_csv'] });
    expect((await post(c, '/students', { name: 'Kid Three' })).s).toBe(201);
    expect((await get(c, '/students/export')).s).toBe(200);
    await put(plat, `/platform/plans/${code}`, { ...plan, limits: {}, features: ['export_csv'] });          // an empty limit means no limit
    for (const nm of ['Kid Four', 'Kid Five', 'Kid Six']) expect((await post(c, '/students', { name: nm })).s).toBe(201);
    await put(plat, `/platform/plans/${code}`, { ...plan, limits: {}, features: ['export_csv'], is_active: false });   // keep it out of later "available from" hints
  });

  it('a hidden plan cannot be chosen at sign-up but centers that have it keep it; a plan in use cannot be deleted', async () => {
    const code = `hid-${sfx}`.slice(0, 29);
    const plan = { name: 'Soon retired', price_bdt: 100, period_days: 30, limits: { max_active_students: 1 }, features: [] as string[], is_active: true, sort_order: 60 };
    await post(plat, '/platform/plans', { code, ...plan });
    const c = await center(code);
    await put(plat, `/platform/plans/${code}`, { ...plan, is_active: false });
    expect((await (await raw('GET', '/plans')).json()).data.map((p: any) => p.code)).not.toContain(code);
    const reg = await raw('POST', '/tenants/register', undefined, { tenant_type: 'coaching_center', name: `Hidden ${sfx}`, plan_code: code, owner: { display_name: 'Ow', phone: '01711' + String(Math.floor(Math.random() * 1e6)).padStart(6, '0'), password: 'Passw0rd!x' } });
    expect(reg.status).toBe(422);
    expect((await get(c, '/plan')).b).toMatchObject({ plan_code: code });                                   // the existing center still has it
    await post(c, '/students', { name: 'Only One' });
    expect((await post(c, '/students', { name: 'Too Many' })).b.code).toBe('PLAN_LIMIT_REACHED');            // and its numbers still apply
    const d = await del(plat, `/platform/plans/${code}`);
    expect(d.s).toBe(409); expect(d.b.code).toBe('PLAN_IN_USE');
    const other = await center('basic');                                                                      // the platform team can still put a center on a hidden plan
    expect((await raw('PUT', `/platform/tenants/${other.id}/plan`, platformToken, { plan_code: code })).status).toBe(200);
    expect((await raw('PUT', `/platform/tenants/${other.id}/plan`, platformToken, { plan_code: 'no-such-plan' })).status).toBe(422);
  });

  it('a center whose plan row was removed is treated like the default plan, never as unlimited', async () => {
    const c = await center('basic');
    await withPlatform(pool, (db) => db.query("UPDATE tenants SET plan_code='ghost' WHERE id=$1", [c.id]));
    expect((await get(c, '/plan')).b).toMatchObject({ name: 'Free trial' });
  });
});

describe('only the owner knows the plan', () => {
  it('GET /plan is for the owner; staff, even with every permission, cannot see it, and the center profile hides the plan fields from them', async () => {
    const c = await center('basic');
    await post(c, '/students', { name: 'Used One' }); await post(c, '/teachers', { name: 'Used Teacher' });
    const r = await get(c, '/plan');
    expect(r.s).toBe(200);
    expect(r.b).toMatchObject({ plan_code: 'basic', name: 'Basic', price_bdt: 500, features: ['portal_logins'], usage: { students: 1, teachers: 1, open_batches: 0, branches: 1 }, limits: { max_active_students: 100 } });
    expect(r.b.is_active).toBeUndefined();
    expect((await get(c.staff, '/plan')).s).toBe(403);
    const prof = (await get(c, '/tenant')).b; const profStaff = (await get(c.staff, '/tenant')).b;
    expect(prof.plan_code).toBe('basic'); expect(prof.plan_expires_at).toBeDefined();
    for (const k of ['plan_code', 'plan_expires_at', 'plan_period_days', 'plan_started_at', 'plan_reminder_sent_at']) expect(profStaff[k], k).toBeUndefined();
  });

  it('when a number or ability is hit, the owner gets the details and staff only "ask the owner" (no plan name, price or number)', async () => {
    await tweak('basic', { limits: { max_active_students: 1, max_teachers: 1, max_import_rows: 2, max_active_batches: 1 } });
    const c = await center('basic');
    await post(c, '/students', { name: 'Seat One' }); await post(c, '/teachers', { name: 'Teacher One' });
    const check = async (label: string, run: (who: { t: string }) => Promise<{ s: number; b: any }>, code: string, ownerHas: RegExp) => {
      const o = await run(c); const s = await run(c.staff);
      expect(o.s, `${label} owner`).toBe(403); expect(o.b.code).toBe(code); expect(o.b.title, label).toMatch(ownerHas);
      expect(s.s, `${label} staff`).toBe(403); expect(s.b.code).toBe(code); expect(s.b.title, label).toBe(NEUTRAL);
      expect(JSON.stringify({ title: s.b.title, errors: s.b.errors }), `${label} staff leaks`).not.toMatch(/Basic|plan|৳|\b500\b|Standard|upgrade/i);
    };
    await check('student', (w) => post(w, '/students', { name: 'Seat Two' }), 'PLAN_LIMIT_REACHED', /Basic plan allows 1 active students/);
    await check('teacher', (w) => post(w, '/teachers', { name: 'Teacher Two' }), 'PLAN_LIMIT_REACHED', /Basic plan allows 1 teachers/);
    await check('export', (w) => get(w, '/students/export'), 'PLAN_FEATURE_UNAVAILABLE', /Standard plan/);
    await check('branch', (w) => post(w, '/branches', { name: 'Second', code: 'SEC' }), 'PLAN_LIMIT_REACHED', /Basic plan allows 1 branches|multi-branch/);
    const imp = await post(c.staff, '/students/import', { content: 'name\nA B\nC D\nE F' });
    expect(imp.s).toBe(403); expect(JSON.stringify({ title: imp.b.title, errors: imp.b.errors })).not.toMatch(/Basic|plan|upgrade/i);
    expect((await post(c, '/students/import', { content: 'name\nA B\nC D\nE F' })).b.title).toMatch(/Basic plan allows 2 rows/);
    const cls = (await post(c, '/classes', { name: 'C9' })).b; const sb = (await post(c, '/subjects', { name: 'Maths' })).b;
    const mk = async (code: string) => (await post(c, '/batches', { name: `Batch ${code}`, code, class_id: cls.id, subject_ids: [sb.id] })).b;
    const b1 = await mk('B1'); const b2 = await mk('B2');
    await post(c, `/batches/${b1.id}/status`, { status: 'open' });
    const o = await post(c, `/batches/${b2.id}/status`, { status: 'open' }); const s = await post(c.staff, `/batches/${b2.id}/status`, { status: 'open' });
    expect(o.b.title).toMatch(/Basic plan allows 1 open batches/); expect(s.b.title).toBe(NEUTRAL);
    await restore();
  });

  it('an import started by staff reports the plan limit without the plan, one started by the owner with details', async () => {
    await tweak('basic', { limits: { max_active_students: 1 } });
    const c = await center('basic');
    const finish = async (who: { t: string }, id: string) => { for (let i = 0; i < 100; i++) { const j = (await get(who, `/import-jobs/${id}`)).b; if (j.status === 'done') return j; await new Promise((r) => setTimeout(r, 150)); } throw new Error('no finish'); };
    const js = await finish(c.staff, (await post(c.staff, '/students/import', { content: 'name,phone\nStaff One,01712340001\nStaff Two,01712340002' })).b.id);
    expect(js).toMatchObject({ created_count: 1, error_count: 1 }); expect(js.errors[0].message).toBe('Please contact the center owner.');
    await restore(); await tweak('basic', { limits: { max_active_students: 2 } });
    const jo = await finish(c, (await post(c, '/students/import', { content: 'name,phone\nOwner One,01712340003\nOwner Two,01712340004' })).b.id);
    expect(jo.errors[0].message).toMatch(/Basic plan allows 2 active students/);
    await restore();
  });

  it('who is told about the plan is the owner\'s choice (owner only); the default is the owner role', async () => {
    const c = await center('basic');
    expect((await get(c, '/settings/notifications.plan_alerts')).b).toMatchObject({ value: { roles: ['owner'] } });
    expect((await put(c, '/settings/notifications.plan_alerts', { value: { roles: ['owner', 'accounts_manager'] } })).s).toBe(200);
    expect((await get(c, '/settings/notifications.plan_alerts')).b.value.roles).toEqual(['owner', 'accounts_manager']);
    expect((await put(c, '/settings/notifications.plan_alerts', { value: { roles: [1] } })).s).toBe(422);
    expect((await put(c, '/settings/notifications.plan_alerts', { value: { roles: ['a', 'a'] } })).s).toBe(422);
    expect((await get(c.staff, '/settings/notifications.plan_alerts')).s).toBe(403);
    expect((await put(c.staff, '/settings/notifications.plan_alerts', { value: { roles: ['receptionist'] } })).s).toBe(403);
    const all = (await get(c, '/settings')).b.data.map((s: any) => s.key); const allStaff = (await get(c.staff, '/settings')).b.data.map((s: any) => s.key);
    expect(all).toContain('notifications.plan_alerts'); expect(allStaff).not.toContain('notifications.plan_alerts');
  });
});

describe('plan alerts', () => {
  const expiry = () => new PlanExpiryService(pool, new PlatformService(pool, fakeAuth));
  it('"usage almost full": one email at 90%, one more at 100%, nothing more that week, again after usage fell below 80%; it carries the roles the owner chose', async () => {
    await tweak('basic', { limits: { max_active_students: 10 } });
    const c = await center('basic');
    await withPlatform(pool, (db) => db.query("UPDATE tenants SET status='active' WHERE id=$1", [c.id]));       // the job looks at active centers
    await put(c, '/settings/notifications.plan_alerts', { value: { roles: ['owner', 'accounts_manager'] } });
    const svc = expiry();
    const mine = async () => (await svc.usageAlerts()).filter((x) => x.tenant_id === c.id);
    const ids: string[] = [];
    for (let i = 0; i < 8; i++) ids.push((await post(c, '/students', { name: `Fill ${i}` })).b.id);
    expect(await mine()).toEqual([]);                                                                         // 80% is not yet "almost full"
    ids.push((await post(c, '/students', { name: 'Fill 8' })).b.id);                                          // 9 of 10 = 90%
    expect(await mine()).toEqual([{ tenant_id: c.id, resources: ['students'] }]);
    let ev = await outbox(c.id, 'tenant.plan_usage_high');
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ plan_name: 'Basic', notify_roles: ['owner', 'accounts_manager'], items: [{ resource: 'students', used: 9, max: 10, level: 'high' }] });
    expect(await mine()).toEqual([]);                                                                         // same level this week: silent
    ids.push((await post(c, '/students', { name: 'Fill 9' })).b.id);                                          // 10 of 10 = full
    expect(await mine()).toHaveLength(1);
    ev = await outbox(c.id, 'tenant.plan_usage_high'); expect(ev).toHaveLength(2); expect(ev[1].items[0].level).toBe('full');
    expect(await mine()).toEqual([]);
    for (const id of ids.slice(0, 4)) await del(c, `/students/${id}`);                                        // down to 6 of 10
    await mine();
    for (let i = 0; i < 3; i++) await post(c, '/students', { name: `Again ${i}` });                           // back to 9
    expect(await mine()).toHaveLength(1);
    expect(await outbox(c.id, 'tenant.plan_usage_high')).toHaveLength(3);
    await restore();
  });

  it('unlimited numbers never alert', async () => {
    const c = await center('premium');
    await withPlatform(pool, (db) => db.query("UPDATE tenants SET status='active' WHERE id=$1", [c.id]));
    await post(c, '/students', { name: 'Big Plan Kid' });
    expect((await expiry().usageAlerts()).filter((x) => x.tenant_id === c.id)).toEqual([]);
  });

  it('the "plan ends soon" and "plan ended" emails carry the roles too', async () => {
    const c = await center('basic');
    await withPlatform(pool, (db) => db.query("INSERT INTO platform_settings(key,value) VALUES ('plan_grace_days','0') ON CONFLICT (key) DO UPDATE SET value='0'::jsonb"));
    await put(c, '/settings/notifications.plan_alerts', { value: { roles: ['owner', 'receptionist'] } });
    await withPlatform(pool, (db) => db.query("UPDATE tenants SET status='active', plan_expires_at = now() + interval '2 days' WHERE id=$1", [c.id]));
    await expiry().runOnce();
    const soon = await outbox(c.id, 'tenant.plan_expiring');
    expect(soon).toHaveLength(1); expect(soon[0].notify_roles).toEqual(['owner', 'receptionist']);
    await withPlatform(pool, (db) => db.query("UPDATE tenants SET plan_expires_at = now() - interval '1 minute' WHERE id=$1", [c.id]));
    await expiry().runOnce();
    const ended = (await outbox(c.id, 'tenant.suspended')).find((p) => p.reason === 'plan_expired');
    expect(ended).toBeTruthy(); expect(ended.notify_roles).toEqual(['owner', 'receptionist']);
    const d = await center('basic');                                                                           // a center that never chose: the owner only
    await withPlatform(pool, (db) => db.query("UPDATE tenants SET status='active', plan_expires_at = now() + interval '1 day' WHERE id=$1", [d.id]));
    await expiry().runOnce();
    expect((await outbox(d.id, 'tenant.plan_expiring'))[0].notify_roles).toEqual(['owner']);
  });
});

describe('numbers and abilities', () => {
  it('students: the plan\'s number stops new ones; alumni and deleted students free seats; a better plan lifts it', async () => {
    await tweak('basic', { limits: { max_active_students: 3 } });
    const c = await center('basic');
    const ids: string[] = [];
    for (const nm of ['S One', 'S Two', 'S Three']) ids.push((await post(c, '/students', { name: nm })).b.id);
    const over = await post(c, '/students', { name: 'S Four' });
    expect(over.s).toBe(403); expect(over.b.code).toBe('PLAN_LIMIT_REACHED'); expect(over.b.title).toContain('3 active students');
    expect((await post(c, `/students/${ids[0]}/status`, { status: 'alumni' })).s).toBe(200);
    expect((await post(c, '/students', { name: 'S Four' })).s).toBe(201);
    expect((await post(c, '/students', { name: 'S Five' })).b.code).toBe('PLAN_LIMIT_REACHED');
    expect((await del(c, `/students/${ids[1]}`)).s).toBe(204);
    expect((await post(c, '/students', { name: 'S Five' })).s).toBe(201);
    await setPlan(c.id, 'standard');
    expect((await post(c, '/students', { name: 'S Six' })).s).toBe(201);
    await restore();
  });

  it('teachers and branches have their own numbers; premium has none to hit', async () => {
    await tweak('basic', { limits: { max_teachers: 1 } }); await tweak('standard', { limits: { max_branches: 2 } });
    const c = await center('basic');
    expect((await post(c, '/teachers', { name: 'Teacher A' })).s).toBe(201);
    expect((await post(c, '/teachers', { name: 'Teacher B' })).b.code).toBe('PLAN_LIMIT_REACHED');
    const d = await center('standard');
    expect((await post(d, '/branches', { name: 'Second', code: 'SEC' })).s).toBe(201);
    const b3 = await post(d, '/branches', { name: 'Third', code: 'THR' });
    expect(b3.s).toBe(403); expect(b3.b.title).toContain('2 branches');
    const p = await center('premium');
    for (const nm of ['P One', 'P Two', 'P Three']) expect((await post(p, '/teachers', { name: nm })).s).toBe(201);
    await restore();
  });

  it('Basic has no export, bulk actions or waiting list — the owner is told which plan has them; portal logins are included; upgrading opens them', async () => {
    const c = await center('basic');
    const s = (await post(c, '/students', { name: 'Gated', email: 'gated@example.test' })).b;
    for (const [what, r] of [['export', await get(c, '/students/export')], ['teacher export', await get(c, '/teachers/export')], ['bulk', await post(c, '/students/bulk', { ids: [s.id], action: 'status', status: 'inactive' })]] as const) {
      expect(r.s, what).toBe(403); expect(r.b.code, what).toBe('PLAN_FEATURE_UNAVAILABLE'); expect(r.b.title, what).toContain('Standard');
    }
    const cls = (await post(c, '/classes', { name: 'C9' })).b; const sb = (await post(c, '/subjects', { name: 'Maths' })).b;
    const b = (await post(c, '/batches', { name: 'Batch B', code: 'BB1', class_id: cls.id, subject_ids: [sb.id] })).b; await post(c, `/batches/${b.id}/status`, { status: 'open' });
    const w = await post(c, `/batches/${b.id}/waiting-list`, { student_id: s.id });
    expect(w.s).toBe(403); expect(w.b.title).toContain('waiting lists');
    expect((await post(c, `/students/${s.id}/invite`)).s).toBe(200);
    await setPlan(c.id, 'standard');
    expect((await get(c, '/students/export')).s).toBe(200);
    // the "available from" hint follows the catalog: if Standard stops offering export, the next plan that does is named
    await tweak('standard', { features: ['portal_logins'] });
    await setPlan(c.id, 'basic');
    expect((await get(c, '/students/export')).b.title).toMatch(/Premium/);
    await restore();
  });

  it('PLAN_LIMITS_ENFORCED=false (development only) turns the new limits off', async () => {
    await tweak('basic', { limits: { max_active_students: 1 } });
    const c = await center('basic');
    process.env.PLAN_LIMITS_ENFORCED = 'false';
    expect((await post(c, '/students', { name: 'Free One' })).s).toBe(201); expect((await post(c, '/students', { name: 'Free Two' })).s).toBe(201);
    process.env.PLAN_LIMITS_ENFORCED = 'true';
    expect((await post(c, '/students', { name: 'Blocked' })).b.code).toBe('PLAN_LIMIT_REACHED');
    await restore();
  });
});
