/**
 * Tenant-isolation suite v1 (task 1.14) for the Auth service.
 * AUTO-DISCOVERS every route and attacks it as a different center. A new endpoint fails this suite until it is
 * classified (public / self / platform / tenant) and — if it writes — given a fixture in BODIES.
 * NOTE: unlike Core, Auth does not use Postgres RLS: isolation here is enforced by `WHERE tenant_id` in code,
 * which is exactly why every route is probed through the API.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import 'reflect-metadata';
import * as path from 'node:path';
import * as os from 'node:os';
import * as fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { Module, RequestMethod, ValidationPipe } from '@nestjs/common';
import { ModulesContainer, NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { fixturePool } from './fx';
import { loadEnv, runMigrations, AuthModule, JwtVerifier, ProblemFilter, IS_PUBLIC } from '../src/lib';
import { TokenService } from '../src/security/tokens';
import { IdentityModule } from '../src/identity/identity.module';
import { IdentityService } from '../src/identity/identity.service';
import { seedRbac } from '../src/rbac/seed';
import { DB, withClaims, withSystem } from '../src/db-schema';
import { withTenant, withTransaction } from '../src/lib';

loadEnv();
const SCHEMA = 'isotest';
DB.schema = SCHEMA;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${SCHEMA}` });
const fx = fixturePool(SCHEMA);
const TA = randomUUID(); const TB = randomUUID();
const sfx = Math.floor(Math.random() * 1e6).toString().padStart(6, '0');
const PW = 'Passw0rd!x';
const METHODS: Record<number, string> = { [RequestMethod.GET]: 'GET', [RequestMethod.POST]: 'POST', [RequestMethod.PUT]: 'PUT', [RequestMethod.PATCH]: 'PATCH', [RequestMethod.DELETE]: 'DELETE' };

/** Public routes are reviewed one by one — add here only with a reason. */
const PUBLIC_ALLOWED = [
  'POST auth/login', 'POST auth/refresh', 'GET .well-known/jwks.json',
  'POST auth/password/forgot', 'POST auth/password/reset', 'POST auth/invite/accept',
  'POST internal/auth/tenants', 'DELETE internal/auth/tenants/:id', 'POST internal/auth/tenants/:id/status', 'POST internal/auth/users', 'POST internal/auth/recipients',   // signed service-to-service API (checked below)
];
/** Act only on the caller's own account/session (no id of another user is accepted) — a center-B call cannot reach A. */
const SELF = ['POST auth/logout', 'POST auth/logout-all', 'GET auth/me', 'POST auth/password/change', 'GET auth/me/login-history', 'GET auth/me/sessions', 'GET auth/me/centers', 'POST auth/switch'];
/** Global, tenant-free data. */
const GLOBAL = ['GET auth/permissions'];

