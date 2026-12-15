import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import 'reflect-metadata';
import * as path from 'node:path';
import { Module, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { loadEnv, runMigrations, AuthModule, JwtVerifier, ProblemFilter, createTestKeys, withTenant } from '../src/lib';
import { TenantModule } from '../src/tenant/tenant.module';
import { AuthProvisioner } from '../src/tenant/auth-provisioner';
import { DB, withPlatform } from '../src/db-schema';
import { FakeStorage } from './fake-storage';
import { TEMPLATES } from '../src/academic/templates';

loadEnv();
const SCHEMA = 'coretest_academic';
DB.schema = SCHEMA;
process.env.TENANT_AUTO_APPROVE = 'true';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${SCHEMA}` });
const sfx = Math.floor(Math.random() * 1e6).toString(36);
let n = 0;
const fakeAuth: AuthProvisioner = { async provision() { return { owner_user_id: '00000000-0000-4000-8000-' + String(++n).padStart(12, '0') }; }, async rollback() {}, async setStatus() {}, async inviteUser() { throw new Error('inviteUser not faked'); } };

let base = ''; let app: any; let sign: Awaited<ReturnType<typeof createTestKeys>>['sign'];
const call = (method: string, p: string, token?: string, body?: unknown) =>
  fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (r: Response) => (r.status === 204 ? null : r.json()) as Promise<any>;
const tok = (id: string, perms = ['tenant.*', 'academic.*', 'teachers.*']) => sign({ sub: '00000000-0000-4000-8000-0000000000aa', tenant_id: id, user_type: 'staff', perms });
let seq = 0;
async function center(extra: object = {}) {
  const r = await json(await call('POST', '/tenants/register', undefined, { tenant_type: 'coaching_center', name: `Acad ${sfx} ${++seq}`, business_models: ['multi_branch'], owner: { display_name: 'Owner', phone: '01711' + String(Math.floor(Math.random() * 1e6)).padStart(6, '0'), password: 'Passw0rd!x' }, ...extra }));
  if (!r.tenant) throw new Error("register failed: " + JSON.stringify(r));
  return { id: r.tenant.id as string, t: await tok(r.tenant.id) };
}
const post = async (c: { t: string }, p: string, b: unknown = {}) => { const r = await call('POST', p, c.t, b); return { s: r.status, b: await json(r) }; };
const put = async (c: { t: string }, p: string, b: unknown) => { const r = await call('PUT', p, c.t, b); return { s: r.status, b: await json(r) }; };
const get = async (c: { t: string }, p: string) => { const r = await call('GET', p, c.t); return { s: r.status, b: await json(r) }; };
const del = async (c: { t: string }, p: string) => { const r = await call('DELETE', p, c.t); return { s: r.status, b: await json(r) }; };
const patch = async (c: { t: string }, p: string, b: unknown) => { const r = await call('PATCH', p, c.t, b); return { s: r.status, b: await json(r) }; };
const setPlan = (id: string, code: string) => withPlatform(pool, (db) => db.query('UPDATE tenants SET plan_code=$2 WHERE id=$1', [id, code]));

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

describe('levels, groups, subjects, courses (CRUD + rules)', () => {
  it('creates, lists, renames and soft-deletes; names are unique per center and case-insensitive', async () => {
    const c = await center();
    const lv = await post(c, '/education-levels', { name: 'Primary', sort_order: 1 });
    expect(lv.s).toBe(201); expect(lv.b.name).toBe('Primary');
    expect((await post(c, '/education-levels', { name: ' primary ' })).b.code).toBe('LEVEL_EXISTS');
    expect((await patch(c, `/education-levels/${lv.b.id}`, { name: 'Pre-school' })).b.name).toBe('Pre-school');
    expect((await get(c, '/education-levels')).b.data.map((x: any) => x.name)).toEqual(['Pre-school']);
    expect((await del(c, `/education-levels/${lv.b.id}`)).s).toBe(204);
    expect((await get(c, `/education-levels`)).b.data).toEqual([]);
    expect((await get(c, `/education-levels`)).b.meta.total).toBe(0);
    expect((await post(c, '/education-levels', { name: 'Primary' })).s).toBe(201);   // the freed name can be used again
    // the same name in ANOTHER center is fine
    const d = await center(); expect((await post(d, '/education-levels', { name: 'Primary' })).s).toBe(201);
  });
  it('validates input', async () => {
    const c = await center();
    expect((await post(c, '/subjects', { name: '' })).s).toBe(400);
    expect((await post(c, '/subjects', {})).s).toBe(400);
    expect((await post(c, '/education-levels', { name: 'X', sort_order: -1 })).s).toBe(400);
    expect((await patch(c, '/subjects/not-a-uuid', { name: 'x' })).s).toBe(404);
  });
  it('subjects: search, in-use protection, active flag', async () => {
    const c = await center();
    const bn = (await post(c, '/subjects', { name: 'Bangla', code: 'BAN' })).b; await post(c, '/subjects', { name: 'Physics' });
    expect((await get(c, '/subjects?q=phy')).b.data.map((x: any) => x.name)).toEqual(['Physics']);
    expect((await get(c, '/subjects?q=ban')).b.meta.total).toBe(1);
    const cl = (await post(c, '/classes', { name: 'Class 6' })).b;
    await put(c, `/classes/${cl.id}/subjects`, { subjects: [{ subject_id: bn.id }] });
    const r = await del(c, `/subjects/${bn.id}`);
    expect(r.s).toBe(409); expect(r.b.code).toBe('SUBJECT_IN_USE');
    await put(c, `/classes/${cl.id}/subjects`, { subjects: [] });
    expect((await del(c, `/subjects/${bn.id}`)).s).toBe(204);
  });
  it('courses must point at this center\'s class and subject', async () => {
    const c = await center(); const o = await center();
    const sub = (await post(c, '/subjects', { name: 'Math' })).b; const cl = (await post(c, '/classes', { name: 'Class 9' })).b;
    const ok = await post(c, '/courses', { name: 'Math 9', subject_id: sub.id, class_id: cl.id });
    expect(ok.s).toBe(201);
    const foreign = (await post(o, '/subjects', { name: 'Foreign' })).b;
    const bad = await post(c, '/courses', { name: 'x', subject_id: foreign.id });
    expect(bad.s).toBe(422); expect(bad.b.errors[0].field).toBe('subject_id');
    expect((await get(c, `/courses?class_id=${cl.id}`)).b.data.length).toBe(1);
  });
});

describe('classes', () => {
  it('CRUD with level, subject assignment per group, and protection when batches exist', async () => {
    const c = await center();
    const lv = (await post(c, '/education-levels', { name: 'HSC' })).b;
    const sci = (await post(c, '/groups', { name: 'Science' })).b;
    const phy = (await post(c, '/subjects', { name: 'Physics' })).b; const eng = (await post(c, '/subjects', { name: 'English' })).b;
    const cl = await post(c, '/classes', { name: 'Class 11', level_id: lv.id, code: 'C11', sort_order: 11, medium: 'bangla', curriculum: 'nctb' });
    expect(cl.s).toBe(201); expect(cl.b.level_name).toBe('HSC'); expect(cl.b.subjects).toEqual([]);
    expect((await post(c, '/classes', { name: 'class 11', medium: 'bangla' })).b.code).toBe('CLASS_EXISTS');
    expect((await post(c, '/classes', { name: 'Class 11', medium: 'english' })).s).toBe(201);   // same class, other medium
    const withSubs = await put(c, `/classes/${cl.b.id}/subjects`, { subjects: [{ subject_id: phy.id, group_id: sci.id }, { subject_id: eng.id }] });
    expect(withSubs.b.subjects.map((s: any) => [s.subject_name, s.group_name])).toEqual([['English', null], ['Physics', 'Science']]);
    expect((await put(c, `/classes/${cl.b.id}/subjects`, { subjects: [{ subject_id: eng.id }, { subject_id: eng.id }] })).s).toBe(422);
    const list = await get(c, `/classes?level_id=${lv.id}`);
    expect(list.b.data[0]).toMatchObject({ name: 'Class 11', subject_count: 2, level_name: 'HSC' });
    expect((await del(c, `/education-levels/${lv.id}`)).b.code).toBe('LEVEL_IN_USE');
    await post(c, '/batches', { name: 'B', code: 'B1', class_id: cl.b.id });
    expect((await del(c, `/classes/${cl.b.id}`)).b.code).toBe('CLASS_IN_USE');
  });
  it('a level of another center is refused', async () => {
    const c = await center(); const o = await center();
    const lv = (await post(o, '/education-levels', { name: 'Theirs' })).b;
    const r = await post(c, '/classes', { name: 'Mine', level_id: lv.id });
    expect(r.s).toBe(422); expect(r.b.errors[0].field).toBe('level_id');
  });
});

describe('classrooms', () => {
  it('belong to a branch of this center, unique name per branch', async () => {
    const c = await center(); const o = await center();
    const main = (await get(c, '/branches')).b.data[0];
    const room = await post(c, `/branches/${main.id}/classrooms`, { name: 'Room 1', capacity: 30 });
    expect(room.s).toBe(201);
    expect((await post(c, `/branches/${main.id}/classrooms`, { name: 'room 1' })).b.code).toBe('CLASSROOM_EXISTS');
    expect((await patch(c, `/classrooms/${room.b.id}`, { capacity: 40, is_online: false })).b.capacity).toBe(40);
    expect((await post(c, `/branches/${main.id}/classrooms`, { name: 'Zero', capacity: 0 })).s).toBe(400);
    const theirs = (await get(o, '/branches')).b.data[0];
    expect((await post(c, `/branches/${theirs.id}/classrooms`, { name: 'Sneaky' })).s).toBe(404);
    expect((await get(c, `/branches/${main.id}/classrooms`)).b.data.length).toBe(1);
    expect((await del(c, `/classrooms/${room.b.id}`)).s).toBe(204);
    expect((await get(c, `/branches/${main.id}/classrooms`)).b.data).toEqual([]);
  });
});

describe('batches', () => {
  it('create with class/subjects/session, filters, one-to-one and hybrid rules', async () => {
    const c = await center();
    const cl = (await post(c, '/classes', { name: 'Class 8' })).b; const sub = (await post(c, '/subjects', { name: 'Math' })).b;
    const session = (await get(c, '/academic-sessions')).b.data[0];
    const b = await post(c, '/batches', { name: 'Morning', code: 'm-8', class_id: cl.id, session_id: session.id, capacity: 25, subject_ids: [sub.id], start_date: '2027-01-05', end_date: '2027-06-30' });
    expect(b.s).toBe(201);
    expect(b.b).toMatchObject({ code: 'M-8', status: 'draft', mode: 'offline', class_format: 'group', capacity: 25, class_name: 'Class 8', enrolled: 0, available: 25 });
    expect(b.b.subjects.map((s: any) => s.subject_name)).toEqual(['Math']);
    expect((await post(c, '/batches', { name: 'Dup', code: 'M-8' })).b.code).toBe('BATCH_CODE_EXISTS');

    const one = await post(c, '/batches', { name: 'Private', code: 'P1', class_format: 'one_to_one' });
    expect(one.b.capacity).toBe(1);
    expect((await post(c, '/batches', { name: 'Private', code: 'P2', class_format: 'one_to_one', capacity: 5 })).s).toBe(422);
    const hy = await post(c, '/batches', { name: 'Hybrid', code: 'H1', mode: 'hybrid', online_link: 'https://meet.example/abc' });
    expect(hy.b.mode).toBe('hybrid');
    expect((await post(c, '/batches', { name: 'Off', code: 'O1', mode: 'offline', online_link: 'https://x.y' })).s).toBe(422);
    expect((await post(c, '/batches', { name: 'Dates', code: 'D1', start_date: '2027-03-01', end_date: '2027-02-01' })).b.errors[0].field).toBe('end_date');

    expect((await get(c, '/batches')).b.meta.total).toBe(3);   // the two refused creates left nothing behind
    expect((await get(c, `/batches?class_id=${cl.id}`)).b.data.map((x: any) => x.code)).toEqual(['M-8']);
    expect((await get(c, `/batches?subject_id=${sub.id}`)).b.meta.total).toBe(1);
    expect((await get(c, '/batches?mode=hybrid')).b.data[0].code).toBe('H1');
    expect((await get(c, '/batches?q=priv')).b.data[0].code).toBe('P1');
    expect((await get(c, '/batches?status=open,running')).b.meta.total).toBe(0);
    expect((await get(c, '/batches?class_id=junk')).b.data).toEqual([]);
    expect((await get(c, `/batches/${b.b.id}/capacity`)).b).toMatchObject({ capacity: 25, enrolled: 0, available: 25, is_full: false });
  });

  it('edit: partial update, code stays unique, mode offline clears the link, switching to one-to-one forces one seat', async () => {
    const c = await center();
    const a = (await post(c, '/batches', { name: 'A', code: 'A1', mode: 'online', online_link: 'https://x.y', capacity: 10 })).b;
    await post(c, '/batches', { name: 'B', code: 'B1' });
    expect((await patch(c, `/batches/${a.id}`, { code: 'B1' })).b.code).toBe('BATCH_CODE_EXISTS');
    const e = await patch(c, `/batches/${a.id}`, { mode: 'offline' });
    expect(e.b).toMatchObject({ mode: 'offline', online_link: null, name: 'A' });
    expect((await patch(c, `/batches/${a.id}`, { class_format: 'one_to_one' })).b.capacity).toBe(1);
    expect((await patch(c, `/batches/${a.id}`, { start_date: '2027-05-01', end_date: '2027-04-01' })).s).toBe(422);
    expect((await patch(c, `/batches/${a.id}`, { class_id: '00000000-0000-4000-8000-000000000001' })).s).toBe(422);
  });

  it('status flow: needs a subject, only legal moves, closed batches are locked, delete rules', async () => {
    const c = await center();
    const sub = (await post(c, '/subjects', { name: 'S' })).b;
    const b = (await post(c, '/batches', { name: 'Flow', code: 'F1' })).b;
    expect((await post(c, `/batches/${b.id}/status`, { status: 'open' })).b.code).toBe('BATCH_NEEDS_SUBJECT');
    expect((await put(c, `/batches/${b.id}/subjects`, { subject_ids: [sub.id, sub.id] })).b.subjects.length).toBe(1);
    expect((await post(c, `/batches/${b.id}/status`, { status: 'completed' })).b.code).toBe('INVALID_TRANSITION');
    expect((await post(c, `/batches/${b.id}/status`, { status: 'open' })).b.status).toBe('open');
    expect((await put(c, `/batches/${b.id}/subjects`, { subject_ids: [] })).b.code).toBe('BATCH_NEEDS_SUBJECT');
    expect((await get(c, `/batches/${b.id}`)).b.subjects.length).toBe(1);      // refused change was rolled back
    expect((await del(c, `/batches/${b.id}`)).b.code).toBe('BATCH_ACTIVE');
    expect((await post(c, `/batches/${b.id}/status`, { status: 'running' })).b.status).toBe('running');
    expect((await post(c, `/batches/${b.id}/status`, { status: 'completed' })).b.status).toBe('completed');
    expect((await patch(c, `/batches/${b.id}`, { name: 'No' })).b.code).toBe('BATCH_CLOSED');
    expect((await post(c, `/batches/${b.id}/status`, { status: 'draft' })).b.code).toBe('INVALID_TRANSITION');
    expect((await post(c, `/batches/${b.id}/status`, { status: 'bogus' })).s).toBe(400);
    expect((await del(c, `/batches/${b.id}`)).s).toBe(204);
    expect((await get(c, `/batches/${b.id}`)).s).toBe(404);
    // a cancelled batch can go back to draft; the code of a deleted batch is free again
    const x = (await post(c, '/batches', { name: 'F', code: 'F1' })).b;
    expect((await post(c, `/batches/${x.id}/status`, { status: 'cancelled' })).b.status).toBe('cancelled');
    expect((await post(c, `/batches/${x.id}/status`, { status: 'draft' })).b.status).toBe('draft');
  });

  it('duplicate copies the setup, subjects and teachers into a new draft with a new code; overrides win', async () => {
    const c = await center();
    const cl = (await post(c, '/classes', { name: 'C10' })).b; const s1 = (await post(c, '/subjects', { name: 'S1' })).b; const s2 = (await post(c, '/subjects', { name: 'S2' })).b;
    const src = (await post(c, '/batches', { name: 'Evening', code: 'EV-1', class_id: cl.id, mode: 'hybrid', online_link: 'https://m.e/x', capacity: 30, start_date: '2027-01-01', end_date: '2027-06-30', subject_ids: [s1.id, s2.id] })).b;
    const teacher = await post(c, '/teachers', { name: 'Dup Teacher' });
    await withTenant(pool, c.id, (db) => db.query(`INSERT INTO batch_teachers(tenant_id,batch_id,teacher_id,role) VALUES ($1,$2,$3,'primary')`, [c.id, src.id, teacher.b.id]));
    await post(c, `/batches/${src.id}/status`, { status: 'open' });
    const d1 = await post(c, `/batches/${src.id}/duplicate`, {});
    expect(d1.s).toBe(201);
    expect(d1.b).toMatchObject({ name: 'Evening (copy)', code: 'EV-2', status: 'draft', class_id: cl.id, mode: 'hybrid', capacity: 30, online_link: 'https://m.e/x', cloned_from_id: src.id });
    expect(d1.b.subjects.length).toBe(2); expect(String(d1.b.start_date)).toContain('2027-01-01');
    const copiedTeachers = await withTenant(pool, c.id, (db) => db.query('SELECT 1 FROM batch_teachers WHERE batch_id=$1', [d1.b.id]));
    expect(copiedTeachers.rowCount).toBe(1);
    expect((await post(c, `/batches/${src.id}/duplicate`, {})).b.code).toBe('EV-3');
    const d3 = await post(c, `/batches/${src.id}/duplicate`, { name: 'Next year', code: 'ny-1', start_date: '2028-01-01', end_date: '2028-06-30' });
    expect(d3.b).toMatchObject({ name: 'Next year', code: 'NY-1' }); expect(String(d3.b.start_date)).toContain('2028-01-01');
    expect((await post(c, `/batches/${src.id}/duplicate`, { code: 'NY-1' })).b.code).toBe('BATCH_CODE_EXISTS');
    expect((await get(c, `/batches/${src.id}`)).b.status).toBe('open');   // original untouched
  });

  it('plan limit: opening more batches than the plan allows is refused until one is closed or the plan changes', async () => {
    const c = await center();   // trial: 3 open batches
    const sub = (await post(c, '/subjects', { name: 'S' })).b; const ids: string[] = [];
    for (let i = 1; i <= 4; i++) { const b = (await post(c, '/batches', { name: `B${i}`, code: `L${i}`, subject_ids: [sub.id] })).b; ids.push(b.id); }
    for (const id of ids.slice(0, 3)) expect((await post(c, `/batches/${id}/status`, { status: 'open' })).s).toBe(200);
    const blocked = await post(c, `/batches/${ids[3]}/status`, { status: 'open' });
    expect(blocked.s).toBe(403); expect(blocked.b.code).toBe('PLAN_LIMIT_REACHED');
    expect((await post(c, `/batches/${ids[0]}/status`, { status: 'running' })).s).toBe(200);   // already active → moving on is not a new seat
    await post(c, `/batches/${ids[1]}/status`, { status: 'cancelled' });
    expect((await post(c, `/batches/${ids[3]}/status`, { status: 'open' })).s).toBe(200);
    expect((await post(c, `/batches/${ids[1]}/status`, { status: 'draft' })).s).toBe(200);
    expect((await post(c, `/batches/${ids[1]}/status`, { status: 'open' })).b.code).toBe('PLAN_LIMIT_REACHED');
    await setPlan(c.id, 'premium');
    expect((await post(c, `/batches/${ids[1]}/status`, { status: 'open' })).s).toBe(200);
  });
});

describe('references to another center\'s data are refused, one field at a time', () => {
  it('batch fields: class, group, branch, session, subjects', async () => {
    const c = await center(); const o = await center();
    const theirs = {
      class_id: (await post(o, '/classes', { name: 'T class' })).b.id, group_id: (await post(o, '/groups', { name: 'T group' })).b.id,
      branch_id: (await get(o, '/branches')).b.data[0].id, session_id: (await get(o, '/academic-sessions')).b.data[0].id,
    };
    const subj = (await post(o, '/subjects', { name: 'T subject' })).b.id;
    for (const [field, id] of Object.entries(theirs)) {
      const r = await post(c, '/batches', { name: 'X', code: 'X-' + field.slice(0, 3), [field]: id });
      expect(r.s, field).toBe(422); expect(r.b.errors[0].field, field).toBe(field);
    }
    expect((await post(c, '/batches', { name: 'X', code: 'X-SUB', subject_ids: [subj] })).s).toBe(422);
    const mine = (await post(c, '/batches', { name: 'Mine', code: 'MINE' })).b;
    for (const [field, id] of Object.entries(theirs)) expect((await patch(c, `/batches/${mine.id}`, { [field]: id })).s, 'patch ' + field).toBe(422);
    expect((await put(c, `/batches/${mine.id}/subjects`, { subject_ids: [subj] })).s).toBe(422);
    expect((await post(c, `/batches/${mine.id}/duplicate`, { session_id: theirs.session_id })).s).toBe(422);
    expect((await put(c, `/classes/${(await post(c, '/classes', { name: 'M' })).b.id}/subjects`, { subjects: [{ subject_id: subj }] })).s).toBe(422);
    expect((await get(c, '/batches')).b.meta.total).toBe(1);
  });
});

describe('starter template', () => {
  it('lists templates and imports Class 1–12 with groups and subjects; running it twice changes nothing', async () => {
    const c = await center();
    const list = (await get(c, '/academic/templates')).b.data;
    expect(list[0]).toMatchObject({ code: 'nctb', classes: 12, groups: 3 });
    const first = await post(c, '/academic/templates/apply', { template: 'nctb' });
    expect(first.s).toBe(200);
    expect(first.b.classes).toEqual({ created: 12, skipped: 0 }); expect(first.b.levels.created).toBe(4); expect(first.b.groups.created).toBe(3);
    const classes = (await get(c, '/classes?limit=50')).b.data;
    expect(classes.map((x: any) => x.name)).toEqual(Array.from({ length: 12 }, (_, i) => `Class ${i + 1}`));
    const c9 = (await get(c, `/classes/${classes[8].id}`)).b;
    expect(c9.level_name).toBe('Secondary (SSC)');
    expect(c9.subjects.some((s: any) => s.subject_name === 'Physics' && s.group_name === 'Science')).toBe(true);
    expect(c9.subjects.some((s: any) => s.subject_name === 'Bangla' && s.group_name === null)).toBe(true);
    const expectedSubjects = TEMPLATES[0].subjects.length;
    expect((await get(c, '/subjects?limit=200')).b.meta.total).toBe(expectedSubjects);
    const again = await post(c, '/academic/templates/apply', { template: 'nctb' });
    expect(again.b.classes).toEqual({ created: 0, skipped: 12 }); expect(again.b.class_subjects.created).toBe(0); expect(again.b.subjects.created).toBe(0);
    expect((await get(c, '/classes?limit=50')).b.meta.total).toBe(12);
  });
  it('keeps what the center already has, and does not touch other centers', async () => {
    const c = await center(); const o = await center();
    await post(c, '/subjects', { name: 'bangla' }); await post(c, '/classes', { name: 'Class 5' });
    const r = await post(c, '/academic/templates/apply', { template: 'nctb' });
    expect(r.b.subjects.skipped).toBe(1); expect(r.b.classes.skipped).toBe(1); expect(r.b.classes.created).toBe(11);
    expect((await get(o, '/classes')).b.meta.total).toBe(0);
    expect((await post(c, '/academic/templates/apply', { template: 'nope' })).s).toBe(404);
  });
  it('can be chosen at registration: the new center starts with the structure', async () => {
    const c = await center({ starter_template: 'nctb' });
    expect((await get(c, '/classes?limit=50')).b.meta.total).toBe(12);
    expect((await get(c, '/groups')).b.meta.total).toBe(3);
    expect((await get(c, '/groups?q=sci')).b.data.map((g: any) => g.name)).toEqual(['Science']);          // the pickers search groups and levels by name
    expect((await get(c, '/groups?q=zzzz')).b.data).toHaveLength(0);
    expect((await get(c, '/education-levels?q=zzzz')).b.data).toHaveLength(0);
    const bad = await call('POST', '/tenants/register', undefined, { tenant_type: 'coaching_center', name: `Bad ${sfx}`, starter_template: 'zzz', owner: { display_name: 'Owner', phone: '01711234567', password: 'Passw0rd!x' } });
    expect(bad.status).toBe(400);
  });
});

describe('permissions', () => {
  it('each action needs its own permission', async () => {
    const c = await center();
    const reader = { t: await tok(c.id, ['academic.batch.read', 'academic.class.read']) };
    expect((await get(reader, '/batches')).s).toBe(200);
    expect((await post(reader, '/batches', { name: 'X', code: 'XX' })).s).toBe(403);
    expect((await post(reader, '/classes', { name: 'X' })).s).toBe(403);
    expect((await get(reader, '/subjects')).s).toBe(403);
    expect((await post(reader, '/academic/templates/apply', { template: 'nctb' })).s).toBe(403);
    const teacher = { t: await tok(c.id, ['academic.batch.read']) };
    expect((await post(teacher, '/batches/00000000-0000-4000-8000-000000000001/status', { status: 'open' })).s).toBe(403);
  });
});
