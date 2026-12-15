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
const SCHEMA = 'admtest';
DB.schema = SCHEMA;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${SCHEMA}` });
const fx = fixturePool(SCHEMA);
const T1 = randomUUID(); const T2 = randomUUID();
const sfx = Math.floor(Math.random() * 1e6).toString().padStart(6, '0');
const ph = (n: number) => `0172${sfx}${n}`;
const PW = 'Passw0rd!x';
let base = ''; let app: any; let svc: IdentityService; let roleId: Record<string, string> = {};
const ids: Record<string, string> = {};

const call = (method: string, p: string, token?: string, body?: unknown) =>
  fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (r: Response) => (r.status === 204 ? null : r.json()) as Promise<any>;
const login = async (identifier: string, password = PW, extra: object = {}) => {
  const r = await call('POST', '/auth/login', undefined, { identifier, password, return_refresh_token: true, ...extra });
  return { status: r.status, body: await json(r) };
};
const tokenOf = async (identifier: string, extra: object = {}) => (await login(identifier, PW, extra)).body.access_token as string;
const lastOtp = async (to: string) => {
  const r = await fx.query(`SELECT payload FROM outbox WHERE event_type='auth.otp.requested' AND payload->>'to' = $1 ORDER BY occurred_at DESC LIMIT 1`, [to]);
  return r.rows[0]?.payload as any;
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

  roleId = Object.fromEntries((await fx.query('SELECT key,id FROM roles WHERE tenant_id IS NULL')).rows.map((r) => [r.key, r.id]));
  await fx.query('INSERT INTO tenant_status(tenant_id,slug) VALUES ($1,$2),($3,$4)', [T1, `a-${sfx}`, T2, `b-${sfx}`]);
  const mk = async (key: string, tenant: string, type: string, n: number, role: string) => { ids[key] = (await svc.createUser(fx, { tenant_id: tenant, user_type: type, display_name: key, phone: ph(n), password: PW, roleKeys: [role] })).id; };
  await mk('owner1', T1, 'staff', 1, 'owner');
  await mk('teacher1', T1, 'teacher', 2, 'teacher');
  await mk('owner2', T2, 'staff', 3, 'owner');
  await mk('target', T1, 'staff', 4, 'receptionist');
  await mk('victim', T1, 'staff', 5, 'receptionist');
  await svc.createUser(fx, { tenant_id: null, user_type: 'platform', display_name: 'plat', email: `plat${sfx}@x.test`, password: PW, roleKeys: ['super_admin'] });
});
afterAll(async () => { await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`); await app.close(); await pool.end(); await fx.end(); });

