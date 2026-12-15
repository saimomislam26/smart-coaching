/**
 * Tenant-isolation suite v1 (task 1.14).
 * AUTO-DISCOVERS every route of the service and attacks it as a different center. A new endpoint therefore
 * fails this suite until it is classified (public / platform / tenant) and — if it writes — given a fixture below.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import 'reflect-metadata';
import * as path from 'node:path';
import { Module, RequestMethod, ValidationPipe } from '@nestjs/common';
import { ModulesContainer, NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { loadEnv, runMigrations, AuthModule, JwtVerifier, ProblemFilter, createTestKeys, withTenant, IS_PUBLIC } from '../src/lib';
import { TenantModule } from '../src/tenant/tenant.module';
import { AuthProvisioner } from '../src/tenant/auth-provisioner';
import { DB } from '../src/db-schema';
import { FakeStorage } from './fake-storage';

loadEnv();
const SCHEMA = 'coretest_isolation';
DB.schema = SCHEMA;
process.env.TENANT_AUTO_APPROVE = 'true';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${SCHEMA}` });
const sfx = Math.floor(Math.random() * 1e6).toString(36);
const storage = new FakeStorage();
let n = 0;
const fakeAuth: AuthProvisioner = { async provision() { return { owner_user_id: '00000000-0000-4000-8000-' + String(++n).padStart(12, '0') }; }, async rollback() {}, async setStatus() {}, async inviteUser() { throw new Error('inviteUser not faked'); } };

/** Public routes are reviewed one by one — add here only with a reason. */
const PUBLIC_ALLOWED = ['POST tenants/register', 'GET plans', 'POST internal/core/center-cards', 'POST plan/payments/callback/:tenant/:kind', 'POST tenants/:id/signup-payment'];   // plan catalog: identical for everyone, no center data; the last one is service-to-service only (signed), see people.test.ts
const METHODS: Record<number, string> = { [RequestMethod.GET]: 'GET', [RequestMethod.POST]: 'POST', [RequestMethod.PUT]: 'PUT', [RequestMethod.PATCH]: 'PATCH', [RequestMethod.DELETE]: 'DELETE' };
/** Tables that hold a tenant's data (checked at database level too). */
const TABLES = ['tenants', 'branches', 'tenant_settings', 'operating_days', 'holidays', 'academic_sessions', 'files',
  'education_levels', 'groups', 'subjects', 'classes', 'class_subjects', 'courses', 'classrooms', 'batches', 'batch_subjects', 'batch_teachers',
  'announcements', 'students', 'guardians', 'student_guardians', 'teachers', 'teacher_subjects', 'teacher_branches', 'teacher_availability', 'enrollments', 'enrollment_history', 'waiting_list', 'id_counters', 'import_jobs', 'audit_log', 'batch_schedule_rules', 'class_sessions', 'student_attendance', 'attendance_corrections', 'teacher_attendance', 'teacher_leaves', 'attendance_alerts'];

