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
import { FakeStorage } from './fake-storage';

loadEnv();
const SCHEMA = 'scheduletest';
DB.schema = SCHEMA;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${SCHEMA}` });
const sfx = Math.floor(Math.random() * 1e6).toString(36);
let n = 0;
const fakeAuth: AuthProvisioner = { async provision() { return { owner_user_id: '00000000-0000-4000-8000-' + String(++n).padStart(12, '0') }; }, async rollback() {}, async setStatus() {}, async inviteUser() { throw new Error('not faked'); } };
let base = ''; let app: any; let sign: Awaited<ReturnType<typeof createTestKeys>>['sign'];
const ALL = ['tenant.*', 'academic.*', 'students.*', 'teachers.*', 'schedule.*'];
const raw = (method: string, p: string, token?: string, body?: unknown) =>
  fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
const tok = (id: string, o: { sub?: string; perms?: string[]; user_type?: string; linked_student_ids?: string[]; branch_ids?: string[]; profile_ref_id?: string } = {}) =>
  sign({ sub: o.sub ?? '00000000-0000-4000-8000-0000000000aa', tenant_id: id, user_type: (o.user_type ?? 'staff') as any, perms: o.perms ?? ALL, roles: ['owner'], linked_student_ids: o.linked_student_ids, branch_ids: o.branch_ids, profile_ref_id: o.profile_ref_id } as any);
type C = { id: string; t: string };
const call = (method: string) => async (c: { t: string }, p: string, b?: unknown) => { const r = await raw(method, p, c.t, b); return { s: r.status, b: r.status === 204 ? null : await r.json() }; };
const post = call('POST'), get = call('GET'), put = call('PUT'), patch = call('PATCH'), del = call('DELETE');
let seq = 0;
const datesOf = (from: string, to: string, weekday: number) => { const out: string[] = []; for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) if (d.getUTCDay() === weekday) out.push(d.toISOString().slice(0, 10)); return out; };
const TUE = 2;
const MARCH = ['2031-03-01', '2031-03-31'];

async function center(): Promise<C> {
  const r = await (await raw('POST', '/tenants/register', undefined, { tenant_type: 'coaching_center', name: `Sched ${sfx} ${++seq}`, business_models: ['multi_branch'], owner: { display_name: 'Owner', phone: '01711' + String(Math.floor(Math.random() * 1e6)).padStart(6, '0'), password: 'Passw0rd!x' } })).json();
  return { id: r.tenant.id, t: await tok(r.tenant.id) };
}
/** A center with a class, two subjects, a room, two batches, two teachers (one teaches Maths) and an open batch. */
async function world() {
  const c = await center();
  const maths = (await post(c, '/subjects', { name: 'Maths' })).b; const phys = (await post(c, '/subjects', { name: 'Physics' })).b;
  const cls = (await post(c, '/classes', { name: 'Class 9' })).b;
  const branch = (await get(c, '/branches')).b.data[0];
  const room = (await post(c, `/branches/${branch.id}/classrooms`, { name: 'Room 1' })).b; const room2 = (await post(c, `/branches/${branch.id}/classrooms`, { name: 'Room 2' })).b;
  const mk = async (code: string, subs = [maths.id]) => { const b = (await post(c, '/batches', { name: `Batch ${code}`, code, class_id: cls.id, capacity: 30, subject_ids: subs })).b; await post(c, `/batches/${b.id}/status`, { status: 'open' }); return b; };
  const t1 = (await post(c, '/teachers', { name: 'Mr Karim', subject_ids: [maths.id] })).b; const t2 = (await post(c, '/teachers', { name: 'Ms Rina', subject_ids: [phys.id] })).b;
  const t3 = (await post(c, '/teachers', { name: 'Dr Salam', subject_ids: [maths.id], availability: [{ weekday: 2, start_time: '09:00', end_time: '12:00' }] })).b;
  const b1 = await mk('B1', [maths.id, phys.id]); const b2 = await mk('B2', [maths.id, phys.id]);
  return { c, maths, phys, cls, branch, room, room2, t1, t2, t3, b1, b2, mk };
}
const session = (w: Awaited<ReturnType<typeof world>>, o: Record<string, unknown> = {}) => post(w.c, '/sessions', { batch_id: w.b1.id, date: '2031-03-04', start_time: '10:00', end_time: '11:00', teacher_id: w.t1.id, classroom_id: w.room.id, subject_id: w.maths.id, ...o });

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

describe('weekly rules', () => {
  it('are created, listed, changed and stopped; bad input is explained', async () => {
    const w = await world();
    const r = await post(w.c, `/batches/${w.b1.id}/schedule-rules`, { weekday: TUE, start_time: '10:00', end_time: '11:00', teacher_id: w.t1.id, classroom_id: w.room.id, subject_id: w.maths.id, valid_from: '2031-01-01' });
    expect(r.s).toBe(201); expect(r.b).toMatchObject({ weekday: TUE, start_time: '10:00', end_time: '11:00', teacher_name: 'Mr Karim', classroom_name: 'Room 1', subject_name: 'Maths', valid_from: '2031-01-01', valid_to: null });
    expect((await get(w.c, `/batches/${w.b1.id}/schedule-rules`)).b.data).toHaveLength(1);
    expect((await patch(w.c, `/schedule-rules/${r.b.id}`, { start_time: '10:30', end_time: '11:30' })).b).toMatchObject({ start_time: '10:30', end_time: '11:30' });
    const bad = (body: object) => post(w.c, `/batches/${w.b1.id}/schedule-rules`, { weekday: 3, start_time: '10:00', end_time: '11:00', ...body });
    expect((await bad({ end_time: '09:00' })).s).toBe(422);
    expect((await bad({ weekday: 7 })).s).toBe(400); expect((await bad({ start_time: '25:00' })).s).toBe(400);
    expect((await bad({ valid_from: '2031-05-01', valid_to: '2031-04-01' })).s).toBe(422);
    expect((await bad({ subject_id: w.phys.id, teacher_id: '00000000-0000-4000-8000-00000000dead' })).s).toBe(422);          // unknown teacher
    const other = await world();
    expect((await bad({ teacher_id: other.t1.id })).s).toBe(422);                                                          // another center's teacher
    expect((await bad({ classroom_id: other.room.id })).s).toBe(422);
    const lonely = (await post(w.c, '/subjects', { name: 'Chemistry' })).b;
    expect((await bad({ subject_id: lonely.id })).b.errors[0].message).toContain('not taught in this batch');
    expect((await get({ t: await tok(w.c.id, { perms: ['schedule.session.read'] }) }, `/batches/${w.b1.id}/schedule-rules`)).s).toBe(200);
    expect((await post({ t: await tok(w.c.id, { perms: ['schedule.session.read'] }) }, `/batches/${w.b1.id}/schedule-rules`, { weekday: 3, start_time: '10:00', end_time: '11:00' })).s).toBe(403);
    expect((await del(w.c, `/schedule-rules/${r.b.id}`)).s).toBe(200);
    expect((await get(w.c, `/batches/${w.b1.id}/schedule-rules`)).b.data).toEqual([]);
  });

  it('refuse a teacher, a room or a batch in two places at once — but allow back-to-back classes and different validity periods', async () => {
    const w = await world();
    const rule = (batch: string, o: object) => post(w.c, `/batches/${batch}/schedule-rules`, { weekday: TUE, start_time: '10:00', end_time: '11:00', valid_from: '2031-01-01', ...o });
    expect((await rule(w.b1.id, { teacher_id: w.t1.id, classroom_id: w.room.id })).s).toBe(201);
    const sameTeacher = await rule(w.b2.id, { teacher_id: w.t1.id, start_time: '10:30', end_time: '11:30' });
    expect(sameTeacher.s).toBe(409); expect(sameTeacher.b.code).toBe('SCHEDULE_CONFLICT'); expect(sameTeacher.b.title).toContain('teacher');
    const sameRoom = await rule(w.b2.id, { classroom_id: w.room.id });
    expect(sameRoom.s).toBe(409); expect(sameRoom.b.title).toContain('room');
    expect((await rule(w.b1.id, { start_time: '10:15', end_time: '10:45' })).b.title).toContain('batch');                  // the batch itself
    expect((await rule(w.b2.id, { teacher_id: w.t1.id, classroom_id: w.room.id, start_time: '11:00', end_time: '12:00' })).s).toBe(201);   // back to back
    expect((await rule(w.b2.id, { teacher_id: w.t2.id, classroom_id: w.room2.id, weekday: 3 })).s).toBe(201);              // another day
    expect((await rule(w.b2.id, { teacher_id: w.t3.id, classroom_id: w.room.id, valid_from: '2029-01-01', valid_to: '2030-12-31' })).s).toBe(201);   // validity ends before the other starts
  });
});

describe('the generator', () => {
  it('creates the classes of a period in the center\'s own time zone, skips holidays and closed days, and never creates one twice', async () => {
    const w = await world();
    await post(w.c, `/batches/${w.b1.id}/schedule-rules`, { weekday: TUE, start_time: '10:00', end_time: '11:00', teacher_id: w.t1.id, classroom_id: w.room.id, valid_from: '2031-01-01' });
    await post(w.c, `/batches/${w.b1.id}/schedule-rules`, { weekday: 5, start_time: '09:00', end_time: '10:00', valid_from: '2031-01-01' });      // Friday: closed by default
    await post(w.c, '/holidays', { holiday_date: '2031-03-18', title: 'Test holiday' });
    const g = await post(w.c, `/batches/${w.b1.id}/schedule/generate`, { from: MARCH[0], to: MARCH[1] });
    expect(g.s).toBe(200);
    expect(g.b.created).toBe(3);                                                                                          // 4 Tuesdays minus the holiday
    expect(g.b.skipped_holidays).toEqual([{ date: '2031-03-18', title: 'Test holiday' }]);
    expect(g.b.skipped_closed_days).toEqual(datesOf(MARCH[0], MARCH[1], 5));
    const list = (await get(w.c, `/sessions?from=${MARCH[0]}&to=${MARCH[1]}`)).b.data;
    expect(list.map((s: any) => s.date)).toEqual(datesOf(MARCH[0], MARCH[1], TUE).filter((d) => d !== '2031-03-18'));
    expect(list[0]).toMatchObject({ start_time: '10:00', end_time: '11:00', teacher_name: 'Mr Karim', classroom_name: 'Room 1', batch_name: 'Batch B1', status: 'scheduled' });
    expect(new Date(list[0].starts_at).toISOString()).toBe('2031-03-04T04:00:00.000Z');                                    // 10:00 in Dhaka (UTC+6)
    const again = await post(w.c, `/batches/${w.b1.id}/schedule/generate`, { from: MARCH[0], to: MARCH[1] });
    expect(again.b.created).toBe(0); expect(again.b.already_there).toBe(3);
    expect((await get(w.c, `/sessions?from=${MARCH[0]}&to=${MARCH[1]}`)).b.data).toHaveLength(3);
    const wider = await post(w.c, `/batches/${w.b1.id}/schedule/generate`, { from: '2031-03-01', to: '2031-04-15' });
    expect(wider.b.created).toBe(datesOf('2031-04-01', '2031-04-15', TUE).length);                                         // only the new weeks are filled in
  });

  it('a weekly class with no teacher of its own is taken by the batch main teacher, also for classes made earlier', async () => {
    const w = await world();
    await post(w.c, `/batches/${w.b1.id}/schedule-rules`, { weekday: TUE, start_time: '10:00', end_time: '11:00', valid_from: '2031-01-01' });
    await post(w.c, `/batches/${w.b1.id}/schedule/generate`, { from: MARCH[0], to: MARCH[1] });
    const before = (await get(w.c, `/sessions?from=${MARCH[0]}&to=${MARCH[1]}`)).b.data;
    expect(before.length).toBeGreaterThan(0); expect(before.every((x: any) => !x.teacher_id)).toBe(true);
    await put(w.c, `/batches/${w.b1.id}/teachers`, { teachers: [{ teacher_id: w.t1.id, role: 'primary' }] });
    const g = await post(w.c, `/batches/${w.b1.id}/schedule/generate`, { from: MARCH[0], to: MARCH[1] });
    expect(g.s).toBeLessThan(300);
    const after = (await get(w.c, `/sessions?from=${MARCH[0]}&to=${MARCH[1]}`)).b.data;
    expect(after.every((x: any) => x.teacher_id === w.t1.id)).toBe(true);
  });

  it('a cancelled, completed or deleted batch lets go of its teacher, room and upcoming classes', async () => {
    const w = await world();
    const rule = (b: string) => post(w.c, `/batches/${b}/schedule-rules`, { weekday: TUE, start_time: '10:00', end_time: '11:00', valid_from: '2031-01-01', teacher_id: w.t1.id });
    expect((await rule(w.b1.id)).s).toBe(201);
    await post(w.c, `/batches/${w.b1.id}/schedule/generate`, { from: MARCH[0], to: MARCH[1] });
    expect((await rule(w.b2.id)).s).toBe(409);                                               // still booked while the batch runs
    await post(w.c, `/batches/${w.b1.id}/status`, { status: 'cancelled' });
    expect((await get(w.c, `/batches/${w.b1.id}/schedule-rules`)).b.data).toHaveLength(0);
    const upcoming = (await get(w.c, `/sessions?from=${MARCH[0]}&to=${MARCH[1]}&batch_id=${w.b1.id}`)).b.data;
    expect(upcoming.length).toBeGreaterThan(0); expect(upcoming.every((x: any) => x.status === 'cancelled')).toBe(true);
    expect((await rule(w.b2.id)).s).toBe(201);                                               // the teacher is free again
    expect((await post(w.c, `/batches/${w.b2.id}/schedule/generate`, { from: MARCH[0], to: MARCH[1] })).b.conflicts).toHaveLength(0);
  });

  it('a cancelled or moved class is not brought back by generating again; the period and batch dates are respected', async () => {
    const w = await world();
    await post(w.c, `/batches/${w.b1.id}/schedule-rules`, { weekday: TUE, start_time: '10:00', end_time: '11:00', valid_from: '2031-01-01' });
    await post(w.c, `/batches/${w.b1.id}/schedule/generate`, { from: MARCH[0], to: MARCH[1] });
    const [first, second] = (await get(w.c, `/sessions?from=${MARCH[0]}&to=${MARCH[1]}`)).b.data;
    await post(w.c, `/sessions/${first.id}/cancel`, { reason: 'Teacher ill' });
    await post(w.c, `/sessions/${second.id}/reschedule`, { date: '2031-03-12' });
    const again = await post(w.c, `/batches/${w.b1.id}/schedule/generate`, { from: MARCH[0], to: MARCH[1] });
    expect(again.b.created).toBe(0);
    const bounded = (await post(w.c, '/batches', { name: 'Bounded', code: 'BND', class_id: w.cls.id, subject_ids: [w.maths.id], start_date: '2031-04-08', end_date: '2031-04-22' })).b;
    await post(w.c, `/batches/${bounded.id}/schedule-rules`, { weekday: TUE, start_time: '15:00', end_time: '16:00', valid_from: '2031-01-01' });
    const g = await post(w.c, `/batches/${bounded.id}/schedule/generate`, { from: '2031-04-01', to: '2031-04-30' });
    expect(g.b.created).toBe(datesOf('2031-04-08', '2031-04-22', TUE).length);                                             // only inside the batch's own dates
  });

  it('classes that would double-book a teacher are reported, the rest are created', async () => {
    const w = await world();
    await post(w.c, `/batches/${w.b1.id}/schedule-rules`, { weekday: TUE, start_time: '10:00', end_time: '11:00', teacher_id: w.t1.id, valid_from: '2031-01-01' });
    expect((await session(w, { batch_id: w.b2.id, date: '2031-03-11', classroom_id: undefined })).s).toBe(201);          // an extra class takes the teacher on 11 March
    const g = await post(w.c, `/batches/${w.b1.id}/schedule/generate`, { from: MARCH[0], to: MARCH[1] });
    expect(g.b.created).toBe(3); expect(g.b.conflicts).toHaveLength(1);
    expect(g.b.conflicts[0]).toMatchObject({ date: '2031-03-11' }); expect(g.b.conflicts[0].message).toContain('Teacher busy');
  });

  it('refuses nonsense: no rules, a period that is too long or backwards, a finished batch', async () => {
    const w = await world();
    expect((await post(w.c, `/batches/${w.b1.id}/schedule/generate`, { from: MARCH[0], to: MARCH[1] })).b.code).toBe('NO_SCHEDULE_RULES');
    await post(w.c, `/batches/${w.b1.id}/schedule-rules`, { weekday: TUE, start_time: '10:00', end_time: '11:00' });
    expect((await post(w.c, `/batches/${w.b1.id}/schedule/generate`, { from: '2031-03-31', to: '2031-03-01' })).s).toBe(422);
    expect((await post(w.c, `/batches/${w.b1.id}/schedule/generate`, { from: '2031-01-01', to: '2031-12-31' })).s).toBe(422);
    await post(w.c, `/batches/${w.b1.id}/status`, { status: 'running' }); await post(w.c, `/batches/${w.b1.id}/status`, { status: 'completed' });
    expect((await post(w.c, `/batches/${w.b1.id}/schedule/generate`, { from: MARCH[0], to: MARCH[1] })).b.code).toBe('BATCH_CLOSED');
    expect((await session(w)).b.code).toBe('BATCH_CLOSED');
  });
});

describe('conflicts', () => {
  it('one-time classes: a double booking of a teacher or a room is a clear 409; back-to-back is fine; cancelling frees the slot', async () => {
    const w = await world();
    const a = await session(w);
    expect(a.s).toBe(201); expect(a.b).toMatchObject({ date: '2031-03-04', start_time: '10:00', status: 'scheduled', teacher_name: 'Mr Karim' });
    const t = await session(w, { batch_id: w.b2.id, start_time: '10:30', end_time: '11:30', classroom_id: w.room2.id });
    expect(t.s).toBe(409); expect(t.b.code).toBe('SCHEDULE_CONFLICT'); expect(t.b.title).toContain('Batch B1'); expect(t.b.errors[0]).toMatchObject({ field: 'teacher_id' });
    const r = await session(w, { batch_id: w.b2.id, start_time: '10:30', end_time: '11:30', teacher_id: w.t2.id });
    expect(r.s).toBe(409); expect(r.b.title).toContain('room'); expect(r.b.errors[0].field).toBe('classroom_id');
    expect((await session(w, { batch_id: w.b2.id, start_time: '11:00', end_time: '12:00' })).s).toBe(201);                 // starts exactly when the other ends
    await post(w.c, `/sessions/${a.b.id}/cancel`, {});
    expect((await session(w, { batch_id: w.b2.id, start_time: '10:00', end_time: '10:45' })).s).toBe(201);                 // the freed slot
  });

  it('two parallel requests for the same teacher and time: one wins, the other gets the 409 (the database is the last guard)', async () => {
    const w = await world();
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => session(w, { batch_id: i % 2 ? w.b1.id : w.b2.id, classroom_id: undefined })));
    expect(results.filter((r) => r.s === 201)).toHaveLength(1);
    expect(results.filter((r) => r.s === 409).every((r) => r.b.code === 'SCHEDULE_CONFLICT')).toBe(true);
    expect(results.filter((r) => r.s === 409)).toHaveLength(5);
    // and the database refuses by itself even when the application is bypassed
    const s = (await get(w.c, '/sessions?from=2031-03-04&to=2031-03-04')).b.data[0];
    await expect(withTenant(pool, w.c.id, (db) => db.query(`INSERT INTO class_sessions(tenant_id,batch_id,teacher_id,starts_at,ends_at) VALUES ($1,$2,$3,$4,$5)`, [w.c.id, w.b1.id, w.t1.id, s.starts_at, s.ends_at]))).rejects.toMatchObject({ code: '23P01' });
  });

  it('check-conflicts says what would collide before saving, and warns about students who would be in two classes', async () => {
    const w = await world();
    const a = (await session(w)).b;
    const stu = (await post(w.c, '/students', { name: 'Double Booked' })).b;
    for (const b of [w.b1, w.b2]) { const e = (await post(w.c, '/enrollments', { student_id: stu.id, batch_id: b.id })).b; await post(w.c, `/enrollments/${e.id}/approve`, {}); }
    const q = { batch_id: w.b2.id, date: '2031-03-04', start_time: '10:30', end_time: '11:30', teacher_id: w.t1.id, classroom_id: w.room.id };
    const r = (await post(w.c, '/schedule/check-conflicts', q)).b;
    expect(r.ok).toBe(false); expect(r.conflicts.map((x: any) => x.kind).sort()).toEqual(['room', 'teacher']);
    expect(r.conflicts[0]).toMatchObject({ session_id: a.id, batch_name: 'Batch B1', date: '2031-03-04' });
    expect(r.warnings.students_in_two_classes).toBe(1);
    const free = (await post(w.c, '/schedule/check-conflicts', { ...q, start_time: '12:00', end_time: '13:00' })).b;
    expect(free).toMatchObject({ ok: true, conflicts: [], warnings: { students_in_two_classes: 0 } });
    expect((await post(w.c, '/schedule/check-conflicts', { ...q, exclude_session_id: a.id })).b.ok).toBe(true);           // editing a class does not collide with itself
    expect((await post(w.c, '/schedule/check-conflicts', { ...q, end_time: '09:00' })).s).toBe(422);
  });
});

describe('edit, cancel, reschedule', () => {
  it('edits a scheduled class; refuses conflicts and anything that is no longer scheduled', async () => {
    const w = await world();
    const a = (await session(w)).b; const b = (await session(w, { start_time: '12:00', end_time: '13:00', teacher_id: w.t2.id, classroom_id: w.room2.id })).b;
    const moved = await patch(w.c, `/sessions/${a.id}`, { start_time: '10:30', end_time: '11:30', mode: 'online', online_link: 'https://meet.example.test/abc' });
    expect(moved.s).toBe(200); expect(moved.b).toMatchObject({ start_time: '10:30', mode: 'online', online_link: 'https://meet.example.test/abc' });
    expect((await patch(w.c, `/sessions/${a.id}`, { start_time: '12:15', end_time: '12:45', teacher_id: w.t2.id })).b.code).toBe('SCHEDULE_CONFLICT');
    await post(w.c, `/sessions/${b.id}/cancel`, { reason: 'Exam day' });
    const c2 = (await get(w.c, `/sessions/${b.id}`)).b;
    expect(c2).toMatchObject({ status: 'cancelled', cancel_reason: 'Exam day' });
    expect((await patch(w.c, `/sessions/${b.id}`, { start_time: '13:00', end_time: '14:00' })).b.code).toBe('SESSION_NOT_SCHEDULED');
    expect((await post(w.c, `/sessions/${b.id}/cancel`, {})).s).toBe(422);
  });

  it('reschedule keeps the old class (as "rescheduled", pointing to the new one) and creates the new, conflict-checked', async () => {
    const w = await world();
    const a = (await session(w)).b; await session(w, { date: '2031-03-06', batch_id: w.b2.id });
    const r = await post(w.c, `/sessions/${a.id}/reschedule`, { date: '2031-03-06' });
    expect(r.s).toBe(409);                                                                                                  // the teacher is busy that day at that time
    expect((await get(w.c, `/sessions/${a.id}`)).b.status).toBe('scheduled');                                               // a refused move changes nothing
    const ok = await post(w.c, `/sessions/${a.id}/reschedule`, { date: '2031-03-06', start_time: '14:00', end_time: '15:00' });
    expect(ok.s).toBe(200); expect(ok.b).toMatchObject({ date: '2031-03-06', start_time: '14:00', status: 'scheduled', rule_id: null });
    const old = (await get(w.c, `/sessions/${a.id}`)).b;
    expect(old.status).toBe('rescheduled'); expect(old.rescheduled_to_session_id).toBe(ok.b.id);
    expect((await post(w.c, `/sessions/${a.id}/reschedule`, { date: '2031-03-08' })).b.code).toBe('SESSION_NOT_SCHEDULED');
    expect((await post(w.c, `/sessions/${ok.b.id}/reschedule`, {})).s).toBe(422);                                           // nothing changed
    const ev = (await pool.query("SELECT event_type FROM outbox WHERE tenant_id=$1 AND event_type LIKE 'session.%'", [w.c.id])).rows.map((x) => x.event_type);
    expect(ev).toEqual(expect.arrayContaining(['session.created', 'session.rescheduled']));
  });
});

describe('substitute teacher', () => {
  it('suggests free teachers (subject teachers and available ones first), puts one in, refuses a busy one, and frees the original', async () => {
    const w = await world();
    const a = (await session(w)).b;                                                                                          // Tuesday 10:00–11:00 Maths by Mr Karim
    await session(w, { batch_id: w.b2.id, teacher_id: w.t3.id, classroom_id: w.room2.id, start_time: '10:00', end_time: '10:30', date: '2031-03-04' });   // Dr Salam is busy
    const s = (await get(w.c, `/sessions/${a.id}/substitute-suggestions`)).b.data;
    expect(s.map((x: any) => x.name)).toEqual(['Ms Rina']);                                                                   // Karim is the teacher, Salam is busy
    expect(s[0]).toMatchObject({ teaches_subject: false, available: null });                                                  // no weekly availability set = unknown
    await post(w.c, `/sessions/${(await session(w, { date: '2031-03-11', teacher_id: w.t3.id, classroom_id: w.room2.id })).b.id}/cancel`, {});
    const b = (await session(w, { date: '2031-03-11', start_time: '09:30', end_time: '10:30' })).b;
    const ranked = (await get(w.c, `/sessions/${b.id}/substitute-suggestions`)).b.data;
    expect(ranked.map((x: any) => x.name)).toEqual(['Dr Salam', 'Ms Rina']);                                                   // teaches Maths + available that Tuesday morning first
    expect(ranked[0]).toMatchObject({ teaches_subject: true, available: true });
    const sub = await post(w.c, `/sessions/${a.id}/substitute`, { teacher_id: w.t2.id, reason: 'Sick leave' });
    expect(sub.s).toBe(200); expect(sub.b).toMatchObject({ teacher_name: 'Mr Karim', substitute_name: 'Ms Rina', effective_teacher_name: 'Ms Rina', substitute_reason: 'Sick leave' });
    expect((await session(w, { batch_id: w.b2.id, classroom_id: undefined, start_time: '10:00', end_time: '11:00' })).s).toBe(201);   // Karim is free now
    expect((await session(w, { batch_id: w.b2.id, classroom_id: undefined, teacher_id: w.t2.id, start_time: '10:30', end_time: '11:00' })).s).toBe(409);   // Rina is busy now
    expect((await post(w.c, `/sessions/${a.id}/substitute`, { teacher_id: w.t1.id })).b.errors[0].message).toContain('own teacher');
    const x = (await session(w, { batch_id: w.b2.id, date: '2031-03-18', teacher_id: w.t3.id, classroom_id: w.room2.id })).b;
    expect((await post(w.c, `/sessions/${x.id}/substitute`, { teacher_id: w.t3.id })).s).toBe(422);
    const clash = (await session(w, { date: '2031-03-18', batch_id: w.b1.id, start_time: '10:15', end_time: '10:45' })).b;
    expect((await post(w.c, `/sessions/${clash.id}/substitute`, { teacher_id: w.t3.id })).b.code).toBe('SCHEDULE_CONFLICT');
    expect((await post(w.c, `/sessions/${a.id}/substitute`, { teacher_id: null })).b.code).toBe('SCHEDULE_CONFLICT');          // Karim has another class meanwhile: he cannot take it back
    const y = (await session(w, { date: '2031-03-25', classroom_id: undefined })).b;
    await post(w.c, `/sessions/${y.id}/substitute`, { teacher_id: w.t2.id });
    expect((await post(w.c, `/sessions/${y.id}/substitute`, { teacher_id: null })).b).toMatchObject({ substitute_name: null, effective_teacher_name: 'Mr Karim' });   // back to the own teacher
    const ev = (await pool.query("SELECT payload FROM outbox WHERE tenant_id=$1 AND event_type='session.substituted' ORDER BY occurred_at", [w.c.id])).rows;
    expect(ev.length).toBeGreaterThanOrEqual(2);
  });
});

describe('completing a class', () => {
  it('records what happened; not before it started; teachers only for their own classes; once', async () => {
    const w = await world();
    const future = (await session(w)).b;
    expect((await post(w.c, `/sessions/${future.id}/complete`, { topic_covered: 'x' })).b.code).toBe('SESSION_NOT_STARTED');
    const past = (await session(w, { date: '2020-01-07', start_time: '09:00', end_time: '10:00', teacher_id: w.t2.id, classroom_id: w.room2.id })).b;
    const tUser = '00000000-0000-4000-8000-0000000000b7';
    await withTenant(pool, w.c.id, (db) => db.query('UPDATE teachers SET user_id=$2 WHERE id=$1', [w.t2.id, tUser]));
    const mine = { t: await tok(w.c.id, { sub: tUser, user_type: 'teacher', perms: ['schedule.session.read'] }) };
    const other = { t: await tok(w.c.id, { sub: '00000000-0000-4000-8000-0000000000b8', user_type: 'teacher', perms: ['schedule.session.read'] }) };
    expect((await post(other, `/sessions/${past.id}/complete`, { topic_covered: 'x' })).s).toBe(403);
    expect((await post({ t: await tok(w.c.id, { perms: ['schedule.session.read'], user_type: 'guardian', linked_student_ids: [] }) }, `/sessions/${past.id}/complete`, {})).s).toBe(403);
    const done = await post(mine, `/sessions/${past.id}/complete`, { topic_covered: 'Quadratic equations', teacher_remarks: 'Good pace', announcement: 'Test next week', actual_start: '2020-01-07T03:05:00Z', actual_end: '2020-01-07T04:00:00Z' });
    expect(done.s).toBe(200); expect(done.b).toMatchObject({ status: 'completed', topic_covered: 'Quadratic equations', teacher_remarks: 'Good pace', announcement: 'Test next week' });
    expect(new Date(done.b.actual_start).toISOString()).toBe('2020-01-07T03:05:00.000Z');
    expect((await post(mine, `/sessions/${past.id}/complete`, {})).b.code).toBe('SESSION_NOT_SCHEDULED');
    const p2 = (await session(w, { date: '2020-01-08', start_time: '09:00', end_time: '10:00' })).b;
    expect((await post(w.c, `/sessions/${p2.id}/complete`, { actual_start: '2020-01-08T04:00:00Z', actual_end: '2020-01-08T03:00:00Z' })).s).toBe(422);
    expect((await post(w.c, `/sessions/${p2.id}/complete`, {})).s).toBe(200);                                                // staff may complete any class; defaults to the planned times
  });
});

describe('calendar and "my schedule"', () => {
  async function filled() {
    const w = await world();
    await post(w.c, `/batches/${w.b1.id}/schedule-rules`, { weekday: TUE, start_time: '10:00', end_time: '11:00', teacher_id: w.t1.id, valid_from: '2031-01-01' });
    await post(w.c, `/batches/${w.b2.id}/schedule-rules`, { weekday: 3, start_time: '16:00', end_time: '17:00', teacher_id: w.t2.id, valid_from: '2031-01-01' });
    await post(w.c, '/holidays', { holiday_date: '2031-03-12', title: 'Mid-week holiday' });
    for (const b of [w.b1, w.b2]) await post(w.c, `/batches/${b.id}/schedule/generate`, { from: MARCH[0], to: MARCH[1] });
    return w;
  }
  it('day, week (Saturday to Friday) and month views merge holidays and closed days, and filter', async () => {
    const w = await filled();
    const day = (await get(w.c, '/calendar?view=day&date=2031-03-04')).b;
    expect(day).toMatchObject({ view: 'day', from: '2031-03-04', to: '2031-03-04' }); expect(day.sessions).toHaveLength(1);
    const week = (await get(w.c, '/calendar?view=week&date=2031-03-04')).b;                                                    // 4 March 2031 is a Tuesday
    expect([week.from, week.to]).toEqual(['2031-03-01', '2031-03-07']);                                                        // Saturday … Friday
    expect(week.sessions.map((s: any) => s.date)).toEqual(['2031-03-04', '2031-03-05']);
    expect(week.closed_weekdays).toContain(5); expect(week.holidays).toEqual([]);
    const m = (await get(w.c, '/calendar?view=month&date=2031-03-20')).b;
    expect([m.from, m.to]).toEqual(['2031-03-01', '2031-03-31']); expect(m.holidays).toEqual([expect.objectContaining({ date: '2031-03-12', title: 'Mid-week holiday' })]);
    expect(m.sessions.length).toBe(4 + 3);                                                                                     // 4 Tuesdays + 3 Wednesdays (the 12th is a holiday)
    expect((await get(w.c, `/calendar?view=month&date=2031-03-20&teacher_id=${w.t2.id}`)).b.sessions.every((s: any) => s.teacher_name === 'Ms Rina')).toBe(true);
    expect((await get(w.c, `/calendar?view=month&date=2031-03-20&batch_id=${w.b1.id}`)).b.sessions.every((s: any) => s.batch_name === 'Batch B1')).toBe(true);
    expect((await get(w.c, '/sessions?from=2031-03-01&to=2031-09-30')).s).toBe(422);                                           // too long a range
  });

  it('a class near midnight lands on the right LOCAL date (Asia/Dhaka)', async () => {
    const w = await world();
    const s = (await session(w, { date: '2031-03-05', start_time: '00:30', end_time: '01:30', classroom_id: undefined })).b;   // 18:30 UTC on the 4th
    expect(new Date(s.starts_at).toISOString()).toBe('2031-03-04T18:30:00.000Z'); expect(s.date).toBe('2031-03-05');
    expect((await get(w.c, '/sessions?from=2031-03-05&to=2031-03-05')).b.data).toHaveLength(1);
    expect((await get(w.c, '/sessions?from=2031-03-04&to=2031-03-04')).b.data).toHaveLength(0);
  });

  it('role scope: a teacher sees only their classes, a guardian or student only their children\'s batches; /me/schedule is for them, not for staff', async () => {
    const w = await filled();
    const tUser = '00000000-0000-4000-8000-0000000000c1';
    await withTenant(pool, w.c.id, (db) => db.query('UPDATE teachers SET user_id=$2 WHERE id=$1', [w.t1.id, tUser]));
    const teacher = { t: await tok(w.c.id, { sub: tUser, user_type: 'teacher', perms: ['schedule.session.read'] }) };
    const mine = (await get(teacher, '/me/schedule?from=2031-03-01&to=2031-03-31')).b.data;
    expect(mine.length).toBe(4); expect(mine.every((s: any) => s.teacher_name === 'Mr Karim')).toBe(true);
    expect((await get(teacher, '/calendar?view=month&date=2031-03-10')).b.sessions).toHaveLength(4);
    expect((await get(teacher, `/sessions?from=2031-03-01&to=2031-03-31&teacher_id=${w.t2.id}`)).b.data).toEqual([]);          // cannot look at someone else's
    const [s1] = mine;
    const sub = (await post(w.c, `/sessions/${(await get(w.c, `/sessions?batch_id=${w.b2.id}&from=2031-03-01&to=2031-03-31`)).b.data[0].id}/substitute`, { teacher_id: w.t1.id })).b;   // a class Karim covers
    expect((await get(teacher, '/me/schedule?from=2031-03-01&to=2031-03-31')).b.data.map((s: any) => s.id)).toContain(sub.id);
    expect((await get(teacher, `/sessions/${s1.id}`)).s).toBe(200);
    expect((await get(teacher, `/sessions/${(await get(w.c, `/sessions?batch_id=${w.b2.id}&from=2031-03-15&to=2031-03-31`)).b.data[0].id}`)).s).toBe(404);
    const kid = (await post(w.c, '/students', { name: 'Schedule Kid' })).b; const e = (await post(w.c, '/enrollments', { student_id: kid.id, batch_id: w.b2.id })).b; await post(w.c, `/enrollments/${e.id}/approve`, {});
    const guardian = { t: await tok(w.c.id, { sub: '00000000-0000-4000-8000-0000000000c2', user_type: 'guardian', perms: ['schedule.session.read'], linked_student_ids: [kid.id] }) };
    const g = (await get(guardian, '/me/schedule?from=2031-03-01&to=2031-03-31')).b.data;
    expect(g.length).toBe(3); expect(g.every((s: any) => s.batch_name === 'Batch B2')).toBe(true);
    const student = { t: await tok(w.c.id, { sub: '00000000-0000-4000-8000-0000000000c3', user_type: 'student', perms: ['schedule.session.read'], profile_ref_id: kid.id }) };
    expect((await get(student, '/me/schedule?from=2031-03-01&to=2031-03-31')).b.data).toHaveLength(3);
    const stranger = { t: await tok(w.c.id, { sub: '00000000-0000-4000-8000-0000000000c4', user_type: 'guardian', perms: ['schedule.session.read'], linked_student_ids: [] }) };
    expect((await get(stranger, '/me/schedule?from=2031-03-01&to=2031-03-31')).b.data).toEqual([]);
    expect((await get(w.c, '/me/schedule')).s).toBe(403);
    expect((await get(guardian, `/sessions/${s1.id}`)).s).toBe(404);                                                           // not their child's batch
  });

  it('/me/schedule pages its result (limit, page, has_more) and refuses to page absurdly deep', async () => {
    const w = await filled();
    const tUser = '00000000-0000-4000-8000-0000000000c1';
    await withTenant(pool, w.c.id, (db) => db.query('UPDATE teachers SET user_id=$2 WHERE id=$1', [w.t1.id, tUser]));
    const teacher = { t: await tok(w.c.id, { sub: tUser, user_type: 'teacher', perms: ['schedule.session.read'] }) };
    const p1 = (await get(teacher, '/me/schedule?from=2031-03-01&to=2031-03-31&limit=3&page=1')).b;
    expect(p1.data).toHaveLength(3); expect(p1.meta).toMatchObject({ page: 1, limit: 3, has_more: true });
    const p2 = (await get(teacher, '/me/schedule?from=2031-03-01&to=2031-03-31&limit=3&page=2')).b;
    expect(p2.data).toHaveLength(1); expect(p2.meta.has_more).toBe(false);
    expect([...p1.data, ...p2.data].map((s: any) => s.id).length).toBe(new Set([...p1.data, ...p2.data].map((s: any) => s.id)).size);   // no row twice
    const deep = await get(teacher, '/me/schedule?from=2031-03-01&to=2031-03-31&limit=100&page=500');
    expect(deep.s).toBe(422); expect(deep.b.code).toBe('PAGE_TOO_DEEP');
  });

  it('branch-limited staff only see the classes of their branch', async () => {
    const w = await filled();
    const second = (await post(w.c, '/branches', { name: 'North', code: 'NTH' })).b;
    const clerk = { t: await tok(w.c.id, { branch_ids: [second.id] }) };
    expect((await get(clerk, '/calendar?view=month&date=2031-03-10')).b.sessions).toEqual([]);
    const b3 = (await post(w.c, '/batches', { name: 'Main branch batch', code: 'MB1', class_id: w.cls.id, branch_id: w.branch.id, subject_ids: [w.maths.id] })).b;
    await post(w.c, `/batches/${b3.id}/status`, { status: 'open' });
    expect((await post(w.c, '/sessions', { batch_id: b3.id, date: '2031-03-10', start_time: '08:00', end_time: '09:00' })).s).toBe(201);
    const main = { t: await tok(w.c.id, { branch_ids: [w.branch.id] }) };
    expect((await get(main, '/calendar?view=month&date=2031-03-10')).b.sessions.map((x: any) => x.batch_name)).toEqual(['Main branch batch']);   // only batches of its branch
    expect((await get(clerk, '/calendar?view=month&date=2031-03-10')).b.sessions).toEqual([]);
  });
});

describe('who may do what, and other centers', () => {
  it('read-only roles cannot change anything; another center\'s ids are not found', async () => {
    const w = await world(); const other = await world();
    const a = (await session(w)).b;
    const reader = { t: await tok(w.c.id, { perms: ['schedule.session.read'] }) };
    expect((await get(reader, `/sessions/${a.id}`)).s).toBe(200);
    for (const [m, p, b] of [['post', '/sessions', { batch_id: w.b1.id, date: '2031-04-01', start_time: '10:00', end_time: '11:00' }], ['patch', `/sessions/${a.id}`, { start_time: '10:30' }], ['post', `/sessions/${a.id}/cancel`, {}], ['post', `/sessions/${a.id}/reschedule`, { date: '2031-04-02' }], ['post', `/batches/${w.b1.id}/schedule/generate`, {}]] as const) {
      expect((await ({ post, patch } as any)[m](reader, p, b)).s, `${m} ${p}`).toBe(403);
    }
    expect((await get(other.c, `/sessions/${a.id}`)).s).toBe(404);
    expect((await post(other.c, '/sessions', { batch_id: w.b1.id, date: '2031-04-01', start_time: '10:00', end_time: '11:00' })).s).toBe(404);
    expect((await post(other.c, '/sessions', { batch_id: other.b1.id, date: '2031-04-01', start_time: '10:00', end_time: '11:00', teacher_id: w.t1.id })).s).toBe(422);
    expect((await post(other.c, `/sessions/${a.id}/cancel`, {})).s).toBe(404);
    expect((await get(other.c, '/sessions?from=2031-03-01&to=2031-03-31')).b.data).toEqual([]);
  });
});

describe('class change notices (emailed by Notify)', () => {
  const notice = async (c: C, type: string, i = -1) => { const r = (await pool.query('SELECT payload FROM outbox WHERE tenant_id=$1 AND event_type=$2 ORDER BY occurred_at, id', [c.id, type])).rows.map((x) => x.payload); return (i < 0 ? r.at(i) : r[i])?.notice; };
  async function people() {
    const w = await world();
    const karim = (await post(w.c, '/teachers', { name: 'Mr Notice', email: 'teacher@example.test', subject_ids: [w.maths.id] })).b;
    const rina = (await post(w.c, '/teachers', { name: 'Ms Cover', email: 'cover@example.test', subject_ids: [w.maths.id] })).b;
    const s1 = (await post(w.c, '/students', { name: 'Kid One', email: 'kid1@example.test', guardian: { name: 'Parent One', email: 'parent@example.test' } })).b;
    const s2 = (await post(w.c, '/students', { name: 'Kid Two', guardian: { name: 'Parent Two', email: 'parent@example.test' } })).b;       // same guardian email as Kid One: one email
    const s3 = (await post(w.c, '/students', { name: 'Kid Three', email: 'kid3@example.test' })).b;
    const gone = (await post(w.c, '/students', { name: 'Kid Gone', email: 'gone@example.test' })).b;
    for (const s of [s1, s2, s3, gone]) { const e = (await post(w.c, '/enrollments', { student_id: s.id, batch_id: w.b1.id })).b; await post(w.c, `/enrollments/${e.id}/approve`, {}); }
    await post(w.c, `/students/${gone.id}/status`, { status: 'inactive' });                                                   // not told
    const other = (await post(w.c, '/students', { name: 'Other Batch', email: 'other@example.test' })).b;                       // enrolled elsewhere: not told
    const eo = (await post(w.c, '/enrollments', { student_id: other.id, batch_id: w.b2.id })).b; await post(w.c, `/enrollments/${eo.id}/approve`, {});
    return { ...w, karim, rina };
  }

  it('a cancelled class tells the enrolled students, their guardians (once per address) and the teacher — nobody else', async () => {
    const w = await people();
    const a = (await session(w, { teacher_id: w.karim.id, classroom_id: w.room.id, subject_id: w.maths.id })).b;
    await post(w.c, `/sessions/${a.id}/cancel`, { reason: 'Teacher ill' });
    const n = await notice(w.c, 'session.cancelled');
    expect(n.recipients.map((r: any) => `${r.role}:${r.email}`).sort()).toEqual(['guardian:parent@example.test', 'student:kid1@example.test', 'student:kid3@example.test', 'teacher:teacher@example.test']);
    expect(n).toMatchObject({ reason: 'Teacher ill', center_name: expect.stringContaining('Sched'), locale: expect.any(String), class: { batch_name: 'Batch B1', subject_name: 'Maths', date: '2031-03-04', start_time: '10:00', end_time: '11:00', classroom_name: 'Room 1', teacher_name: 'Mr Notice' } });
  });

  it('a moved class carries the old and the new time and tells both teachers if the teacher changed', async () => {
    const w = await people();
    const a = (await session(w, { teacher_id: w.karim.id, classroom_id: undefined })).b;
    await post(w.c, `/sessions/${a.id}/reschedule`, { date: '2031-03-06', start_time: '14:00', end_time: '15:00', teacher_id: w.rina.id });
    const n = await notice(w.c, 'session.rescheduled');
    expect(n.class).toMatchObject({ date: '2031-03-04', start_time: '10:00' }); expect(n.new).toMatchObject({ date: '2031-03-06', start_time: '14:00', end_time: '15:00', teacher_name: 'Ms Cover' });
    expect(n.recipients.filter((r: any) => r.role === 'teacher').map((r: any) => r.email).sort()).toEqual(['cover@example.test', 'teacher@example.test']);
  });

  it('a substitute is announced to the students and guardians, the substitute and the original teacher; taking the substitute away is announced too', async () => {
    const w = await people();
    const a = (await session(w, { teacher_id: w.karim.id, classroom_id: undefined })).b;
    await post(w.c, `/sessions/${a.id}/substitute`, { teacher_id: w.rina.id, reason: 'Sick leave' });
    const n = await notice(w.c, 'session.substituted', 0);
    expect(n).toMatchObject({ substitute_name: 'Ms Cover', original_teacher_name: 'Mr Notice', reason: 'Sick leave', removed: false });
    expect(n.recipients.map((r: any) => `${r.role}:${r.email}`).sort()).toEqual(['guardian:parent@example.test', 'original:teacher@example.test', 'student:kid1@example.test', 'student:kid3@example.test', 'substitute:cover@example.test']);
    await post(w.c, `/sessions/${a.id}/substitute`, { teacher_id: null });
    const back = await notice(w.c, 'session.substituted', 1);
    expect(back).toMatchObject({ removed: true, substitute_name: null });
    expect(back.recipients.find((r: any) => r.role === 'substitute')?.email).toBe('cover@example.test');                       // told that they are relieved
  });

  it('the announcement written when completing a class goes to students and guardians (also for a class already held); no announcement, no email', async () => {
    const w = await people();
    const past = (await session(w, { date: '2020-01-07', teacher_id: w.karim.id, classroom_id: undefined })).b;
    await post(w.c, `/sessions/${past.id}/complete`, { topic_covered: 'Algebra', announcement: 'Test next Sunday' });
    const n = await notice(w.c, 'session.completed');
    expect(n).toMatchObject({ announcement: 'Test next Sunday', topic_covered: 'Algebra' });
    expect(n.recipients.map((r: any) => r.role).sort()).toEqual(['guardian', 'student', 'student']);                             // students and guardians only
    const quiet = (await session(w, { date: '2020-01-08', teacher_id: w.karim.id, classroom_id: undefined })).b;
    await post(w.c, `/sessions/${quiet.id}/complete`, { topic_covered: 'Geometry' });
    expect((await pool.query("SELECT payload FROM outbox WHERE tenant_id=$1 AND event_type='session.completed' AND payload->>'session_id'=$2", [w.c.id, quiet.id])).rows[0].payload.notice).toBeUndefined();
  });

  it('nothing is queued when the center switched email notices off, when the class already started, or when nobody has an email', async () => {
    const w = await people();
    const old = (await session(w, { date: '2020-02-04', classroom_id: undefined })).b;
    await post(w.c, `/sessions/${old.id}/cancel`, {});                                                                         // already in the past
    expect(await notice(w.c, 'session.cancelled')).toBeUndefined();
    expect((await put(w.c, '/settings/notifications.preferences', { value: { sms: true, email: false, in_app: false, absence_alerts: true, fee_reminders: true } })).s).toBe(200);
    const a = (await session(w, { date: '2031-03-11', classroom_id: undefined })).b; await post(w.c, `/sessions/${a.id}/cancel`, {});
    expect(await notice(w.c, 'session.cancelled')).toBeUndefined();
    const bare = await world();                                                                                                 // a batch whose people have no email at all
    const kid = (await post(bare.c, '/students', { name: 'No Email Kid' })).b; const e = (await post(bare.c, '/enrollments', { student_id: kid.id, batch_id: bare.b1.id })).b; await post(bare.c, `/enrollments/${e.id}/approve`, {});
    const b = (await session(bare, { classroom_id: undefined, teacher_id: undefined })).b; await post(bare.c, `/sessions/${b.id}/cancel`, {});
    expect(await notice(bare.c, 'session.cancelled')).toBeUndefined();
    expect((await get(bare.c, `/sessions/${b.id}`)).b.status).toBe('cancelled');                                                // the cancellation itself is unaffected
  });
});
