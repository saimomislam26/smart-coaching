import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import 'reflect-metadata';
import * as path from 'node:path';
import { Module, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { loadEnv, runMigrations, AuthModule, JwtVerifier, ProblemFilter, createTestKeys, withTenant } from '../src/lib';
import { TenantModule } from '../src/tenant/tenant.module';
import { AuthProvisioner } from '../src/tenant/auth-provisioner';
import { DB } from '../src/db-schema';
import { parseCsv } from '../src/people/csv';
import { auditHandlers } from '../src/audit/audit-events';
import { FakeStorage } from './fake-storage';

loadEnv();
const SCHEMA = 'audittest';
DB.schema = SCHEMA;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${SCHEMA}` });
const sfx = Math.floor(Math.random() * 1e6).toString(36);
let n = 0;
const fakeAuth: AuthProvisioner = { async provision() { return { owner_user_id: '00000000-0000-4000-8000-' + String(++n).padStart(12, '0') }; }, async rollback() {}, async setStatus() {}, async inviteUser() { throw new Error('not faked'); } };
let base = ''; let app: any; let sign: Awaited<ReturnType<typeof createTestKeys>>['sign'];
const ALL = ['tenant.*', 'academic.*', 'students.*', 'teachers.*', 'schedule.*', 'attendance.*', 'users.audit.read'];
const raw = (method: string, p: string, token?: string, body?: unknown) =>
  fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
const tok = (id: string, o: { sub?: string; perms?: string[]; user_type?: string; linked_student_ids?: string[]; profile_ref_id?: string; roles?: string[] } = {}) =>
  sign({ sub: o.sub ?? '00000000-0000-4000-8000-0000000000aa', tenant_id: id, user_type: (o.user_type ?? 'staff') as any, perms: o.perms ?? ALL, roles: o.roles ?? ['owner'], linked_student_ids: o.linked_student_ids, profile_ref_id: o.profile_ref_id } as any);
type C = { id: string; t: string };
const call = (method: string) => async (c: { t: string }, p: string, b?: unknown) => { const r = await raw(method, p, c.t, b); const ty = r.headers.get('content-type') ?? ''; return { s: r.status, b: r.status === 204 ? null : ty.includes('json') ? await r.json() : await r.text(), h: r.headers }; };
const post = call('POST'), get = call('GET'), put = call('PUT'), patch = call('PATCH');
let seq = 0;
const MIN = 60_000;
const events = async (c: C, type: string) => (await pool.query('SELECT payload FROM outbox WHERE tenant_id=$1 AND event_type=$2 ORDER BY occurred_at, id', [c.id, type])).rows.map((r) => r.payload);

async function center(): Promise<C> {
  const r = await (await raw('POST', '/tenants/register', undefined, { tenant_type: 'coaching_center', name: `Att ${sfx} ${++seq}`, business_models: ['multi_branch'], plan_code: 'premium', owner: { display_name: 'Owner', phone: '01711' + String(Math.floor(Math.random() * 1e6)).padStart(6, '0'), password: 'Passw0rd!x' } })).json();
  return { id: r.tenant.id, t: await tok(r.tenant.id) };
}

beforeAll(async () => {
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
});
afterAll(async () => { await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`); await app.close(); await pool.end(); });

