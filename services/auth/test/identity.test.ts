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
import { PERMISSIONS, SYSTEM_ROLES } from '../src/rbac/catalog';

loadEnv();
// Isolated schema so other suites (which reset public.schema_migrations) and the dev data are never touched.
const SCHEMA = 'idtest';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${SCHEMA}` });
const fx = fixturePool(SCHEMA);
const T1 = randomUUID();
const T2 = randomUUID();
const S1 = randomUUID();
let base = '';
let app: any;
let svc: IdentityService;
let tokens: TokenService;
let verifier: JwtVerifier;
const suffix = Math.floor(Math.random() * 1e6).toString().padStart(6, '0');
const phone = (n: number) => `0171${suffix}${n}`.slice(0, 11); // 11 digits, valid BD mobile
const PW = 'Passw0rd!x';

const post = (p: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const login = (identifier: string, password = PW, extra: object = {}) => post('/auth/login', { identifier, password, return_refresh_token: true, ...extra });

beforeAll(async () => {
  await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await pool.query(`CREATE SCHEMA ${SCHEMA}`);
  await runMigrations(pool, SCHEMA, path.join(__dirname, '..', 'migrations'));
  await seedRbac(pool);
  tokens = await TokenService.create({} as any, fs.mkdtempSync(path.join(os.tmpdir(), 'keys-')));
  verifier = JwtVerifier.fromJwks(tokens.jwks);
  class TestApp {}
  (Module({ imports: [AuthModule.forRoot(verifier), IdentityModule.register(pool, tokens)] }) as any)(TestApp);
  app = await NestFactory.create(TestApp, { logger: false });
  app.useGlobalFilters(new ProblemFilter({ warn() {}, error() {}, info() {}, debug() {} } as any));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.listen(0);
  base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  svc = new IdentityService(pool, tokens);

  await fx.query('INSERT INTO tenant_status(tenant_id,slug,status) VALUES ($1,$2,$3),($4,$5,$6)', [T1, `t1-${suffix}`, 'active', T2, `t2-${suffix}`, 'active']);
  await svc.createUser(fx, { tenant_id: T1, user_type: 'staff', display_name: 'Owner One', phone: phone(1), email: `owner${suffix}@t1.test`, password: PW, roleKeys: ['owner'] });
  await svc.createUser(fx, { tenant_id: T1, user_type: 'teacher', display_name: 'Teacher', phone: phone(2), password: PW, roleKeys: ['teacher'] });
  const g = await svc.createUser(fx, { tenant_id: T1, user_type: 'guardian', display_name: 'Guardian', phone: phone(3), password: PW, roleKeys: ['guardian'] });
  await fx.query('INSERT INTO guardian_links(tenant_id,guardian_user_id,student_id) VALUES ($1,$2,$3)', [T1, g.id, S1]);
  // same phone in two centers
  await svc.createUser(fx, { tenant_id: T1, user_type: 'staff', display_name: 'Shared T1', phone: phone(4), password: PW, roleKeys: ['center_admin'] });
  await svc.createUser(fx, { tenant_id: T2, user_type: 'staff', display_name: 'Shared T2', phone: phone(4), password: PW, roleKeys: ['center_admin'] });
  await svc.createUser(fx, { tenant_id: T1, user_type: 'staff', display_name: 'Locked', phone: phone(5), password: PW, roleKeys: ['receptionist'] });
});

afterAll(async () => {
  await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await app.close();
  await pool.end();
  await fx.end();
});

describe('RBAC seed', () => {
  it('is idempotent and complete', async () => {
    await seedRbac(pool);
    const p = await fx.query('SELECT count(*)::int n FROM permissions');
    const r = await fx.query('SELECT count(*)::int n FROM roles WHERE tenant_id IS NULL AND is_system');
    expect(p.rows[0].n).toBe(PERMISSIONS.length);
    expect(r.rows[0].n).toBe(SYSTEM_ROLES.length);
  });
});

describe('login', () => {
  it('issues a verifiable access token with roles, perms, and sets an httpOnly refresh cookie', async () => {
    const res = await login(phone(1));
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toMatch(/sc_refresh=.*HttpOnly/i);
    const body: any = await res.json();
    const claims = await verifier.verify(body.access_token);
    expect(claims.tenant_id).toBe(T1);
    expect(claims.roles).toEqual(['owner']);
    expect(claims.perms).toContain('fees.*');
    expect(claims.perms).not.toContain('platform.*');
    expect(body.expires_in).toBe(900);
  });

  it('keeps one refresh cookie per app (?app=…) so two apps on one host do not sign each other out', async () => {
    const a = await post('/auth/login?app=admin', { identifier: phone(1), password: PW });
    const p = await post('/auth/login?app=portal', { identifier: phone(1), password: PW });
    expect(a.headers.get('set-cookie')).toMatch(/^sc_refresh_admin=/); expect(p.headers.get('set-cookie')).toMatch(/^sc_refresh_portal=/);
    const cookieOf = (r: Response) => (r.headers.get('set-cookie') ?? '').split(';')[0];
    const send = (q: string, cookie: string) => fetch(base + `/auth/refresh${q}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: '{}' });
    expect((await send('?app=admin', cookieOf(a))).status).toBe(200);
    expect((await send('?app=portal', cookieOf(a))).status).toBe(401);          // the admin cookie is not read as the portal's
  });

  it('accepts email and tenant slug, and normalises phone formats', async () => {
    expect((await login(`OWNER${suffix}@t1.test`)).status).toBe(200);
    expect((await login(`+880${phone(1).slice(1)}`)).status).toBe(200);
    expect((await login(phone(1), PW, { tenant_slug: `t1-${suffix}` })).status).toBe(200);
  });

  it('gives the same generic error for a wrong password and an unknown user', async () => {
    const a: any = await (await login(phone(1), 'wrongpass1')).json();
    const b: any = await (await login('01999999999')).json();
    expect(a.code ?? a.type).toBeDefined();
    expect(JSON.stringify(a).includes('INVALID_CREDENTIALS')).toBe(true);
    expect(JSON.stringify(b).includes('INVALID_CREDENTIALS')).toBe(true);
  });

  it('locks the account after 5 failures, even for the right password', async () => {
    for (let i = 0; i < 5; i++) expect((await login(phone(5), 'badpass123')).status).toBe(401);
    const res = await login(phone(5));
    expect(res.status).toBe(423);
  });

  it('guardian token carries only linked student ids', async () => {
    const body: any = await (await login(phone(3))).json();
    const claims = await verifier.verify(body.access_token);
    expect(claims.user_type).toBe('guardian');
    expect(claims.linked_student_ids).toEqual([S1]);
  });

  it('asks for the center when the identifier exists in several centers', async () => {
    const res = await login(phone(4));
    expect(res.status).toBe(409);
    expect((await login(phone(4), PW, { tenant_id: T2 })).status).toBe(200);
  });

  it('blocks users of a suspended tenant', async () => {
    await fx.query("UPDATE tenant_status SET status='suspended' WHERE tenant_id=$1", [T2]);
    expect((await login(phone(4), PW, { tenant_id: T2 })).status).toBe(403);
    await fx.query("UPDATE tenant_status SET status='active' WHERE tenant_id=$1", [T2]);
  });

  it('plan ended: only the owner signs in (renewal-only token); everyone else gets TENANT_PLAN_ENDED; a manual suspension still blocks the owner', async () => {
    await fx.query("UPDATE tenant_status SET status='suspended', suspended_reason='plan_expired' WHERE tenant_id=$1", [T1]);
    const own = await login(phone(1)); expect(own.status).toBe(200);
    const ob: any = await own.json(); expect(ob.lapsed).toBe(true);
    const c = await verifier.verify(ob.access_token); expect(c.lapsed).toBe(true); expect(c.perms).toEqual(['tenant.profile.read', 'tenant.profile.update']);
    const other = await login(phone(2)); expect(other.status).toBe(403); expect(((await other.json()) as any).code).toBe('TENANT_PLAN_ENDED');
    const rf = await post('/auth/refresh', { refresh_token: ob.refresh_token }); expect(rf.status).toBe(200); expect(((await rf.json()) as any).lapsed).toBe(true);
    await fx.query("UPDATE tenant_status SET suspended_reason='manual' WHERE tenant_id=$1", [T1]);
    const man = await login(phone(1)); expect(man.status).toBe(403); expect(((await man.json()) as any).code).toBe('TENANT_SUSPENDED');
    await fx.query("UPDATE tenant_status SET status='active', suspended_reason=NULL WHERE tenant_id=$1", [T1]);
    const back: any = await (await login(phone(1))).json(); expect(back.lapsed).toBeUndefined();
    expect((await verifier.verify(back.access_token)).lapsed).toBeUndefined();
  });

  it('records login history for successes and failures', async () => {
    const r = await fx.query('SELECT success FROM login_history WHERE identifier = $1', [phone(5)]);
    expect(r.rowCount).toBeGreaterThanOrEqual(5);
    expect(r.rows.every((x) => x.success === false)).toBe(true);
  });
});

