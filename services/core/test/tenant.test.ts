import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import 'reflect-metadata';
import * as path from 'node:path';
import { Module, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { FakeStorage } from './fake-storage';
import { loadEnv, runMigrations, AuthModule, JwtVerifier, ProblemFilter, createTestKeys, withTenant } from '../src/lib';
import { TenantModule } from '../src/tenant/tenant.module';
import { AuthProvisioner } from '../src/tenant/auth-provisioner';
import { AppError } from '../src/lib';
import { DB, withPlatform } from '../src/db-schema';

loadEnv();
const SCHEMA = 'coretest';
DB.schema = SCHEMA;
process.env.TENANT_AUTO_APPROVE = 'true';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${SCHEMA}` });
const sfx = Math.floor(Math.random() * 1e6).toString(36);

// ---- fake Auth service (records calls; can be told to fail) ----
const calls: { provision: any[]; rollback: string[] } = { provision: [], rollback: [] };
let failProvision: AppError | null = null;
let ownerIdOverride: string | null = null;
const fakeAuth: AuthProvisioner = {
  async provision(i) { if (failProvision) throw failProvision; calls.provision.push(i); return { owner_user_id: ownerIdOverride ?? '00000000-0000-4000-8000-' + String(calls.provision.length).padStart(12, '0') }; },
  async rollback(id) { calls.rollback.push(id); },
  async setStatus() {},
  async inviteUser() { throw new Error('inviteUser not faked'); },
};

let base = ''; let app: any; let sign: Awaited<ReturnType<typeof createTestKeys>>['sign'];
const call = (method: string, p: string, token?: string, body?: unknown) =>
  fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (r: Response) => (r.status === 204 ? null : r.json()) as Promise<any>;
const OWNER_PERMS = ['tenant.*', 'academic.session.*'];
const tokenFor = (tenantId: string | null, perms = OWNER_PERMS, type: any = 'staff') => sign({ sub: '00000000-0000-4000-8000-0000000000aa', tenant_id: tenantId, user_type: tenantId ? type : 'platform', perms });
const reg = (name: string, extra: object = {}) => call('POST', '/tenants/register', undefined, { tenant_type: 'coaching_center', name, owner: { display_name: 'Owner', phone: '01711' + Math.floor(Math.random() * 1e6).toString().padStart(6, '0'), password: 'Passw0rd!x' }, ...extra });
const register = async (name: string, extra: object = {}) => { const r = await reg(name, extra); expect(r.status).toBe(201); return json(r); };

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
});
afterAll(async () => { await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`); await app.close(); await pool.end(); });