interface Route { method: string; path: string; isPublic: boolean; key: string }
let base = ''; let app: any; let sign: Awaited<ReturnType<typeof createTestKeys>>['sign'];
let routes: Route[] = [];
const call = (method: string, p: string, token?: string, body?: unknown) =>
  fetch(base + '/' + p.replace(/^\//, ''), { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (r: Response) => { const t = await r.text(); try { return JSON.parse(t); } catch { return t; } };
const token = (tenantId: string | null, perms = ['tenant.*', 'academic.*', 'students.*', 'teachers.*', 'schedule.*', 'attendance.*']) => sign({ sub: '00000000-0000-4000-8000-0000000000aa', tenant_id: tenantId, user_type: tenantId ? 'staff' : 'platform', perms });

interface Center { privacyId: string; id: string; token: string; branchId: string; holidayId: string; sessionId: string; fileId: string; levelId: string; classId: string; groupId: string; subjectId: string; courseId: string; classroomId: string; batchId: string; studentId: string; guardianId: string; teacherId: string; enrollmentId: string; waitingId: string; importJobId: string; ruleId: string; classSessionId: string; correctionId: string; leaveId: string; qrToken: string; settingKey: string; settingValue: unknown; markers: string[] }
let A: Center; let B: Center;

async function makeCenter(label: string): Promise<Center> {
  const name = `Iso ${label} ${sfx}`;
  const r = await json(await call('POST', 'tenants/register', undefined, { tenant_type: 'coaching_center', name, business_models: ['multi_branch'], owner: { display_name: 'Owner', phone: '01711' + String(Math.floor(Math.random() * 1e6)).padStart(6, '0'), password: 'Passw0rd!x' } }));
  const id = r.tenant.id as string; const tk = await token(id);
  const branch = await json(await call('POST', 'branches', tk, { name: `Branch of ${label} ${sfx}`, code: label === 'A' ? 'AAA' : 'BBB' }));
  const holiday = await json(await call('POST', 'holidays', tk, { holiday_date: '2026-12-16', title: `Holiday of ${label} ${sfx}` }));
  const session = await json(await call('POST', 'academic-sessions', tk, { name: `Session of ${label} ${sfx}`, start_date: '2027-01-01', end_date: '2027-12-31' }));
  const up = await json(await call('POST', 'files/uploads', tk, { purpose: 'logo', content_type: 'image/png', size_bytes: 100 }));
  storage.put(new URL(up.upload.url).pathname.replace('/put/', ''), 100, 'image/png');
  await call('POST', `files/${up.file_id}/complete`, tk);
  const lvl = await json(await call('POST', 'education-levels', tk, { name: `Level of ${label} ${sfx}` }));
  const grp = await json(await call('POST', 'groups', tk, { name: `Group of ${label} ${sfx}` }));
  const sub = await json(await call('POST', 'subjects', tk, { name: `Subject of ${label} ${sfx}` }));
  const cls = await json(await call('POST', 'classes', tk, { name: `Class of ${label} ${sfx}`, level_id: lvl.id }));
  await call('PUT', `classes/${cls.id}/subjects`, tk, { subjects: [{ subject_id: sub.id, group_id: grp.id }] });
  const crs = await json(await call('POST', 'courses', tk, { name: `Course of ${label} ${sfx}`, subject_id: sub.id, class_id: cls.id }));
  const room = await json(await call('POST', `branches/${branch.id}/classrooms`, tk, { name: `Room of ${label} ${sfx}` }));
  const bat = await json(await call('POST', 'batches', tk, { name: `Batch of ${label} ${sfx}`, code: `BAT-${label}-${sfx}`.toUpperCase(), class_id: cls.id, group_id: grp.id, branch_id: branch.id, subject_ids: [sub.id] }));
  await call('POST', `batches/${bat.id}/status`, tk, { status: 'open' });
  const tch = await json(await call('POST', 'teachers', tk, { name: `Teacher of ${label} ${sfx}`, phone: '01811000001', subject_ids: [sub.id], branch_ids: [branch.id] }));
  await call('PUT', `batches/${bat.id}/teachers`, tk, { teachers: [{ teacher_id: tch.id, subject_id: sub.id }] });
  const rule = await json(await call('POST', `batches/${bat.id}/schedule-rules`, tk, { weekday: 2, start_time: '10:00', end_time: '11:00', teacher_id: tch.id, classroom_id: room.id, valid_from: '2031-01-01' }));
  const ses = await json(await call('POST', 'sessions', tk, { batch_id: bat.id, date: '2031-03-04', start_time: '12:00', end_time: '13:00', teacher_id: tch.id, classroom_id: room.id }));
  if (!rule.id || !ses.id) throw new Error('schedule fixtures failed ' + JSON.stringify([rule, ses]));
  const stu = await json(await call('POST', 'students', tk, { name: `Student of ${label} ${sfx}`, phone: '01911000001', class_id: cls.id, branch_id: branch.id, guardian: { name: `Guardian of ${label} ${sfx}`, phone: '01911000002', relation: 'father' } }));
  const stu2 = await json(await call('POST', 'students', tk, { name: `Waiter of ${label} ${sfx}` }));
  const enr = await json(await call('POST', 'enrollments', tk, { student_id: stu.id, batch_id: bat.id }));
  if (!enr.id) throw new Error('enroll failed ' + JSON.stringify([enr, stu, bat]));
  const wl = (await json(await call('POST', `batches/${bat.id}/waiting-list`, tk, { student_id: stu2.id })))[0];
  const imp = await json(await call('POST', 'students/import', tk, { content: `name,phone\nImported of ${label} ${sfx},01911000099` }));
  for (let i = 0; i < 100; i++) { const j = await json(await call('GET', `import-jobs/${imp.id}`, tk)); if (j.status === 'done') break; await new Promise((r) => setTimeout(r, 100)); }
  // attendance rows are planted directly (the class is in the future, so the API would refuse to mark it yet)
  const corr = await withTenant(pool, id, async (db) => {
    await db.query(`INSERT INTO student_attendance(tenant_id,session_id,student_id,status) VALUES ($1,$2,$3,'present')`, [id, ses.id, stu.id]);
    return (await db.query(`INSERT INTO attendance_corrections(tenant_id,session_id,student_id,requested_status,reason,requested_by) VALUES ($1,$2,$3,'absent','fixture','00000000-0000-4000-8000-0000000000aa') RETURNING id`, [id, ses.id, stu.id])).rows[0].id as string;
  });
  const leave = await json(await call('POST', 'teacher-leaves', tk, { teacher_id: tch.id, from_date: '2031-05-01', to_date: '2031-05-02', reason: 'fixture' }));
  if (!leave.id) throw new Error('leave fixture failed ' + JSON.stringify(leave));
  const privacyId = await withTenant(pool, id, async (db) => (await db.query(`INSERT INTO privacy_requests(tenant_id,student_id,kind,requested_by) VALUES ($1,$2,'export','00000000-0000-4000-8000-0000000000aa') RETURNING id`, [id, stu.id])).rows[0].id as string);
  const settings = await json(await call('GET', 'settings', tk));
  const first = settings.data[0]; const settingKey = first.key as string;
  return { privacyId, id, token: tk, branchId: branch.id, holidayId: holiday.id, sessionId: session.id, fileId: up.file_id, levelId: lvl.id, classId: cls.id, groupId: grp.id, subjectId: sub.id, courseId: crs.id, classroomId: room.id, batchId: bat.id, studentId: stu.id, guardianId: stu.guardians[0].id, teacherId: tch.id, enrollmentId: enr.id, waitingId: wl.id, importJobId: imp.id, ruleId: rule.id, classSessionId: ses.id, correctionId: corr, leaveId: leave.id, qrToken: stu.qr_token, settingKey, settingValue: first.value, markers: [id, name, branch.id, holiday.id, session.id, up.file_id, lvl.id, grp.id, sub.id, cls.id, crs.id, room.id, bat.id, stu.id, stu.qr_token, tch.id, enr.id, wl.id, stu.guardians[0].id, `Student of ${label} ${sfx}`, `Teacher of ${label} ${sfx}`, `Guardian of ${label} ${sfx}`, `Waiter of ${label} ${sfx}`, `Level of ${label} ${sfx}`, `Subject of ${label} ${sfx}`, `Class of ${label} ${sfx}`, `Batch of ${label} ${sfx}`, `Course of ${label} ${sfx}`, `Room of ${label} ${sfx}`, `Branch of ${label} ${sfx}`, `Holiday of ${label} ${sfx}`, `Session of ${label} ${sfx}`] };
}

/** Everything A owns, as stored. B's attacks must not change a byte of it. */
const snapshot = async (c: Center) => withTenant(pool, c.id, async (db) => {
  const out: Record<string, unknown> = {};
  for (const t of TABLES) out[t] = (await db.query(`SELECT * FROM ${t} ORDER BY 1`)).rows;
  return JSON.stringify(out);
});

/** `:key` is a setting NAME, not a resource id — the tenant comes from the token, so B legitimately reads/writes its OWN value. Leak checks still apply. */
/** Routes that act on a LIST of ids and answer 200 with a result per id. */
const BATCH_ROUTES = ['POST students/bulk'];
const NAME_PARAMS = ['GET settings/:key', 'PUT settings/:key'];

/** Which of A's ids to put into `:param` slots, chosen by the first path segment. */
const paramFor = (route: Route, a: Center): string => {
  const first = route.path.split('/')[0];
  if (first === 'branches') return a.branchId;
  if (first === 'holidays') return a.holidayId;
  if (first === 'academic-sessions') return a.sessionId;
  if (first === 'files') return a.fileId;
  if (first === 'settings') return a.settingKey;
  if (first === 'platform') return a.id;
  if (first === 'education-levels') return a.levelId;
  if (first === 'groups') return a.groupId;
  if (first === 'subjects') return a.subjectId;
  if (first === 'classes') return a.classId;
  if (first === 'courses') return a.courseId;
  if (first === 'classrooms') return a.classroomId;
  if (first === 'batches') return a.batchId;
  if (first === 'students') return a.studentId;
  if (first === 'guardians') return a.guardianId;
  if (first === 'guardian') return a.studentId;
  if (first === 'teachers') return a.teacherId;
  if (first === 'enrollments') return a.enrollmentId;
  if (first === 'waiting-list') return a.waitingId;
  if (first === 'import-jobs') return a.importJobId;
  if (first === 'schedule-rules') return a.ruleId;
  if (first === 'sessions') return a.classSessionId;
  if (first === 'attendance') return a.correctionId;
  if (first === 'reports') return a.studentId;
  if (first === 'teacher-leaves') return a.leaveId;
  if (first === 'privacy-requests' || first === 'me') return a.privacyId;
  throw new Error(`No isolation fixture for the ':param' in "${route.key}" — add one to paramFor() in test/isolation.test.ts`);
};
const fill = (route: Route, a: Center) => route.path.replace(/:\w+/g, () => encodeURIComponent(paramFor(route, a)));

/** Valid request bodies for routes that write. `attack` = the body itself points at A's data, so success is a leak. */
const BODIES: Record<string, (a: Center, b: Center) => { body?: unknown; attack?: boolean }> = {
  'PATCH tenant': () => ({ body: { name: `Renamed by B ${sfx}` } }),
  'POST plan/payments/initiate': () => ({ body: {} }),
  'POST branches': () => ({ body: { name: 'B extra', code: 'BX1' } }),
  'PATCH branches/:id': () => ({ body: { name: 'hacked' } }),
  'PUT settings/:key': (a, b) => ({ body: { value: b.settingValue } }),   // B's own current value, so only tenancy can make it fail
  'PUT operating-days': (a) => ({ body: { branch_id: a.branchId, days: [{ weekday: 1, is_open: false }] }, attack: true }),
  'POST holidays': (a) => ({ body: { holiday_date: '2026-12-25', title: 'Planted by B', branch_id: a.branchId }, attack: true }),
  'POST academic-sessions': () => ({ body: { name: 'B session', start_date: '2028-01-01', end_date: '2028-12-31' } }),
  'PATCH academic-sessions/:id': () => ({ body: { name: 'hacked' } }),
  'POST academic-sessions/:id/set-current': () => ({}),
  'POST files/uploads': () => ({ body: { purpose: 'banner', content_type: 'image/png', size_bytes: 10 } }),
  'POST files/:id/complete': () => ({}),
  'POST education-levels': () => ({ body: { name: 'B level' } }),
  'PATCH education-levels/:id': () => ({ body: { name: 'hacked' } }),
  'POST groups': () => ({ body: { name: 'B group' } }),
  'PATCH groups/:id': () => ({ body: { name: 'hacked' } }),
  'POST subjects': () => ({ body: { name: 'B subject' } }),
  'PATCH subjects/:id': () => ({ body: { name: 'hacked' } }),
  'POST courses': (a) => ({ body: { name: 'Planted', subject_id: a.subjectId, class_id: a.classId }, attack: true }),
  'PATCH courses/:id': () => ({ body: { name: 'hacked' } }),
  'POST classes': (a) => ({ body: { name: 'Planted', level_id: a.levelId }, attack: true }),
  'PATCH classes/:id': () => ({ body: { name: 'hacked' } }),
  'PUT classes/:id/subjects': (a) => ({ body: { subjects: [{ subject_id: a.subjectId }] }, attack: true }),
  'POST branches/:id/classrooms': () => ({ body: { name: 'Planted room' } }),
  'PATCH classrooms/:id': () => ({ body: { name: 'hacked' } }),
  'POST batches': (a) => ({ body: { name: 'Planted', code: 'PLANT', class_id: a.classId, group_id: a.groupId, branch_id: a.branchId, subject_ids: [a.subjectId] }, attack: true }),
  'PATCH batches/:id': () => ({ body: { name: 'hacked' } }),
  'POST batches/:id/duplicate': () => ({ body: {} }),
  'POST batches/:id/announcements': () => ({ body: { title: 'Hacked', message: 'Hacked message' } }),
  'POST batches/:id/status': () => ({ body: { status: 'cancelled' } }),
  'PUT batches/:id/subjects': (a) => ({ body: { subject_ids: [a.subjectId] }, attack: true }),
  'POST students': (a) => ({ body: { name: 'Planted student', branch_id: a.branchId, class_id: a.classId }, attack: true }),
  'PATCH students/:id': () => ({ body: { name: 'hacked' } }),
  'POST students/:id/status': () => ({ body: { status: 'inactive' } }),
  'POST students/:id/qr-token': () => ({}),
  'POST guardians/:id/invite': () => ({}),
  'POST teachers/:id/invite': () => ({}),
  'POST students/:id/photo': () => ({ body: { content_type: 'image/png', size_bytes: 100 } }),
  'POST students/:id/photo/complete': (a) => ({ body: { file_id: a.fileId }, attack: true }),
  'POST teachers/:id/photo': () => ({ body: { content_type: 'image/png', size_bytes: 100 } }),
  'POST teachers/:id/photo/complete': (a) => ({ body: { file_id: a.fileId }, attack: true }),
  'PUT platform/settings': () => ({ body: { plan_grace_days: 9 } }),
  'POST platform/plans': () => ({ body: { code: 'sneaky', name: 'Sneaky', price_bdt: 1, period_days: 30, limits: {}, features: [], is_active: true, sort_order: 1 } }),
  'PUT platform/plans/:code': () => ({ body: { name: 'Sneaky', price_bdt: 1, period_days: 30, limits: {}, features: [], is_active: true, sort_order: 1 } }),
  'POST students/:id/invite': () => ({}),
  'POST batches/:id/schedule-rules': () => ({ body: { weekday: 1, start_time: '09:00', end_time: '10:00' } }),
  'PATCH schedule-rules/:id': () => ({ body: { start_time: '09:30' } }),
  'POST batches/:id/schedule/generate': () => ({ body: {} }),
  'POST schedule/check-conflicts': (a) => ({ body: { batch_id: a.batchId, date: '2031-03-04', start_time: '09:00', end_time: '10:00' }, attack: true }),
  'POST sessions': (a) => ({ body: { batch_id: a.batchId, date: '2031-03-05', start_time: '09:00', end_time: '10:00' }, attack: true }),
  'PATCH sessions/:id': () => ({ body: { start_time: '12:30' } }),
  'POST sessions/:id/cancel': () => ({ body: { reason: 'hacked' } }),
  'POST sessions/:id/reschedule': () => ({ body: { date: '2031-03-09' } }),
  'POST sessions/:id/substitute': (a) => ({ body: { teacher_id: a.teacherId }, attack: true }),
  'POST sessions/:id/complete': () => ({ body: { topic_covered: 'hacked' } }),
  'PUT sessions/:id/attendance': (a) => ({ body: { marks: [{ student_id: a.studentId, status: 'present' }] }, attack: true }),
  'POST attendance/scan': (a) => ({ body: { token: a.qrToken }, attack: true }),
  'POST attendance/corrections': (a) => ({ body: { session_id: a.classSessionId, student_id: a.studentId, requested_status: 'absent', reason: 'sneaky' }, attack: true }),
  'POST attendance/corrections/:id/approve': () => ({ body: {} }),
  'POST attendance/corrections/:id/reject': () => ({ body: {} }),
  'POST teacher-attendance/check-in': () => ({}),
  'POST teacher-attendance/check-out': () => ({}),
  'PUT teachers/:id/attendance': () => ({ body: { date: '2031-03-04', status: 'present' } }),
  'POST teacher-leaves': (a) => ({ body: { teacher_id: a.teacherId, from_date: '2031-06-01', to_date: '2031-06-02' }, attack: true }),
  'POST teacher-leaves/:id/approve': () => ({}),
  'POST teacher-leaves/:id/reject': () => ({}),
  'POST privacy-requests/:id/complete': () => ({}),
  'POST privacy-requests/:id/reject': () => ({ body: { note: 'no' } }),
  'POST me/privacy-requests': (a) => ({ body: { student_id: a.studentId, kind: 'export' }, attack: true }),
  'POST students/import': () => ({ body: { content: 'name\nSneaky Row' } }),
  'POST teachers/import': () => ({ body: { content: 'name\nSneaky Teacher' } }),
  'POST students/bulk': (a) => ({ body: { ids: [a.studentId], action: 'status', status: 'suspended' }, attack: true }),
  'POST students/:id/guardians': (a) => ({ body: { guardian_id: a.guardianId }, attack: true }),
  'POST guardians': () => ({ body: { name: 'B guardian' } }),
  'PATCH guardians/:id': () => ({ body: { name: 'hacked' } }),
  'POST teachers': (a) => ({ body: { name: 'Planted teacher', subject_ids: [a.subjectId], branch_ids: [a.branchId] }, attack: true }),
  'PATCH teachers/:id': () => ({ body: { name: 'hacked' } }),
  'PUT batches/:id/teachers': (a) => ({ body: { teachers: [{ teacher_id: a.teacherId }] }, attack: true }),
  'POST enrollments': (a) => ({ body: { student_id: a.studentId, batch_id: a.batchId }, attack: true }),
  'POST enrollments/:id/approve': () => ({}),
  'POST enrollments/:id/reject': () => ({}),
  'POST enrollments/:id/cancel': () => ({}),
  'POST enrollments/:id/withdraw': () => ({}),
  'POST enrollments/:id/transfer': (a) => ({ body: { to_batch_id: a.batchId }, attack: true }),
  'POST enrollments/:id/re-enroll': () => ({}),
  'POST batches/:id/waiting-list': (a) => ({ body: { student_id: a.studentId }, attack: true }),
  'POST waiting-list/:id/promote': () => ({}),
  'POST academic/templates/apply': () => ({ body: { template: 'nctb' } }),
  'PUT platform/tenants/:id/plan': () => ({ body: { plan_code: 'pro' } }),
  'POST platform/tenants/:id/approve': () => ({}),
  'POST platform/tenants/:id/suspend': () => ({ body: { reason: 'x' } }),
  'POST platform/tenants/:id/reactivate': () => ({}),
};

beforeAll(async () => {
  await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await pool.query(`CREATE SCHEMA ${SCHEMA}`);
  await runMigrations(pool, SCHEMA, path.join(__dirname, '..', 'migrations'));
  const keys = await createTestKeys(); sign = keys.sign;
  class T {}
  (Module({ imports: [AuthModule.forRoot(await JwtVerifier.fromPublicKeyPem(keys.publicPem)), TenantModule.register(pool, fakeAuth, storage)] }) as any)(T);
  app = await NestFactory.create(T, { logger: false, rawBody: true });
  app.useGlobalFilters(new ProblemFilter({ warn() {}, error() {}, info() {}, debug() {} } as any));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.listen(0);
  base = `http://127.0.0.1:${app.getHttpServer().address().port}`;

  // ---- discover every route from the live module graph ----
  for (const mod of app.get(ModulesContainer).values()) {
    for (const wrapper of mod.controllers.values()) {
      const ctrl = wrapper.metatype; if (!ctrl) continue;
      const prefix = String(Reflect.getMetadata('path', ctrl) ?? '').replace(/^\/|\/$/g, '');
      for (const name of Object.getOwnPropertyNames(ctrl.prototype)) {
        const h = ctrl.prototype[name];
        if (typeof h !== 'function' || name === 'constructor') continue;
        const m = Reflect.getMetadata('method', h); if (m === undefined) continue;
        const sub = String(Reflect.getMetadata('path', h) ?? '').replace(/^\/|\/$/g, '');
        const p = [prefix, sub].filter(Boolean).join('/');
        routes.push({ method: METHODS[m], path: p, isPublic: !!(Reflect.getMetadata(IS_PUBLIC, h) || Reflect.getMetadata(IS_PUBLIC, ctrl)), key: `${METHODS[m]} ${p}` });
      }
    }
  }
  A = await makeCenter('A'); B = await makeCenter('B');
}, 120_000);
afterAll(async () => { await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`); await app.close(); await pool.end(); });

describe('route inventory', () => {
  it('discovers the service routes (sanity: guards against the scanner silently finding nothing)', () => {
    expect(routes.length).toBeGreaterThan(25);
    expect(routes.map((r) => r.key)).toContain('GET branches/:id');
  });
  it('only reviewed routes are public', () => {
    expect(routes.filter((r) => r.isPublic).map((r) => r.key).sort()).toEqual([...PUBLIC_ALLOWED].sort());
  });
  it('every writing route has an attack fixture (new endpoint? add it to BODIES)', () => {
    const missing = routes.filter((r) => !r.isPublic && r.method !== 'GET' && r.method !== 'DELETE' && !BODIES[r.key]).map((r) => r.key);
    expect(missing).toEqual([]);
  });
});

describe('every protected route', () => {
  it('rejects a request without a token (401)', async () => {
    for (const r of routes.filter((x) => !x.isPublic)) {
      const res = await call(r.method, fill(r, A), undefined, r.method === 'GET' ? undefined : (BODIES[r.key]?.(A, B).body ?? {}));
      expect(res.status, r.key).toBe(401);
    }
  });

  it('platform routes refuse any center token (403)', async () => {
    for (const r of routes.filter((x) => !x.isPublic && x.path.startsWith('platform/'))) {
      const f = BODIES[r.key]?.(A, B);
      const res = await call(r.method, fill(r, A), B.token, f?.body);
      expect(res.status, r.key).toBe(403);
    }
  });

  it('center routes refuse a platform token that has no center (403 TENANT_ONLY)', async () => {
    const pt = await token(null);
    for (const r of routes.filter((x) => !x.isPublic && !x.path.startsWith('platform/'))) {
      const f = BODIES[r.key]?.(A, B);
      const res = await call(r.method, fill(r, A), pt, f?.body);
      expect(res.status, r.key).toBe(403);
    }
  });

  it('center B cannot read, change or learn about center A through ANY route — and A is left untouched', async () => {
    const before = await snapshot(A);
    const failures: string[] = [];
    for (const r of routes.filter((x) => !x.isPublic && !x.path.startsWith('platform/'))) {
      const f = BODIES[r.key]?.(A, B) ?? {};
      const hasParam = r.path.includes(':');
      const res = await call(r.method, fill(r, A), B.token, f.body);
      let text = await res.text();
      if (BATCH_ROUTES.includes(r.key)) {          // answers 200 with one outcome per id: B must get ONLY failures (the ids it sent itself are echoed back, which is not a leak)
        const j = JSON.parse(text);
        if (res.status !== 200 || j.ok_count !== 0 || j.results.some((x: any) => x.ok)) failures.push(`${r.key} → B changed A's data`);
        text = JSON.stringify({ ...j, results: j.results.map((x: any) => ({ ok: x.ok, code: x.code })) });
      } else if (((hasParam && !NAME_PARAMS.includes(r.key)) || f.attack) && res.status < 400) failures.push(`${r.key} → ${res.status} (B reached A's data)`);
      if (res.status >= 500) failures.push(`${r.key} → ${res.status} (server error)`);
      const leaked = A.markers.filter((m) => text.includes(m));
      if (leaked.length) failures.push(`${r.key} leaked ${leaked.join(', ')}`);
    }
    expect(failures).toEqual([]);
    expect(await snapshot(A)).toBe(before);
  });

  it('the same calls made by A itself do work (the attack above is not failing for the wrong reason)', async () => {
    expect((await call('GET', `branches/${A.branchId}`, A.token)).status).toBe(200);
    expect((await call('GET', `files/${A.fileId}`, A.token)).status).toBe(200);
    expect((await call('GET', 'holidays', A.token).then(json)).data.some((h: any) => h.id === A.holidayId)).toBe(true);
    expect((await call('PATCH', `academic-sessions/${A.sessionId}`, A.token, { name: 'ok' })).status).toBe(200);
    for (const p of [`classes/${A.classId}`, `batches/${A.batchId}`, `batches/${A.batchId}/capacity`, `branches/${A.branchId}/classrooms`]) expect((await call('GET', p, A.token)).status, p).toBe(200);
    expect((await call('GET', 'subjects', A.token).then(json)).data.some((x: any) => x.id === A.subjectId)).toBe(true);
    for (const p of [`students/${A.studentId}`, `guardians/${A.guardianId}`, `teachers/${A.teacherId}`, `teachers/${A.teacherId}/workload`, `enrollments/${A.enrollmentId}`, `batches/${A.batchId}/teachers`, `batches/${A.batchId}/waiting-list`, 'students', 'enrollments']) expect((await call('GET', p, A.token)).status, p).toBe(200);
    expect((await call('POST', `enrollments/${A.enrollmentId}/approve`, A.token, {})).status).toBe(200);
    expect((await call('POST', 'students/bulk', A.token, { ids: [A.studentId], action: 'status', status: 'active' }).then(json)).ok_count).toBe(1);   // the same bulk call by A works
    expect((await call('GET', `batches/${A.batchId}/students`, A.token).then(json)).length).toBe(1);
  });
});