interface Route { method: string; path: string; isPublic: boolean; key: string }
let base = ''; let app: any; let svc: IdentityService; let routes: Route[] = [];
const call = (method: string, p: string, token?: string, body?: unknown) =>
  fetch(base + '/' + p.replace(/^\//, ''), { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (r: Response) => { const t = await r.text(); try { return JSON.parse(t); } catch { return t; } };
const loginToken = async (identifier: string) => (await json(await call('POST', 'auth/login', undefined, { identifier, password: PW, return_refresh_token: true }))).access_token as string;

interface Center { tenant: string; token: string; victimId: string; roleId: string; sessionId: string; ownerRoleId: string; markers: string[] }
let A: Center; let B: Center; let platformToken: string; let sysRole: Record<string, string> = {};

async function makeCenter(label: 'A' | 'B', tenant: string, n: number): Promise<Center> {
  const phone = (k: number) => `0172${sfx}${(n - 1) * 2 + k}`;   // 11 digits: 0172 + 6 + 1
  const mk = async (name: string, k: number, role: string) => (await svc.createUser(fx, { tenant_id: tenant, user_type: 'staff', display_name: `${name} ${label}${sfx}`, phone: phone(k), password: PW, roleKeys: [role] })).id as string;
  await mk('Owner', 1, 'owner'); const victimId = await mk('Victim', 2, 'receptionist');
  const token = await loginToken(phone(1));
  const role = await json(await call('POST', 'auth/roles', token, { name: `Role ${label}${sfx}`, permission_keys: ['users.user.read'] }));
  const vt = await loginToken(phone(2));
  const sess = (await json(await call('GET', 'auth/me/sessions', vt))).data[0].id as string;
  return { tenant, token, victimId, roleId: role.id, sessionId: sess, ownerRoleId: sysRole.owner,
    markers: [tenant, victimId, role.id, sess, `${label}${sfx}`, phone(1), phone(2)] };
}

/** Everything A owns, as stored. B's attacks must not change a byte of it. */
const snapshot = async (c: Center) => {
  const q = async (sql: string) => (await fx.query(sql, [c.tenant])).rows;
  return JSON.stringify({
    users: await q('SELECT * FROM users WHERE tenant_id=$1 ORDER BY id'),
    roles: await q('SELECT * FROM roles WHERE tenant_id=$1 ORDER BY id'),
    role_permissions: await q('SELECT rp.* FROM role_permissions rp JOIN roles r ON r.id=rp.role_id WHERE r.tenant_id=$1 ORDER BY rp.role_id, rp.permission_key'),
    user_roles: await q('SELECT * FROM user_roles WHERE tenant_id=$1 ORDER BY id'),
    sessions: await q('SELECT * FROM sessions WHERE tenant_id=$1 ORDER BY id'),
    tenant_status: await q('SELECT * FROM tenant_status WHERE tenant_id=$1'),
  });
};

const paramFor = (r: Route, a: Center): string => {
  if (r.path.startsWith('auth/users/')) return a.victimId;
  if (r.path.startsWith('auth/roles/')) return a.roleId;
  if (r.path.startsWith('auth/sessions/') || r.path.startsWith('auth/me/sessions/')) return a.sessionId;
  throw new Error(`No isolation fixture for the ':param' in "${r.key}" — add one to paramFor() in test/isolation.test.ts`);
};
const fill = (r: Route, a: Center) => r.path.replace(/:\w+/g, () => encodeURIComponent(paramFor(r, a)));

/** Valid bodies for routes that write. `attack` = the body itself points at A's data, so success is a leak. */
const BODIES: Record<string, (a: Center, b: Center) => { body?: unknown; attack?: boolean }> = {
  'POST auth/roles': () => ({ body: { name: `B role ${sfx}`, permission_keys: [] } }),
  'PATCH auth/roles/:id': () => ({ body: { name: 'hacked' } }),
  'POST auth/users': (a) => ({ body: { user_type: 'staff', display_name: 'Planted by B', phone: `0173${sfx}9`, roles: [{ role_id: a.roleId }] }, attack: true }),   // grant A's custom role from B
  'PATCH auth/users/:id': () => ({ body: { display_name: 'hacked' } }),
  'POST auth/users/:id/suspend': () => ({}),
  'POST auth/users/:id/activate': () => ({}),
  'POST auth/users/:id/reset-password': () => ({}),
  'PUT auth/users/:id/roles': (a, b) => ({ body: { roles: [{ role_id: b.ownerRoleId }] } }),
  'POST auth/platform/users': () => ({ body: { display_name: 'x', email: `p${sfx}@x.test`, password: PW, role_keys: ['super_admin'] } }),
};
const SKIP_BODY = new Set([...PUBLIC_ALLOWED, ...SELF]);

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
  sysRole = Object.fromEntries((await fx.query('SELECT key,id FROM roles WHERE tenant_id IS NULL')).rows.map((r) => [r.key, r.id]));
  await fx.query('INSERT INTO tenant_status(tenant_id,slug) VALUES ($1,$2),($3,$4)', [TA, `iso-a-${sfx}`, TB, `iso-b-${sfx}`]);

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
  A = await makeCenter('A', TA, 1); B = await makeCenter('B', TB, 2);
  await svc.createUser(fx, { tenant_id: null, user_type: 'platform', display_name: 'plat', email: `plat${sfx}@x.test`, password: PW, roleKeys: ['super_admin'] });
  platformToken = await loginToken(`plat${sfx}@x.test`);
});
afterAll(async () => { await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`); await app.close(); await pool.end(); await fx.end(); });

describe('route inventory', () => {
  it('discovers the service routes (guards against the scanner silently finding nothing)', () => {
    expect(routes.length).toBeGreaterThan(30);
    expect(routes.map((r) => r.key)).toContain('GET auth/users/:id');
  });
  it('only reviewed routes are public', () => {
    expect(routes.filter((r) => r.isPublic).map((r) => r.key).sort()).toEqual([...PUBLIC_ALLOWED].sort());
  });
  it('every route with an id or a body is classified or has a fixture (new endpoint? add it)', () => {
    const missing = routes.filter((r) => !r.isPublic && !SELF.includes(r.key) && r.method !== 'GET' && r.method !== 'DELETE' && !BODIES[r.key]).map((r) => r.key);
    expect(missing).toEqual([]);
    for (const k of SELF) expect(routes.map((r) => r.key), `SELF entry ${k} no longer exists`).toContain(k);
  });
});

describe('every protected route', () => {
  const protectedRoutes = () => routes.filter((r) => !r.isPublic);
  const tenantRoutes = () => protectedRoutes().filter((r) => !SELF.includes(r.key) && !GLOBAL.includes(r.key) && !r.path.startsWith('auth/platform/'));

  it('rejects a request without a token (401)', async () => {
    for (const r of protectedRoutes()) {
      const res = await call(r.method, fill(r, A), undefined, r.method === 'GET' ? undefined : (BODIES[r.key]?.(A, B).body ?? {}));
      expect(res.status, r.key).toBe(401);
    }
  });

  it('the internal service-to-service API refuses unsigned callers', async () => {
    for (const r of routes.filter((x) => x.path.startsWith('internal/'))) {
      const res = await call(r.method, r.path.replace(':id', A.tenant), undefined, {});
      expect([401, 403], r.key).toContain(res.status);
    }
  });

  it('platform routes refuse any center token (403)', async () => {
    for (const r of protectedRoutes().filter((x) => x.path.startsWith('auth/platform/'))) {
      const res = await call(r.method, r.path, B.token, BODIES[r.key]?.(A, B).body);
      expect(res.status, r.key).toBe(403);
    }
  });

  it('center routes refuse a platform token that has no center', async () => {
    for (const r of tenantRoutes()) {
      const res = await call(r.method, fill(r, A), platformToken, BODIES[r.key]?.(A, B).body);
      expect(res.status, r.key).toBeGreaterThanOrEqual(400);
      expect(res.status, r.key).toBeLessThan(500);
    }
  });

  it('center B cannot read, change or learn about center A through ANY route — and A is left untouched', async () => {
    const before = await snapshot(A);
    const failures: string[] = [];
    for (const r of [...tenantRoutes(), ...protectedRoutes().filter((x) => GLOBAL.includes(x.key)), ...protectedRoutes().filter((x) => x.key === 'DELETE auth/me/sessions/:id')]) {
      const f = BODIES[r.key]?.(A, B) ?? {};
      const hasParam = r.path.includes(':');
      const res = await call(r.method, fill(r, A), B.token, f.body);
      const text = await res.text();
      if ((hasParam || f.attack) && res.status < 400) failures.push(`${r.key} → ${res.status} (B reached A's data)`);
      if (res.status >= 500) failures.push(`${r.key} → ${res.status} (server error)`);
      const leaked = A.markers.filter((m) => text.includes(m));
      if (leaked.length) failures.push(`${r.key} leaked ${leaked.join(', ')}`);
    }
    // list endpoints (no id) must not contain A either — covered by the marker scan above
    expect(failures).toEqual([]);
    expect(await snapshot(A)).toBe(before);
  });

  it('self routes only ever show the caller (B\'s /me, sessions and history contain nothing of A)', async () => {
    for (const p of ['auth/me', 'auth/me/sessions', 'auth/me/login-history']) {
      const t = await (await call('GET', p, B.token)).text();
      expect(A.markers.filter((m) => t.includes(m)), p).toEqual([]);
    }
  });

  it('the same calls made by A itself do work (the attack above is not failing for the wrong reason)', async () => {
    expect((await call('GET', `auth/users/${A.victimId}`, A.token)).status).toBe(200);
    expect((await call('PATCH', `auth/roles/${A.roleId}`, A.token, { name: `Role A ${sfx} v2` })).status).toBe(200);
    const sessions = await json(await call('GET', 'auth/sessions', A.token));
    expect(sessions.data.some((s: any) => s.id === A.sessionId)).toBe(true);
    expect((await json(await call('GET', 'auth/users', A.token))).data.length).toBeGreaterThanOrEqual(2);
  });
});