// ============================================================ 1.8 / 1.9 registration
describe('tenant registration (saga)', () => {
  it('creates tenant, main branch, default settings, Friday-closed calendar, current session and a tenant.created event', async () => {
    const r = await register(`Bright Future ${sfx}`);
    expect(r.tenant.slug).toBe(`bright-future-${sfx}`);
    expect(r.tenant.status).toBe('active'); expect(r.next).toBe('login');
    const id = r.tenant.id;
    const d = await withTenant(pool, id, async (db) => ({
      branches: (await db.query('SELECT code,is_main FROM branches')).rows,
      settings: (await db.query('SELECT key FROM tenant_settings ORDER BY key')).rows.map((x) => x.key),
      days: (await db.query('SELECT weekday,is_open FROM operating_days ORDER BY weekday')).rows,
      sessions: (await db.query('SELECT is_current FROM academic_sessions')).rows,
      owner: (await db.query('SELECT owner_user_id FROM tenants')).rows[0].owner_user_id,
    }));
    expect(d.branches).toEqual([{ code: 'MAIN', is_main: true }]);
    expect(d.settings).toEqual(['attendance.rules', 'enrollment.rules', 'features.flags', 'fees.defaults', 'notifications.plan_alerts', 'notifications.preferences', 'numbering.formats']);
    expect(d.days.find((x) => x.weekday === 5)!.is_open).toBe(false);
    expect(d.days.filter((x) => x.is_open)).toHaveLength(6);
    expect(d.sessions).toEqual([{ is_current: true }]);
    expect(d.owner).toBe(r.owner_user_id);
    const ev = await pool.query(`SELECT payload,tenant_id FROM outbox WHERE event_type='tenant.created' AND tenant_id=$1`, [id]);
    expect(ev.rowCount).toBe(1); expect(ev.rows[0].payload.slug).toBe(r.tenant.slug);
    const sent = calls.provision.find((p) => p.tenant_id === id);
    expect(sent.slug).toBe(r.tenant.slug); expect(sent.status).toBe('active');
  });

  it('is public (no token) and respects the approval policy', async () => {
    process.env.TENANT_AUTO_APPROVE = 'false';
    const r = await register(`Pending Center ${sfx}`);
    process.env.TENANT_AUTO_APPROVE = 'true';
    expect(r.tenant.status).toBe('pending'); expect(r.next).toBe('await_approval');
    expect(calls.provision.at(-1).status).toBe('pending');
  });

  it('variants: a solo tutor gets a lean feature set; business models switch features on', async () => {
    const solo = await register(`Rahim Sir ${sfx}`, { tenant_type: 'solo_tutor', business_models: ['multi_branch'] });
    const multi = await register(`Chain ${sfx}`, { business_models: ['class_based', 'multi_branch', 'online'] });
    const flags = (id: string) => withTenant(pool, id, async (db) => (await db.query(`SELECT value FROM tenant_settings WHERE key='features.flags'`)).rows[0].value);
    const s = await flags(solo.tenant.id); const m = await flags(multi.tenant.id);
    expect(s.multi_branch).toBe(false); expect(s.exams).toBe(false);
    expect(m.multi_branch).toBe(true); expect(m.online_classes).toBe(true); expect(m.exams).toBe(true);
    const b = await withTenant(pool, solo.tenant.id, (db) => db.query('SELECT name FROM branches'));
    expect(b.rows[0].name).toBe('Home');
  });

  it('validates input and slugs', async () => {
    const a = await register(`Same Slug ${sfx}`);
    const dup = await reg('Other Name', { slug: a.tenant.slug });
    expect(dup.status).toBe(409); expect((await dup.json() as any).code).toBe('SLUG_TAKEN');
    expect((await reg('Whatever', { slug: 'Bad Slug!' })).status).toBe(400);
    expect((await reg('Whatever', { owner: { display_name: 'X Y', password: 'Passw0rd!x' } })).status).toBe(422);
    expect((await reg('Whatever', { owner: { display_name: 'X Y', phone: '12345', password: 'Passw0rd!x' } })).status).toBe(422);
    expect((await reg('Whatever', { tenant_type: 'nope' })).status).toBe(400);
  });

  it('saga: if Auth refuses, nothing is created in Core and the Auth error is passed on', async () => {
    const before = (await withPlatform(pool, (db) => db.query('SELECT count(*)::int n FROM tenants'))).rows[0].n;
    failProvision = new AppError('USER_EXISTS', 409, 'Owner phone/email already exists');
    const r = await reg(`Fails ${sfx}`);
    failProvision = null;
    expect(r.status).toBe(409); expect((await r.json() as any).code).toBe('USER_EXISTS');
    expect((await withPlatform(pool, (db) => db.query('SELECT count(*)::int n FROM tenants'))).rows[0].n).toBe(before);
    expect(calls.rollback).toHaveLength(0);   // nothing to undo
  });

  it('saga: if Core fails AFTER Auth provisioning, Auth is rolled back and Core keeps nothing', async () => {
    ownerIdOverride = 'not-a-uuid';           // makes Core's own insert fail
    const rollbacksBefore = calls.rollback.length;
    const r = await reg(`Half Done ${sfx}`);
    ownerIdOverride = null;
    expect(r.status).toBe(500);
    expect(calls.rollback).toHaveLength(rollbacksBefore + 1);
    const rolled = calls.rollback.at(-1)!;
    expect(calls.provision.at(-1).tenant_id).toBe(rolled);
    const left = await withPlatform(pool, (db) => db.query('SELECT 1 FROM tenants WHERE slug=$1', [`half-done-${sfx}`]));
    expect(left.rowCount).toBe(0);
    // and the slug can be registered again afterwards
    expect((await reg(`Half Done ${sfx}`)).status).toBe(201);
  });
});