describe('database level (auto-iterates every table)', () => {
  it('every table with tenant data has row-level security enabled, forced, and a policy', async () => {
    const t = await pool.query(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
              (SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid)::int AS policies
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = $1 AND c.relkind = 'r'
          AND (EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = n.nspname AND k.table_name = c.relname AND k.column_name = 'tenant_id')
               OR c.relname = 'tenants')`, [SCHEMA]);
    const exempt = ['outbox', 'processed_events', 'schema_migrations'];   // infrastructure tables carry no tenant data of their own
    const bad = t.rows.filter((r) => !exempt.includes(r.relname) && !(r.relrowsecurity && r.relforcerowsecurity && r.policies > 0)).map((r) => r.relname);
    expect(bad).toEqual([]);
    for (const tbl of TABLES) expect(t.rows.map((r) => r.relname), tbl).toContain(tbl);
  });

  it('with B\'s context, no table returns any of A\'s rows, and B cannot insert as A', async () => {
    for (const tbl of TABLES) {
      const rows = (await withTenant(pool, B.id, (db) => db.query(`SELECT * FROM ${tbl}`))).rows;
      expect(JSON.stringify(rows), tbl).not.toContain(A.id);
    }
    await expect(withTenant(pool, B.id, (db) => db.query(`INSERT INTO holidays(tenant_id,holiday_date,title) VALUES ($1,'2026-01-01','x')`, [A.id]))).rejects.toThrow(/row-level security/);
  });
});
