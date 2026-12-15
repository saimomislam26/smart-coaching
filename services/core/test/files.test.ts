import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import 'reflect-metadata';
import * as path from 'node:path';
import { Module, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { loadEnv, runMigrations, AuthModule, JwtVerifier, ProblemFilter, createTestKeys, withTenant } from '../src/lib';
import { FilesService } from '../src/files/files.service';
import { TenantModule } from '../src/tenant/tenant.module';
import { AuthProvisioner } from '../src/tenant/auth-provisioner';
import { S3Storage } from '../src/files/s3';
import { DB } from '../src/db-schema';
import { FakeStorage } from './fake-storage';

loadEnv();
const SCHEMA = 'coretest_files';
DB.schema = SCHEMA;
process.env.TENANT_AUTO_APPROVE = 'true';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${SCHEMA}` });
const sfx = Math.floor(Math.random() * 1e6).toString(36);
const storage = new FakeStorage();
let n = 0;
const fakeAuth: AuthProvisioner = { async provision() { return { owner_user_id: '00000000-0000-4000-8000-' + String(++n).padStart(12, '0') }; }, async rollback() {}, async setStatus() {}, async inviteUser() { throw new Error('inviteUser not faked'); } };

let base = ''; let app: any; let sign: Awaited<ReturnType<typeof createTestKeys>>['sign'];
const call = (method: string, p: string, token?: string, body?: unknown) =>
  fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (r: Response) => (r.status === 204 ? null : r.json()) as Promise<any>;
const tokenFor = (tenantId: string, perms = ['tenant.*']) => sign({ sub: '00000000-0000-4000-8000-0000000000aa', tenant_id: tenantId, user_type: 'staff', perms });
const newCenter = async (name: string) => {
  const r = await call('POST', '/tenants/register', undefined, { tenant_type: 'coaching_center', name: `${name} ${sfx}`, owner: { display_name: 'Owner', phone: '01711' + String(Math.floor(Math.random() * 1e6)).padStart(6, '0'), password: 'Passw0rd!x' } });
  const j = await json(r); if (!j.tenant) throw new Error(JSON.stringify(j)); return { id: j.tenant.id as string, token: await tokenFor(j.tenant.id) };
};
const fileRows = async (tenant: string) => (await withTenant(pool, tenant, (db) => db.query('SELECT count(*)::int n FROM files'))).rows[0].n as number;
const upload = async (token: string, purpose: string, size = 1000, type = 'image/png', actualSize = size) => {
  const r = await call('POST', '/files/uploads', token, { purpose, content_type: type, size_bytes: size });
  if (r.status !== 201) return { r };
  const j = await json(r);
  const key = new URL(j.upload.url).pathname.replace('/put/', '');
  storage.put(key, actualSize, type);
  return { r, j, key };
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
});
afterAll(async () => { await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`); await app.close(); await pool.end(); });

describe('logo / banner upload (1.10)', () => {
  it('upload → complete attaches the logo and the profile shows a signed link', async () => {
    const c = await newCenter('Logo');
    const { j, key } = await upload(c.token, 'logo');
    expect(j.upload.method).toBe('PUT'); expect(j.upload.headers['Content-Type']).toBe('image/png');
    expect(key.startsWith(`${c.id}/logo/`)).toBe(true);
    const before = await json(await call('GET', '/tenant', c.token));
    expect(before.logo_url).toBeNull();
    const done = await json(await call('POST', `/files/${j.file_id}/complete`, c.token));
    expect(done.status).toBe('ready'); expect(done.url).toContain(key);
    const prof = await json(await call('GET', '/tenant', c.token));
    expect(prof.logo_file_id).toBe(j.file_id); expect(prof.logo_url).toContain(key); expect(prof.banner_url).toBeNull();
    expect((await json(await call('GET', `/files/${j.file_id}`, c.token))).url).toContain(key);
  });

  it('complete before the bytes arrive → 409', async () => {
    const c = await newCenter('Early');
    const r = await call('POST', '/files/uploads', c.token, { purpose: 'banner', content_type: 'image/jpeg', size_bytes: 500 });
    const j = await json(r);
    const res = await call('POST', `/files/${j.file_id}/complete`, c.token);
    expect(res.status).toBe(409); expect((await json(res)).code).toBe('UPLOAD_MISSING');
  });

  it('rejects wrong type, oversize, bad purpose', async () => {
    const c = await newCenter('Rules');
    expect((await upload(c.token, 'logo', 1000, 'application/pdf')).r.status).toBe(422);
    expect((await upload(c.token, 'logo', 3 * 1048576)).r.status).toBe(422);
    expect((await upload(c.token, 'banner', 3 * 1048576)).r.status).toBe(201);   // banner allows 5 MB
    expect((await upload(c.token, 'avatar')).r.status).toBe(400);
  });

  it('a stored file whose size differs from the declaration is refused and removed', async () => {
    const c = await newCenter('Liar');
    const { j, key } = await upload(c.token, 'logo', 1000, 'image/png', 9999);
    const res = await call('POST', `/files/${j.file_id}/complete`, c.token);
    expect(res.status).toBe(422); expect((await json(res)).code).toBe('UPLOAD_MISMATCH');
    expect(storage.objects.has(key)).toBe(false);
    expect((await json(await call('GET', '/tenant', c.token))).logo_file_id).toBeNull();
  });

  it('replacing a logo deletes the old object; delete clears the profile', async () => {
    const c = await newCenter('Swap');
    const a = await upload(c.token, 'logo'); await call('POST', `/files/${a.j.file_id}/complete`, c.token);
    const b = await upload(c.token, 'logo'); await call('POST', `/files/${b.j.file_id}/complete`, c.token);
    expect(storage.objects.has(a.key!)).toBe(false); expect(storage.objects.has(b.key!)).toBe(true);
    expect((await call('GET', `/files/${a.j.file_id}`, c.token)).status).toBe(404);
    expect((await call('DELETE', `/files/${b.j.file_id}`, c.token)).status).toBe(204);
    expect(storage.objects.has(b.key!)).toBe(false);
    const prof = await json(await call('GET', '/tenant', c.token));
    expect(prof.logo_file_id).toBeNull(); expect(prof.logo_url).toBeNull();
  });

  it('permissions: read-only staff cannot upload; another center cannot see the file', async () => {
    const c1 = await newCenter('One'); const c2 = await newCenter('Two');
    const ro = await tokenFor(c1.id, ['tenant.profile.read']);
    expect((await call('POST', '/files/uploads', ro, { purpose: 'logo', content_type: 'image/png', size_bytes: 10 })).status).toBe(403);
    const { j } = await upload(c1.token, 'logo'); await call('POST', `/files/${j.file_id}/complete`, c1.token);
    expect((await call('GET', `/files/${j.file_id}`, ro)).status).toBe(200);
    expect((await call('GET', `/files/${j.file_id}`, c2.token)).status).toBe(404);
    expect((await call('DELETE', `/files/${j.file_id}`, c2.token)).status).toBe(404);
    expect((await call('POST', `/files/${j.file_id}/complete`, c2.token)).status).toBe(404);
    expect((await call('GET', '/files/not-a-uuid', c1.token)).status).toBe(404);
    expect((await call('GET', `/files/${j.file_id}`)).status).toBe(401);
  });
});

