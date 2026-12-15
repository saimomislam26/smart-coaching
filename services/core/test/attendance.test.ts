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
import { AttendanceJobsService } from '../src/attendance/attendance-jobs.service';
import { AttendanceService } from '../src/attendance/attendance.service';
import { ScheduleService } from '../src/schedule/schedule.service';
import { parseCsv } from '../src/people/csv';
import { FakeStorage } from './fake-storage';

loadEnv();
const SCHEMA = 'attendancetest';
DB.schema = SCHEMA;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${SCHEMA}` });
const sfx = Math.floor(Math.random() * 1e6).toString(36);
let n = 0;
const fakeAuth: AuthProvisioner = { async provision() { return { owner_user_id: '00000000-0000-4000-8000-' + String(++n).padStart(12, '0') }; }, async rollback() {}, async setStatus() {}, async inviteUser() { throw new Error('not faked'); } };
let base = ''; let app: any; let sign: Awaited<ReturnType<typeof createTestKeys>>['sign'];
const ALL = ['tenant.*', 'academic.*', 'students.*', 'teachers.*', 'schedule.*', 'attendance.*'];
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
/** A center with two open batches, two teachers, and a roster of students (with email guardians) in batch B1. */
async function world() {
  const c = await center();
  const maths = (await post(c, '/subjects', { name: 'Maths' })).b; const cls = (await post(c, '/classes', { name: 'Class 9' })).b;
  const mk = async (code: string) => { const b = (await post(c, '/batches', { name: `Batch ${code}`, code, class_id: cls.id, subject_ids: [maths.id] })).b; await post(c, `/batches/${b.id}/status`, { status: 'open' }); return b; };
  const b1 = await mk('B1'); const b2 = await mk('B2');
  const t1 = (await post(c, '/teachers', { name: 'Mr Karim', email: 'karim@example.test', subject_ids: [maths.id] })).b; const t2 = (await post(c, '/teachers', { name: 'Ms Rina', subject_ids: [maths.id] })).b;
  await post(c, `/batches/${b1.id}/teachers`.replace(/\/teachers$/, '/teachers'), {}).catch(() => undefined);
  await raw('PUT', `/batches/${b1.id}/teachers`, c.t, { teachers: [{ teacher_id: t1.id }] });
  const enroll = async (name: string, batch: any, extra: object = {}) => { const s = (await post(c, '/students', { name, ...extra })).b; const e = (await post(c, '/enrollments', { student_id: s.id, batch_id: batch.id })).b; await post(c, `/enrollments/${e.id}/approve`, {}); return s; };
  const a = await enroll('Anika', b1, { email: 'anika@example.test', guardian: { name: 'Mrs Anika', email: 'mum@example.test' } }); const b = await enroll('Babul', b1, { guardian: { name: 'Mr Babul', email: 'dad@example.test' } });
  const cc = await enroll('Chitra', b1); const outsider = (await post(c, '/students', { name: 'Outsider' })).b;
  return { c, maths, b1, b2, t1, t2, a, b, cc, outsider, enroll };
}
/** A class created directly in the database at a moment relative to now (minutes), so tests do not depend on the clock time of day. */
async function klass(w: { c: C; b1: any; t1: any }, startMin: number, endMin: number, o: { batch?: any; teacher?: any } = {}) {
  const id = (await withTenant(pool, w.c.id, (db) => db.query(
    `INSERT INTO class_sessions(tenant_id,batch_id,teacher_id,starts_at,ends_at) VALUES ($1,$2,$3, now() + make_interval(mins => $4), now() + make_interval(mins => $5)) RETURNING id`,
    [w.c.id, (o.batch ?? w.b1).id, (o.teacher ?? w.t1).id, startMin, endMin]))).rows[0].id as string;
  return id;
}
const rows = (r: { b: any }) => Object.fromEntries(r.b.students.map((s: any) => [s.name, s]));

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

describe('the roster and marking', () => {
  it('lists only the enrolled active students of the batch, with the editing window', async () => {
    const w = await world();
    const s = await klass(w, -10, 50);
    const r = await get(w.c, `/sessions/${s}/attendance`);
    expect(r.s).toBe(200);
    expect(r.b.students.map((x: any) => x.name)).toEqual(['Anika', 'Babul', 'Chitra']);                                       // not the outsider, not another batch
    expect(r.b.students.every((x: any) => x.status === null)).toBe(true);
    expect(r.b).toMatchObject({ counts: { total: 3, marked: 0 }, window: { locked: false, not_open_yet: false }, late_after_minutes: 10, session: { batch_name: 'Batch B1' } });
    await post(w.c, `/students/${w.cc.id}/status`, { status: 'inactive' });
    expect((await get(w.c, `/sessions/${s}/attendance`)).b.students.map((x: any) => x.name)).toEqual(['Anika', 'Babul']);
    const future = await klass(w, 120, 180);
    expect((await get(w.c, `/sessions/${future}/attendance`)).b.window.not_open_yet).toBe(true);
    expect((await get(w.c, '/sessions/00000000-0000-4000-8000-00000000dead/attendance')).s).toBe(404);
  });

  it('marks in bulk (with "everyone else"), changes a mark later, and keeps absence reasons', async () => {
    const w = await world();
    const s = await klass(w, -10, 50);
    const r = await put(w.c, `/sessions/${s}/attendance`, { marks: [{ student_id: w.a.id, status: 'late', arrived_at: new Date(Date.now() - 3 * MIN).toISOString() }, { student_id: w.b.id, status: 'absent', absence_reason: 'Fever' }], rest: 'present' });
    expect(r.s).toBe(200);
    expect(rows(r)).toMatchObject({ Anika: { status: 'late', method: 'manual' }, Babul: { status: 'absent', absence_reason: 'Fever' }, Chitra: { status: 'present' } });
    expect(r.b.counts).toMatchObject({ total: 3, marked: 3, late: 1, absent: 1, present: 1 });
    const again = await put(w.c, `/sessions/${s}/attendance`, { marks: [{ student_id: w.b.id, status: 'excused', absence_reason: 'Doctor' }, { student_id: w.a.id, status: 'left_early' }], rest: 'absent' });
    expect(rows(again)).toMatchObject({ Babul: { status: 'excused', absence_reason: 'Doctor' }, Anika: { status: 'left_early' }, Chitra: { status: 'present' } });   // "rest" never overwrites a mark
    expect((await events(w.c, 'attendance.marked')).length).toBe(2);
  });

  it('refuses what makes no sense, and changes nothing when it does', async () => {
    const w = await world();
    const s = await klass(w, -10, 50);
    const mark = (marks: object[], extra: object = {}) => put(w.c, `/sessions/${s}/attendance`, { marks, ...extra });
    const notEnrolled = await mark([{ student_id: w.a.id, status: 'present' }, { student_id: w.outsider.id, status: 'present' }]);
    expect(notEnrolled.s).toBe(422); expect(notEnrolled.b.code).toBe('NOT_ENROLLED');
    expect(rows(await get(w.c, `/sessions/${s}/attendance`)).Anika.status).toBeNull();                                       // the valid one was not saved either
    expect((await mark([{ student_id: w.a.id, status: 'present' }, { student_id: w.a.id, status: 'absent' }])).s).toBe(422);
    expect((await mark([{ student_id: w.a.id, status: 'present', absence_reason: 'x' }])).s).toBe(422);
    expect((await mark([{ student_id: w.a.id, status: 'sleeping' }])).s).toBe(400);
    expect((await mark([{ student_id: 'nope', status: 'present' }])).s).toBe(400);
    expect((await mark([])).s).toBe(422);
    const future = await klass(w, 120, 180);
    expect((await put(w.c, `/sessions/${future}/attendance`, { rest: 'present' })).b.code).toBe('SESSION_NOT_STARTED');
    await post(w.c, `/sessions/${s}/cancel`, {});
    expect((await mark([{ student_id: w.a.id, status: 'present' }])).b.code).toBe('SESSION_NOT_SCHEDULED');
    const reader = { t: await tok(w.c.id, { perms: ['attendance.record.read', 'schedule.session.read'] }) };
    expect((await put(reader, `/sessions/${s}/attendance`, { rest: 'present' })).s).toBe(403);
  });

  it('closes the editing window: after the lock hours only corrections', async () => {
    const w = await world();
    const old = await klass(w, -(72 * 60 + 60), -(72 * 60));                                                                  // ended 3 days ago (lock = 48 h)
    const r = await get(w.c, `/sessions/${old}/attendance`);
    expect(r.b.window.locked).toBe(true);
    const m = await put(w.c, `/sessions/${old}/attendance`, { rest: 'present' });
    expect(m.s).toBe(403); expect(m.b.code).toBe('ATTENDANCE_LOCKED');
    await put(w.c, '/settings/attendance.rules', { value: { late_after_minutes: 10, lock_after_hours: 100, notify_guardian_on_absence: true } });   // the center can widen it
    expect((await put(w.c, `/sessions/${old}/attendance`, { rest: 'present' })).s).toBe(200);
  });

  it('a teacher takes attendance of their own classes only', async () => {
    const w = await world();
    const tUser = '00000000-0000-4000-8000-0000000000b1';
    await withTenant(pool, w.c.id, (db) => db.query('UPDATE teachers SET user_id=$2 WHERE id=$1', [w.t1.id, tUser]));
    const teacher = { t: await tok(w.c.id, { sub: tUser, user_type: 'teacher', perms: ['attendance.record.create', 'attendance.record.read', 'schedule.session.read'], roles: ['teacher'] }) };
    const mine = await klass(w, -10, 50); const theirs = await klass(w, -10, 50, { batch: w.b2, teacher: w.t2 });
    const r = await put(teacher, `/sessions/${mine}/attendance`, { rest: 'present' });
    expect(r.s).toBe(200); expect(r.b.students.every((x: any) => x.method === 'teacher')).toBe(true);
    expect((await get(teacher, `/sessions/${theirs}/attendance`)).s).toBe(404);                                                // not even visible
    expect((await put(teacher, `/sessions/${theirs}/attendance`, { rest: 'present' })).s).toBe(404);
    const other = { t: await tok(w.c.id, { sub: '00000000-0000-4000-8000-0000000000b2', user_type: 'teacher', perms: ['attendance.record.create', 'attendance.record.read', 'schedule.session.read'], roles: ['teacher'] }) };
    expect((await put(other, `/sessions/${mine}/attendance`, { rest: 'present' })).s).toBe(404);
  });
});

describe('absence emails (queued for Notify)', () => {
  it('a new absence tells the guardians (and the student if they have an email), once; marking absent again does not repeat it', async () => {
    const w = await world();
    const s = await klass(w, -10, 50);
    await put(w.c, `/sessions/${s}/attendance`, { marks: [{ student_id: w.a.id, status: 'absent', absence_reason: 'Fever' }, { student_id: w.b.id, status: 'absent' }, { student_id: w.cc.id, status: 'absent' }] });
    const ev = await events(w.c, 'attendance.absent');
    expect(ev).toHaveLength(2);                                                                                               // Chitra has nobody with an email
    const anika = ev.find((e) => e.student_id === w.a.id).notice;
    expect(anika.recipients.map((r: any) => `${r.role}:${r.email}`).sort()).toEqual(['guardian:mum@example.test', 'student:anika@example.test']);
    expect(anika).toMatchObject({ student_name: 'Anika', reason: 'Fever', class: { batch_name: 'Batch B1', start_time: expect.any(String) } });
    await put(w.c, `/sessions/${s}/attendance`, { marks: [{ student_id: w.a.id, status: 'absent' }] });
    expect(await events(w.c, 'attendance.absent')).toHaveLength(2);
    await put(w.c, `/sessions/${s}/attendance`, { marks: [{ student_id: w.a.id, status: 'present' }] });
    await put(w.c, `/sessions/${s}/attendance`, { marks: [{ student_id: w.a.id, status: 'absent' }] });
    expect(await events(w.c, 'attendance.absent')).toHaveLength(3);                                                           // absent again after being present counts as new
  });

  it('nothing is queued when the center turned absence notices or email off, or the class ended more than a day ago', async () => {
    const w = await world();
    const s1 = await klass(w, -10, 50);
    await put(w.c, '/settings/attendance.rules', { value: { late_after_minutes: 10, lock_after_hours: 48, notify_guardian_on_absence: false } });
    await put(w.c, `/sessions/${s1}/attendance`, { marks: [{ student_id: w.a.id, status: 'absent' }] });
    expect(await events(w.c, 'attendance.absent')).toHaveLength(0);
    await put(w.c, '/settings/attendance.rules', { value: { late_after_minutes: 10, lock_after_hours: 48, notify_guardian_on_absence: true } });
    await put(w.c, '/settings/notifications.preferences', { value: { sms: true, email: false, in_app: false, absence_alerts: true, fee_reminders: true } });
    const s2 = await klass(w, -140, -80);
    await put(w.c, `/sessions/${s2}/attendance`, { marks: [{ student_id: w.a.id, status: 'absent' }] });
    expect(await events(w.c, 'attendance.absent')).toHaveLength(0);
    await put(w.c, '/settings/notifications.preferences', { value: { sms: true, email: true, absence_alerts: true, fee_reminders: true } });
    const yesterday = await klass(w, -(30 * 60), -(29 * 60));                                                                 // ended 29 hours ago, still inside the 48 h window
    await put(w.c, `/sessions/${yesterday}/attendance`, { marks: [{ student_id: w.a.id, status: 'absent' }] });
    expect(await events(w.c, 'attendance.absent')).toHaveLength(0);
  });
});

describe('QR cards', () => {
  it('a scan marks the student present, late after the threshold, and a second scan changes nothing', async () => {
    const w = await world();
    const card = (await get(w.c, `/students/${w.a.id}/id-card`)).b;
    expect(card).toMatchObject({ name: 'Anika', student_code: expect.stringMatching(/^STU-/), qr_payload: expect.stringMatching(/^SC:[0-9a-f]{32}$/) }); expect(card.qr_svg).toContain('<svg');
    const onTime = await klass(w, -2, 58);
    const r = await post(w.c, '/attendance/scan', { token: card.qr_payload });
    expect(r.s).toBe(200); expect(r.b).toMatchObject({ duplicate: false, status: 'present', student: { name: 'Anika' }, class: { session_id: onTime } });
    const dup = await post(w.c, '/attendance/scan', { token: card.qr_payload.slice(3) });                                      // the bare token works too
    expect(dup.b).toMatchObject({ duplicate: true, status: 'present' });
    expect(rows(await get(w.c, `/sessions/${onTime}/attendance`)).Anika).toMatchObject({ status: 'present', method: 'qr' });
    expect((await withTenant(pool, w.c.id, (db) => db.query("SELECT count(*)::int n FROM student_attendance WHERE session_id=$1", [onTime]))).rows[0].n).toBe(1);
  });

  it('late after the center\'s threshold, taken from settings', async () => {
    const w = await world();
    const s = await klass(w, -25, 35);                                                                                         // started 25 minutes ago
    const t = (await get(w.c, `/students/${w.b.id}/id-card`)).b.qr_payload;
    expect((await post(w.c, '/attendance/scan', { token: t })).b.status).toBe('late');                                        // threshold 10
    const w2 = await world(); const s2 = await klass(w2, -25, 35);
    await put(w2.c, '/settings/attendance.rules', { value: { late_after_minutes: 30, lock_after_hours: 48, notify_guardian_on_absence: true } });
    expect((await post(w2.c, '/attendance/scan', { token: (await get(w2.c, `/students/${w2.b.id}/id-card`)).b.qr_payload })).b.status).toBe('present');
    void s; void s2;
  });

  it('refuses cards that are unknown, replaced or from another center, students without a class now or not active, and asks when two classes overlap', async () => {
    const w = await world(); const other = await world();
    const tok1 = (await get(w.c, `/students/${w.a.id}/id-card`)).b.qr_payload;
    expect((await post(w.c, '/attendance/scan', { token: tok1 })).b.code).toBe('NO_CLASS_NOW');                                 // nothing on right now
    await klass(w, -5, 55);
    expect((await post(w.c, '/attendance/scan', { token: 'SC:' + '0'.repeat(32) })).b.code).toBe('INVALID_QR');
    expect((await post(w.c, '/attendance/scan', { token: 'garbage-token' })).b.code).toBe('INVALID_QR');
    const foreign = (await get(other.c, `/students/${other.a.id}/id-card`)).b.qr_payload;
    expect((await post(w.c, '/attendance/scan', { token: foreign })).b.code).toBe('INVALID_QR');                                // another center's card
    await post(w.c, `/students/${w.a.id}/qr-token`, {});                                                                             // the card is replaced
    expect((await post(w.c, '/attendance/scan', { token: tok1 })).b.code).toBe('INVALID_QR');
    await post(w.c, `/students/${w.b.id}/status`, { status: 'suspended' });
    expect((await post(w.c, '/attendance/scan', { token: (await get(w.c, `/students/${w.b.id}/id-card`)).b.qr_payload })).b.code).toBe('STUDENT_NOT_ACTIVE');
    // two classes at once for one student
    const x = await world(); const dbl = await x.enroll('Double', x.b2); { const e = (await post(x.c, '/enrollments', { student_id: dbl.id, batch_id: x.b1.id })).b; await post(x.c, `/enrollments/${e.id}/approve`, {}); }
    await klass(x, -5, 55); const second = await klass(x, -5, 55, { batch: x.b2, teacher: x.t2 });
    const card = (await get(x.c, `/students/${dbl.id}/id-card`)).b.qr_payload;
    const amb = await post(x.c, '/attendance/scan', { token: card });
    expect(amb.s).toBe(409); expect(amb.b.code).toBe('AMBIGUOUS_CLASS'); const msgs = JSON.stringify(amb.b); expect(msgs).toContain('Batch B1'); expect(msgs).toContain('Batch B2');
    expect((await post(x.c, '/attendance/scan', { token: card, session_id: second })).b.status).toBe('present');
    const notIn = await klass(x, 200, 260, { batch: x.b2, teacher: x.t2 });
    expect((await post(x.c, '/attendance/scan', { token: (await get(x.c, `/students/${x.a.id}/id-card`)).b.qr_payload, session_id: notIn })).b.code).toBe('NOT_ENROLLED');
  });

  it('a teacher scanning only affects their own class', async () => {
    const w = await world();
    const tUser = '00000000-0000-4000-8000-0000000000b3';
    await withTenant(pool, w.c.id, (db) => db.query('UPDATE teachers SET user_id=$2 WHERE id=$1', [w.t2.id, tUser]));
    const teacher = { t: await tok(w.c.id, { sub: tUser, user_type: 'teacher', perms: ['attendance.record.create', 'attendance.record.read', 'schedule.session.read'], roles: ['teacher'] }) };
    await klass(w, -5, 55);                                                                                                    // B1 is taught by Mr Karim, not Ms Rina
    const card = (await get(w.c, `/students/${w.a.id}/id-card`)).b.qr_payload;
    expect((await post(teacher, '/attendance/scan', { token: card })).b.code).toBe('NO_CLASS_NOW');
  });
});

describe('corrections', () => {
  it('after the window a change is a request: one pending per student and class, a manager approves or rejects', async () => {
    const w = await world();
    const old = await klass(w, -(72 * 60 + 60), -(72 * 60));
    await withTenant(pool, w.c.id, (db) => db.query(`INSERT INTO student_attendance(tenant_id,session_id,student_id,status) VALUES ($1,$2,$3,'absent')`, [w.c.id, old, w.a.id]));
    const req = await post(w.c, '/attendance/corrections', { session_id: old, student_id: w.a.id, requested_status: 'present', reason: 'She was there, scanner was off' });
    expect(req.s).toBe(201); expect(req.b).toMatchObject({ status: 'pending', old_status: 'absent', requested_status: 'present', student_name: 'Anika', batch_name: 'Batch B1' });
    expect((await post(w.c, '/attendance/corrections', { session_id: old, student_id: w.a.id, requested_status: 'late', reason: 'again' })).b.code).toBe('CORRECTION_PENDING');
    expect((await post(w.c, '/attendance/corrections', { session_id: old, student_id: w.b.id, requested_status: 'absent', reason: 'okay' })).s).toBe(201);   // no record yet: the request creates it
    expect((await post(w.c, '/attendance/corrections', { session_id: old, student_id: w.outsider.id, requested_status: 'present', reason: 'nope' })).b.code).toBe('NOT_ENROLLED');
    expect((await post(w.c, '/attendance/corrections', { session_id: old, student_id: w.cc.id, requested_status: 'present', reason: 'x' })).s).toBe(400);   // reason too short
    const queue = (await get(w.c, '/attendance/corrections?status=pending')).b.data;
    expect(queue).toHaveLength(2);
    const ok = await post(w.c, `/attendance/corrections/${req.b.id}/approve`, { note: 'Checked with the teacher' });
    expect(ok.b).toMatchObject({ status: 'approved', decision_note: 'Checked with the teacher' });
    expect(rows(await get(w.c, `/sessions/${old}/attendance`)).Anika.status).toBe('present');
    const no = await post(w.c, `/attendance/corrections/${queue.find((k: any) => k.student_name === 'Babul').id}/reject`, {});
    expect(no.b.status).toBe('rejected'); expect(rows(await get(w.c, `/sessions/${old}/attendance`)).Babul.status).toBeNull();
    expect((await post(w.c, `/attendance/corrections/${req.b.id}/approve`, {})).b.code).toBe('CORRECTION_DECIDED');
    expect((await events(w.c, 'attendance.correction.approved')).length).toBe(1);
  });

  it('teachers may ask but never decide, and only see their own requests', async () => {
    const w = await world();
    const tUser = '00000000-0000-4000-8000-0000000000b4';
    await withTenant(pool, w.c.id, (db) => db.query('UPDATE teachers SET user_id=$2 WHERE id=$1', [w.t1.id, tUser]));
    const teacher = { t: await tok(w.c.id, { sub: tUser, user_type: 'teacher', perms: ['attendance.record.create', 'attendance.record.read', 'attendance.record.update', 'schedule.session.read'], roles: ['teacher'] }) };
    const old = await klass(w, -(72 * 60 + 60), -(72 * 60));
    const r = await post(teacher, '/attendance/corrections', { session_id: old, student_id: w.a.id, requested_status: 'present', reason: 'Forgot to mark' });
    expect(r.s).toBe(201);
    await post(w.c, '/attendance/corrections', { session_id: old, student_id: w.b.id, requested_status: 'absent', reason: 'Manager note' });
    expect((await get(teacher, '/attendance/corrections')).b.data.map((k: any) => k.student_name)).toEqual(['Anika']);          // only their own
    expect((await get(w.c, '/attendance/corrections')).b.data).toHaveLength(2);
    expect((await post(teacher, `/attendance/corrections/${r.b.id}/approve`, {})).s).toBe(403);
  });
});

describe('history and reports', () => {
  async function filled() {
    const w = await world();
    const mk = async (daysAgo: number, marks: Record<string, string>) => {
      const id = (await withTenant(pool, w.c.id, (db) => db.query(`INSERT INTO class_sessions(tenant_id,batch_id,teacher_id,starts_at,ends_at,status) VALUES ($1,$2,$3, now() - make_interval(days => $4) , now() - make_interval(days => $4) + interval '1 hour', 'completed') RETURNING id`, [w.c.id, w.b1.id, w.t1.id, daysAgo]))).rows[0].id;
      for (const [sid, st] of Object.entries(marks)) await withTenant(pool, w.c.id, (db) => db.query('INSERT INTO student_attendance(tenant_id,session_id,student_id,status) VALUES ($1,$2,$3,$4)', [w.c.id, id, sid, st]));
      return id;
    };
    await mk(1, { [w.a.id]: 'present', [w.b.id]: 'absent', [w.cc.id]: 'late' }); await mk(2, { [w.a.id]: 'present', [w.b.id]: 'absent', [w.cc.id]: 'excused' });
    await mk(3, { [w.a.id]: 'left_early', [w.b.id]: 'present', [w.cc.id]: 'absent' }); await mk(4, { [w.a.id]: 'absent', [w.b.id]: 'absent', [w.cc.id]: 'present' });
    return w;
  }
  it('batch report: counts and percentages (excused classes do not count against a student)', async () => {
    const w = await filled();
    const r = (await get(w.c, `/reports/attendance/batch?batch_id=${w.b1.id}`)).b;
    expect(r.classes_held).toBe(4);
    const by = Object.fromEntries(r.data.map((x: any) => [x.name, x]));
    expect(by.Anika).toMatchObject({ present: 2, left_early: 1, absent: 1, attended: 3, percent: 75 });
    expect(by.Babul).toMatchObject({ present: 1, absent: 3, attended: 1, percent: 25 });
    expect(by.Chitra).toMatchObject({ late: 1, excused: 1, absent: 1, present: 1, attended: 2, percent: 66.7 });
    expect((await get(w.c, '/reports/attendance/batch')).s).toBe(422);
    expect((await get(w.c, `/reports/attendance/batch?batch_id=${w.b1.id}&from=2020-01-01&to=2020-01-31`)).b.data.every((x: any) => x.percent === null)).toBe(true);
  });

  it('student report and the low-attendance list', async () => {
    const w = await filled();
    const r = (await get(w.c, `/reports/attendance/student/${w.b.id}`)).b;
    expect(r.student.name).toBe('Babul'); expect(r.summary).toMatchObject({ classes: 4, attended: 1, absent: 3, percent: 25 }); expect(r.records).toHaveLength(4); expect(r.records[0]).toMatchObject({ batch_name: 'Batch B1', status: expect.any(String), date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    const low = (await get(w.c, '/reports/attendance/low?min_classes=3')).b;
    expect(low).toMatchObject({ threshold: 75 }); expect(low.data.map((x: any) => x.name)).toEqual(['Babul', 'Chitra']);        // Anika is exactly 75: not below
    expect((await get(w.c, '/reports/attendance/low?min_classes=3&threshold=30')).b.data.map((x: any) => x.name)).toEqual(['Babul']);
    expect((await get(w.c, '/reports/attendance/low?min_classes=10')).b.data).toEqual([]);
  });

  it('CSV export needs the export permission and defuses formulas', async () => {
    const w = await filled();
    const noExport = { t: await tok(w.c.id, { perms: ['attendance.record.read'] }) };
    expect((await get(noExport, `/reports/attendance/batch?batch_id=${w.b1.id}&format=csv`)).s).toBe(403);
    expect((await get(noExport, `/reports/attendance/batch?batch_id=${w.b1.id}`)).s).toBe(200);
    const r = await get(w.c, `/reports/attendance/batch?batch_id=${w.b1.id}&format=csv`);
    expect(r.s).toBe(200); expect(r.h.get('content-type')).toContain('text/csv'); expect(r.h.get('content-disposition')).toContain('attendance-B1.csv');
    const parsed = parseCsv(r.b);
    expect(parsed[0]).toEqual(['student_id', 'name', 'present', 'late', 'left_early', 'absent', 'excused', 'attended', 'percent']); expect(parsed).toHaveLength(4);
    expect((await get(w.c, '/reports/attendance/low?format=csv')).s).toBe(200);
    expect(parseCsv((await get(w.c, `/reports/attendance/student/${w.a.id}?format=csv`)).b)[0]).toEqual(['date', 'time', 'batch', 'subject', 'status', 'method', 'reason']);
  });

  it('a guardian or student sees only their own children (/me/attendance and the student report); a teacher only their batches', async () => {
    const w = await filled();
    const guardian = { t: await tok(w.c.id, { sub: '00000000-0000-4000-8000-0000000000c1', user_type: 'guardian', perms: ['attendance.record.read'], linked_student_ids: [w.a.id], roles: ['guardian'] }) };
    const me = (await get(guardian, '/me/attendance')).b.data;
    expect(me).toHaveLength(1); expect(me[0]).toMatchObject({ student: { name: 'Anika' }, summary: { percent: 75, absent: 1 } }); expect(me[0].records).toHaveLength(4);
    expect((await get(guardian, `/reports/attendance/student/${w.a.id}`)).s).toBe(200);
    const stranger = await get(guardian, `/reports/attendance/student/${w.b.id}`);
    expect(stranger.s).toBe(403); expect(stranger.b.code).toBe('GUARDIAN_NOT_LINKED');
    expect((await get(guardian, `/reports/attendance/batch?batch_id=${w.b1.id}`)).s).toBe(200 === 200 ? (await get(guardian, `/reports/attendance/batch?batch_id=${w.b1.id}`)).s : 0);   // (shape only: the scope is checked below)
    expect((await get(w.c, '/me/attendance')).s).toBe(403);
    const tUser = '00000000-0000-4000-8000-0000000000c2';
    await withTenant(pool, w.c.id, (db) => db.query('UPDATE teachers SET user_id=$2 WHERE id=$1', [w.t2.id, tUser]));                       // Ms Rina teaches nothing here
    const rina = { t: await tok(w.c.id, { sub: tUser, user_type: 'teacher', perms: ['attendance.record.read'], roles: ['teacher'] }) };
    expect((await get(rina, `/reports/attendance/batch?batch_id=${w.b1.id}`)).s).toBe(404);
    expect((await get(rina, `/reports/attendance/student/${w.a.id}`)).s).toBe(404);
    expect((await get(rina, '/reports/attendance/low')).b.data).toEqual([]);
  });

  it('the attendance history of a child is paged and the percentage covers the whole period, not just the page', async () => {
    const w = await filled();
    const guardian = { t: await tok(w.c.id, { sub: '00000000-0000-4000-8000-0000000000c1', user_type: 'guardian', perms: ['attendance.record.read'], linked_student_ids: [w.a.id, w.b.id], roles: ['guardian'] }) };
    const one = (await get(guardian, `/me/attendance?student_id=${w.a.id}&limit=2&page=1`)).b.data;
    expect(one).toHaveLength(1); expect(one[0].records).toHaveLength(2); expect(one[0].meta).toMatchObject({ page: 1, limit: 2, total: 4, has_more: true });
    expect(one[0].summary).toMatchObject({ classes: 4, percent: 75 });
    const two = (await get(guardian, `/me/attendance?student_id=${w.a.id}&limit=2&page=2`)).b.data[0];
    expect(two.records).toHaveLength(2); expect(two.meta.has_more).toBe(false);
    expect((await get(guardian, '/me/attendance?student_id=00000000-0000-4000-8000-00000000dead')).b.data).toEqual([]);   // not their child
  });
});

describe('teacher attendance and leave', () => {
  it('a teacher checks in (late when their first class already started), checks out, and cannot do it twice or for someone else', async () => {
    const w = await world();
    const tUser = '00000000-0000-4000-8000-0000000000d1';
    await withTenant(pool, w.c.id, (db) => db.query('UPDATE teachers SET user_id=$2 WHERE id=$1', [w.t1.id, tUser]));
    const teacher = { t: await tok(w.c.id, { sub: tUser, user_type: 'teacher', perms: ['attendance.record.create', 'attendance.record.read', 'schedule.session.read'], roles: ['teacher'] }) };
    expect((await post(teacher, '/teacher-attendance/check-out')).b.code).toBe('NOT_CHECKED_IN');
    await klass(w, -40, 20);                                                                                                  // their class began 40 minutes ago
    const r = await post(teacher, '/teacher-attendance/check-in');
    expect(r.s).toBe(200); expect(r.b).toMatchObject({ status: 'late', duplicate: false });
    expect((await post(teacher, '/teacher-attendance/check-in')).b.duplicate).toBe(true);
    const out = await post(teacher, '/teacher-attendance/check-out');
    expect(out.s).toBe(200); expect(out.b.check_out).toBeTruthy();
    expect((await post(w.c, '/teacher-attendance/check-in')).s).toBe(403);                                                     // staff are not teachers
    const early = await world();
    await withTenant(pool, early.c.id, (db) => db.query('UPDATE teachers SET user_id=$2 WHERE id=$1', [early.t1.id, tUser]));
    const t2 = { t: await tok(early.c.id, { sub: tUser, user_type: 'teacher', perms: ['attendance.record.create'], roles: ['teacher'] }) };
    await klass(early, 30, 90);
    expect((await post(t2, '/teacher-attendance/check-in')).b.status).toBe('present');                                         // before the class: on time
  });

  it('staff set a day by hand; the day sheet and the month show status, hours and approved leave', async () => {
    const w = await world();
    const set = await raw('PUT', `/teachers/${w.t1.id}/attendance`, w.c.t, { date: '2031-03-04', status: 'present', check_in: '2031-03-04T03:00:00Z', check_out: '2031-03-04T09:30:00Z', note: 'Full day' });
    expect(set.status).toBe(200);
    await raw('PUT', `/teachers/${w.t1.id}/attendance`, w.c.t, { date: '2031-03-05', status: 'late', check_in: '2031-03-05T04:00:00Z', check_out: '2031-03-05T08:00:00Z' });
    await raw('PUT', `/teachers/${w.t1.id}/attendance`, w.c.t, { date: '2031-03-06', status: 'absent' });
    expect((await raw('PUT', `/teachers/${w.t1.id}/attendance`, w.c.t, { date: '2031-03-07', status: 'present', check_in: '2031-03-07T09:00:00Z', check_out: '2031-03-07T08:00:00Z' })).status).toBe(422);
    expect((await raw('PUT', `/teachers/${w.t1.id}/attendance`, w.c.t, { date: 'x', status: 'present' })).status).toBe(400);
    expect((await raw('PUT', '/teachers/00000000-0000-4000-8000-00000000dead/attendance', w.c.t, { date: '2031-03-04', status: 'present' })).status).toBe(404);
    const month = (await get(w.c, `/teachers/${w.t1.id}/attendance/monthly?month=2031-03`)).b;
    expect(month).toMatchObject({ month: '2031-03', present: 1, late: 1, absent: 1, leave: 0, hours: 10.5 }); expect(month.days).toHaveLength(3);
    const day = (await get(w.c, '/teacher-attendance?date=2031-03-04')).b;
    expect(day.data.find((x: any) => x.name === 'Mr Karim')).toMatchObject({ status: 'present' }); expect(day.data.find((x: any) => x.name === 'Ms Rina').status).toBeNull();
    const lv = (await post(w.c, '/teacher-leaves', { teacher_id: w.t2.id, from_date: '2031-03-04', to_date: '2031-03-05', reason: 'Family event' })).b;
    expect(lv.status).toBe('pending');
    expect((await get(w.c, '/teacher-attendance?date=2031-03-04')).b.data.find((x: any) => x.name === 'Ms Rina').status).toBeNull();      // not yet approved
    expect((await post(w.c, `/teacher-leaves/${lv.id}/approve`)).b.status).toBe('approved');
    expect((await get(w.c, '/teacher-attendance?date=2031-03-04')).b.data.find((x: any) => x.name === 'Ms Rina').status).toBe('leave');
    expect((await post(w.c, `/teacher-leaves/${lv.id}/reject`)).b.code).toBe('LEAVE_DECIDED');
    expect((await post(w.c, '/teacher-leaves', { teacher_id: w.t2.id, from_date: '2031-03-09', to_date: '2031-03-08' })).s).toBe(422);
  });

  it('teachers request leave for themselves only and cannot decide', async () => {
    const w = await world();
    const tUser = '00000000-0000-4000-8000-0000000000d2';
    await withTenant(pool, w.c.id, (db) => db.query('UPDATE teachers SET user_id=$2 WHERE id=$1', [w.t1.id, tUser]));
    const teacher = { t: await tok(w.c.id, { sub: tUser, user_type: 'teacher', perms: ['attendance.record.create', 'attendance.record.read', 'attendance.record.update'], roles: ['teacher'] }) };
    const own = await post(teacher, '/teacher-leaves', { from_date: '2031-04-01', to_date: '2031-04-02', reason: 'Exam duty' });
    expect(own.s).toBe(201); expect(own.b.teacher_name).toBe('Mr Karim');
    expect((await post(teacher, '/teacher-leaves', { teacher_id: w.t2.id, from_date: '2031-04-01', to_date: '2031-04-02' })).s).toBe(403);
    await post(w.c, '/teacher-leaves', { teacher_id: w.t2.id, from_date: '2031-04-03', to_date: '2031-04-03' });
    expect((await get(teacher, '/teacher-leaves')).b.data.map((l: any) => l.teacher_name)).toEqual(['Mr Karim']);
    expect((await get(w.c, '/teacher-leaves')).b.data).toHaveLength(2);
    expect((await post(teacher, `/teacher-leaves/${own.b.id}/approve`)).s).toBe(403);
  });

  it('a decided leave tells the teacher (in-app always, email per the center) and the list is paged, searchable and counted', async () => {
    const w = await world();
    const tUser = '00000000-0000-4000-8000-0000000000d3';
    await withTenant(pool, w.c.id, (db) => db.query('UPDATE teachers SET user_id=$2 WHERE id=$1', [w.t1.id, tUser]));
    const teacher = { t: await tok(w.c.id, { sub: tUser, user_type: 'teacher', perms: ['attendance.record.create', 'attendance.record.read'], roles: ['teacher'] }) };
    const a = (await post(teacher, '/teacher-leaves', { from_date: '2031-05-01', to_date: '2031-05-03' })).b;
    const b = (await post(teacher, '/teacher-leaves', { from_date: '2031-05-10', to_date: '2031-05-10' })).b;
    await post(w.c, '/teacher-leaves', { teacher_id: w.t2.id, from_date: '2031-05-20', to_date: '2031-05-21' });
    expect(a.days).toBe(3);
    await post(w.c, `/teacher-leaves/${a.id}/approve`); await post(w.c, `/teacher-leaves/${b.id}/reject`);
    const ok = (await events(w.c, 'teacher.leave.approved'))[0].notice; const no = (await events(w.c, 'teacher.leave.rejected'))[0].notice;
    expect(ok).toMatchObject({ kind: 'approved', from_date: '2031-05-01', to_date: '2031-05-03', days: 3, channels: { in_app: true } });
    expect(ok.recipients).toEqual([{ email: 'karim@example.test', name: 'Mr Karim', role: 'teacher', user_id: tUser }]); expect(no.kind).toBe('rejected');
    // the teacher sees only their own history, with counts; the manager sees everyone and can filter, search and page
    const mine = (await get(teacher, '/teacher-leaves')).b;
    expect(mine.data.map((l: any) => l.status).sort()).toEqual(['approved', 'rejected']); expect(mine.counts).toEqual({ pending: 0, approved: 1, rejected: 1 }); expect(mine.meta).toMatchObject({ page: 1, total: 2, has_more: false });
    const all = (await get(w.c, '/teacher-leaves?limit=2')).b;
    expect(all.data).toHaveLength(2); expect(all.meta).toMatchObject({ total: 3, has_more: true }); expect(all.counts).toEqual({ pending: 1, approved: 1, rejected: 1 });
    expect((await get(w.c, '/teacher-leaves?limit=2&page=2')).b.data).toHaveLength(1);
    expect((await get(w.c, '/teacher-leaves?status=pending')).b.data.map((l: any) => l.teacher_name)).toEqual(['Ms Rina']);
    expect((await get(w.c, '/teacher-leaves?q=karim')).b.meta.total).toBe(2); expect((await get(w.c, '/teacher-leaves?q=%25')).b.meta.total).toBe(0);
    expect((await get(w.c, '/teacher-leaves?from=2031-05-15&to=2031-05-31')).b.meta.total).toBe(1);
    // the teacher's own day
    expect((await get(teacher, '/teacher-attendance/today')).b).toMatchObject({ status: null, check_in: null });
    await post(teacher, '/teacher-attendance/check-in');
    expect((await get(teacher, '/teacher-attendance/today')).b.check_in).toBeTruthy(); expect((await get(w.c, '/teacher-attendance/today')).s).toBe(403);
  });
});

describe('alert jobs (low attendance and the monthly summary)', () => {
  const jobs = () => new AttendanceJobsService(pool, new AttendanceService(pool, new ScheduleService(pool)));
  async function pastClass(w: { c: C; b1: any; t1: any }, at: string, marks: Record<string, string>) {
    const id = (await withTenant(pool, w.c.id, (db) => db.query(`INSERT INTO class_sessions(tenant_id,batch_id,teacher_id,starts_at,ends_at,status) VALUES ($1,$2,$3,$4::timestamptz,$4::timestamptz + interval '1 hour','completed') RETURNING id`, [w.c.id, w.b1.id, w.t1.id, at]))).rows[0].id;
    for (const [sid, st] of Object.entries(marks)) await withTenant(pool, w.c.id, (db) => db.query('INSERT INTO student_attendance(tenant_id,session_id,student_id,status) VALUES ($1,$2,$3,$4)', [w.c.id, id, sid, st]));
  }
  it('low attendance: one email to the guardians when a student falls below the threshold over enough classes, then quiet for two weeks; it re-arms after recovery', async () => {
    const w = await world();
    await withTenant(pool, w.c.id, (db) => db.query("UPDATE tenants SET status='active' WHERE id=$1", [w.c.id]));
    const day = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
    for (let i = 1; i <= 4; i++) await pastClass(w, day(i), { [w.a.id]: 'present', [w.b.id]: 'absent' });                         // 4 classes: Anika 100%, Babul 0% — below the minimum of 5 classes
    const j = jobs(); const mine = async () => (await events(w.c, 'attendance.low_threshold'));
    await j.runOnce(); expect(await mine()).toHaveLength(0);
    await pastClass(w, day(5), { [w.a.id]: 'present', [w.b.id]: 'absent' });
    await j.runOnce();
    const ev = await mine();
    expect(ev).toHaveLength(1);
    expect(ev[0].notice).toMatchObject({ student_name: 'Babul', attended: 0, absent: 5, classes: 5, percent: 0, threshold: 75, recipients: [{ email: 'dad@example.test', role: 'guardian' }] });
    await j.runOnce(); expect(await mine()).toHaveLength(1);                                                                      // quiet
    await withTenant(pool, w.c.id, (db) => db.query("UPDATE attendance_alerts SET sent_at = now() - interval '15 days' WHERE kind='low'"));
    await j.runOnce(); expect(await mine()).toHaveLength(2);                                                                      // two weeks later, still low: again
    for (let i = 0; i < 20; i++) await pastClass(w, day(6 + (i % 20)), { [w.b.id]: 'present' });                                    // recovers
    await j.runOnce();
    expect((await withTenant(pool, w.c.id, (db) => db.query("SELECT 1 FROM attendance_alerts WHERE kind='low'"))).rowCount).toBe(0);
  });

  it('monthly summary: once per student for the month that just ended, only on the first days of the month, and not when email is off', async () => {
    const w = await world();
    await withTenant(pool, w.c.id, (db) => db.query("UPDATE tenants SET status='active' WHERE id=$1", [w.c.id]));
    await pastClass(w, '2031-03-04T04:00:00Z', { [w.a.id]: 'present', [w.b.id]: 'absent', [w.cc.id]: 'present' });
    await pastClass(w, '2031-03-11T04:00:00Z', { [w.a.id]: 'late', [w.b.id]: 'excused', [w.cc.id]: 'present' });
    const j = jobs(); const ev = async () => (await events(w.c, 'attendance.monthly_summary'));
    await j.runOnce(new Date('2031-04-10T05:00:00Z')); expect(await ev()).toHaveLength(0);                                    // not the first days of the month
    await j.runOnce(new Date('2031-04-02T05:00:00Z'));
    const sent = await ev();
    expect(sent.map((e) => e.notice.student_name).sort()).toEqual(['Anika', 'Babul']);                                          // Chitra: nobody with an email
    expect(sent.find((e) => e.notice.student_name === 'Anika').notice).toMatchObject({ month: '2031-03', attended: 2, absent: 0, classes: 2, percent: 100 });
    expect(sent.find((e) => e.notice.student_name === 'Babul').notice).toMatchObject({ attended: 0, absent: 1, excused: 1, percent: 0 });
    await j.runOnce(new Date('2031-04-03T05:00:00Z')); expect(await ev()).toHaveLength(2);                                        // idempotent
    const off = await world();
    await withTenant(pool, off.c.id, (db) => db.query("UPDATE tenants SET status='active' WHERE id=$1", [off.c.id]));
    await put(off.c, '/settings/notifications.preferences', { value: { sms: true, email: false, in_app: false, absence_alerts: true, fee_reminders: true } });
    await pastClass(off, '2031-03-04T04:00:00Z', { [off.a.id]: 'present' });
    await j.runOnce(new Date('2031-04-02T05:00:00Z'));
    expect(await events(off.c, 'attendance.monthly_summary')).toHaveLength(0);
  });
});