const ACTOR = '00000000-0000-4000-8000-0000000000aa';
describe('audit trail: what gets written', () => {
  it('records enrollment decisions, settings changes, deletes and correction decisions with before / after', async () => {
    const c = await center();
    const maths = (await post(c, '/subjects', { name: 'Maths' })).b; const cls = (await post(c, '/classes', { name: 'Class 9' })).b;
    const b = (await post(c, '/batches', { name: 'B', code: 'B1', class_id: cls.id, subject_ids: [maths.id] })).b; await post(c, `/batches/${b.id}/status`, { status: 'open' });
    const s = (await post(c, '/students', { name: 'Anika' })).b; const s2 = (await post(c, '/students', { name: 'Babul' })).b;
    const e = (await post(c, '/enrollments', { student_id: s.id, batch_id: b.id })).b; await post(c, `/enrollments/${e.id}/approve`, {});
    const e2 = (await post(c, '/enrollments', { student_id: s2.id, batch_id: b.id })).b; await post(c, `/enrollments/${e2.id}/reject`, { note: 'no seat' });
    const set = await put(c, '/settings/attendance.rules', { value: { late_after_minutes: 15, lock_after_hours: 48, notify_guardian_on_absence: true, low_attendance_percent: 70, low_attendance_min_classes: 3 } });
    const t = (await post(c, '/teachers', { name: 'Mr K', subject_ids: [maths.id] })).b; const del = await call('DELETE')(c, `/teachers/${t.id}`);
    expect([set.s, del.s]).toEqual([200, 204]);
    const log = (await get(c, '/audit-log?limit=100')).b;
    const by = (a: string) => log.data.filter((x: any) => x.action === a);
    expect(by('enrollment.approved')[0].detail).toMatchObject({ enrollment_id: e.id, student_id: s.id, before: { status: 'requested' }, after: { status: 'approved' } });
    expect(by('enrollment.rejected')[0].detail).toMatchObject({ after: { status: 'rejected' }, note: 'no seat' });
    expect(by('settings.updated')[0].detail).toMatchObject({ key: 'attendance.rules', after: { late_after_minutes: 15 } });
    expect(by('teachers.deleted')[0].detail).toMatchObject({ teacher_id: t.id });
    expect(by('enrollment.approved')[0].actor_id).toBe(ACTOR);
  });
});

describe('audit trail: reading it', () => {
  it('filters by action prefix, actor and day, and pages', async () => {
    const c = await center();
    await put(c, '/settings/attendance.rules', { value: { late_after_minutes: 12, lock_after_hours: 48, notify_guardian_on_absence: true, low_attendance_percent: 70, low_attendance_min_classes: 3 } });
    await withTenant(pool, c.id, (db) => db.query("INSERT INTO audit_log(tenant_id,actor_id,action,detail) VALUES ($1,$2,'students.export','{\"rows\":3}'), ($1,NULL,'import.students.started','{}')", [c.id, '11111111-1111-4111-8111-111111111111']));
    expect((await get(c, '/audit-log?action=students.')).b.data.map((x: any) => x.action)).toEqual(['students.export']);
    expect((await get(c, '/audit-log?action=settings')).b.meta.total).toBe(1);
    expect((await get(c, '/audit-log?actor_id=11111111-1111-4111-8111-111111111111')).b.meta.total).toBe(1);
    const today = new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10);
    expect((await get(c, `/audit-log?from=${today}&to=${today}`)).b.meta.total).toBe(3);
    expect((await get(c, '/audit-log?to=2000-01-01')).b.meta.total).toBe(0);
    const p1 = (await get(c, '/audit-log?limit=2&page=1')).b; const p2 = (await get(c, '/audit-log?limit=2&page=2')).b;
    expect(p1.data).toHaveLength(2); expect(p2.data).toHaveLength(1); expect(p1.meta.total).toBe(3);
    expect((await get(c, '/audit-log?from=yesterday')).s).toBe(422);
    expect((await get(c, '/audit-log?actor_id=x')).s).toBe(422);
    expect((await get(c, '/audit-log?action=%25')).b.meta.total).toBe(0);              // a % is text, not a wildcard
  });
  it('walks the trail newest to oldest with a cursor, at any depth, without a total', async () => {
    const c = await center();
    await withTenant(pool, c.id, (db) => db.query("INSERT INTO audit_log(tenant_id,actor_id,action,detail,created_at) SELECT $1, NULL, 'students.export', jsonb_build_object('n', g), now() - make_interval(secs => g) FROM generate_series(1, 25) g", [c.id]));
    const seen: number[] = []; let cursor: string | null = null; let pages = 0;
    do {
      const r: any = (await get(c, `/audit-log?paging=cursor&limit=10${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}&action=students.`)).b;
      expect(r.meta.total).toBeUndefined(); expect(r.data.length).toBeLessThanOrEqual(10);
      seen.push(...r.data.map((x: any) => x.detail.n)); cursor = r.meta.next_cursor; pages++;
      expect(r.meta.has_more).toBe(!!cursor);
    } while (cursor && pages < 10);
    expect(pages).toBe(3);
    expect(seen).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));              // newest (n = 1) first, nothing twice, nothing skipped
    expect((await get(c, '/audit-log?paging=cursor&cursor=nonsense')).b.code).toBe('BAD_CURSOR');
  });
  it('needs users.audit.read and never shows another center\'s lines', async () => {
    const a = await center(); const b = await center();
    await withTenant(pool, b.id, (db) => db.query("INSERT INTO audit_log(tenant_id,action) VALUES ($1,'secret.of.b')", [b.id]));
    expect((await get(a, '/audit-log?action=secret')).b.meta.total).toBe(0);
    const noPerm = { t: await tok(a.id, { perms: ['tenant.*', 'students.*'] }) };
    expect((await get(noPerm, '/audit-log')).s).toBe(403);
    expect((await get(noPerm, '/audit-log/export')).s).toBe(403);
  });
  it('exports CSV (with BOM), and the export itself is logged', async () => {
    const c = await center();
    await withTenant(pool, c.id, (db) => db.query("INSERT INTO audit_log(tenant_id,actor_id,action,detail) VALUES ($1,NULL,'students.export','{\"rows\":3}')", [c.id]));
    const r = await raw('GET', '/audit-log/export?action=students.', c.t);
    expect(r.headers.get('content-disposition')).toContain('audit-log.csv');
    const bytes = new Uint8Array(await r.arrayBuffer()); expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); const text = new TextDecoder('utf-8', { ignoreBOM: false }).decode(bytes).replace(/^\ufeff/, '');
    const rows = parseCsv(text); expect(rows[0]).toEqual(['time', 'actor_id', 'action', 'detail']); expect(rows[1][2]).toBe('students.export');
    expect((await get(c, '/audit-log?action=audit.export')).b.data[0].detail).toMatchObject({ rows: 1, filters: { action: 'students.' } });
  });
});

