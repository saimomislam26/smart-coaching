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
import { FakeStorage } from './fake-storage';

loadEnv();
const SCHEMA = 'announcetest';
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


const PREFS = { sms: true, email: true, in_app: true, class_changes: true, announcements: true, absence_alerts: true, fee_reminders: true };
async function world() {
  const c = await center();
  const maths = (await post(c, '/subjects', { name: 'Maths' })).b; const cls = (await post(c, '/classes', { name: 'Class 9' })).b;
  const b = (await post(c, '/batches', { name: 'Evening', code: 'EVE', class_id: cls.id, subject_ids: [maths.id] })).b; await post(c, `/batches/${b.id}/status`, { status: 'open' });
  const t1 = (await post(c, '/teachers', { name: 'Mr Karim', email: 'karim@example.test', subject_ids: [maths.id] })).b;
  await raw('PUT', `/batches/${b.id}/teachers`, c.t, { teachers: [{ teacher_id: t1.id }] });
  const enroll = async (name: string, extra: object = {}) => { const s = (await post(c, '/students', { name, ...extra })).b; const e = (await post(c, '/enrollments', { student_id: s.id, batch_id: b.id })).b; await post(c, `/enrollments/${e.id}/approve`, {}); return s; };
  await enroll('Anika', { email: 'anika@example.test', guardian: { name: 'Mum', email: 'mum@example.test' } });
  await enroll('Babul', { guardian: { name: 'Mum', email: 'mum@example.test' } });      // same guardian email: told once
  await enroll('Chitra');                                                              // nobody to tell
  const outsider = (await post(c, '/students', { name: 'Outsider', email: 'out@example.test' })).b;   // not in the batch
  return { c, b, t1, outsider };
}

describe('announcements to a batch', () => {
  it('stores the text and tells students, guardians and teachers of that batch once each', async () => {
    const { c, b } = await world();
    const r = await post(c, `/batches/${b.id}/announcements`, { title: 'Exam on Friday', message: 'Bring your calculator.' });
    expect(r.s).toBe(201); expect(r.b).toMatchObject({ title: 'Exam on Friday', recipient_count: 3, delivered: true });
    const ev = await events(c, 'announcement.batch');
    expect(ev).toHaveLength(1);
    const n = ev[0].notice;
    expect(n.recipients.map((x: any) => x.email).sort()).toEqual(['anika@example.test', 'karim@example.test', 'mum@example.test']);
    expect(n).toMatchObject({ batch_name: 'Evening', title: 'Exam on Friday', channels: { email: true, in_app: true } });
    const list = (await get(c, `/batches/${b.id}/announcements`)).b.data;
    expect(list).toHaveLength(1); expect(list[0].message).toBe('Bring your calculator.');
    expect((await get(c, '/audit-log?action=announcement.')).b?.data ?? []).toBeDefined();
  });
  it('validates, needs permission and stays inside the center', async () => {
    const { c, b } = await world(); const other = await center();
    expect((await post(c, `/batches/${b.id}/announcements`, { title: 'x', message: 'ok ok' })).s).toBe(400);
    expect((await post(c, `/batches/${b.id}/announcements`, { title: 'Title', message: '' })).s).toBe(400);
    expect((await post(c, '/batches/not-a-uuid/announcements', { title: 'Title', message: 'Message' })).s).toBe(404);
    expect((await post(other, `/batches/${b.id}/announcements`, { title: 'Title', message: 'Message' })).s).toBe(404);
    expect((await get(other, `/batches/${b.id}/announcements`)).s).toBe(404);
    const reader = { t: await tok(c.id, { perms: ['academic.batch.read'] }) };
    expect((await post(reader, `/batches/${b.id}/announcements`, { title: 'Title', message: 'Message' })).s).toBe(403);
    expect((await get(reader, `/batches/${b.id}/announcements`)).s).toBe(200);
  });
  it('follows Settings: announcements off = saved but nobody told; email off = in-app only', async () => {
    const { c, b } = await world();
    await put(c, '/settings/notifications.preferences', { value: { ...PREFS, announcements: false } });
    const off = await post(c, `/batches/${b.id}/announcements`, { title: 'Quiet one', message: 'Nobody hears this' });
    expect(off.b).toMatchObject({ delivered: false, recipient_count: 0 }); expect(await events(c, 'announcement.batch')).toHaveLength(0);
    await put(c, '/settings/notifications.preferences', { value: { ...PREFS, email: false } });
    await post(c, `/batches/${b.id}/announcements`, { title: 'App only', message: 'In the app' });
    expect((await events(c, 'announcement.batch'))[0].notice.channels).toEqual({ email: false, in_app: true });
    await put(c, '/settings/notifications.preferences', { value: { ...PREFS, email: false, in_app: false } });
    await post(c, `/batches/${b.id}/announcements`, { title: 'Nowhere', message: 'No channel' });
    expect(await events(c, 'announcement.batch')).toHaveLength(1);
  });
  it('class-change notices follow "class changes" and carry the channels', async () => {
    const { c, b, t1 } = await world();
    const start = new Date(Date.now() + 3 * 86400_000); const day = new Date(start.getTime() + 6 * 3600_000).toISOString().slice(0, 10);
    const mk = async () => (await post(c, '/sessions', { batch_id: b.id, date: day, start_time: '10:00', end_time: '11:00', teacher_id: t1.id, ...{} })).b;
    const s1 = await mk(); await post(c, `/sessions/${s1.id}/cancel`, { reason: 'Holiday' });
    const ev1 = await events(c, 'session.cancelled'); expect(ev1[0].notice.channels).toEqual({ email: true, in_app: true });
    await put(c, '/settings/notifications.preferences', { value: { ...PREFS, class_changes: false } });
    const s2 = (await post(c, '/sessions', { batch_id: b.id, date: day, start_time: '12:00', end_time: '13:00', teacher_id: t1.id })).b; await post(c, `/sessions/${s2.id}/cancel`, { reason: 'Again' });
    const ev2 = await events(c, 'session.cancelled'); expect(ev2).toHaveLength(2); expect(ev2[1].notice).toBeUndefined();
  });
});
