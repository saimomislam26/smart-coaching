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
import { ImportService, isoDate } from '../src/people/import.service';
import { parseCsv, toCsv } from '../src/people/csv';
import { FakeStorage } from './fake-storage';

loadEnv();
const SCHEMA = 'importtest';
DB.schema = SCHEMA;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${SCHEMA}` });
const sfx = Math.floor(Math.random() * 1e6).toString(36);
let n = 0;
const fakeAuth: AuthProvisioner = { async provision() { return { owner_user_id: '00000000-0000-4000-8000-' + String(++n).padStart(12, '0') }; }, async rollback() {}, async setStatus() {}, async inviteUser() { throw new Error('not faked'); } };

let base = ''; let app: any; let sign: Awaited<ReturnType<typeof createTestKeys>>['sign']; let imports: ImportService;
const ALL = ['tenant.*', 'academic.*', 'students.*', 'teachers.*', 'guardians.*'];
const raw = (method: string, p: string, token?: string, body?: unknown) =>
  fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
const tok = (id: string, perms = ALL, sub = '00000000-0000-4000-8000-0000000000aa', user_type = 'staff') => sign({ sub, tenant_id: id, user_type: user_type as any, perms } as any);
type C = { id: string; t: string };
const call = (method: string) => async (c: { t: string }, p: string, b?: unknown) => {
  const r = await raw(method, p, c.t, b); const type = r.headers.get('content-type') ?? '';
  return { s: r.status, b: type.includes('json') ? await r.json() : await r.text(), h: r.headers };
};
const post = call('POST'), get = call('GET'), put = call('PUT');
let seq = 0;
async function center(): Promise<C> {
  const r = await (await raw('POST', '/tenants/register', undefined, { tenant_type: 'coaching_center', name: `Import ${sfx} ${++seq}`, business_models: ['multi_branch'], owner: { display_name: 'Owner', phone: '01711' + String(Math.floor(Math.random() * 1e6)).padStart(6, '0'), password: 'Passw0rd!x' } })).json();
  if (!r.tenant) throw new Error('register failed: ' + JSON.stringify(r));
  return { id: r.tenant.id, t: await tok(r.tenant.id) };
}
async function world() {
  const c = await center();
  const cls = (await post(c, '/classes', { name: 'Class 9' })).b;
  const br = (await post(c, '/branches', { name: 'North', code: 'NTH' })).b;
  const sub = (await post(c, '/subjects', { name: 'Maths' })).b; await post(c, '/subjects', { name: 'Physics' });
  const batch = (await post(c, '/batches', { name: 'Batch 1', code: 'B1', class_id: cls.id, capacity: 600, subject_ids: [sub.id] })).b;
  await post(c, `/batches/${batch.id}/status`, { status: 'open' });
  return { c, cls, br, sub, batch };
}
/** Uploads, then waits for the background job to finish. */
async function runImport(c: C, kind: 'students' | 'teachers', content: string, timeout = 60_000) {
  const up = await post(c, `/${kind}/import`, { content, file_name: `${kind}.csv` });
  if (up.s !== 202) return { up, job: null as any };
  const end = Date.now() + timeout;
  for (;;) {
    const j = (await get(c, `/import-jobs/${up.b.id}`)).b;
    if (j.status === 'done' || j.status === 'failed') return { up, job: j };
    if (Date.now() > end) throw new Error('import did not finish: ' + JSON.stringify(j));
    await new Promise((r) => setTimeout(r, 200));
  }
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
  (app as any).useBodyParser('json', { limit: '10mb' });      // what bootstrap does in production
  await app.listen(0);
  imports = app.get(ImportService);
  base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
});
afterAll(async () => { await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`); await app.close(); await pool.end(); });

