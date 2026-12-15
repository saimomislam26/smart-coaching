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
const SCHEMA = 'photostest';
DB.schema = SCHEMA;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${SCHEMA}` });
const storage = new FakeStorage();
const sfx = Math.floor(Math.random() * 1e6).toString(36);
let n = 0;
const fakeAuth: AuthProvisioner = { async provision() { return { owner_user_id: '00000000-0000-4000-8000-' + String(++n).padStart(12, '0') }; }, async rollback() {}, async setStatus() {}, async inviteUser() { throw new Error('not faked'); } };
let base = ''; let app: any; let sign: Awaited<ReturnType<typeof createTestKeys>>['sign'];
const ALL = ['tenant.*', 'students.*', 'teachers.*'];
const raw = (method: string, p: string, token?: string, body?: unknown) =>
  fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
const call = (method: string) => async (c: { t: string }, p: string, b?: unknown) => { const r = await raw(method, p, c.t, b); return { s: r.status, b: r.status === 204 ? null : await r.json() }; };
const post = call('POST'), get = call('GET'), del = call('DELETE');
let seq = 0;
async function center() {
  const r = await (await raw('POST', '/tenants/register', undefined, { tenant_type: 'coaching_center', name: `Photos ${sfx} ${++seq}`, owner: { display_name: 'Owner', phone: '01711' + String(Math.floor(Math.random() * 1e6)).padStart(6, '0'), password: 'Passw0rd!x' } })).json();
  return { id: r.tenant.id as string, t: await sign({ sub: '00000000-0000-4000-8000-0000000000aa', tenant_id: r.tenant.id, user_type: 'staff', perms: ALL } as any) };
}
/** Asks for the upload link, "uploads" to the fake storage, returns the file id. */
async function reserve(c: { t: string }, kind: 'students' | 'teachers', id: string, size = 1000, type = 'image/png', actual = size) {
  const r = await post(c, `/${kind}/${id}/photo`, { content_type: type, size_bytes: size });
  if (r.s !== 201) return { r };
  storage.put(new URL(r.b.upload.url).pathname.replace('/put/', ''), actual, type);
  return { r, fileId: r.b.file_id as string };
}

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
});
afterAll(async () => { await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`); await app.close(); await pool.end(); });