// ============================================================ 1.7 profile & branches
describe('tenant profile & branches', () => {
  let A: any, B: any, ta: string, tb: string;
  beforeAll(async () => { A = await register(`Alpha ${sfx}`, { business_models: ['multi_branch'] }); B = await register(`Beta ${sfx}`); ta = await tokenFor(A.tenant.id); tb = await tokenFor(B.tenant.id); });

  it('reads and updates the profile', async () => {
    const p = await json(await call('GET', '/tenant', ta));
    expect(p.name).toBe(`Alpha ${sfx}`); expect(p.timezone).toBe('Asia/Dhaka');
    const u = await json(await call('PATCH', '/tenant', ta, { name: 'Alpha Academy', phone: '01712345678', mediums: ['bangla'], curricula: ['nctb'], address: { district: 'Dhaka' } }));
    expect(u.name).toBe('Alpha Academy'); expect(u.phone).toBe('+8801712345678'); expect(u.mediums).toEqual(['bangla']);
    expect((await call('PATCH', '/tenant', ta, { mediums: ['klingon'] })).status).toBe(400);
    expect((await json(await call('GET', '/tenant', tb))).name).toBe(`Beta ${sfx}`);   // other tenant unaffected
  });

  it('requires a center login and the right permission', async () => {
    expect((await call('GET', '/tenant')).status).toBe(401);
    expect((await call('GET', '/tenant', await tokenFor(null))).status).toBe(403);                       // platform user
    expect((await call('GET', '/tenant', await tokenFor(A.tenant.id, ['attendance.record.read']))).status).toBe(403);
    expect((await call('PATCH', '/tenant', await tokenFor(A.tenant.id, ['tenant.profile.read']), { name: 'Hack' })).status).toBe(403);
  });

  it('branch lifecycle: create, duplicate code, update, protect main, soft delete frees the code', async () => {
    const created = await call('POST', '/branches', ta, { name: 'Uttara', code: 'utt' });
    expect(created.status).toBe(201);
    const br = await created.json() as any; expect(br.code).toBe('UTT'); expect(br.is_main).toBe(false);
    expect((await call('POST', '/branches', ta, { name: 'Dup', code: 'UTT' })).status).toBe(409);
    expect((await json(await call('PATCH', `/branches/${br.id}`, ta, { name: 'Uttara Sector 10' }))).name).toBe('Uttara Sector 10');
    const list = await json(await call('GET', '/branches', ta));
    expect(list.data.map((x: any) => x.code)).toEqual(['MAIN', 'UTT']);
    const main = list.data[0];
    expect((await call('DELETE', `/branches/${main.id}`, ta)).status).toBe(422);
    expect((await call('PATCH', `/branches/${main.id}`, ta, { is_active: false })).status).toBe(422);
    expect((await call('DELETE', `/branches/${br.id}`, ta)).status).toBe(204);
    expect((await call('GET', `/branches/${br.id}`, ta)).status).toBe(404);
    expect((await call('POST', '/branches', ta, { name: 'Uttara again', code: 'UTT' })).status).toBe(201);
  });

  it('a center without the multi-branch feature cannot add branches until it enables it', async () => {
    const no = await call('POST', '/branches', tb, { name: 'Second', code: 'SEC' });
    expect(no.status).toBe(403); expect((await no.json() as any).code).toBe('BRANCH_LIMIT');
    expect((await call('PUT', '/settings/features.flags', tb, { value: { multi_branch: true, guardian_portal: true } })).status).toBe(200);
    expect((await call('POST', '/branches', tb, { name: 'Second', code: 'SEC' })).status).toBe(201);
  });

  it('is tenant-isolated (API and database level)', async () => {
    const bBranch = (await json(await call('GET', '/branches', tb))).data[0];
    expect((await call('GET', `/branches/${bBranch.id}`, ta)).status).toBe(404);
    expect((await call('PATCH', `/branches/${bBranch.id}`, ta, { name: 'Hijack' })).status).toBe(404);
    expect((await call('DELETE', `/branches/${bBranch.id}`, ta)).status).toBe(404);
    // database: with tenant A's context, tenant B's rows do not exist at all
    const seen = await withTenant(pool, A.tenant.id, async (db) => ({
      tenants: (await db.query('SELECT id FROM tenants')).rows.map((r) => r.id),
      branches: (await db.query('SELECT DISTINCT tenant_id FROM branches')).rows.map((r) => r.tenant_id),
    }));
    expect(seen.tenants).toEqual([A.tenant.id]); expect(seen.branches).toEqual([A.tenant.id]);
    // no context → nothing visible
    expect((await pool.query('SELECT 1 FROM tenants')).rowCount).toBe(0);
  });
});