// ---------------------------------------------------------------- 1.3
describe('1.3 forgot / reset password (OTP)', () => {
  it('forgot answers 202 for known and unknown accounts alike; only the known one gets a code', async () => {
    const a = await call('POST', '/auth/password/forgot', undefined, { identifier: ph(5) });
    const b = await call('POST', '/auth/password/forgot', undefined, { identifier: '01999990000' });
    expect(a.status).toBe(202); expect(b.status).toBe(202);
    expect(await a.json()).toEqual(await b.json());
    const otp = await lastOtp('+88' + ph(5));
    expect(otp.code).toMatch(/^\d{6}$/);
    expect(await lastOtp('+8801999990000')).toBeUndefined();
    const row = (await fx.query(`SELECT code_hash FROM otp_codes ORDER BY created_at DESC LIMIT 1`)).rows[0];
    expect(row.code_hash).not.toContain(otp.code);          // stored hashed
  });

  it('the code event carries what Notify needs for a proper email: name, account type, center code, email', async () => {
    const r = await fx.query(`SELECT payload FROM outbox WHERE event_type='auth.otp.requested' AND payload->>'to' = $1 ORDER BY occurred_at DESC LIMIT 1`, ['+88' + ph(5)]);
    expect(r.rows[0]?.payload).toMatchObject({ user_type: 'staff', tenant_slug: `a-${sfx}` });
    expect(typeof r.rows[0].payload.display_name).toBe('string');
  });

  it('wrong codes are counted; after 5 failures even the right code is dead', async () => {
    await call('POST', '/auth/password/forgot', undefined, { identifier: ph(4) });
    const good = (await lastOtp('+88' + ph(4))).code;
    const bad = good === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      const r = await call('POST', '/auth/password/reset', undefined, { identifier: ph(4), otp: bad, new_password: 'NewPassw0rd1' });
      expect(r.status).toBe(400);
    }
    const r = await call('POST', '/auth/password/reset', undefined, { identifier: ph(4), otp: good, new_password: 'NewPassw0rd1' });
    expect(r.status).toBe(400);
    expect((await login(ph(4))).status).toBe(200); // password unchanged
  });

  it('resets the password, signs out every session, and the code works once', async () => {
    const s = await login(ph(5));
    await call('POST', '/auth/password/forgot', undefined, { identifier: ph(5) });
    const code = (await lastOtp('+88' + ph(5))).code;
    const weak = await call('POST', '/auth/password/reset', undefined, { identifier: ph(5), otp: code, new_password: 'onlyletters' });
    expect(weak.status).toBe(422);
    const ok = await call('POST', '/auth/password/reset', undefined, { identifier: ph(5), otp: code, new_password: 'BrandNew123' });
    expect(ok.status).toBe(204);
    expect((await login(ph(5))).status).toBe(401);
    expect((await login(ph(5), 'BrandNew123')).status).toBe(200);
    expect((await call('POST', '/auth/refresh', undefined, { refresh_token: s.body.refresh_token })).status).toBe(401);
    expect((await call('POST', '/auth/password/reset', undefined, { identifier: ph(5), otp: code, new_password: 'Another123x' })).status).toBe(400);
    await fx.query('UPDATE users SET password_hash=(SELECT password_hash FROM users WHERE id=$1) WHERE id=$2', [ids.owner1, ids.victim]); // restore PW
  });

  it('expired codes are rejected', async () => {
    await call('POST', '/auth/password/forgot', undefined, { identifier: ph(2) });
    const code = (await lastOtp('+88' + ph(2))).code;
    await fx.query(`UPDATE otp_codes SET expires_at = now() - interval '1 minute' WHERE user_id=$1`, [ids.teacher1]);
    expect((await call('POST', '/auth/password/reset', undefined, { identifier: ph(2), otp: code, new_password: 'Whatever123' })).status).toBe(400);
  });

  it('throttles code requests to 5 per hour per user', async () => {
    for (let i = 0; i < 8; i++) await call('POST', '/auth/password/forgot', undefined, { identifier: ph(3) });
    const n = (await fx.query(`SELECT count(*)::int n FROM otp_codes WHERE user_id=$1`, [ids.owner2])).rows[0].n;
    expect(n).toBe(5);
  });

  it('change password: wrong current → 401; success keeps this session, drops the others', async () => {
    const a = await login(ph(1)); const b = await login(ph(1));
    const bad = await call('POST', '/auth/password/change', a.body.access_token, { current_password: 'nope12345', new_password: 'Changed123x' });
    expect(bad.status).toBe(401);
    const ok = await call('POST', '/auth/password/change', a.body.access_token, { current_password: PW, new_password: 'Changed123x' });
    expect(ok.status).toBe(204);
    expect((await call('GET', '/auth/me', a.body.access_token)).status).toBe(200);
    expect((await call('GET', '/auth/me', b.body.access_token)).status).toBe(401);
    await call('POST', '/auth/password/change', a.body.access_token, { current_password: 'Changed123x', new_password: PW });
  });
});