describe('CSV reading and writing', () => {
  it('reads quotes, commas and line breaks inside cells, CRLF, a BOM and a semicolon file', () => {
    expect(parseCsv('﻿name,note\r\n"Rahim, Uddin","said ""hi""\nthere"\r\n\r\nKarim,\r\n')).toEqual([['name', 'note'], ['Rahim, Uddin', 'said "hi"\nthere'], ['Karim', '']]);
    expect(parseCsv('name;phone\nRina;01712345678')).toEqual([['name', 'phone'], ['Rina', '01712345678']]);
    expect(parseCsv('')).toEqual([]);
  });
  it('writes a BOM, quotes when needed and defuses spreadsheet formulas but keeps phone numbers', () => {
    const out = toCsv(['a', 'b'], [['=1+1', '+8801712345678'], ['x,y', '@cmd']]);
    expect(out.startsWith('﻿')).toBe(true);
    expect(out).toContain("'=1+1,+8801712345678");
    expect(out).toContain('"x,y",\'@cmd');
  });
  it('accepts real dates only, ISO or day-first', () => {
    expect(isoDate('2010-05-01')).toBe('2010-05-01'); expect(isoDate('01/05/2010')).toBe('2010-05-01'); expect(isoDate('31-12-2009')).toBe('2009-12-31');
    expect(isoDate('2010-02-30')).toBeNull(); expect(isoDate('31/02/2010')).toBeNull(); expect(isoDate('yesterday')).toBeNull();
  });
});

