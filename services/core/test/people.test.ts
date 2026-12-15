import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import 'reflect-metadata';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { Module, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { loadEnv, runMigrations, AuthModule, JwtVerifier, ProblemFilter, createTestKeys, withTenant, AppError, signRequest } from '../src/lib';
import { TenantModule } from '../src/tenant/tenant.module';
import { AuthProvisioner } from '../src/tenant/auth-provisioner';
import { DB } from '../src/db-schema';
import { FakeStorage } from './fake-storage';
import { formatCode } from '../src/people/code';

loadEnv();
process.env.INTERNAL_KEYS = JSON.stringify({ auth: 'test-auth-secret' });
const SCHEMA = 'coretest_people';
DB.schema = SCHEMA;
process.env.TENANT_AUTO_APPROVE = 'true';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${SCHEMA}` });
const sfx = Math.floor(Math.random() * 1e6).toString(36);
let n = 0;
const fakeAuth: AuthProvisioner = { async provision() { return { owner_user_id: '00000000-0000-4000-8000-' + String(++n).padStart(12, '0') }; }, async rollback() {}, async setStatus() {}, async inviteUser() { throw new Error('inviteUser not faked'); } };

let base = ''; let app: any; let sign: Awaited<ReturnType<typeof createTestKeys>>['sign'];
const ALL = ['tenant.*', 'academic.*', 'students.*', 'teachers.*', 'guardians.*'];
const raw = (method: string, p: string, token?: string, body?: unknown) =>
  fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (r: Response) => (r.status === 204 ? null : r.json()) as Promise<any>;
const tok = (id: string, o: { sub?: string; perms?: string[]; user_type?: string; linked_student_ids?: string[]; branch_ids?: string[] } = {}) =>
  sign({ sub: o.sub ?? '00000000-0000-4000-8000-0000000000aa', tenant_id: id, user_type: (o.user_type ?? 'staff') as any, perms: o.perms ?? ALL, linked_student_ids: o.linked_student_ids, branch_ids: o.branch_ids });
type C = { id: string; t: string };
const req = (method: string) => async (c: { t: string }, p: string, b?: unknown) => { const r = await raw(method, p, c.t, b); return { s: r.status, b: await json(r) }; };
const post = req('POST'), get = req('GET'), put = req('PUT'), patch = req('PATCH'), del = req('DELETE');
let seq = 0;
async function center(): Promise<C> {
  const r = await json(await raw('POST', '/tenants/register', undefined, { tenant_type: 'coaching_center', name: `People ${sfx} ${++seq}`, business_models: ['multi_branch'], owner: { display_name: 'Owner', phone: '01711' + String(Math.floor(Math.random() * 1e6)).padStart(6, '0'), password: 'Passw0rd!x' } }));
  if (!r.tenant) throw new Error('register failed: ' + JSON.stringify(r));
  return { id: r.tenant.id, t: await tok(r.tenant.id) };
}
/** A center with a class, subject, branch and an OPEN batch of the given capacity. */
async function world(capacity = 2) {
  const c = await center();
  const sub = (await post(c, '/subjects', { name: 'Maths' })).b;
  const cls = (await post(c, '/classes', { name: 'Class 9' })).b;
  const br = (await post(c, '/branches', { name: 'North', code: 'NTH' })).b;
  const mk = async (code: string, cap: number | null = capacity) => {
    const b = (await post(c, '/batches', { name: `Batch ${code}`, code, class_id: cls.id, capacity: cap ?? undefined, subject_ids: [sub.id] })).b;
    expect((await post(c, `/batches/${b.id}/status`, { status: 'open' })).s).toBe(200);
    return b;
  };
  const stu = async (name: string, extra: object = {}) => (await post(c, '/students', { name, ...extra })).b;
  return { c, sub, cls, br, mk, stu, batch: await mk('B1') };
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

describe('ID formats', () => {
  it('fills {YYYY} {YYYYMM} and padded {SEQ:n}', () => {
    const d = new Date('2026-03-05T00:00:00');
    expect(formatCode('STU-{YYYY}-{SEQ:4}', 7, d)).toBe('STU-2026-0007');
    expect(formatCode('{YYYYMM}/{SEQ:3}', 12, d)).toBe('202603/012');
    expect(formatCode('S{SEQ}', 5, d)).toBe('S5');
  });
});

describe('students', () => {
  it('creates with a running ID, a QR token and a normalized phone; searches by name, phone and ID', async () => {
    const w = await world();
    const a = await w.stu('Rahim Uddin', { phone: '01712345678', class_id: w.cls.id });
    const b = await w.stu('করিম আহমেদ', { phone: '+8801812345678' });
    expect(a.student_code).toMatch(/^STU-\d{4}-0001$/); expect(b.student_code).toMatch(/-0002$/);
    expect(a.qr_token).toHaveLength(32); expect(a.phone).toBe('+8801712345678'); expect(a.class_name).toBe('Class 9');
    const q = async (s: string) => (await get(w.c, `/students?q=${encodeURIComponent(s)}`)).b.data.map((x: any) => x.name);
    expect(await q('rahim')).toEqual(['Rahim Uddin']);
    expect(await q('করিম')).toEqual(['করিম আহমেদ']);       // Bangla names
    expect(await q('0181234')).toEqual(['করিম আহমেদ']);
    expect(await q('stu-')).toHaveLength(2);
    expect(await q('0002')).toEqual(['করিম আহমেদ']);
    expect(await q('%')).toEqual([]);                          // wildcard characters are plain text
    expect((await get(w.c, `/students?class_id=${w.cls.id}`)).b.meta.total).toBe(1);
  });

  it('refuses bad input; the generated number skips an ID typed by hand and survives a deleted student', async () => {
    const w = await world();
    expect((await post(w.c, '/students', { name: 'X', phone: '12345' })).s).toBe(400);   // too-short name is a DTO error
    expect((await post(w.c, '/students', { name: 'Valid Name', phone: '12345' })).b.code).toBe('VALIDATION_ERROR');
    expect((await post(w.c, '/students', { name: 'Valid Name', date_of_birth: '2999-01-01' })).s).toBe(422);
    const a = await w.stu('First One');
    await del(w.c, `/students/${a.id}`);
    expect((await w.stu('Second One')).student_code).toMatch(/-0002$/);    // numbers are never reused
    await withTenant(pool, w.c.id, (db) => db.query("UPDATE id_counters SET last=9 WHERE kind='student'"));
    await withTenant(pool, w.c.id, (db) => db.query("UPDATE students SET student_code=regexp_replace(student_code,'-0002$','-0010') WHERE name='Second One'"));
    expect((await w.stu('Third One')).student_code).toMatch(/-0011$/);   // 0010 was taken, so the counter moved on
  });

  it('honours the center\'s own format setting', async () => {
    const w = await world();
    const cur = (await get(w.c, '/settings/numbering.formats')).b;
    const r = await put(w.c, '/settings/numbering.formats', { value: { ...cur.value, student_id: 'S{SEQ:3}' }, version: cur.version });
    expect(r.s).toBe(200);
    expect((await w.stu('Formatted')).student_code).toBe('S001');
  });

  it('edits, changes status (cancelling pending requests), regenerates the QR and soft-deletes only when unenrolled', async () => {
    const w = await world();
    const s = await w.stu('Edit Me');
    expect((await patch(w.c, `/students/${s.id}`, { school_name: 'Dhaka College', gender: 'female', date_of_birth: '2010-05-01' })).b).toMatchObject({ school_name: 'Dhaka College', gender: 'female', date_of_birth: '2010-05-01' });
    const e = (await post(w.c, '/enrollments', { student_id: s.id, batch_id: w.batch.id })).b;
    expect((await del(w.c, `/students/${s.id}`)).b.code).toBe('STUDENT_HAS_ENROLLMENTS');
    expect((await post(w.c, `/students/${s.id}/status`, { status: 'inactive' })).b.status).toBe('inactive');
    expect((await get(w.c, `/enrollments/${e.id}`)).b.status).toBe('cancelled');
    expect((await post(w.c, '/enrollments', { student_id: s.id, batch_id: w.batch.id })).b.code).toBe('STUDENT_NOT_ACTIVE');
    const old = s.qr_token; expect((await post(w.c, `/students/${s.id}/qr-token`)).b.qr_token).not.toBe(old);
    expect((await del(w.c, `/students/${s.id}`)).s).toBe(204);
    expect((await get(w.c, `/students/${s.id}`)).s).toBe(404);
  });

  it('refuses a class or branch that is not this center\'s — each field on its own', async () => {
    const w = await world(); const o = await world();
    const s = await w.stu('Pointer');
    for (const [f, v] of [['class_id', o.cls.id], ['branch_id', o.br.id]] as const) {
      const r = await post(w.c, '/students', { name: 'Planted', [f]: v });
      expect(r.s, f).toBe(422); expect(r.b.errors[0].field).toBe(f);
      expect((await patch(w.c, `/students/${s.id}`, { [f]: v })).s, f).toBe(422);
    }
    expect((await post(w.c, '/students', { name: 'Planted', guardian: { guardian_id: (await post(o.c, '/guardians', { name: 'Other Guardian' })).b.id } })).s).toBe(422);
  });
});

describe('guardians', () => {
  it('creates a guardian with the student, links more, keeps one primary, and unlinking emits an event', async () => {
    const w = await world();
    const s = await w.stu('Child One', { guardian: { name: 'Father One', phone: '01711000111', relation: 'father' } });
    expect(s.guardians).toHaveLength(1); expect(s.guardians[0]).toMatchObject({ relation: 'father', is_primary: true });
    const m = (await post(w.c, '/guardians', { name: 'Mother One', phone: '01711000222' })).b;
    const linked = (await post(w.c, `/students/${s.id}/guardians`, { guardian_id: m.id, relation: 'mother', is_primary: true })).b;
    expect(linked.guardians.map((g: any) => [g.name, g.is_primary])).toEqual([['Mother One', true], ['Father One', false]]);
    expect((await get(w.c, `/guardians/${m.id}`)).b.students.map((x: any) => x.name)).toEqual(['Child One']);
    const un = await del(w.c, `/students/${s.id}/guardians/${m.id}`);
    expect(un.b.guardians.map((g: any) => g.name)).toEqual(['Father One']);
    expect((await del(w.c, `/students/${s.id}/guardians/${m.id}`)).s).toBe(404);
    const ev = await pool.query("SELECT payload FROM outbox WHERE event_type='guardian.link.changed' AND tenant_id=$1 ORDER BY id", [w.c.id]);
    expect(ev.rows.map((r) => r.payload.linked).sort()).toEqual([false, true, true]);
    expect((await get(w.c, '/guardians?q=01711000222')).b.data).toHaveLength(1);
  });
  it('a guardian deleted or a student deleted drops the link', async () => {
    const w = await world();
    const s = await w.stu('Child Two', { guardian: { name: 'Gone Soon' } });
    await del(w.c, `/guardians/${s.guardians[0].id}`);
    expect((await get(w.c, `/students/${s.id}`)).b.guardians).toEqual([]);
  });
});

describe('teachers and batch assignment', () => {
  it('creates with subjects, branches and weekly availability; filters; workload', async () => {
    const w = await world();
    const t = (await post(w.c, '/teachers', { name: 'Karim Sir', phone: '01911222333', qualification: 'MSc Maths', employment_type: 'part_time', subject_ids: [w.sub.id], branch_ids: [w.br.id],
      availability: [{ weekday: 1, start_time: '16:00', end_time: '20:00' }, { weekday: 3, start_time: '16:00', end_time: '18:00' }] })).b;
    expect(t.teacher_code).toBe('TCH-001'); expect(t.subjects[0].name).toBe('Maths'); expect(t.availability).toHaveLength(2);
    expect((await post(w.c, '/teachers', { name: 'Bad Hours', availability: [{ weekday: 1, start_time: '18:00', end_time: '17:00' }] })).s).toBe(422);
    expect((await post(w.c, '/teachers', { name: 'Bad Day', availability: [{ weekday: 9, start_time: '10:00', end_time: '11:00' }] })).s).toBe(400);
    expect((await get(w.c, `/teachers?subject_id=${w.sub.id}`)).b.data.map((x: any) => x.name)).toEqual(['Karim Sir']);
    expect((await get(w.c, `/teachers?employment_type=full_time`)).b.data).toEqual([]);
    const as = (await put(w.c, `/batches/${w.batch.id}/teachers`, { teachers: [{ teacher_id: t.id, subject_id: w.sub.id }] })).b;
    expect(as[0]).toMatchObject({ teacher_name: 'Karim Sir', subject_name: 'Maths', role: 'primary' });
    const s = await w.stu('Pupil'); const e = (await post(w.c, '/enrollments', { student_id: s.id, batch_id: w.batch.id })).b; await post(w.c, `/enrollments/${e.id}/approve`, {});
    expect((await get(w.c, `/teachers/${t.id}/workload`)).b).toMatchObject({ batch_count: 1, student_count: 1, available_hours_per_week: 6 });
    expect((await get(w.c, '/teachers')).b.data[0].batch_count).toBe(1);
    expect((await del(w.c, `/teachers/${t.id}`)).b.code).toBe('TEACHER_IN_USE');
    await put(w.c, `/batches/${w.batch.id}/teachers`, { teachers: [] });
    expect((await del(w.c, `/teachers/${t.id}`)).s).toBe(204);
  });

  it('rejects a subject the batch does not teach, duplicates, and another center\'s teacher/subject/branch', async () => {
    const w = await world(); const o = await world();
    const t = (await post(w.c, '/teachers', { name: 'Own Teacher' })).b;
    const other = (await post(o.c, '/teachers', { name: 'Foreign Teacher' })).b;
    const sub2 = (await post(w.c, '/subjects', { name: 'Physics' })).b;
    expect((await put(w.c, `/batches/${w.batch.id}/teachers`, { teachers: [{ teacher_id: t.id, subject_id: sub2.id }] })).s).toBe(422);
    expect((await put(w.c, `/batches/${w.batch.id}/teachers`, { teachers: [{ teacher_id: t.id }, { teacher_id: t.id }] })).s).toBe(422);
    const r = await put(w.c, `/batches/${w.batch.id}/teachers`, { teachers: [{ teacher_id: other.id }] });
    expect(r.s).toBe(422); expect(r.b.errors[0].field).toBe('teachers[0].teacher_id');
    expect((await put(w.c, `/batches/${w.batch.id}/teachers`, { teachers: [{ teacher_id: t.id, subject_id: o.sub.id }] })).s).toBe(422);
    expect((await post(w.c, '/teachers', { name: 'Planted', subject_ids: [o.sub.id] })).s).toBe(422);
    expect((await post(w.c, '/teachers', { name: 'Planted', branch_ids: [o.br.id] })).s).toBe(422);
    expect((await put(o.c, `/batches/${w.batch.id}/teachers`, { teachers: [] })).s).toBe(404);
  });

  it('a duplicated batch copies its teachers', async () => {
    const w = await world();
    const t = (await post(w.c, '/teachers', { name: 'Copy Teacher' })).b;
    await put(w.c, `/batches/${w.batch.id}/teachers`, { teachers: [{ teacher_id: t.id }] });
    const d = (await post(w.c, `/batches/${w.batch.id}/duplicate`, {})).b;
    expect((await get(w.c, `/batches/${d.id}/teachers`)).b.map((x: any) => x.teacher_name)).toEqual(['Copy Teacher']);
  });
});

describe('enrollment state machine', () => {
  it('request → approve fills a seat; history is recorded; events are emitted', async () => {
    const w = await world();
    const s = await w.stu('Seat Taker');
    const e = (await post(w.c, '/enrollments', { student_id: s.id, batch_id: w.batch.id, note: 'walk-in' })).b;
    expect(e).toMatchObject({ status: 'requested', kind: 'regular' });
    expect((await get(w.c, `/batches/${w.batch.id}/capacity`)).b.enrolled).toBe(0);   // a request holds no seat
    const a = (await post(w.c, `/enrollments/${e.id}/approve`, { note: 'ok' })).b;
    expect(a.status).toBe('approved'); expect(a.history.map((h: any) => h.to_status)).toEqual(['requested', 'approved']);
    expect((await get(w.c, `/batches/${w.batch.id}/capacity`)).b).toMatchObject({ enrolled: 1, available: 1, is_full: false });
    expect((await get(w.c, `/batches/${w.batch.id}/students`)).b.map((x: any) => x.name)).toEqual(['Seat Taker']);
    expect((await get(w.c, `/students/${s.id}`)).b.enrollments[0]).toMatchObject({ status: 'approved', batch_code: 'B1' });
    const ev = await pool.query("SELECT event_type FROM outbox WHERE event_type LIKE 'enrollment.%' AND tenant_id=$1 ORDER BY id", [w.c.id]);
    expect(ev.rows.map((r) => r.event_type).sort()).toEqual(['enrollment.approved', 'enrollment.requested']);
  });

  it('only allowed moves work; withdrawn seats are freed; re-enroll needs approval again', async () => {
    const w = await world();
    const s = await w.stu('Mover');
    const e = (await post(w.c, '/enrollments', { student_id: s.id, batch_id: w.batch.id })).b;
    expect((await post(w.c, `/enrollments/${e.id}/withdraw`, {})).b.code).toBe('INVALID_STATUS_CHANGE');   // not approved yet
    expect((await post(w.c, `/enrollments/${e.id}/reject`, { note: 'no' })).b.status).toBe('rejected');
    for (const act of ['approve', 'reject', 'cancel', 'withdraw']) expect((await post(w.c, `/enrollments/${e.id}/${act}`, {})).s, act).toBe(422);
    const again = (await post(w.c, `/enrollments/${e.id}/re-enroll`, {})).b;
    expect(again).toMatchObject({ status: 'requested', from_enrollment_id: e.id });
    await post(w.c, `/enrollments/${again.id}/approve`, {});
    expect((await post(w.c, `/enrollments/${again.id}/re-enroll`, {})).b.code).toBe('INVALID_STATUS_CHANGE');   // still approved
    expect((await post(w.c, `/enrollments/${again.id}/withdraw`, {})).b.status).toBe('withdrawn');
    expect((await get(w.c, `/batches/${w.batch.id}/capacity`)).b.enrolled).toBe(0);
    const q = (await get(w.c, `/enrollments?student_id=${s.id}&status=rejected,withdrawn`)).b;
    expect(q.meta.total).toBe(2);
  });

  it('refuses duplicates, closed batches, trial without an end date, and honours max batches per student', async () => {
    const w = await world();
    const s = await w.stu('Dup');
    expect((await post(w.c, '/enrollments', { student_id: s.id, batch_id: w.batch.id })).s).toBe(201);
    expect((await post(w.c, '/enrollments', { student_id: s.id, batch_id: w.batch.id })).b.code).toBe('ENROLLMENT_EXISTS');
    const draft = (await post(w.c, '/batches', { name: 'Draft', code: 'DR1', class_id: w.cls.id })).b;
    expect((await post(w.c, '/enrollments', { student_id: s.id, batch_id: draft.id })).b.code).toBe('BATCH_NOT_OPEN');
    const b2 = await w.mk('B2');
    expect((await post(w.c, '/enrollments', { student_id: s.id, batch_id: b2.id, kind: 'trial' })).s).toBe(422);
    expect((await post(w.c, '/enrollments', { student_id: s.id, batch_id: b2.id, kind: 'trial', start_date: '2027-02-10', end_date: '2027-02-01' })).s).toBe(422);
    const trial = await post(w.c, '/enrollments', { student_id: s.id, batch_id: b2.id, kind: 'trial', start_date: '2027-02-01', end_date: '2027-02-10' });
    expect(trial.b).toMatchObject({ kind: 'trial', end_date: '2027-02-10', status: 'requested' });
    const cur = (await get(w.c, '/settings/enrollment.rules')).b;
    await put(w.c, '/settings/enrollment.rules', { value: { ...cur.value, max_batches_per_student: 1 }, version: cur.version });
    const b3 = await w.mk('B3');
    expect((await post(w.c, '/enrollments', { student_id: s.id, batch_id: b3.id })).b.code).toBe('MAX_BATCHES_REACHED');
    expect((await post(w.c, '/enrollments', { student_id: s.id, batch_id: b3.id, kind: 'temporary', end_date: '2027-03-01' })).s).toBe(201);   // only regular seats count
    await post(w.c, `/students/${s.id}/status`, { status: 'active' });
  });

  it('capacity: a full batch refuses requests, and two approvals cannot take the last seat', async () => {
    const w = await world(1);
    const [a, b] = [await w.stu('Racer A'), await w.stu('Racer B')];
    const ea = (await post(w.c, '/enrollments', { student_id: a.id, batch_id: w.batch.id })).b;
    const eb = (await post(w.c, '/enrollments', { student_id: b.id, batch_id: w.batch.id })).b;   // both pending: no seat held yet
    const res = await Promise.all([post(w.c, `/enrollments/${ea.id}/approve`, {}), post(w.c, `/enrollments/${eb.id}/approve`, {})]);
    expect(res.map((r) => r.s).sort()).toEqual([200, 409]);
    expect(res.find((r) => r.s === 409)!.b.code).toBe('BATCH_FULL');
    expect((await get(w.c, `/batches/${w.batch.id}/capacity`)).b).toMatchObject({ enrolled: 1, is_full: true });
    const c = await w.stu('Late C');
    expect((await post(w.c, '/enrollments', { student_id: c.id, batch_id: w.batch.id })).b.code).toBe('BATCH_FULL');
  });

  it('a batch with students or requests cannot be deleted', async () => {
    const w = await world();
    const s = await w.stu('Anchor'); await post(w.c, '/enrollments', { student_id: s.id, batch_id: w.batch.id });
    await post(w.c, `/batches/${w.batch.id}/status`, { status: 'cancelled' });
    expect((await del(w.c, `/batches/${w.batch.id}`)).b.code).toBe('BATCH_IN_USE');
  });

  it('transfer moves the seat in one step and checks the target', async () => {
    const w = await world(1);
    const s = await w.stu('Traveller'); const o = await w.stu('Occupant');
    const e = (await post(w.c, '/enrollments', { student_id: s.id, batch_id: w.batch.id })).b; await post(w.c, `/enrollments/${e.id}/approve`, {});
    const b2 = await w.mk('B2');
    const eo = (await post(w.c, '/enrollments', { student_id: o.id, batch_id: b2.id })).b; await post(w.c, `/enrollments/${eo.id}/approve`, {});
    expect((await post(w.c, `/enrollments/${e.id}/transfer`, { to_batch_id: b2.id })).b.code).toBe('BATCH_FULL');
    expect((await post(w.c, `/enrollments/${e.id}/transfer`, { to_batch_id: w.batch.id })).s).toBe(422);
    const b3 = await w.mk('B3');
    const t = await post(w.c, `/enrollments/${e.id}/transfer`, { to_batch_id: b3.id, note: 'moved' });
    expect(t.b).toMatchObject({ status: 'approved', batch_id: b3.id, from_enrollment_id: e.id });
    expect((await get(w.c, `/enrollments/${e.id}`)).b.status).toBe('transferred');
    expect((await get(w.c, `/batches/${w.batch.id}/capacity`)).b.enrolled).toBe(0);
    expect((await get(w.c, `/batches/${b3.id}/capacity`)).b.enrolled).toBe(1);
  });

  it('refuses another center\'s student or batch — each field on its own', async () => {
    const w = await world(); const o = await world();
    const mine = await w.stu('Mine'); const theirs = await o.stu('Theirs');
    const r1 = await post(w.c, '/enrollments', { student_id: theirs.id, batch_id: w.batch.id });
    expect(r1.s).toBe(422); expect(r1.b.errors[0].field).toBe('student_id');
    const r2 = await post(w.c, '/enrollments', { student_id: mine.id, batch_id: o.batch.id });
    expect(r2.s).toBe(422); expect(r2.b.errors[0].field).toBe('batch_id');
    const e = (await post(w.c, '/enrollments', { student_id: mine.id, batch_id: w.batch.id })).b; await post(w.c, `/enrollments/${e.id}/approve`, {});
    const r3 = await post(w.c, `/enrollments/${e.id}/transfer`, { to_batch_id: o.batch.id });
    expect(r3.s).toBe(422); expect(r3.b.errors[0].field).toBe('to_batch_id');
    expect((await post(w.c, `/batches/${w.batch.id}/waiting-list`, { student_id: theirs.id })).s).toBe(422);
    expect((await post(w.c, `/students/${mine.id}/guardians`, { guardian_id: (await post(o.c, '/guardians', { name: 'Foreign' })).b.id })).s).toBe(422);
    expect((await get(o.c, `/enrollments/${e.id}`)).s).toBe(404);
  });
});

describe('waiting list', () => {
  it('queues in order, rejects duplicates, and promotes into an approval request when a seat frees up', async () => {
    const w = await world(1);
    const [a, b, c] = [await w.stu('Seat'), await w.stu('Wait One'), await w.stu('Wait Two')];
    const e = (await post(w.c, '/enrollments', { student_id: a.id, batch_id: w.batch.id })).b; await post(w.c, `/enrollments/${e.id}/approve`, {});
    expect((await post(w.c, `/batches/${w.batch.id}/waiting-list`, { student_id: b.id })).s).toBe(201);
    const q = (await post(w.c, `/batches/${w.batch.id}/waiting-list`, { student_id: c.id })).b;
    expect(q.map((x: any) => [x.student_name, x.position])).toEqual([['Wait One', 1], ['Wait Two', 2]]);
    expect((await post(w.c, `/batches/${w.batch.id}/waiting-list`, { student_id: b.id })).b.code).toBe('ALREADY_WAITING');
    expect((await post(w.c, `/batches/${w.batch.id}/waiting-list`, { student_id: a.id })).b.code).toBe('ENROLLMENT_EXISTS');
    expect((await post(w.c, `/waiting-list/${q[0].id}/promote`, {})).b.code).toBe('BATCH_FULL');   // no seat yet
    await post(w.c, `/enrollments/${e.id}/withdraw`, {});
    const p = await post(w.c, `/waiting-list/${q[0].id}/promote`, {});
    expect(p.s).toBe(201); expect(p.b).toMatchObject({ status: 'requested', student_name: 'Wait One' });   // approval is still required
    expect((await get(w.c, `/batches/${w.batch.id}/waiting-list`)).b.map((x: any) => [x.student_name, x.position])).toEqual([['Wait Two', 1]]);
    expect((await del(w.c, `/waiting-list/${q[1].id}`)).s).toBe(204);
    expect((await del(w.c, `/waiting-list/${q[1].id}`)).s).toBe(404);
  });
  it('pages and searches the roster and the waiting list of a big batch', async () => {
    const w = await world(30);
    const names = ['Asma', 'Bashir', 'Chanda', 'Dipu', 'Eva', 'Farhan', 'Gita', 'Hasan', 'Ishrat', 'Jamal', 'Kabir', 'Lipi'];
    for (const n of names) { const s = await w.stu(n); const e = (await post(w.c, '/enrollments', { student_id: s.id, batch_id: w.batch.id })).b; await post(w.c, `/enrollments/${e.id}/approve`, {}); }
    expect((await get(w.c, `/batches/${w.batch.id}/students`)).b).toHaveLength(12);                       // no limit: the plain list, as before
    const p1 = (await get(w.c, `/batches/${w.batch.id}/students?limit=5&page=1`)).b; const p3 = (await get(w.c, `/batches/${w.batch.id}/students?limit=5&page=3`)).b;
    expect(p1.data.map((x: any) => x.name)).toEqual(['Asma', 'Bashir', 'Chanda', 'Dipu', 'Eva']);
    expect(p1.meta).toMatchObject({ page: 1, limit: 5, total: 12, has_more: true }); expect(p3.data.map((x: any) => x.name)).toEqual(['Kabir', 'Lipi']); expect(p3.meta.has_more).toBe(false);
    expect((await get(w.c, `/batches/${w.batch.id}/students?limit=5&q=has`)).b.data.map((x: any) => x.name)).toEqual(['Hasan']);
  });
  it('shows the true place in the queue on a page of the waiting list and when searching', async () => {
    const w = await world(1);
    const seat = await w.stu('Seat'); const e = (await post(w.c, '/enrollments', { student_id: seat.id, batch_id: w.batch.id })).b; await post(w.c, `/enrollments/${e.id}/approve`, {});
    for (const n of ['Q One', 'Q Two', 'Q Three', 'Q Four']) await post(w.c, `/batches/${w.batch.id}/waiting-list`, { student_id: (await w.stu(n)).id });
    const pg2 = (await get(w.c, `/batches/${w.batch.id}/waiting-list?limit=2&page=2`)).b;
    expect(pg2.data.map((x: any) => [x.student_name, x.position])).toEqual([['Q Three', 3], ['Q Four', 4]]); expect(pg2.meta).toMatchObject({ total: 4, has_more: false });
    expect((await get(w.c, `/batches/${w.batch.id}/waiting-list?limit=5&q=four`)).b.data.map((x: any) => [x.student_name, x.position])).toEqual([['Q Four', 4]]);
  });
  it('can be switched off in the enrollment rules', async () => {
    const w = await world();
    const cur = (await get(w.c, '/settings/enrollment.rules')).b;
    await put(w.c, '/settings/enrollment.rules', { value: { ...cur.value, allow_waitlist: false }, version: cur.version });
    const s = await w.stu('No Queue');
    expect((await post(w.c, `/batches/${w.batch.id}/waiting-list`, { student_id: s.id })).b.code).toBe('WAITLIST_DISABLED');
  });
});

describe('who may see what', () => {
  it('a teacher sees only the students of batches they teach', async () => {
    const w = await world();
    const tUser = '00000000-0000-4000-8000-0000000000b1';
    const t = (await post(w.c, '/teachers', { name: 'Scoped Teacher' })).b;
    await withTenant(pool, w.c.id, (db) => db.query('UPDATE teachers SET user_id=$2 WHERE id=$1', [t.id, tUser]));
    const mine = await w.stu('My Pupil'); const other = await w.stu('Not My Pupil');
    const b2 = await w.mk('B2');
    for (const [s, b] of [[mine, w.batch], [other, b2]] as const) { const e = (await post(w.c, '/enrollments', { student_id: s.id, batch_id: b.id })).b; await post(w.c, `/enrollments/${e.id}/approve`, {}); }
    await put(w.c, `/batches/${w.batch.id}/teachers`, { teachers: [{ teacher_id: t.id }] });
    const tc = { t: await tok(w.c.id, { sub: tUser, user_type: 'teacher', perms: ['students.student.read', 'academic.batch.read'] }) };
    expect((await get(tc, '/students')).b.data.map((x: any) => x.name)).toEqual(['My Pupil']);
    expect((await get(tc, `/students/${mine.id}`)).s).toBe(200);
    expect((await get(tc, `/students/${other.id}`)).s).toBe(404);
    expect((await get(tc, `/batches/${w.batch.id}/students`)).s).toBe(200);
    expect((await get(tc, `/batches/${b2.id}/students`)).s).toBe(404);
    expect((await patch({ t: await tok(w.c.id, { sub: tUser, user_type: 'teacher', perms: ['students.student.read'] }) }, `/students/${mine.id}`, { name: 'x' })).s).toBe(403);   // read-only role
    const stranger = { t: await tok(w.c.id, { sub: '00000000-0000-4000-8000-0000000000b2', user_type: 'teacher', perms: ['students.student.read'] }) };   // teacher account not linked to a teacher record
    expect((await get(stranger, '/students')).b.data).toEqual([]);
  });

  it('a guardian reaches only linked children (GUARDIAN_NOT_LINKED otherwise)', async () => {
    const w = await world();
    const a = await w.stu('Child A', { guardian: { name: 'Guardian A' } }); const b = await w.stu('Child B');
    const g = { t: await tok(w.c.id, { sub: '00000000-0000-4000-8000-0000000000c1', user_type: 'guardian', perms: ['students.student.read', 'students.enrollment.read'], linked_student_ids: [a.id] }) };
    expect((await get(g, '/students')).b.data.map((x: any) => x.name)).toEqual(['Child A']);
    expect((await get(g, `/students/${a.id}`)).s).toBe(200);
    const r = await get(g, `/students/${b.id}`);
    expect(r.s).toBe(403); expect(r.b.code).toBe('GUARDIAN_NOT_LINKED');
    const eb = (await post(w.c, '/enrollments', { student_id: b.id, batch_id: w.batch.id })).b;
    expect((await get(g, `/enrollments/${eb.id}`)).b.code).toBe('GUARDIAN_NOT_LINKED');
    expect((await get(g, '/enrollments')).b.data).toEqual([]);
  });

  it('branch-scoped staff see only their branch\'s students', async () => {
    const w = await world();
    const north = await w.stu('North Kid', { branch_id: w.br.id }); const main = await w.stu('Main Kid');
    const s = { t: await tok(w.c.id, { branch_ids: [w.br.id] }) };
    expect((await get(s, '/students')).b.data.map((x: any) => x.name)).toEqual(['North Kid']);
    expect((await get(s, `/students/${main.id}`)).s).toBe(404);
    expect((await get(s, `/students/${north.id}`)).s).toBe(200);
  });

  it('permissions: reading does not allow writing; approving needs its own permission', async () => {
    const w = await world();
    const s = await w.stu('Perm Kid');
    const reader = { t: await tok(w.c.id, { perms: ['students.student.read', 'students.enrollment.read'] }) };
    expect((await post(reader, '/students', { name: 'Nope Nope' })).s).toBe(403);
    const clerk = { t: await tok(w.c.id, { perms: ['students.enrollment.create', 'students.enrollment.read'] }) };
    const e = (await post(clerk, '/enrollments', { student_id: s.id, batch_id: w.batch.id })).b;
    expect((await post(clerk, `/enrollments/${e.id}/approve`, {})).s).toBe(403);
    expect((await post(clerk, `/enrollments/${e.id}/reject`, {})).s).toBe(403);
    expect((await post(w.c, `/enrollments/${e.id}/approve`, {})).s).toBe(200);
  });
});

describe('sign-in accounts for guardians and teachers', () => {
  const calls: any[] = [];
  const realInvite = fakeAuth.inviteUser;
  const ids = new Map<string, string>();   // like Auth: the same person always gets the same account
  beforeAll(() => { fakeAuth.inviteUser = async (i) => { calls.push(i); const had = ids.has(i.profile_ref_id); if (!had) ids.set(i.profile_ref_id, '00000000-0000-4000-8000-' + String(900000 + ids.size + 1).padStart(12, '0')); return { user_id: ids.get(i.profile_ref_id)!, status: 'invited', resent: had }; }; });
  afterAll(() => { fakeAuth.inviteUser = realInvite; });
  const events = async (c: C) => (await pool.query("SELECT payload FROM outbox WHERE event_type='guardian.link.changed' AND tenant_id=$1 ORDER BY id", [c.id])).rows.map((r) => r.payload);

  it('inviting a guardian asks Auth, remembers the account and announces every existing child link', async () => {
    const w = await world();
    const s1 = await w.stu('Kid One', { guardian: { name: 'Karim Sir', phone: '01711000111', email: 'karim@x.test', relation: 'father' } });
    const gid = s1.guardians[0].id;
    const s2 = await w.stu('Kid Two');
    await post(w.c, `/students/${s2.id}/guardians`, { guardian_id: gid, relation: 'father' });
    expect((await events(w.c)).every((e) => e.guardian_user_id === null)).toBe(true);   // no account yet
    const r = await post(w.c, `/guardians/${gid}/invite`);
    expect(r.s).toBe(200);
    expect(r.b).toMatchObject({ guardian_id: gid, status: 'invited', resent: false });
    const sent = calls.at(-1);
    expect(sent).toMatchObject({ tenant_id: w.c.id, user_type: 'guardian', profile_ref_id: gid, display_name: 'Karim Sir', phone: '+8801711000111', email: 'karim@x.test' });
    expect((await get(w.c, `/guardians/${gid}`)).b.user_id).toBe(r.b.user_id);
    const fresh = (await events(w.c)).filter((e) => e.guardian_user_id !== null);
    expect(fresh).toHaveLength(2);                                                       // one per child (the two earlier links had no account)
    expect(fresh.every((e) => e.guardian_user_id === r.b.user_id && e.linked === true)).toBe(true);
    expect(fresh.map((e) => e.student_id).sort()).toEqual([s1.id, s2.id].sort());
    expect((await post(w.c, `/guardians/${gid}/invite`)).b.resent).toBe(true);           // asking again re-sends
    // later links carry the account id, so Auth's child list follows
    const s3 = await w.stu('Kid Three');
    await post(w.c, `/students/${s3.id}/guardians`, { guardian_id: gid });
    expect((await events(w.c)).find((e) => e.student_id === s3.id)).toMatchObject({ guardian_user_id: r.b.user_id, linked: true });
  });

  it('needs a phone or an email, a known record, and the right permission', async () => {
    const w = await world();
    const g = (await post(w.c, '/guardians', { name: 'No Contact' })).b;
    const r = await post(w.c, `/guardians/${g.id}/invite`);
    expect(r.s).toBe(422);
    expect((await post(w.c, `/guardians/00000000-0000-4000-8000-00000000dead/invite`)).s).toBe(404);
    const t = (await post(w.c, '/teachers', { name: 'Mute Teacher' })).b;
    expect((await post(w.c, `/teachers/${t.id}/invite`)).s).toBe(422);
    const clerk = { t: await tok(w.c.id, { perms: ['students.guardian.update', 'teachers.teacher.read'] }) };
    expect((await post(clerk, `/guardians/${g.id}/invite`)).s).toBe(403);                // needs guardians.account.create
    expect((await post(clerk, `/teachers/${t.id}/invite`)).s).toBe(403);                 // needs teachers.teacher.update
  });

  it("passes Auth's refusals through and leaves the record untouched", async () => {
    const w = await world();
    const g = (await post(w.c, '/guardians', { name: 'Taken Phone', phone: '01711000222' })).b;
    const keep = fakeAuth.inviteUser;
    fakeAuth.inviteUser = async () => { throw new AppError('USER_EXISTS', 409, 'Another account already uses this phone or email'); };
    const r = await post(w.c, `/guardians/${g.id}/invite`);
    fakeAuth.inviteUser = keep;
    expect(r.s).toBe(409); expect(r.b.code).toBe('USER_EXISTS');
    expect((await get(w.c, `/guardians/${g.id}`)).b.user_id).toBeNull();
  });

  it('inviting a teacher links the account, which is what gives them their students', async () => {
    const w = await world();
    const t = (await post(w.c, '/teachers', { name: 'Ms Sultana', phone: '01811000333' })).b;
    const r = await post(w.c, `/teachers/${t.id}/invite`);
    expect(r.s).toBe(200);
    expect(calls.at(-1)).toMatchObject({ user_type: 'teacher', profile_ref_id: t.id, phone: '+8801811000333' });
    expect((await get(w.c, `/teachers/${t.id}`)).b.user_id).toBe(r.b.user_id);
    const kid = await w.stu('Her Pupil'); await w.stu('Other Pupil');
    const e = (await post(w.c, '/enrollments', { student_id: kid.id, batch_id: w.batch.id })).b; await post(w.c, `/enrollments/${e.id}/approve`, {});
    await put(w.c, `/batches/${w.batch.id}/teachers`, { teachers: [{ teacher_id: t.id }] });
    const tc = { t: await tok(w.c.id, { sub: r.b.user_id, user_type: 'teacher', perms: ['students.student.read'] }) };
    expect((await get(tc, '/students')).b.data.map((x: any) => x.name)).toEqual(['Her Pupil']);
  });

  it('the guardian self endpoints show only my linked children — read live, so an unlink works at once', async () => {
    const w = await world();
    const a = await w.stu('Child A', { guardian: { name: 'Mother A', phone: '01711000444' } });
    const other = await w.stu('Child B', { guardian: { name: 'Mother B', phone: '01711000555' } });
    await post(w.c, '/guardians', { name: 'Co Guardian' });
    const gid = a.guardians[0].id; const uid = (await post(w.c, `/guardians/${gid}/invite`)).b.user_id;
    const e = (await post(w.c, '/enrollments', { student_id: a.id, batch_id: w.batch.id })).b; await post(w.c, `/enrollments/${e.id}/approve`, {});
    await patch(w.c, `/students/${a.id}`, { notes: 'staff only note' });
    const g = { t: await tok(w.c.id, { sub: uid, user_type: 'guardian', perms: [], linked_student_ids: [a.id] }) };
    const list = await get(g, '/guardian/children');
    expect(list.s).toBe(200);
    expect(list.b.data.map((x: any) => x.name)).toEqual(['Child A']);
    expect(list.b.data[0].batches.map((b: any) => b.code)).toEqual(['B1']);
    const one = await get(g, `/guardian/children/${a.id}`);
    expect(one.s).toBe(200);
    expect(one.b.notes).toBeUndefined(); expect(one.b.qr_token).toBeUndefined();
    expect(one.b.guardians[0]).toEqual({ name: 'Mother A', relation: 'guardian', is_primary: true });   // no phone / email of other people
    const stranger = await get(g, `/guardian/children/${other.id}`);
    expect(stranger.s).toBe(403); expect(stranger.b.code).toBe('GUARDIAN_NOT_LINKED');
    expect((await get(g, '/guardian/children/not-a-uuid')).b.code).toBe('GUARDIAN_NOT_LINKED');
    // staff and students are not guardians
    expect((await get(w.c, '/guardian/children')).s).toBe(403);
    // unlink: the old token still lists the child, but the database no longer does
    await del(w.c, `/students/${a.id}/guardians/${gid}`);
    expect((await get(g, '/guardian/children')).b.data).toEqual([]);
    expect((await get(g, `/guardian/children/${a.id}`)).b.code).toBe('GUARDIAN_NOT_LINKED');
  });

  it("another center's guardian id is not found", async () => {
    const a = await world(); const b = await world();
    const g = (await post(a.c, '/guardians', { name: 'Theirs', phone: '01711000666' })).b;
    const n = calls.length;
    expect((await post(b.c, `/guardians/${g.id}/invite`)).s).toBe(404);
    expect(calls.length).toBe(n);                                                        // Auth was never asked
  });
});

describe('students with their own login, and the center cards Auth asks for', () => {
  const sent: any[] = [];
  const realInvite = fakeAuth.inviteUser;
  beforeAll(() => { fakeAuth.inviteUser = async (i) => { sent.push(i); return { user_id: '00000000-0000-4000-8000-' + String(800000 + sent.length).padStart(12, '0'), status: 'invited', resent: false }; }; });
  afterAll(() => { fakeAuth.inviteUser = realInvite; });
  const internal = (p: string, body: unknown, secret = 'test-auth-secret', caller = 'auth') => {
    const payload = JSON.stringify(body);
    return fetch(base + p, { method: 'POST', body: payload, headers: { 'content-type': 'application/json', ...signRequest(secret, caller, 'POST', p, payload) } });
  };

  it('inviting a student asks Auth with the student as profile and remembers the account', async () => {
    const w = await world();
    const s = await w.stu('Big Sister', { email: 'sister@example.test', phone: '01711000777' });
    const r = await post(w.c, `/students/${s.id}/invite`);
    expect(r.s).toBe(200); expect(r.b).toMatchObject({ student_id: s.id, status: 'invited' });
    expect(sent.at(-1)).toMatchObject({ user_type: 'student', profile_ref_id: s.id, email: 'sister@example.test', tenant_id: w.c.id });
    expect((await get(w.c, `/students/${s.id}`)).b.user_id).toBe(r.b.user_id);
    const none = await w.stu('No Contact Kid');
    expect((await post(w.c, `/students/${none.id}/invite`)).s).toBe(422);
    expect((await post({ t: await tok(w.c.id, { perms: ['students.student.read'] }) }, `/students/${s.id}/invite`)).s).toBe(403);
  });

  it('GET /student/me shows only my own record and batches, without staff-only fields', async () => {
    const w = await world();
    const me = await w.stu('Myself', { email: 'me@example.test', guardian: { name: 'My Mother', phone: '01711000888', relation: 'mother' } });
    const other = await w.stu('Somebody Else');
    await patch(w.c, `/students/${me.id}`, { notes: 'staff note', address: 'secret street' });
    const e = (await post(w.c, '/enrollments', { student_id: me.id, batch_id: w.batch.id })).b; await post(w.c, `/enrollments/${e.id}/approve`, {});
    const uid = (await post(w.c, `/students/${me.id}/invite`)).b.user_id;
    const sc = { t: await sign({ sub: uid, tenant_id: w.c.id, user_type: 'student', perms: [], profile_ref_id: me.id } as any) };
    const r = await get(sc, '/student/me');
    expect(r.s).toBe(200);
    expect(r.b).toMatchObject({ id: me.id, name: 'Myself' }); expect(r.b.enrollments.map((x: any) => x.batch_code)).toEqual(['B1']);
    expect(r.b.notes).toBeUndefined(); expect(r.b.qr_token).toBeUndefined(); expect(r.b.address).toBeUndefined();
    expect(r.b.guardians[0]).toEqual({ name: 'My Mother', relation: 'mother', is_primary: true });   // no phone
    expect((await get(sc, `/students/${other.id}`)).s).toBe(403);                                       // the staff API stays closed
    expect((await get(w.c, '/student/me')).s).toBe(403);                                               // staff are not students
    const stolen = { t: await sign({ sub: '00000000-0000-4000-8000-0000000000f0', tenant_id: w.c.id, user_type: 'student', perms: [], profile_ref_id: me.id } as any) };
    expect((await get(stolen, '/student/me')).s).toBe(404);                                            // the record must point at THIS account
  });

  it('center cards: name and logo, signed calls only, no other fields', async () => {
    const a = await world(); const b = await world();
    expect((await fetch(base + '/internal/core/center-cards', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tenant_ids: [a.c.id] }) })).status).toBe(401);
    expect((await internal('/internal/core/center-cards', { tenant_ids: [a.c.id] }, 'wrong')).status).toBe(401);
    expect((await internal('/internal/core/center-cards', { tenant_ids: [a.c.id] }, 'test-auth-secret', 'billing')).status).toBe(401);
    const r = await internal('/internal/core/center-cards', { tenant_ids: [a.c.id, b.c.id, '00000000-0000-4000-8000-00000000dead'] });
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.data).toHaveLength(2);
    expect(j.data.map((x: any) => x.name).sort()).toEqual([`People ${sfx} ${seq - 1}`, `People ${sfx} ${seq}`].sort());
    expect(Object.keys(j.data[0]).sort()).toEqual(['logo_url', 'name', 'tenant_id']);
    expect(j.data[0].logo_url).toBeNull();
    expect((await internal('/internal/core/center-cards', { tenant_ids: [] })).status).toBe(400);
  });
});

describe('snapshots for Billing', () => {
  const last = async (c: C, type: string, key: string, value: string) =>
    (await pool.query(`SELECT payload FROM outbox WHERE tenant_id=$1 AND event_type=$2 AND payload->>'${key}'=$3 ORDER BY occurred_at DESC, payload->>'as_of' DESC LIMIT 1`, [c.id, type, value])).rows[0]?.payload;

  it('every change to what Billing keeps about a student is announced with the full state', async () => {
    const w = await world();
    const s = await w.stu('Nila', { guardian: { name: 'Mother', phone: '01811222333' } });
    const latest = () => last(w.c, 'student.updated', 'student_id', s.id);
    expect(await latest()).toMatchObject({ name: 'Nila', status: 'active', deleted: false, primary_guardian_phone: '+8801811222333' });
    await patch(w.c, `/students/${s.id}`, { name: 'Nila Akter', class_id: w.cls.id });
    expect(await latest()).toMatchObject({ name: 'Nila Akter', class_id: w.cls.id });
    await patch(w.c, `/guardians/${s.guardians[0].id}`, { phone: '01999888777' });
    expect((await latest()).primary_guardian_phone).toBe('+8801999888777');
    await del(w.c, `/students/${s.id}/guardians/${s.guardians[0].id}`);
    expect((await latest()).primary_guardian_phone).toBeNull();
    await post(w.c, `/students/${s.id}/status`, { status: 'inactive' });
    expect((await latest()).status).toBe('inactive');
    expect((await del(w.c, `/students/${s.id}`)).s).toBe(204);
    expect((await latest()).deleted).toBe(true);
  });

  it('enrollment events carry the state after the change; a transfer carries both sides', async () => {
    const w = await world(5);
    const other = await w.mk('B2');
    const s = await w.stu('Rafi');
    const e = (await post(w.c, '/enrollments', { student_id: s.id, batch_id: w.batch.id })).b;
    expect((await post(w.c, `/enrollments/${e.id}/approve`, {})).s).toBe(200);
    expect((await last(w.c, 'enrollment.approved', 'enrollment_id', e.id)).snapshot).toMatchObject({ status: 'approved', class_id: w.cls.id, subject_ids: [w.sub.id] });
    const moved = (await post(w.c, `/enrollments/${e.id}/transfer`, { to_batch_id: other.id })).b;
    const p = await last(w.c, 'enrollment.transferred', 'enrollment_id', e.id);
    expect(p.snapshot.status).toBe('transferred');
    expect(p.new_snapshot).toMatchObject({ enrollment_id: moved.id, batch_id: other.id, status: 'approved' });
  });

  it('a pending request dropped because the student became inactive is announced too', async () => {
    const w = await world();
    const s = await w.stu('Mim');
    const e = (await post(w.c, '/enrollments', { student_id: s.id, batch_id: w.batch.id })).b;
    await post(w.c, `/students/${s.id}/status`, { status: 'inactive' });
    expect((await last(w.c, 'enrollment.cancelled', 'enrollment_id', e.id)).snapshot.status).toBe('cancelled');
  });

  it('the one-time backfill announces existing rows of every center in the live shape', async () => {
    const w = await world();
    const s = await w.stu('Old Student', { guardian: { name: 'Father', phone: '01822333444' } });
    const e = (await post(w.c, '/enrollments', { student_id: s.id, batch_id: w.batch.id })).b;
    const live = await last(w.c, 'student.updated', 'student_id', s.id);
    const liveEnrollment = (await last(w.c, 'enrollment.requested', 'enrollment_id', e.id)).snapshot;
    await pool.query('DELETE FROM outbox WHERE tenant_id=$1', [w.c.id]);
    await pool.query(fs.readFileSync(path.join(__dirname, '..', 'migrations', '0015_billing_backfill.sql'), 'utf8'));
    const student = await last(w.c, 'student.updated', 'student_id', s.id);
    expect({ ...student, as_of: live.as_of }).toEqual(live);
    const enr = (await last(w.c, 'enrollment.synced', 'enrollment_id', e.id)).snapshot;
    expect({ ...enr, as_of: liveEnrollment.as_of }).toEqual(liveEnrollment);
  });
});

describe('privacy requests', () => {
  it('a family asks for a copy or erasure of its own child; the center decides; erasure blanks the details', async () => {
    const w = await world();
    const kid = await w.stu('Privacy Kid', { phone: '01711223344', address: 'Dhaka', guardian: { name: 'Pat Parent', phone: '01811223344', relation: 'mother' } });
    const other = await w.stu('Someone Else');
    const fam = { t: await tok(w.c.id, { sub: '00000000-0000-4000-8000-0000000000f1', user_type: 'guardian', perms: [], linked_student_ids: [kid.id] }) };
    // own child only
    expect((await post(fam, '/me/privacy-requests', { student_id: other.id, kind: 'export' })).s).toBe(404);
    expect((await post(fam, '/me/privacy-requests', { student_id: kid.id, kind: 'sell' })).s).toBe(400);
    const exp = (await post(fam, '/me/privacy-requests', { student_id: kid.id, kind: 'export', note: 'For school transfer' })).b;
    expect(exp).toMatchObject({ kind: 'export', status: 'pending', student_name: 'Privacy Kid' });
    expect((await post(fam, '/me/privacy-requests', { student_id: kid.id, kind: 'export' })).b.code).toBe('PRIVACY_REQUEST_EXISTS');
    // the copy is not released before the center completes the request
    expect((await get(fam, `/me/privacy-requests/${exp.id}/data`)).b.code).toBe('NOT_READY');
    // staff see it; the family cannot decide or list everything
    expect((await get(w.c, '/privacy-requests')).b.data.map((r: any) => r.id)).toContain(exp.id);
    expect((await get(fam, '/privacy-requests')).s).toBe(403);
    expect((await post(fam, `/privacy-requests/${exp.id}/complete`, {})).s).toBe(403);
    expect((await post(w.c, `/privacy-requests/${exp.id}/complete`, {})).b.status).toBe('done');
    expect((await post(w.c, `/privacy-requests/${exp.id}/complete`, {})).b.code).toBe('REQUEST_DECIDED');
    const data = (await get(fam, `/me/privacy-requests/${exp.id}/data`)).b;
    expect(data.student).toMatchObject({ name: 'Privacy Kid', phone: '+8801711223344' });
    expect(data.guardians[0]).toMatchObject({ name: 'Pat Parent' });
    // erasure: the center must say why when it refuses; otherwise personal details are blanked
    const del = (await post(fam, '/me/privacy-requests', { student_id: kid.id, kind: 'delete' })).b;
    expect((await post(w.c, `/privacy-requests/${del.id}/reject`, {})).s).toBe(422);
    expect((await post(w.c, `/privacy-requests/${del.id}/complete`, {})).b.status).toBe('done');
    const row = (await withTenant(pool, w.c.id, (db) => db.query('SELECT name, phone, address, deleted_at FROM students WHERE id=$1', [kid.id]))).rows[0];
    expect(row).toMatchObject({ name: 'Removed student', phone: null, address: null }); expect(row.deleted_at).not.toBeNull();
    expect((await get(w.c, `/students/${kid.id}`)).s).toBe(404);
  });
  it('erasure is refused while the student is still enrolled', async () => {
    const w = await world(); const s = await w.stu('Still Here');
    const e = (await post(w.c, '/enrollments', { student_id: s.id, batch_id: w.batch.id })).b; await post(w.c, `/enrollments/${e.id}/approve`, {});
    const fam = { t: await tok(w.c.id, { sub: '00000000-0000-4000-8000-0000000000f2', user_type: 'guardian', perms: [], linked_student_ids: [s.id] }) };
    const r = (await post(fam, '/me/privacy-requests', { student_id: s.id, kind: 'delete' })).b;
    expect((await post(w.c, `/privacy-requests/${r.id}/complete`, {})).b.code).toBe('STUDENT_HAS_ENROLLMENTS');
    expect((await get(w.c, '/privacy-requests?status=decided')).b.data).toEqual([]);
  });
});