// ---------------------------------------------------------------- 1.4
describe('1.4 roles & users', () => {
  let owner: string; let customId = ''; let managerRoleId = '';
  beforeAll(async () => { owner = await tokenOf(ph(1)); });

  it('permission catalog is grouped and hides platform permissions', async () => {
    const r = await json(await call('GET', '/auth/permissions', owner));
    const modules = r.data.map((m: any) => m.module);
    expect(modules).toContain('fees'); expect(modules).not.toContain('platform');
  });

  it('role list shows tenant system roles only', async () => {
    const r = await json(await call('GET', '/auth/roles', owner));
    const keys = r.data.map((x: any) => x.key);
    expect(keys).toContain('owner'); expect(keys).toContain('teacher');
    expect(keys).not.toContain('super_admin');
  });

  it('creates a custom role and validates permission keys', async () => {
    const ok = await call('POST', '/auth/roles', owner, { name: 'Fee Viewer', permission_keys: ['fees.invoice.read', 'fees.payment.read'] });
    expect(ok.status).toBe(201);
    customId = (await ok.json() as any).id;
    expect((await call('POST', '/auth/roles', owner, { name: 'Fee Viewer', permission_keys: ['fees.invoice.read'] })).status).toBe(409);
    expect((await call('POST', '/auth/roles', owner, { name: 'Bad', permission_keys: ['nope.nothing.read'] })).status).toBe(422);
    expect((await call('POST', '/auth/roles', owner, { name: 'Evil', permission_keys: ['platform.tenant.read'] })).status).toBe(422);
    expect((await call('POST', '/auth/roles', owner, { name: 'Evil2', permission_keys: ['*'] })).status).toBe(422);
  });

  it('a custom role really limits access', async () => {
    const set = await call('PUT', `/auth/users/${ids.target}/roles`, owner, { roles: [{ role_id: customId }] });
    expect(set.status).toBe(200);
    const t = await tokenOf(ph(4));
    const me = await json(await call('GET', '/auth/me', t));
    expect(me.perms).toEqual(['fees.invoice.read', 'fees.payment.read']);
    expect((await call('GET', '/auth/users', t)).status).toBe(403);        // no users.user.read
    expect((await call('GET', '/auth/roles', t)).status).toBe(403);
  });

  it('system roles are read-only; roles in use cannot be deleted; unused ones can', async () => {
    expect((await call('PATCH', `/auth/roles/${roleId.teacher}`, owner, { name: 'xx' })).status).toBe(403);
    expect((await call('DELETE', `/auth/roles/${roleId.teacher}`, owner)).status).toBe(403);
    expect((await call('DELETE', `/auth/roles/${customId}`, owner)).status).toBe(409);
    const tmp = await json(await call('POST', '/auth/roles', owner, { name: 'Temp', permission_keys: ['attendance.record.read'] }));
    expect((await call('PATCH', `/auth/roles/${tmp.id}`, owner, { permission_keys: ['attendance.record.read', 'attendance.record.create'] })).status).toBe(200);
    expect((await call('DELETE', `/auth/roles/${tmp.id}`, owner)).status).toBe(204);
  });

  it('prevents privilege escalation (granting or assigning more than you hold)', async () => {
    const m = await json(await call('POST', '/auth/roles', owner, { name: 'Role Manager', permission_keys: ['users.role.*', 'users.user.read'] }));
    managerRoleId = m.id;
    await call('PUT', `/auth/users/${ids.victim}/roles`, owner, { roles: [{ role_id: managerRoleId }] });
    const mgr = await tokenOf(ph(5));
    // cannot create a role holding permissions it lacks
    const esc = await call('POST', '/auth/roles', mgr, { name: 'Sneaky', permission_keys: ['fees.invoice.create'] });
    expect(esc.status).toBe(403); expect((await esc.json() as any).code).toBe('PRIVILEGE_ESCALATION');
    // cannot make anyone an owner
    const own = await call('PUT', `/auth/users/${ids.teacher1}/roles`, mgr, { roles: [{ role_id: roleId.owner }] });
    expect(own.status).toBe(403);
    // allowed: a role within its own permissions
    expect((await call('POST', '/auth/roles', mgr, { name: 'Narrow', permission_keys: ['users.user.read'] })).status).toBe(201);
  });

  it('invites a new staff member: invited → accept code → can sign in', async () => {
    const created = await call('POST', '/auth/users', owner, { user_type: 'staff', display_name: 'New Hire', phone: ph(6), roles: [{ role_id: roleId.receptionist }] });
    expect(created.status).toBe(201);
    const u: any = await created.json();
    expect(u.status).toBe('invited'); expect(u.roles).toEqual(['receptionist']);
    expect((await call('POST', '/auth/users', owner, { user_type: 'staff', display_name: 'Dup', phone: ph(6), roles: [] })).status).toBe(409);
    expect((await login(ph(6), 'Whatever123')).status).toBe(401);
    const code = (await lastOtp('+88' + ph(6))).code;
    expect((await call('POST', '/auth/invite/accept', undefined, { identifier: ph(6), otp: '123456'.replace(code, '654321'), password: 'Hired12345' })).status).toBe(400);
    expect((await call('POST', '/auth/invite/accept', undefined, { identifier: ph(6), otp: code, password: 'Hired12345' })).status).toBe(204);
    expect((await login(ph(6), 'Hired12345')).status).toBe(200);
  });

  it('lists users with filters and pagination, only for this center', async () => {
    const all = await json(await call('GET', '/auth/users?limit=2&page=1', owner));
    expect(all.data).toHaveLength(2); expect(all.meta.total).toBeGreaterThanOrEqual(5);
    expect(all.data.every((x: any) => x.tenant_id === T1)).toBe(true);
    expect(all.data[0].password_hash).toBeUndefined();
    const t = await json(await call('GET', '/auth/users?type=teacher', owner));
    expect(t.data.map((x: any) => x.display_name)).toEqual(['teacher1']);
    const q = await json(await call('GET', `/auth/users?q=${ph(2).slice(5)}`, owner));
    expect(q.data.some((x: any) => x.id === ids.teacher1)).toBe(true);
  });

  it('is tenant-isolated: another center’s users look non-existent', async () => {
    for (const [m, p, b] of [['GET', '', undefined], ['PATCH', '', { display_name: 'xx' }], ['POST', '/suspend', undefined], ['PUT', '/roles', { roles: [] }], ['POST', '/reset-password', undefined]] as const) {
      const r = await call(m, `/auth/users/${ids.owner2}${p}`, owner, b);
      expect(r.status, `${m}${p}`).toBe(404);
    }
    const o2 = await tokenOf(ph(3));
    expect((await call('GET', `/auth/users/${ids.owner1}`, o2)).status).toBe(404);
  });

  it('suspend blocks login and kills sessions; activate restores; guards for self and last owner', async () => {
    const t = await login(ph(2));
    const s = await json(await call('POST', `/auth/users/${ids.teacher1}/suspend`, owner));
    expect(s.status).toBe('suspended');
    expect((await call('GET', '/auth/me', t.body.access_token)).status).toBe(401);
    expect((await login(ph(2))).status).toBe(403);
    expect((await call('POST', `/auth/users/${ids.teacher1}/activate`, owner)).status).toBe(200);
    expect((await login(ph(2))).status).toBe(200);
    expect((await call('POST', `/auth/users/${ids.owner1}/suspend`, owner)).status).toBe(422);          // self
    const strip = await call('PUT', `/auth/users/${ids.owner1}/roles`, owner, { roles: [{ role_id: roleId.teacher }] });
    expect(strip.status).toBe(422);                                                                      // last owner keeps owner role
  });

  it('admin reset sends a code and signs the user out', async () => {
    const t = await login(ph(2));
    expect((await call('POST', `/auth/users/${ids.teacher1}/reset-password`, owner)).status).toBe(202);
    expect((await call('GET', '/auth/me', t.body.access_token)).status).toBe(401);
    expect(await lastOtp('+88' + ph(2))).toBeTruthy();
  });

  it('platform users and teachers cannot use tenant admin endpoints', async () => {
    const plat = await tokenOf(`plat${sfx}@x.test`);
    expect((await call('GET', '/auth/users', plat)).status).toBe(403);
    const teacher = await tokenOf(ph(2));
    expect((await call('GET', '/auth/users', teacher)).status).toBe(403);
    expect((await call('POST', '/auth/roles', teacher, { name: 'x', permission_keys: [] })).status).toBe(403);
  });
});