describe('refresh rotation + reuse detection', () => {
  it('rotates, and a replayed (stolen) token revokes the whole session', async () => {
    const first: any = await (await login(phone(2))).json();
    const r1 = await post('/auth/refresh', { refresh_token: first.refresh_token });
    expect(r1.status).toBe(200);
    const second: any = await r1.json();
    expect(second.refresh_token).not.toBe(first.refresh_token);

    // replay inside the leeway = a harmless race: refused, session kept
    const race = await post('/auth/refresh', { refresh_token: first.refresh_token });
    expect(race.status).toBe(401);
    expect(JSON.stringify(await race.json())).not.toContain('REFRESH_REUSE_DETECTED');

    // attacker replays the old token after the leeway
    process.env.REFRESH_REUSE_LEEWAY_SECONDS = '0';
    try {
      const replay: any = await (await post('/auth/refresh', { refresh_token: first.refresh_token })).json();
      expect(JSON.stringify(replay)).toContain('REFRESH_REUSE_DETECTED');
    } finally { delete process.env.REFRESH_REUSE_LEEWAY_SECONDS; }

    // the legitimate (newer) token is dead too
    const after = await post('/auth/refresh', { refresh_token: second.refresh_token });
    expect(after.status).toBe(401);
  });

  it('works via the cookie and rejects garbage', async () => {
    const res = await login(phone(2));
    const cookie = res.headers.get('set-cookie')!.split(';')[0];
    expect((await post('/auth/refresh', {}, { cookie })).status).toBe(200);
    expect((await post('/auth/refresh', { refresh_token: 'nope' })).status).toBe(401);
    expect((await post('/auth/refresh', {})).status).toBe(401);
  });
});