describe('storage unavailable (graceful)', () => {
  it('cold start with storage down: a clean 503 and nothing half-created; works once storage is back (bucket made on first use)', async () => {
    const c = await newCenter('Outage');
    const cold = new FakeStorage(); cold.down = true;
    const svc = new FilesService(pool, cold);                                   // a service that has never reached storage
    const claims = { sub: '00000000-0000-4000-8000-0000000000aa', tenant_id: c.id, user_type: 'staff', perms: ['tenant.*'] } as any;
    await expect(svc.requestUpload(claims, { purpose: 'logo', content_type: 'image/png', size_bytes: 100 })).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE', status: 503 });
    expect(await fileRows(c.id)).toBe(0);
    cold.down = false;
    await expect(svc.requestUpload(claims, { purpose: 'logo', content_type: 'image/png', size_bytes: 100 })).resolves.toMatchObject({ upload: { method: 'PUT' } });
    expect(cold.bucketCalls).toBe(2);
    await svc.requestUpload(claims, { purpose: 'banner', content_type: 'image/png', size_bytes: 100 });
    expect(cold.bucketCalls).toBe(2);                                           // known good → not asked again
  });

  it('finishing an upload while storage is down is a 503 (not a 500) and the file stays pending; retry works', async () => {
    const c = await newCenter('Outage2');
    const { j } = await upload(c.token, 'logo');
    storage.down = true;
    const res = await call('POST', `/files/${j.file_id}/complete`, c.token);
    expect(res.status).toBe(503); expect((await json(res)).code).toBe('STORAGE_UNAVAILABLE');
    storage.down = false;
    expect((await call('POST', `/files/${j.file_id}/complete`, c.token)).status).toBe(200);
  });
});

describe('S3 signing', () => {
  it('matches the AWS documentation example for a presigned GET (SigV4 test vector)', () => {
    const aws = new S3Storage({ endpoint: 'https://examplebucket.s3.amazonaws.com', publicEndpoint: 'https://examplebucket.s3.amazonaws.com', accessKey: 'AKIAIOSFODNN7EXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', bucket: '', region: 'us-east-1' }, () => new Date('2013-05-24T00:00:00Z'));
    const url = aws.presign('GET', 'https://examplebucket.s3.amazonaws.com', 'test.txt', 86400);
    expect(new URL(url).searchParams.get('X-Amz-Signature')).toBe('aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404');
  });
  const s3 = new S3Storage({ endpoint: 'http://minio:9000', publicEndpoint: 'http://localhost:9002', accessKey: 'AK', secretKey: 'SK', bucket: 'b', region: 'us-east-1' }, () => new Date('2026-01-02T03:04:05Z'));
  it('builds path-style presigned URLs for the browser endpoint, deterministic for a fixed clock', () => {
    const u = new URL(s3.presignPut('t/logo/x y.png', 'image/png', 600));
    expect(u.origin).toBe('http://localhost:9002'); expect(u.pathname).toBe('/b/t/logo/x%20y.png');
    expect(u.searchParams.get('X-Amz-Date')).toBe('20260102T030405Z');
    expect(u.searchParams.get('X-Amz-Expires')).toBe('600');
    expect(u.searchParams.get('X-Amz-SignedHeaders')).toBe('content-type;host');
    expect(u.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
    expect(s3.presignPut('t/logo/x y.png', 'image/png', 600)).toBe(s3.presignPut('t/logo/x y.png', 'image/png', 600));
    expect(s3.presignGet('k', 60)).not.toBe(s3.presignGet('k2', 60));
  });
});