describe('database level (Row-Level Security — migration 0003)', () => {
  const TENANT_TABLES = ['users', 'user_roles', 'sessions', 'login_history', 'otp_codes', 'guardian_links', 'tenant_status', 'roles', 'role_permissions'];
  const countIn = async (tenant: string, table: string, where = 'true') => (await withTenant(pool, tenant, (db) => db.query(`SELECT count(*)::int n FROM ${table} WHERE ${where}`))).rows[0].n as number;

  it('every table with tenant data (found automatically) has RLS enabled, forced, and a policy', async () => {
    const t = await pool.query(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
              (SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid)::int AS policies
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = $1 AND c.relkind = 'r'
          AND EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = n.nspname AND k.table_name = c.relname AND k.column_name = 'tenant_id')`, [SCHEMA]);
    const exempt = ['outbox'];                       // infrastructure (queue of events), no tenant-facing reads
    const rows = [...t.rows, ...(await pool.query(`SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity, (SELECT count(*) FROM pg_policy p WHERE p.polrelid=c.oid)::int AS policies FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND c.relname='role_permissions'`, [SCHEMA])).rows];
    const bad = rows.filter((r) => !exempt.includes(r.relname) && !(r.relrowsecurity && r.relforcerowsecurity && r.policies > 0)).map((r) => r.relname);
    expect(bad).toEqual([]);
    for (const tbl of TENANT_TABLES) expect(rows.map((r) => r.relname), tbl).toContain(tbl);
  });

  it('code outside any scope sees NO rows at all (fails closed)', async () => {
    for (const tbl of TENANT_TABLES.filter((t) => !['roles', 'role_permissions'].includes(t))) {
      const r = await withTransaction(pool, (db) => db.query(`SELECT count(*)::int n FROM ${tbl}`));
      expect(r.rows[0].n, tbl).toBe(0);
    }
    // the only thing visible without a scope: the read-only, tenant-level role templates (no tenant data in them)
    const roles = (await withTransaction(pool, (db) => db.query('SELECT tenant_id, scope FROM roles'))).rows;
    expect(roles.every((r) => r.tenant_id === null && r.scope === 'tenant')).toBe(true);
    const orphan = await withTransaction(pool, (db) => db.query('SELECT count(*)::int n FROM role_permissions rp JOIN roles r ON r.id=rp.role_id WHERE r.tenant_id IS NOT NULL'));
    expect(orphan.rows[0].n).toBe(0);
  });

  it("with B's scope, B sees none of A's rows in any table, and a raw unfiltered query still can't reach A", async () => {
    for (const tbl of TENANT_TABLES.filter((t) => !['role_permissions'].includes(t))) {
      const rows = (await withTenant(pool, B.tenant, (db) => db.query(`SELECT * FROM ${tbl}`))).rows;       // NO WHERE tenant_id on purpose
      expect(JSON.stringify(rows), tbl).not.toContain(A.tenant);
    }
    expect(await countIn(B.tenant, 'users', `id = '${A.victimId}'`)).toBe(0);
    expect(await countIn(B.tenant, 'sessions', `id = '${A.sessionId}'`)).toBe(0);
    expect(await countIn(B.tenant, 'roles', `id = '${A.roleId}'`)).toBe(0);
    expect(await countIn(B.tenant, 'role_permissions', `role_id = '${A.roleId}'`)).toBe(0);
  });

  it("B cannot write into, change or delete A's rows even with a hand-written query", async () => {
    await expect(withTenant(pool, B.tenant, (db) => db.query(`INSERT INTO login_history(tenant_id,identifier,success) VALUES ($1,'x',true)`, [A.tenant]))).rejects.toThrow(/row-level security/);
    await expect(withTenant(pool, B.tenant, (db) => db.query(`INSERT INTO roles(tenant_id,key,name) VALUES ($1,'evil','Evil')`, [A.tenant]))).rejects.toThrow(/row-level security/);
    const u = await withTenant(pool, B.tenant, (db) => db.query(`UPDATE users SET display_name='hacked' WHERE id=$1`, [A.victimId]));
    const d = await withTenant(pool, B.tenant, (db) => db.query(`DELETE FROM sessions WHERE id=$1`, [A.sessionId]));
    const rp = await withTenant(pool, B.tenant, (db) => db.query(`DELETE FROM role_permissions WHERE role_id=$1`, [A.roleId]));
    expect([u.rowCount, d.rowCount, rp.rowCount]).toEqual([0, 0, 0]);
    expect((await fx.query('SELECT display_name FROM users WHERE id=$1', [A.victimId])).rows[0].display_name).not.toBe('hacked');
  });

  it('a center can READ the tenant-level system role templates but never change them, and cannot see platform roles', async () => {
    const tpl = await withTenant(pool, A.tenant, (db) => db.query(`SELECT key FROM roles WHERE tenant_id IS NULL`));
    expect(tpl.rowCount).toBeGreaterThan(0);
    expect(tpl.rows.map((r) => r.key)).not.toContain('super_admin');
    const up = await withTenant(pool, A.tenant, (db) => db.query(`UPDATE roles SET name='pwned' WHERE tenant_id IS NULL`));
    const del = await withTenant(pool, A.tenant, (db) => db.query(`DELETE FROM roles WHERE tenant_id IS NULL`));
    expect([up.rowCount, del.rowCount]).toEqual([0, 0]);
    await expect(withTenant(pool, A.tenant, (db) => db.query(`INSERT INTO roles(tenant_id,key,name) VALUES (NULL,'sneaky','Sneaky')`))).rejects.toThrow(/row-level security/);
    await expect(withTenant(pool, A.tenant, (db) => db.query(`INSERT INTO role_permissions(role_id,permission_key) VALUES ($1,'users.user.read')`, [sysRole.owner]))).rejects.toThrow(/row-level security/);
  });

  it('platform scope sees only center-less rows (platform users), never a center\'s users or sessions', async () => {
    const claims = { sub: 'x', tenant_id: null, user_type: 'platform', perms: [] } as any;
    const seen = await withClaims(pool, claims, async (db) => ({
      users: (await db.query('SELECT tenant_id FROM users')).rows,
      sessions: (await db.query('SELECT tenant_id FROM sessions')).rows,
      status: (await db.query('SELECT 1 FROM tenant_status')).rowCount,
    }));
    expect(seen.users.length).toBeGreaterThan(0);
    expect(seen.users.every((r: any) => r.tenant_id === null)).toBe(true);
    expect(seen.sessions.every((r: any) => r.tenant_id === null)).toBe(true);
    expect(seen.status).toBe(0);
    await expect(withClaims(pool, { sub: 'x', tenant_id: null, user_type: 'staff', perms: [] } as any, async () => 1)).rejects.toThrow();   // a center-less non-platform token gets no scope at all
  });

  it('system scope (login/OTP/provisioning only) can reach every center — and only code that opts in can use it', async () => {
    const n = await withSystem(pool, async (db) => (await db.query(`SELECT count(DISTINCT tenant_id)::int n FROM users WHERE tenant_id IS NOT NULL`)).rows[0].n);
    expect(n).toBeGreaterThanOrEqual(2);
  });
});