describe('me, logout, token safety', () => {
  const me = (token: string) => fetch(base + '/auth/me', { headers: { authorization: `Bearer ${token}` } });

  it('returns the profile; logout revokes the session immediately', async () => {
    const s: any = await (await login(phone(1))).json();
    const ok = await me(s.access_token);
    expect(ok.status).toBe(200);
    expect((await ok.json() as any).roles).toEqual(['owner']);

    const out = await fetch(base + '/auth/logout', { method: 'POST', headers: { authorization: `Bearer ${s.access_token}` } });
    expect(out.status).toBe(204);
    expect((await me(s.access_token)).status).toBe(401);
    expect((await post('/auth/refresh', { refresh_token: s.refresh_token })).status).toBe(401);
  });

  it('rejects missing, tampered and foreign-signed tokens', async () => {
    expect((await fetch(base + '/auth/me')).status).toBe(401);
    const s: any = await (await login(phone(1))).json();
    const [h, p, sig] = s.access_token.split('.');
    const forgedPayload = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, 'base64url').toString()), perms: ['*'] })).toString('base64url');
    expect((await me(`${h}.${forgedPayload}.${sig}`)).status).toBe(401);
    const other = await TokenService.create({} as any, fs.mkdtempSync(path.join(os.tmpdir(), 'keys-')));
    const foreign = await other.signAccess({ sub: randomUUID(), tenant_id: T1, user_type: 'staff', roles: [], perms: ['*'] });
    expect((await me(foreign)).status).toBe(401);
  });

  it('logout-all revokes every session of the user', async () => {
    const a: any = await (await login(phone(1))).json();
    const b: any = await (await login(phone(1))).json();
    await fetch(base + '/auth/logout-all', { method: 'POST', headers: { authorization: `Bearer ${a.access_token}` } });
    expect((await me(b.access_token)).status).toBe(401);
  });

  it('exposes the public key at /.well-known/jwks.json (no private material)', async () => {
    const j: any = await (await fetch(base + '/.well-known/jwks.json')).json();
    expect(j.keys[0].kty).toBe('RSA');
    expect(j.keys[0].d).toBeUndefined();
  });
});