describe('student and teacher photos', () => {
  it('upload → complete → the record shows a signed photo link; a new photo replaces (and removes) the old one', async () => {
    const c = await center();
    const s = (await post(c, '/students', { name: 'Photo Kid' })).b;
    expect((await get(c, `/students/${s.id}`)).b.photo_url).toBeNull();
    const a = await reserve(c, 'students', s.id);
    expect(a.r.b.upload).toMatchObject({ method: 'PUT', expires_in: 600 });
    const done = await post(c, `/students/${s.id}/photo/complete`, { file_id: a.fileId });
    expect(done.s).toBe(200); expect(done.b.photo_url).toContain('http://storage.test/get/');
    const shown = (await get(c, `/students/${s.id}`)).b.photo_url;
    expect(shown).toContain(`/student_photo/${a.fileId}.png`);
    const b = await reserve(c, 'students', s.id, 2000, 'image/jpeg');
    await post(c, `/students/${s.id}/photo/complete`, { file_id: b.fileId });
    expect((await get(c, `/students/${s.id}`)).b.photo_url).toContain(`${b.fileId}.jpg`);
    const old = await withTenant(pool, c.id, (db) => db.query('SELECT status, storage_key FROM files WHERE id=$1', [a.fileId]));
    expect(old.rows[0].status).toBe('deleted'); expect(storage.objects.has(old.rows[0].storage_key)).toBe(false);
    expect((await del(c, `/students/${s.id}/photo`)).s).toBe(204);
    expect((await get(c, `/students/${s.id}`)).b.photo_url).toBeNull();
    expect((await del(c, `/students/${s.id}/photo`)).s).toBe(204);                          // removing again is harmless
  });

  it('works for teachers too', async () => {
    const c = await center();
    const t = (await post(c, '/teachers', { name: 'Photo Sir' })).b;
    const a = await reserve(c, 'teachers', t.id);
    expect((await post(c, `/teachers/${t.id}/photo/complete`, { file_id: a.fileId })).s).toBe(200);
    expect((await get(c, `/teachers/${t.id}`)).b.photo_url).toContain(`/teacher_photo/${a.fileId}.png`);
  });

  it('refuses bad types, big files, a missing upload and a size mismatch', async () => {
    const c = await center();
    const s = (await post(c, '/students', { name: 'Strict Kid' })).b;
    expect((await reserve(c, 'students', s.id, 1000, 'application/pdf')).r.b.code).toBe('FILE_TYPE');
    expect((await reserve(c, 'students', s.id, 3 * 1024 * 1024)).r.b.code).toBe('FILE_TOO_LARGE');
    const r = await post(c, `/students/${s.id}/photo`, { content_type: 'image/png', size_bytes: 500 });
    expect((await post(c, `/students/${s.id}/photo/complete`, { file_id: r.b.file_id })).b.code).toBe('UPLOAD_MISSING');
    const m = await reserve(c, 'students', s.id, 500, 'image/png', 900);
    expect((await post(c, `/students/${s.id}/photo/complete`, { file_id: m.fileId })).b.code).toBe('UPLOAD_MISMATCH');
    expect((await get(c, `/students/${s.id}`)).b.photo_url).toBeNull();
  });

  it('a file reserved for one person cannot be attached to another, or as another kind', async () => {
    const c = await center();
    const s1 = (await post(c, '/students', { name: 'Kid One' })).b; const s2 = (await post(c, '/students', { name: 'Kid Two' })).b; const t = (await post(c, '/teachers', { name: 'Teacher One' })).b;
    const a = await reserve(c, 'students', s1.id);
    expect((await post(c, `/students/${s2.id}/photo/complete`, { file_id: a.fileId })).s).toBe(404);
    expect((await post(c, `/teachers/${t.id}/photo/complete`, { file_id: a.fileId })).s).toBe(404);
    expect((await post(c, `/students/${s1.id}/photo/complete`, { file_id: a.fileId })).s).toBe(200);
  });

  it("another center's student or teacher is not found; permission is per record kind", async () => {
    const a = await center(); const b = await center();
    const s = (await post(a, '/students', { name: 'Theirs Kid' })).b; const t = (await post(a, '/teachers', { name: 'Theirs Sir' })).b;
    for (const [k, id] of [['students', s.id], ['teachers', t.id]] as const) {
      expect((await post(b, `/${k}/${id}/photo`, { content_type: 'image/png', size_bytes: 100 })).s).toBe(404);
      expect((await del(b, `/${k}/${id}/photo`)).s).toBe(404);
    }
    const mine = await reserve(a, 'students', s.id);
    expect((await post(b, `/students/${s.id}/photo/complete`, { file_id: mine.fileId })).s).toBe(404);
    const readOnly = { t: await sign({ sub: '00000000-0000-4000-8000-0000000000aa', tenant_id: a.id, user_type: 'staff', perms: ['students.student.read', 'teachers.teacher.read'] } as any) };
    expect((await post(readOnly, `/students/${s.id}/photo`, { content_type: 'image/png', size_bytes: 100 })).s).toBe(403);
    const teachersOnly = { t: await sign({ sub: '00000000-0000-4000-8000-0000000000aa', tenant_id: a.id, user_type: 'staff', perms: ['teachers.teacher.update'] } as any) };
    expect((await post(teachersOnly, `/students/${s.id}/photo`, { content_type: 'image/png', size_bytes: 100 })).s).toBe(403);
    expect((await post(teachersOnly, `/teachers/${t.id}/photo`, { content_type: 'image/png', size_bytes: 100 })).s).toBe(201);
  });

  it('a guardian sees the photo of their linked child', async () => {
    const c = await center();
    const s = (await post(c, '/students', { name: 'Linked Kid', guardian: { name: 'Parent' } })).b;
    const a = await reserve(c, 'students', s.id); await post(c, `/students/${s.id}/photo/complete`, { file_id: a.fileId });
    const uid = '00000000-0000-4000-8000-0000000000c9';
    await withTenant(pool, c.id, (db) => db.query('UPDATE guardians SET user_id=$1 WHERE id=$2', [uid, s.guardians[0].id]));
    const g = { t: await sign({ sub: uid, tenant_id: c.id, user_type: 'guardian', perms: [], linked_student_ids: [s.id] } as any) };
    expect((await get(g, `/guardian/children/${s.id}`)).b.photo_url).toContain(`${a.fileId}.png`);
  });
});