describe('audit trail: lines sent by Auth', () => {
  const run = (tenant: string | null, p: unknown, actor: string | null = ACTOR) =>
    withTenant(pool, tenant ?? '00000000-0000-4000-8000-000000000000', (db) => auditHandlers[0].handler({ event_id: crypto.randomUUID(), type: 'audit.recorded', version: 1, tenant_id: tenant, occurred_at: new Date().toISOString(), actor: actor ? { id: actor } : null, request_id: 'r', payload: p } as any, db));
  it('shows a role change in the center\'s own audit log, with who did it', async () => {
    const c = await center();
    await run(c.id, { action: 'users.roles.assigned', detail: { user_id: ACTOR, name: 'Rafi', before: ['teacher'], after: ['teacher', 'accountant'] } });
    const l = (await get(c, '/audit-log?action=users.')).b.data;
    expect(l).toHaveLength(1); expect(l[0]).toMatchObject({ action: 'users.roles.assigned', actor_id: ACTOR, detail: { before: ['teacher'], after: ['teacher', 'accountant'] } });
  });
  it('ignores lines with an unexpected action name or no center', async () => {
    const c = await center();
    await run(c.id, { action: 'enrollment.approved', detail: {} }); await run(c.id, { action: 'DROP TABLE', detail: {} }); await run(c.id, {});
    expect((await get(c, '/audit-log')).b.data).toEqual([]);
  });
  it('another center never sees it', async () => {
    const a = await center(); const b = await center();
    await run(a.id, { action: 'auth.login', detail: { ip: '1.2.3.4' } });
    expect((await get(b, '/audit-log?action=auth.')).b.data).toEqual([]);
    expect((await get(a, '/audit-log?action=auth.')).b.data).toHaveLength(1);
  });
});
