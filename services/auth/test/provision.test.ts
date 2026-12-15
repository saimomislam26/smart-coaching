import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import 'reflect-metadata';
import * as path from 'node:path';
import * as os from 'node:os';
import * as fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { Module, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { fixturePool } from './fx';
import { loadEnv, runMigrations, AuthModule, JwtVerifier, ProblemFilter, signRequest } from '../src/lib';
import { TokenService } from '../src/security/tokens';
import { IdentityModule } from '../src/identity/identity.module';
import { seedRbac } from '../src/rbac/seed';
import { DB } from '../src/db-schema';

loadEnv();
const SCHEMA = 'provtest';
DB.schema = SCHEMA;
process.env.INTERNAL_KEYS = JSON.stringify({ core: 'test-core-secret' });
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${SCHEMA}` });
const fx = fixturePool(SCHEMA);
let base = ''; let app: any;
const sfx = Math.floor(Math.random() * 1e6).toString().padStart(6, '0');

const internal = (method: string, p: string, body?: unknown, secret = 'test-core-secret') => {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return fetch(base + p, { method, body: payload, headers: { 'content-type': 'application/json', ...signRequest(secret, 'core', method, p, payload) } });
};
const pub = (p: string, body: unknown) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const prov = (id: string, slug: string, status = 'active', phone = `0173${sfx}1`) => ({ tenant_id: id, slug, status, owner: { display_name: 'Owner', phone, password: 'Passw0rd!x' } });

beforeAll(async () => {
  await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await pool.query(`CREATE SCHEMA ${SCHEMA}`);
  await runMigrations(pool, SCHEMA, path.join(__dirname, '..', 'migrations'));
  await seedRbac(pool);
  const tokens = await TokenService.create({} as any, fs.mkdtempSync(path.join(os.tmpdir(), 'keys-')));
  class T {}
  (Module({ imports: [AuthModule.forRoot(JwtVerifier.fromJwks(tokens.jwks)), IdentityModule.register(pool, tokens)] }) as any)(T);
  app = await NestFactory.create(T, { logger: false, rawBody: true });
  app.useGlobalFilters(new ProblemFilter({ warn() {}, error() {}, info() {}, debug() {} } as any));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.listen(0);
  base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
});
afterAll(async () => { await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`); await app.close(); await pool.end(); await fx.end(); });

describe('internal tenant provisioning (called by Core)', () => {
  const T1 = randomUUID(); const T2 = randomUUID();

  it('rejects unsigned and wrongly signed calls', async () => {
    expect((await pub('/internal/auth/tenants', prov(T1, `c-${sfx}`))).status).toBe(401);
    expect((await internal('POST', '/internal/auth/tenants', prov(T1, `c-${sfx}`), 'wrong-secret')).status).toBe(401);
  });

  it('creates tenant status, role copies and an owner who can sign in with owner permissions', async () => {
    const r = await internal('POST', '/internal/auth/tenants', prov(T1, `c-${sfx}`));
    expect(r.status).toBe(201);
    const { owner_user_id } = await r.json() as any;
    expect(owner_user_id).toBeTruthy();
    const copies = (await fx.query('SELECT key FROM roles WHERE tenant_id=$1 ORDER BY key', [T1])).rows.map((x) => x.key);
    expect(copies).toContain('owner'); expect(copies).toContain('teacher'); expect(copies).not.toContain('super_admin');
    const login = await pub('/auth/login', { identifier: `0173${sfx}1`, password: 'Passw0rd!x', tenant_slug: `c-${sfx}` });
    expect(login.status).toBe(200);
    const token = (await login.json() as any).access_token;
    // the owner is attached to the tenant's OWN copy of the owner role
    const ur = await fx.query(`SELECT r.tenant_id FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=$1`, [owner_user_id]);
    expect(ur.rows[0].tenant_id).toBe(T1);
    // roles list shows each role once (copy, not template + copy)
    const roles: any = await (await fetch(base + '/auth/roles', { headers: { authorization: `Bearer ${token}` } })).json();
    const keys = roles.data.map((x: any) => x.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('is idempotent for the same tenant id and refuses a taken slug', async () => {
    const again = await internal('POST', '/internal/auth/tenants', prov(T1, `c-${sfx}`));
    expect(again.status).toBe(201);
    const dup = await internal('POST', '/internal/auth/tenants', prov(T2, `c-${sfx}`, 'active', `0173${sfx}2`));
    expect(dup.status).toBe(409);
    expect((await dup.json() as any).code).toBe('SLUG_TAKEN');
    expect((await fx.query('SELECT count(*)::int n FROM roles WHERE tenant_id=$1', [T2])).rows[0].n).toBe(0); // nothing half-created
  });

  it('pending tenants cannot sign in; approving lets them; suspending signs everyone out', async () => {
    const T3 = randomUUID();
    await internal('POST', '/internal/auth/tenants', prov(T3, `p-${sfx}`, 'pending', `0173${sfx}3`));
    const l = await pub('/auth/login', { identifier: `0173${sfx}3`, password: 'Passw0rd!x' });
    expect(l.status).toBe(403); expect((await l.json() as any).code).toBe('TENANT_PENDING');
    expect((await internal('POST', `/internal/auth/tenants/${T3}/status`, { status: 'active' })).status).toBe(204);
    const ok = await pub('/auth/login', { identifier: `0173${sfx}3`, password: 'Passw0rd!x' });
    expect(ok.status).toBe(200);
    const tok = (await ok.json() as any).access_token;
    expect((await internal('POST', `/internal/auth/tenants/${T3}/status`, { status: 'suspended' })).status).toBe(204);
    expect((await fetch(base + '/auth/me', { headers: { authorization: `Bearer ${tok}` } })).status).toBe(401);
    expect((await pub('/auth/login', { identifier: `0173${sfx}3`, password: 'Passw0rd!x' })).status).toBe(403);
  });

  it('rollback removes everything for a never-used tenant', async () => {
    const T4 = randomUUID();
    await internal('POST', '/internal/auth/tenants', prov(T4, `r-${sfx}`, 'active', `0173${sfx}4`));
    expect((await internal('DELETE', `/internal/auth/tenants/${T4}`)).status).toBe(204);
    for (const t of ['users', 'roles', 'tenant_status']) expect((await fx.query(`SELECT count(*)::int n FROM ${t} WHERE tenant_id=$1`, [T4])).rows[0].n).toBe(0);
    // the slug is free again
    expect((await internal('POST', '/internal/auth/tenants', prov(randomUUID(), `r-${sfx}`, 'active', `0173${sfx}5`))).status).toBe(201);
  });

  it('refuses to roll back a tenant that has real sign-ins', async () => {
    const r = await internal('DELETE', `/internal/auth/tenants/${T1}`);
    expect(r.status).toBe(409);
  });
});
