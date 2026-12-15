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
import { loadEnv, runMigrations, AuthModule, JwtVerifier, ProblemFilter } from '../src/lib';
import { TokenService } from '../src/security/tokens';
import { IdentityModule } from '../src/identity/identity.module';
import { IdentityService } from '../src/identity/identity.service';
import { seedRbac } from '../src/rbac/seed';
import { DB } from '../src/db-schema';

loadEnv();
const SCHEMA = 'plutest';
DB.schema = SCHEMA;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${SCHEMA}` });
const fx = fixturePool(SCHEMA);
const sfx = Math.floor(Math.random() * 1e6).toString().padStart(6, '0');
const PW = 'Passw0rd!x';
let base = ''; let app: any; let svc: IdentityService;

const call = (method: string, p: string, token?: string, body?: unknown) =>
  fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
const tokenOf = async (identifier: string) => {
  const r = await call('POST', '/auth/login', undefined, { identifier, password: PW });
  return ((await r.json()) as any).access_token as string;
};

beforeAll(async () => {
  await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await pool.query(`CREATE SCHEMA ${SCHEMA}`);
  await runMigrations(pool, SCHEMA, path.join(__dirname, '..', 'migrations'));
  await seedRbac(pool);
  const tokens = await TokenService.create({} as any, fs.mkdtempSync(path.join(os.tmpdir(), 'keys-')));
  class T {}
  (Module({ imports: [AuthModule.forRoot(JwtVerifier.fromJwks(tokens.jwks)), IdentityModule.register(pool, tokens)] }) as any)(T);
  app = await NestFactory.create(T, { logger: false });
  app.useGlobalFilters(new ProblemFilter({ warn() {}, error() {}, info() {}, debug() {} } as any));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.listen(0);
  base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  svc = new IdentityService(pool, tokens);
  const mk = (name: string, role: string) => svc.createUser(fx, { tenant_id: null, user_type: 'platform', display_name: name, email: `${name}${sfx}@plat.test`, password: PW, roleKeys: [role] });
  await mk('root', 'super_admin');
  await mk('padmin', 'platform_admin');
  await mk('helper', 'support');
  const T1 = randomUUID();
  await fx.query('INSERT INTO tenant_status(tenant_id,slug) VALUES ($1,$2)', [T1, `pu-${sfx}`]);
  await svc.createUser(fx, { tenant_id: T1, user_type: 'staff', display_name: 'owner', phone: `0175${sfx}1`, password: PW, roleKeys: ['owner'] });
});
afterAll(async () => { await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`); await app.close(); await pool.end(); await fx.end(); });

describe('platform users', () => {
  it('lists only platform staff (never center users) with their roles', async () => {
    const root = await tokenOf(`root${sfx}@plat.test`);
    const r: any = await (await call('GET', '/auth/platform/users', root)).json();
    expect(r.data.map((u: any) => u.display_name).sort()).toEqual(['helper', 'padmin', 'root']);
    expect(r.data.every((u: any) => u.user_type === 'platform')).toBe(true);
    expect(r.data.find((u: any) => u.display_name === 'root').roles).toEqual(['super_admin']);
    expect(r.data[0].password_hash).toBeUndefined();
  });

  it('invites a platform admin and a support user; they accept with the code and sign in', async () => {
    const root = await tokenOf(`root${sfx}@plat.test`);
    const c = await call('POST', '/auth/platform/users', root, { display_name: 'New Support', email: `newsup${sfx}@plat.test`, role: 'support' });
    expect(c.status).toBe(201);
    const u: any = await c.json();
    expect(u.status).toBe('invited'); expect(u.roles).toEqual(['support']);
    const otp = (await fx.query(`SELECT payload FROM outbox WHERE event_type='auth.otp.requested' AND payload->>'to'=$1`, [`newsup${sfx}@plat.test`])).rows[0].payload.code;
    expect((await call('POST', '/auth/invite/accept', undefined, { identifier: `newsup${sfx}@plat.test`, otp, password: 'NewSupport123' })).status).toBe(204);
    const login = await call('POST', '/auth/login', undefined, { identifier: `newsup${sfx}@plat.test`, password: 'NewSupport123' });
    expect(login.status).toBe(200);
    expect(((await login.json()) as any).user.user_type).toBe('platform');
    expect((await call('POST', '/auth/platform/users', root, { display_name: 'Dup', email: `newsup${sfx}@plat.test`, role: 'support' })).status).toBe(409);
  });

  it('only an allowed platform role can be given; email or phone is required', async () => {
    const root = await tokenOf(`root${sfx}@plat.test`);
    expect((await call('POST', '/auth/platform/users', root, { display_name: 'Sneaky', email: `x${sfx}@plat.test`, role: 'super_admin' })).status).toBe(400);
    expect((await call('POST', '/auth/platform/users', root, { display_name: 'NoContact', role: 'support' })).status).toBe(422);
  });

  it('platform admins may invite; support and center users may not even read', async () => {
    const padmin = await tokenOf(`padmin${sfx}@plat.test`);
    expect((await call('POST', '/auth/platform/users', padmin, { display_name: 'By Padmin', email: `bp${sfx}@plat.test`, role: 'platform_admin' })).status).toBe(201);
    const helper = await tokenOf(`helper${sfx}@plat.test`);
    expect((await call('GET', '/auth/platform/users', helper)).status).toBe(403);
    expect((await call('POST', '/auth/platform/users', helper, { display_name: 'By Helper', email: `bh${sfx}@plat.test`, role: 'support' })).status).toBe(403);
    const owner = await tokenOf(`0175${sfx}1`);
    expect((await call('GET', '/auth/platform/users', owner)).status).toBe(403);
    expect((await call('GET', '/auth/platform/users')).status).toBe(401);
  });
});