// ============================================================ 1.7 settings, calendar, sessions
describe('settings, operating days, holidays, academic sessions', () => {
  let T: any, t: string, other: string;
  beforeAll(async () => { T = await register(`Gamma ${sfx}`); t = await tokenFor(T.tenant.id); other = await tokenFor((await register(`Delta ${sfx}`)).tenant.id); });

  it('lists defaults and reads one key', async () => {
    const all = await json(await call('GET', '/settings', t));
    expect(all.data.map((x: any) => x.key)).toContain('fees.defaults');
    const one = await json(await call('GET', '/settings/attendance.rules', t));
    expect(one.value.late_after_minutes).toBe(10); expect(one.version).toBe(1);
    expect((await call('GET', '/settings/nope.key', t)).status).toBe(404);
  });

  it('validates values against the schema, bumps the version and emits settings.updated', async () => {
    const ok = await json(await call('PUT', '/settings/fees.defaults', t, { value: { currency: 'BDT', due_day: 5, late_fee_percent: 2 } }));
    expect(ok.version).toBe(2); expect(ok.value.due_day).toBe(5);
    const ev = await pool.query(`SELECT payload FROM outbox WHERE event_type='settings.updated' AND tenant_id=$1 ORDER BY occurred_at DESC LIMIT 1`, [T.tenant.id]);
    expect(ev.rows[0].payload).toEqual({ key: 'fees.defaults', version: 2 });
    for (const [key, value] of [
      ['fees.defaults', { currency: 'BDT', due_day: 40 }],
      ['fees.defaults', { currency: 'USD', due_day: 5 }],
      ['enrollment.rules', { approval_required: false }],             // approval is mandatory
      ['branding.theme', { primary_color: 'red' }],
      ['attendance.rules', { late_after_minutes: 5, surprise: true }],
    ] as const) {
      const r = await call('PUT', `/settings/${key}`, t, { value });
      expect(r.status, `${key} ${JSON.stringify(value)}`).toBe(422);
      expect((await r.json() as any).code).toBe('INVALID_SETTING');
    }
    expect((await call('PUT', '/settings/nope.key', t, { value: {} })).status).toBe(404);
    expect((await call('PUT', '/settings/fees.defaults', t, {})).status).toBe(400);
  });

  it('optimistic concurrency: a stale version is rejected', async () => {
    const cur = await json(await call('GET', '/settings/branding.theme', t));
    const a = await call('PUT', '/settings/branding.theme', t, { value: { primary_color: '#112233' }, version: cur.version });
    expect(a.status).toBe(200);
    const stale = await call('PUT', '/settings/branding.theme', t, { value: { primary_color: '#445566' }, version: cur.version });
    expect(stale.status).toBe(409); expect((await stale.json() as any).code).toBe('VERSION_CONFLICT');
  });

  it('settings are per center and need the permission', async () => {
    const mine = await json(await call('GET', '/settings/fees.defaults', t));
    const theirs = await json(await call('GET', '/settings/fees.defaults', other));
    expect(mine.value.due_day).toBe(5); expect(theirs.value.due_day).toBe(10);
    expect((await call('PUT', '/settings/fees.defaults', await tokenFor(T.tenant.id, ['tenant.settings.read']), { value: { currency: 'BDT', due_day: 1 } })).status).toBe(403);
  });

  it('operating days: get default, set per branch, inheritance, validation', async () => {
    const def = await json(await call('GET', '/operating-days', t));
    expect(def.data).toHaveLength(7);
    const branch = (await json(await call('GET', '/branches', t))).data[0];
    const inherited = await json(await call('GET', `/operating-days?branch_id=${branch.id}`, t));
    expect(inherited.inherited).toBe(true);
    const put = await call('PUT', '/operating-days', t, { branch_id: branch.id, days: [{ weekday: 6, is_open: true, open_time: '09:00', close_time: '18:00' }, { weekday: 5, is_open: false }] });
    expect(put.status).toBe(200);
    const mine = await put.json() as any;
    expect(mine.inherited).toBe(false); expect(mine.data).toHaveLength(2); expect(mine.data[0]).toMatchObject({ weekday: 5, is_open: false });
    expect((await call('PUT', '/operating-days', t, { days: [{ weekday: 1, is_open: true, open_time: '18:00', close_time: '09:00' }] })).status).toBe(422);
    expect((await call('PUT', '/operating-days', t, { days: [{ weekday: 1, is_open: true }] })).status).toBe(422);
    expect((await call('PUT', '/operating-days', t, { days: [{ weekday: 1, is_open: false }, { weekday: 1, is_open: false }] })).status).toBe(422);
    expect((await call('PUT', '/operating-days', t, { days: [{ weekday: 9, is_open: false }] })).status).toBe(400);
    expect((await call('GET', `/operating-days?branch_id=${(await json(await call('GET', '/branches', other))).data[0].id}`, t)).status).toBe(404);
  });

  it('holidays: add, list by range, delete; other centers cannot touch them', async () => {
    const h = await json(await call('POST', '/holidays', t, { holiday_date: '2026-12-16', title: 'Victory Day' }));
    expect(h.holiday_date).toBe('2026-12-16'); expect(h.kind).toBe('holiday');
    await call('POST', '/holidays', t, { holiday_date: '2026-02-21', title: 'Language Martyrs’ Day', kind: 'closure' });
    const dec = await json(await call('GET', '/holidays?from=2026-12-01&to=2026-12-31', t));
    expect(dec.data.map((x: any) => x.title)).toEqual(['Victory Day']);
    expect((await json(await call('GET', '/holidays', t))).data).toHaveLength(2);
    expect((await json(await call('GET', '/holidays', other))).data).toHaveLength(0);
    expect((await call('DELETE', `/holidays/${h.id}`, other)).status).toBe(404);
    expect((await call('DELETE', `/holidays/${h.id}`, t)).status).toBe(204);
    expect((await call('POST', '/holidays', t, { holiday_date: 'tomorrow', title: 'x y' })).status).toBe(400);
  });

  it('academic sessions: exactly one current; set-current switches; date rules', async () => {
    const list = await json(await call('GET', '/academic-sessions', t));
    expect(list.data).toHaveLength(1); expect(list.data[0].is_current).toBe(true);
    const next = await json(await call('POST', '/academic-sessions', t, { name: '2027', start_date: '2027-01-01', end_date: '2027-12-31' }));
    expect(next.is_current).toBe(false);
    expect((await json(await call('POST', `/academic-sessions/${next.id}/set-current`, t))).is_current).toBe(true);
    const after = (await json(await call('GET', '/academic-sessions', t))).data;
    expect(after.filter((x: any) => x.is_current).map((x: any) => x.name)).toEqual(['2027']);
    expect((await call('POST', '/academic-sessions', t, { name: 'bad', start_date: '2027-05-01', end_date: '2027-04-01' })).status).toBe(422);
    const upd = await json(await call('PATCH', `/academic-sessions/${next.id}`, t, { name: '2027 Main' }));
    expect(upd.name).toBe('2027 Main');
    expect((await call('PATCH', `/academic-sessions/${next.id}`, t, { end_date: '2026-01-01' })).status).toBe(422);
    expect((await call('POST', `/academic-sessions/${next.id}/set-current`, other)).status).toBe(404);
  });
});