describe('student import', () => {
  it('serves a header-only template', async () => {
    const w = await world();
    const r = await get(w.c, '/students/import/template');
    expect(r.s).toBe(200); expect(r.h.get('content-type')).toContain('text/csv'); expect(r.h.get('content-disposition')).toContain('students-import-template.csv');
    expect(parseCsv(r.b)[0]).toEqual(['name', 'phone', 'email', 'gender', 'date_of_birth', 'class', 'branch', 'school_name', 'address', 'guardian_name', 'guardian_phone', 'guardian_relation']);
  });

  it('refuses a bad file before any job starts', async () => {
    const w = await world();
    expect((await post(w.c, '/students/import', { content: '' })).s).toBe(422);
    expect((await post(w.c, '/students/import', { content: '   \n  ' })).s).toBe(422);
    const noName = await post(w.c, '/students/import', { content: 'phone,email\n01712345678,a@b.c' });
    expect(noName.s).toBe(422); expect(noName.b.code).toBe('IMPORT_NO_NAME_COLUMN');
    expect((await post(w.c, '/students/import', { content: 'name,phone' })).s).toBe(422);                 // header only
    const many = await post(w.c, '/students/import', { content: 'name\n' + Array.from({ length: 10_001 }, (_, i) => `S${i}`).join('\n') });
    expect(many.s).toBe(422); expect(many.b.code).toBe('IMPORT_TOO_MANY_ROWS');
    expect((await get(w.c, '/import-jobs')).b.data).toEqual([]);                                          // nothing was queued
  });

  it('imports the good rows, reports each bad row with its line number and keeps going', async () => {
    const w = await world();
    const csv = [
      'Name,Mobile,Gender,DOB,Class,Branch,Guardian Name,Guardian Phone,Relation,Colour',
      'Rahim Uddin,01712345001,male,01/05/2010,Class 9,North,Abul Uddin,01712999001,father,red',   // 2: ok (day-first date, aliases, unknown column)
      'করিম আহমেদ,01712345002,Male,2010-06-15,class 9,nth,,,,',                                       // 3: ok (Bangla, case-insensitive class, branch by code)
      ',01712345003,,,,,,,,',                                                                        // 4: no name
      'Bad Phone,12345,,,,,,,,',                                                                      // 5: bad phone
      'Wrong Class,01712345004,,,Class 99,,,,,',                                                      // 6: unknown class
      'Bad Date,01712345005,,2010-02-30,,,,,,',                                                       // 7: impossible date
      'Bad Gender,01712345006,robot,,,,,,,',                                                          // 8
      'Sibling One,01712345007,female,,Class 9,,Abul Uddin,01712999001,father,',                      // 9: ok — shares the guardian of row 2
      'Rahim Uddin,01712345001,,,,,,,,',                                                              // 10: duplicate of row 2
      'Bad Relation,01712345008,,,,,Someone,01712999002,uncle,',                                      // 11
      '"Quoted, Name",01712345009,,,,,,,,',                                                           // 12: ok (comma inside quotes)
    ].join('\r\n');
    const { up, job } = await runImport(w.c, 'students', csv);
    expect(up.s).toBe(202); expect(up.b.ignored_columns).toEqual(['colour']); expect(up.b.total_rows).toBe(11);
    expect(job).toMatchObject({ status: 'done', total_rows: 11, processed_rows: 11, created_count: 4, error_count: 7 });
    expect(job.errors.map((e: any) => e.row)).toEqual([4, 5, 6, 7, 8, 10, 11]);
    expect(job.errors.find((e: any) => e.row === 6).message).toContain('Class 99');
    expect(job.errors.find((e: any) => e.row === 7).field).toBe('date_of_birth');
    expect(job.errors.find((e: any) => e.row === 10).message).toContain('already exists');

    const list = (await get(w.c, '/students?limit=50')).b.data; expect(list).toHaveLength(4);
    const rahim = (await get(w.c, `/students/${list.find((s: any) => s.name === 'Rahim Uddin').id}`)).b;
    expect(rahim).toMatchObject({ date_of_birth: '2010-05-01', class_name: 'Class 9', phone: '+8801712345001' });
    expect(rahim.guardians[0]).toMatchObject({ name: 'Abul Uddin', relation: 'father' });
    const kari = (await get(w.c, `/students/${list.find((s: any) => s.name === 'করিম আহমেদ').id}`)).b;
    expect(kari.branch_name).toBe('North'); expect(kari.student_code).toMatch(/^STU-\d{4}-\d{4}$/);
    expect((await get(w.c, '/guardians')).b.data.filter((g: any) => g.phone === '+8801712999001')).toHaveLength(1);   // siblings share ONE guardian record
    expect(list.some((s: any) => s.name === 'Quoted, Name')).toBe(true);

    const rep = await get(w.c, `/import-jobs/${job.id}/errors.csv`);
    expect(rep.s).toBe(200);
    const rows = parseCsv(rep.b);
    expect(rows[0].at(-1)).toBe('error'); expect(rows).toHaveLength(8);
    expect(rows[1][0]).toBe('');                                                                          // row 4 as uploaded
    expect(rows[1].at(-1)).toContain('Name is required');
    const audit = await withTenant(pool, w.c.id, (db) => db.query("SELECT action FROM audit_log ORDER BY created_at"));
    expect(audit.rows.map((r) => r.action)).toEqual(expect.arrayContaining(['import.students.started', 'import.students.finished']));
  });

  it('accepts the phone formats people really type', async () => {
    const w = await world();
    const { job } = await runImport(w.c, 'students', ['name,phone', 'Fmt A,01712345010', 'Fmt B,+8801712345011', 'Fmt C,8801712345012', 'Fmt D,017-1234-5013', 'Fmt E,"01712 345014"', 'Fmt F,0171234501'].join('\n'));
    expect(job).toMatchObject({ created_count: 5, error_count: 1 });
    expect(job.errors[0]).toMatchObject({ row: 7, field: 'phone' });
    expect((await get(w.c, '/students?limit=20')).b.data.map((s: any) => s.phone).sort()).toEqual(['+8801712345010', '+8801712345011', '+8801712345012', '+8801712345013', '+8801712345014']);
  });

  it('a file of only bad rows still finishes, with a full report', async () => {
    const w = await world();
    const { job } = await runImport(w.c, 'students', 'name,phone\nX,01712345678\nOk Name,abc');
    expect(job).toMatchObject({ status: 'done', created_count: 0, error_count: 2 });
  });

  it('a stopped worker is replaced: a stale job resumes AFTER the rows already done', async () => {
    const w = await world();
    const content = 'name,phone\n' + Array.from({ length: 6 }, (_, i) => `Resume ${i},0171234600${i}`).join('\n');
    // plant a job that "died" after 3 rows (those 3 exist already)
    for (let i = 0; i < 3; i++) await post(w.c, '/students', { name: `Resume ${i}`, phone: `0171234600${i}` });
    const id = await withTenant(pool, w.c.id, async (db) => (await db.query(
      `INSERT INTO import_jobs(tenant_id,kind,source,total_rows,processed_rows,created_count,status,heartbeat_at) VALUES ($1,'student',$2,6,3,3,'running', now() - interval '5 minutes') RETURNING id`, [w.c.id, content])).rows[0].id);
    expect(await imports.runOnce()).toBeGreaterThanOrEqual(1);
    const j = (await get(w.c, `/import-jobs/${id}`)).b;
    expect(j).toMatchObject({ status: 'done', processed_rows: 6, created_count: 6, error_count: 0 });
    expect((await get(w.c, '/students?limit=50')).b.meta.total).toBe(6);                                   // no duplicates
    // a job whose worker is still alive is left alone
    const live = await withTenant(pool, w.c.id, async (db) => (await db.query(`INSERT INTO import_jobs(tenant_id,kind,source,total_rows,status,heartbeat_at) VALUES ($1,'student','name\nZed',1,'running', now()) RETURNING id`, [w.c.id])).rows[0].id);
    await imports.runOnce();
    expect((await get(w.c, `/import-jobs/${live}`)).b.status).toBe('running');
  });

  it('needs the create permission; jobs are visible only to people who may read that kind, and only inside the center', async () => {
    const w = await world(); const other = await world();
    const reader = { t: await tok(w.c.id, ['students.student.read']) };
    expect((await post(reader, '/students/import', { content: 'name\nA B' })).s).toBe(403);
    expect((await get(reader, '/students/import/template')).s).toBe(403);
    const { up } = await runImport(w.c, 'students', 'name\nAbc Def');
    expect((await get(reader, `/import-jobs/${up.b.id}`)).s).toBe(200);
    expect((await get({ t: await tok(w.c.id, ['teachers.teacher.read']) }, `/import-jobs/${up.b.id}`)).s).toBe(403);
    expect((await get({ t: await tok(w.c.id, ['teachers.teacher.read']) }, '/import-jobs')).b.data).toEqual([]);
    expect((await get(other.c, `/import-jobs/${up.b.id}`)).s).toBe(404);
    expect((await get(other.c, `/import-jobs/${up.b.id}/errors.csv`)).s).toBe(404);
    expect((await get(w.c, '/import-jobs/not-a-uuid')).s).toBe(404);
  });

  it('5 000 rows import in the background and report', async () => {
    const w = await world();
    const rows = Array.from({ length: 5000 }, (_, i) => (i % 500 === 7 ? `,0171${String(i).padStart(7, '0')}` : `Student ${i},0171${String(i).padStart(7, '0')}`));
    const t0 = Date.now();
    const up = await post(w.c, '/students/import', { content: 'name,phone\n' + rows.join('\n') });
    expect(up.s).toBe(202);
    expect(Date.now() - t0).toBeLessThan(3000);                                                           // the upload itself returns at once
    for (;;) {
      const j = (await get(w.c, `/import-jobs/${up.b.id}`)).b;
      if (j.status === 'done') { expect(j).toMatchObject({ processed_rows: 5000, created_count: 4990, error_count: 10 }); break; }
      expect(j.status).not.toBe('failed');
      await new Promise((r) => setTimeout(r, 500));
    }
    console.log(`5000-row import finished in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  }, 240_000);
});

describe('teacher import', () => {
  it('creates teachers with subjects and branches by name, and explains the bad rows', async () => {
    const w = await world();
    const csv = [
      'name,phone,gender,qualification,employment_type,joining_date,subjects,branches',
      'Ms Sultana,01811000001,female,MSc Maths,part_time,2020-01-15,Maths;Physics,North',
      'Sir Karim,01811000002,,,,,Chemistry,',                       // unknown subject
      'Sir Jamal,01811000003,,,fulltime,,,',                        // bad employment type
      'Madam Rina,01811000004,,,,03/02/2021,Maths|Physics,',
    ].join('\n');
    const { job } = await runImport(w.c, 'teachers', csv);
    expect(job).toMatchObject({ status: 'done', created_count: 2, error_count: 2 });
    expect(job.errors.map((e: any) => [e.row, e.field])).toEqual([[3, 'subjects'], [4, 'employment_type']]);
    const list = (await get(w.c, '/teachers')).b.data;
    expect(list.map((t: any) => t.teacher_code).sort()).toEqual(['TCH-001', 'TCH-002']);
    const sultana = (await get(w.c, `/teachers/${list.find((t: any) => t.name === 'Ms Sultana').id}`)).b;
    expect(sultana).toMatchObject({ employment_type: 'part_time', joining_date: '2020-01-15', qualification: 'MSc Maths' });
    expect(sultana.subjects.map((s: any) => s.name)).toEqual(['Maths', 'Physics']); expect(sultana.branches.map((b: any) => b.name)).toEqual(['North']);
    expect((await post({ t: await tok(w.c.id, ['students.*']) }, '/teachers/import', { content: 'name\nAa Bb' })).s).toBe(403);
  });
});

describe('bulk actions', () => {
  it('changes the status of many students, reporting each one on its own', async () => {
    const w = await world(); const other = await world();
    const ids: string[] = [];
    for (const nm of ['Bulk A', 'Bulk B', 'Bulk C']) ids.push((await post(w.c, '/students', { name: nm })).b.id);
    const foreign = (await post(other.c, '/students', { name: 'Not Yours' })).b.id;
    const e = (await post(w.c, '/enrollments', { student_id: ids[0], batch_id: w.batch.id })).b;     // a pending request that must be cancelled
    const r = await post(w.c, '/students/bulk', { ids: [...ids, foreign, '00000000-0000-4000-8000-00000000dead'], action: 'status', status: 'inactive' });
    expect(r.s).toBe(200);
    expect(r.b).toMatchObject({ ok_count: 3, error_count: 2 });
    expect(r.b.results.filter((x: any) => !x.ok).map((x: any) => x.code)).toEqual(['NOT_FOUND', 'NOT_FOUND']);
    expect((await get(w.c, `/students/${ids[1]}`)).b.status).toBe('inactive');
    expect((await get(other.c, `/students/${foreign}`)).b.status).toBe('active');                    // the other center's student was not touched
    expect((await get(w.c, `/enrollments/${e.id}`)).b.status).toBe('cancelled');
  });

  it('requests seats for many students; full batch and duplicates fail only their own line', async () => {
    const w = await world();
    const small = (await post(w.c, '/batches', { name: 'Tiny', code: 'TINY', class_id: w.cls.id, capacity: 1, subject_ids: [w.sub.id] })).b;
    await post(w.c, `/batches/${small.id}/status`, { status: 'open' });
    const ids: string[] = [];
    for (const nm of ['Seat A', 'Seat B']) ids.push((await post(w.c, '/students', { name: nm })).b.id);
    const first = await post(w.c, '/students/bulk', { ids, action: 'enroll', batch_id: small.id });
    expect(first.b).toMatchObject({ ok_count: 2 });                                                  // requests do not take seats yet
    const again = await post(w.c, '/students/bulk', { ids, action: 'enroll', batch_id: small.id });
    expect(again.b).toMatchObject({ ok_count: 0, error_count: 2 });
    expect(again.b.results.every((x: any) => x.code === 'ENROLLMENT_EXISTS')).toBe(true);
    const list = (await get(w.c, `/enrollments?batch_id=${small.id}`)).b.data; expect(list).toHaveLength(2); expect(list.every((x: any) => x.status === 'requested')).toBe(true);
    for (const x of list.slice(0, 1)) await post(w.c, `/enrollments/${x.id}/approve`, {});
    const third = (await post(w.c, '/students', { name: 'Seat C' })).b.id;
    expect((await post(w.c, '/students/bulk', { ids: [third], action: 'enroll', batch_id: small.id })).b.results[0].code).toBe('BATCH_FULL');
  });

  it('validates the request and checks the permission that matches the action', async () => {
    const w = await world();
    const id = (await post(w.c, '/students', { name: 'Perm Test' })).b.id;
    expect((await post(w.c, '/students/bulk', { ids: [], action: 'status', status: 'active' })).s).toBe(400);
    expect((await post(w.c, '/students/bulk', { ids: ['x'], action: 'status', status: 'active' })).s).toBe(400);
    expect((await post(w.c, '/students/bulk', { ids: [id], action: 'status' })).s).toBe(422);
    expect((await post(w.c, '/students/bulk', { ids: [id], action: 'enroll' })).s).toBe(422);
    expect((await post(w.c, '/students/bulk', { ids: Array.from({ length: 501 }, () => id), action: 'status', status: 'active' })).s).toBe(400);
    const reader = { t: await tok(w.c.id, ['students.student.read']) };
    expect((await post(reader, '/students/bulk', { ids: [id], action: 'status', status: 'inactive' })).s).toBe(403);
    const editor = { t: await tok(w.c.id, ['students.student.update']) };
    expect((await post(editor, '/students/bulk', { ids: [id], action: 'enroll', batch_id: w.batch.id })).s).toBe(403);
    expect((await post(editor, '/students/bulk', { ids: [id], action: 'status', status: 'inactive' })).s).toBe(200);
  });

  it('a branch-limited editor can only change students of their own branch', async () => {
    const w = await world();
    const north = (await post(w.c, '/students', { name: 'In North', branch_id: w.br.id })).b.id;
    const nowhere = (await post(w.c, '/students', { name: 'No Branch' })).b.id;
    const clerk = { t: await sign({ sub: '00000000-0000-4000-8000-0000000000bb', tenant_id: w.c.id, user_type: 'staff', perms: ['students.student.update'], branch_ids: [w.br.id] } as any) };
    const r = await post(clerk, '/students/bulk', { ids: [north, nowhere], action: 'status', status: 'suspended' });
    expect(r.b).toMatchObject({ ok_count: 1, error_count: 1 });
    expect((await get(w.c, `/students/${nowhere}`)).b.status).toBe('active');
  });

  it('writes an audit line for each bulk change', async () => {
    const w = await world();
    const id = (await post(w.c, '/students', { name: 'Audited' })).b.id;
    await post(w.c, '/students/bulk', { ids: [id], action: 'status', status: 'alumni' });
    const a = (await withTenant(pool, w.c.id, (db) => db.query("SELECT actor_id, detail FROM audit_log WHERE action='students.bulk.status'"))).rows;
    expect(a).toHaveLength(1); expect(a[0].detail).toMatchObject({ requested: 1, ok: 1, failed: 0, status: 'alumni' });
    expect(a[0].actor_id).toBe('00000000-0000-4000-8000-0000000000aa');
  });
});

describe('export', () => {
  it('exports students as CSV with the same filters, guardian and batches, formula-safe, and audits it', async () => {
    const w = await world();
    const a = (await post(w.c, '/students', { name: '=cmd|calc', phone: '01712340001', class_id: w.cls.id, guardian: { name: 'Abul', phone: '01712990001', relation: 'father' } })).b;
    await post(w.c, '/students', { name: 'Other Kid', phone: '01712340002' });
    const e = (await post(w.c, '/enrollments', { student_id: a.id, batch_id: w.batch.id })).b; await post(w.c, `/enrollments/${e.id}/approve`, {});
    const all = await get(w.c, '/students/export');
    expect(all.s).toBe(200); expect(all.h.get('content-type')).toContain('text/csv'); expect(all.h.get('content-disposition')).toContain('students.csv');
    expect(new Uint8Array(await (await raw('GET', '/students/export', w.c.t)).arrayBuffer()).slice(0, 3)).toEqual(new Uint8Array([0xef, 0xbb, 0xbf]));   // fetch's text() hides the BOM, so check the bytes
    const rows = parseCsv(all.b); expect(rows).toHaveLength(3);
    const mine = rows.find((r) => r[1].includes('cmd'))!;
    expect(mine[1]).toBe("'=cmd|calc");                                                                  // defused
    expect(mine[2]).toBe('+8801712340001'); expect(mine[6]).toBe('Class 9'); expect(mine.slice(11, 15)).toEqual(['Abul', '+8801712990001', 'father', 'B1']);
    expect(parseCsv((await get(w.c, `/students/export?batch_id=${w.batch.id}`)).b)).toHaveLength(2);
    expect(parseCsv((await get(w.c, '/students/export?q=other')).b)).toHaveLength(2);
    expect(parseCsv((await get(w.c, '/students/export?status=alumni')).b)).toHaveLength(1);              // header only
    const log = (await withTenant(pool, w.c.id, (db) => db.query("SELECT detail FROM audit_log WHERE action='students.export' ORDER BY created_at"))).rows;
    expect(log.map((r) => r.detail.rows)).toEqual([2, 2, 1, 1, 0]);
  });

  it('needs the export permission, and a teacher exports only their own students', async () => {
    const w = await world();
    const tUser = '00000000-0000-4000-8000-0000000000b1';
    const t = (await post(w.c, '/teachers', { name: 'Mr Teacher' })).b;
    await withTenant(pool, w.c.id, (db) => db.query('UPDATE teachers SET user_id=$2 WHERE id=$1', [t.id, tUser]));
    const mine = (await post(w.c, '/students', { name: 'My Pupil' })).b; await post(w.c, '/students', { name: 'Not Mine' });
    const e = (await post(w.c, '/enrollments', { student_id: mine.id, batch_id: w.batch.id })).b; await post(w.c, `/enrollments/${e.id}/approve`, {});
    await put(w.c, `/batches/${w.batch.id}/teachers`, { teachers: [{ teacher_id: t.id }] });
    expect((await get({ t: await tok(w.c.id, ['students.student.read']) }, '/students/export')).s).toBe(403);
    const tc = { t: await tok(w.c.id, ['students.student.read', 'students.student.export'], tUser, 'teacher') };
    const rows = parseCsv((await get(tc, '/students/export')).b);
    expect(rows.map((r) => r[1])).toEqual(['name', 'My Pupil']);
  });

  it('exports teachers with subjects and branches (read permission, audited)', async () => {
    const w = await world();
    await post(w.c, '/teachers', { name: 'Ms Export', phone: '01811000009', subject_ids: [w.sub.id], branch_ids: [w.br.id], employment_type: 'visiting' });
    const r = await get(w.c, '/teachers/export');
    const rows = parseCsv(r.b);
    expect(rows[0][0]).toBe('teacher_id'); expect(rows[1].slice(1)).toEqual(['Ms Export', '+8801811000009', '', '', '', 'visiting', '', 'active', 'Maths', 'North']);
    expect((await get({ t: await tok(w.c.id, ['students.*']) }, '/teachers/export')).s).toBe(403);
    expect((await withTenant(pool, w.c.id, (db) => db.query("SELECT 1 FROM audit_log WHERE action='teachers.export'"))).rowCount).toBe(1);
  });
});