// ---------------------------------------------------------------- 1.5
describe('1.5 sessions & login history', () => {
  it('lists my devices, marks the current one, and revokes another device', async () => {
    const a = await login(ph(2)); const b = await login(ph(2));
    const list = await json(await call('GET', '/auth/me/sessions', a.body.access_token));
    expect(list.data.length).toBeGreaterThanOrEqual(2);
    expect(list.data.filter((s: any) => s.current)).toHaveLength(1);
    const other = list.data.find((s: any) => !s.current);
    // find b's session specifically
    const bSid = JSON.parse(Buffer.from(b.body.access_token.split('.')[1], 'base64url').toString()).sid;
    expect((await call('DELETE', `/auth/me/sessions/${bSid}`, a.body.access_token)).status).toBe(204);
    expect((await call('POST', '/auth/refresh', undefined, { refresh_token: b.body.refresh_token })).status).toBe(401);
    expect((await call('GET', '/auth/me', b.body.access_token)).status).toBe(401);
    expect((await call('DELETE', `/auth/me/sessions/${randomUUID()}`, a.body.access_token)).status).toBe(404);
    expect(other).toBeTruthy();
  });

  it('shows only the latest 3 devices (this one always included), for me and center-wide', async () => {
    const first = await login(ph(2));
    for (let i = 0; i < 4; i++) await login(ph(2));
    const mine = await json(await call('GET', '/auth/me/sessions', first.body.access_token));
    expect(mine.data).toHaveLength(3);
    expect(mine.data.filter((s: any) => s.current)).toHaveLength(1);
    const owner = await tokenOf(ph(1));
    const all = await json(await call('GET', '/auth/sessions?limit=100', owner));
    const per = new Map<string, number>();
    for (const s of all.data) per.set(s.user_id, (per.get(s.user_id) ?? 0) + 1);
    expect(Math.max(...per.values())).toBeLessThanOrEqual(3);
  });

  it('cannot revoke someone else’s session through the personal endpoint', async () => {
    const mine = await login(ph(2));
    const theirs = await login(ph(1));
    const sid = JSON.parse(Buffer.from(theirs.body.access_token.split('.')[1], 'base64url').toString()).sid;
    expect((await call('DELETE', `/auth/me/sessions/${sid}`, mine.body.access_token)).status).toBe(404);
    expect((await call('GET', '/auth/me', theirs.body.access_token)).status).toBe(200);
  });

  it('shows my login history (successes and failures)', async () => {
    await login(ph(2), 'wrongpass1');
    const t = await tokenOf(ph(2));
    const h = await json(await call('GET', '/auth/me/login-history', t));
    expect(h.data.some((x: any) => x.success === false)).toBe(true);
    expect(h.data.some((x: any) => x.success === true)).toBe(true);
  });

  it('center-wide history/sessions need users.audit.read and never leak other centers', async () => {
    const owner = await tokenOf(ph(1));
    const hist = await json(await call('GET', '/auth/login-history?limit=50', owner));
    expect(hist.data.length).toBeGreaterThan(0);
    expect(hist.data.every((x: any) => x.identifier !== '+88' + ph(3) && x.identifier !== ph(3))).toBe(true);
    // newest-first cursor walk: no repeats, no gaps, ends with has_more=false
    const seen = new Set<string>(); let cur = ''; let pages = 0;
    for (;;) {
      const r = await json(await call('GET', `/auth/login-history?paging=cursor&limit=2${cur ? '&cursor=' + cur : ''}`, owner));
      for (const x of r.data) { expect(seen.has(x.id)).toBe(false); seen.add(x.id); }
      pages++;
      if (!r.meta.has_more) break;
      cur = r.meta.next_cursor;
      if (pages > 200) throw new Error('cursor did not end');
    }
    expect(seen.size).toBeGreaterThanOrEqual(hist.data.length);
    expect((await call('GET', '/auth/login-history?paging=cursor&cursor=zzz', owner)).status).toBe(422);
    const failed = await json(await call('GET', '/auth/login-history?success=false', owner));
    expect(failed.data.every((x: any) => x.success === false)).toBe(true);
    const ses = await json(await call('GET', '/auth/sessions', owner));
    expect(ses.data.every((x: any) => x.user_id !== ids.owner2)).toBe(true);
    const teacher = await tokenOf(ph(2));
    expect((await call('GET', '/auth/login-history', teacher)).status).toBe(403);
    expect((await call('GET', '/auth/sessions', teacher)).status).toBe(403);
  });

  it('an admin can revoke a session in their center but not in another', async () => {
    const owner = await tokenOf(ph(1));
    const victim = await login(ph(2));
    const sid = JSON.parse(Buffer.from(victim.body.access_token.split('.')[1], 'base64url').toString()).sid;
    expect((await call('DELETE', `/auth/sessions/${sid}`, owner)).status).toBe(204);
    expect((await call('GET', '/auth/me', victim.body.access_token)).status).toBe(401);
    const foreign = await login(ph(3));
    const fsid = JSON.parse(Buffer.from(foreign.body.access_token.split('.')[1], 'base64url').toString()).sid;
    expect((await call('DELETE', `/auth/sessions/${fsid}`, owner)).status).toBe(404);
    expect((await call('GET', '/auth/me', foreign.body.access_token)).status).toBe(200);
  });
});
