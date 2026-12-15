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
import { loadEnv, runMigrations, AuthModule, JwtVerifier, ProblemFilter, signRequest, dispatchEvent } from '../src/lib';
import { TokenService } from '../src/security/tokens';
import { IdentityModule } from '../src/identity/identity.module';
import { IdentityService } from '../src/identity/identity.service';
import { linkHandlers } from '../src/identity/link-events';
import { seedRbac } from '../src/rbac/seed';
import { DB } from '../src/db-schema';

loadEnv();
const SCHEMA = 'glinktest';
DB.schema = SCHEMA;
process.env.INTERNAL_KEYS = JSON.stringify({ core: 'test-core-secret' });
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${SCHEMA}` });
const fx = fixturePool(SCHEMA);
let base = ''; let app: any; let svc: IdentityService;
const sfx = Math.floor(Math.random() * 1e6).toString().padStart(6, '0');
const T1 = randomUUID(); const T2 = randomUUID();
const ph = (n: number) => `0172${sfx}${n}`.slice(0, 11);

const internal = (body: unknown, secret = 'test-core-secret') => {
  const payload = JSON.stringify(body); const p = '/internal/auth/users';
  return fetch(base + p, { method: 'POST', body: payload, headers: { 'content-type': 'application/json', ...signRequest(secret, 'core', 'POST', p, payload) } });
};
const inv = (o: object = {}) => ({ tenant_id: T1, user_type: 'guardian', profile_ref_id: randomUUID(), display_name: 'Rahim Uddin', phone: ph(1), ...o });
const evt = (type: string, tenant: string, payload: object, at = new Date()) => ({ event_id: randomUUID(), type, version: 1, tenant_id: tenant, occurred_at: at.toISOString(), actor: null, request_id: null, payload });
const send = (e: any) => dispatchEvent(pool, 'auth', linkHandlers, e, undefined, SCHEMA);
const links = async (uid: string) => (await fx.query('SELECT student_id, active FROM guardian_links WHERE guardian_user_id=$1 ORDER BY student_id', [uid])).rows;

beforeAll(async () => {
  await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await pool.query(`CREATE SCHEMA ${SCHEMA}`);
  await runMigrations(pool, SCHEMA, path.join(__dirname, '..', 'migrations'));
  await seedRbac(pool);
  const tokens = await TokenService.create({} as any, fs.mkdtempSync(path.join(os.tmpdir(), 'keys-')));
  svc = new IdentityService(pool, tokens);
  class T {}
  (Module({ imports: [AuthModule.forRoot(JwtVerifier.fromJwks(tokens.jwks)), IdentityModule.register(pool, tokens)] }) as any)(T);
  app = await NestFactory.create(T, { logger: false, rawBody: true });
  app.useGlobalFilters(new ProblemFilter({ warn() {}, error() {}, info() {}, debug() {} } as any));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.listen(0);
  base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  await fx.query('INSERT INTO tenant_status(tenant_id,slug,status) VALUES ($1,$2,$3),($4,$5,$6)', [T1, `g1-${sfx}`, 'active', T2, `g2-${sfx}`, 'active']);
  // the tenant's own copies of the tenant-level roles (what provisioning does)
  for (const t of [T1, T2]) await fx.query(`INSERT INTO roles(tenant_id,key,name,is_system) SELECT $1,key,name,true FROM roles WHERE tenant_id IS NULL AND key IN ('guardian','teacher')`, [t]);
});
afterAll(async () => { await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`); await app.close(); await pool.end(); await fx.end(); });

describe('inviting a guardian or teacher (called by Core)', () => {
  it('refuses unsigned or wrongly signed calls', async () => {
    expect((await fetch(base + '/internal/auth/users', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(inv()) })).status).toBe(401);
    expect((await internal(inv(), 'wrong')).status).toBe(401);
  });

  it('creates an invited login with the right type and role, tied to the Core record', async () => {
    const body = inv({ phone: ph(2), email: `g${sfx}@x.test` });
    const r = await internal(body);
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j).toMatchObject({ status: 'invited', resent: false });
    const u = (await fx.query('SELECT user_type, status, profile_ref_id, tenant_id, password_hash FROM users WHERE id=$1', [j.user_id])).rows[0];
    expect(u).toMatchObject({ user_type: 'guardian', status: 'invited', profile_ref_id: body.profile_ref_id, tenant_id: T1, password_hash: null });
    const role = (await fx.query('SELECT r.key FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=$1', [j.user_id])).rows;
    expect(role.map((x) => x.key)).toEqual(['guardian']);
    const ev = (await fx.query("SELECT payload FROM outbox WHERE event_type='auth.otp.requested' AND payload->>'user_id'=$1", [j.user_id])).rows;
    expect(ev).toHaveLength(1);
    expect(ev[0].payload).toMatchObject({ purpose: 'invite', user_type: 'guardian', tenant_slug: `g1-${sfx}` });
  });

  it('teachers get the teacher role; asking again re-sends instead of duplicating', async () => {
    const body = inv({ user_type: 'teacher', phone: ph(3) });
    const a = await (await internal(body)).json();
    const b = await (await internal(body)).json();
    expect(b).toMatchObject({ user_id: a.user_id, resent: true });
    expect((await fx.query("SELECT count(*)::int n FROM users WHERE profile_ref_id=$1", [body.profile_ref_id])).rows[0].n).toBe(1);
    expect((await fx.query("SELECT r.key FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=$1", [a.user_id])).rows[0].key).toBe('teacher');
    expect((await fx.query("SELECT count(*)::int n FROM outbox WHERE event_type='auth.otp.requested' AND payload->>'user_id'=$1", [a.user_id])).rows[0].n).toBe(2);   // two messages sent...
    expect((await fx.query('SELECT count(*)::int n FROM otp_codes WHERE user_id=$1 AND consumed_at IS NULL', [a.user_id])).rows[0].n).toBe(1);                       // ...but only the newest code works
  });

  it('validates input and refuses clashes', async () => {
    expect((await internal(inv({ phone: undefined }))).status).toBe(422);                  // needs a way to reach them
    expect((await internal(inv({ phone: '12345' }))).status).toBe(422);
    expect((await internal(inv({ user_type: 'staff' }))).status).toBe(400);
    expect((await internal(inv({ tenant_id: randomUUID() }))).status).toBe(404);
    const clash = await internal(inv({ phone: ph(3) }));                                   // that phone belongs to the teacher above
    expect(clash.status).toBe(409); expect((await clash.json()).code).toBe('USER_EXISTS');
    expect((await internal(inv({ phone: ph(3), tenant_id: T2 }))).status).toBe(200);       // same phone in another center is fine
  });

  it('refuses to re-invite someone who already has an account', async () => {
    const body = inv({ phone: ph(4) });
    const a = await (await internal(body)).json();
    await fx.query("UPDATE users SET status='active', password_hash='x' WHERE id=$1", [a.user_id]);
    const r = await internal(body);
    expect(r.status).toBe(409); expect((await r.json()).code).toBe('ACCOUNT_ACTIVE');
  });
});

describe('guardian.link.changed keeps the token\'s child list current', () => {
  const S1 = randomUUID(); const S2 = randomUUID();
  let gid = ''; let other = '';
  beforeAll(async () => {
    gid = (await (await internal(inv({ phone: ph(5) }))).json()).user_id;
    other = (await (await internal(inv({ phone: ph(6) }))).json()).user_id;
    await fx.query("UPDATE users SET status='active', password_hash='x' WHERE id = ANY($1)", [[gid, other]]);
  });
  const claims = async (uid: string) => (await svc.buildClaims(fx, (await fx.query('SELECT * FROM users WHERE id=$1', [uid])).rows[0], 'sid')).linked_student_ids;
  const session = async (uid: string) => (await fx.query("INSERT INTO sessions(tenant_id,user_id,refresh_token_hash,expires_at) VALUES ($1,$2,$3, now() + interval '1 day') RETURNING id", [T1, uid, randomUUID()])).rows[0].id;

  it('a link adds the child to the claims without signing anyone out', async () => {
    const sid = await session(gid);
    expect(await send(evt('guardian.link.changed', T1, { guardian_user_id: gid, student_id: S1, linked: true }))).toBe('processed');
    expect(await send(evt('guardian.link.changed', T1, { guardian_user_id: gid, student_id: S2, linked: true }))).toBe('processed');
    expect((await claims(gid))!.sort()).toEqual([S1, S2].sort());
    expect((await fx.query('SELECT revoked_at FROM sessions WHERE id=$1', [sid])).rows[0].revoked_at).toBeNull();
  });

  it('an unlink removes only that child and signs the guardian out', async () => {
    const sid = await session(gid);
    await send(evt('guardian.link.changed', T1, { guardian_user_id: gid, student_id: S1, linked: false }));
    expect(await claims(gid)).toEqual([S2]);
    const s = (await fx.query('SELECT revoked_at, revoked_reason FROM sessions WHERE id=$1', [sid])).rows[0];
    expect(s.revoked_at).not.toBeNull(); expect(s.revoked_reason).toBe('LINKS_CHANGED');
  });

  it('a late, older event cannot undo a newer one; a duplicate is skipped', async () => {
    const e = evt('guardian.link.changed', T1, { guardian_user_id: gid, student_id: S1, linked: true }, new Date(Date.now() - 60_000));
    await send(e);
    expect(await claims(gid)).toEqual([S2]);                                              // S1 stays unlinked
    expect(await send(e)).toBe('duplicate');
    await send(evt('guardian.link.changed', T1, { guardian_user_id: gid, student_id: S1, linked: true }, new Date(Date.now() + 1000)));
    expect((await claims(gid))!.sort()).toEqual([S1, S2].sort());
  });

  it('ignores guardians without a login, unknown users and other centers\' users', async () => {
    await send(evt('guardian.link.changed', T1, { guardian_user_id: null, student_id: S1, linked: true }));
    await send(evt('guardian.link.changed', T1, { guardian_user_id: randomUUID(), student_id: S1, linked: true }));
    await send(evt('guardian.link.changed', T2, { guardian_user_id: other, student_id: S1, linked: true }));   // `other` belongs to T1
    expect(await links(other)).toEqual([]);
    expect((await fx.query('SELECT count(*)::int n FROM guardian_links WHERE tenant_id=$1', [T2])).rows[0].n).toBe(0);
  });
});

describe('recipients for plan alerts (called by Notify)', () => {
  const find = (body: unknown, secret = 'test-core-secret', caller = 'core') => {
    const payload = JSON.stringify(body); const p = '/internal/auth/recipients';
    return fetch(base + p, { method: 'POST', body: payload, headers: { 'content-type': 'application/json', ...signRequest(secret, caller, 'POST', p, payload) } });
  };
  let customRoleId = '';
  beforeAll(async () => {
    const mk = async (tenant: string, name: string, email: string | null, roleKey: string, status = 'active') => {
      const u = (await fx.query(`INSERT INTO users(tenant_id,user_type,display_name,email,phone,status,locale) VALUES ($1,'staff',$2,$3,$5,$4,'bn') RETURNING id`, [tenant, name, email, status, email ? null : '+88017' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0')])).rows[0].id;
      await fx.query(`INSERT INTO user_roles(tenant_id,user_id,role_id) SELECT $1,$2,id FROM roles WHERE key=$3 AND (tenant_id=$1 OR tenant_id IS NULL) ORDER BY tenant_id NULLS LAST LIMIT 1`, [tenant, u, roleKey]);
      return u as string;
    };
    await fx.query(`INSERT INTO roles(tenant_id,key,name,is_system) SELECT $1,key,name,true FROM roles WHERE tenant_id IS NULL AND key IN ('owner','receptionist','accounts_manager') AND NOT EXISTS (SELECT 1 FROM roles r2 WHERE r2.tenant_id=$1 AND r2.key=roles.key)`, [T1]);
    await mk(T1, 'Owner One', `owner${sfx}@example.test`, 'owner');
    await mk(T1, 'Clerk', `clerk${sfx}@example.test`, 'receptionist');
    await mk(T1, 'Accountant', `acct${sfx}@example.test`, 'accounts_manager');
    await mk(T1, 'No Email', null, 'owner');
    await mk(T1, 'Suspended Clerk', `susp${sfx}@example.test`, 'receptionist', 'suspended');
    await mk(T2, 'Other Center Owner', `other${sfx}@example.test`, 'owner');
    customRoleId = (await fx.query(`INSERT INTO roles(tenant_id,key,name,is_system) VALUES ($1,'custom_fee_desk','Fee desk',false) RETURNING id`, [T1])).rows[0].id;
    const uid = await mk(T1, 'Fee Clerk', `fee${sfx}@example.test`, 'receptionist');
    await fx.query('INSERT INTO user_roles(tenant_id,user_id,role_id) VALUES ($1,$2,$3)', [T1, uid, customRoleId]);
  });

  it('refuses unsigned, wrongly signed and validation-failing calls', async () => {
    expect((await fetch(base + '/internal/auth/recipients', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tenant_id: T1, roles: ['owner'] }) })).status).toBe(401);
    expect((await find({ tenant_id: T1, roles: ['owner'] }, 'wrong')).status).toBe(401);
    expect((await find({ tenant_id: T1, roles: [] })).status).toBe(400);
    expect((await find({ tenant_id: 'nope', roles: ['owner'] })).status).toBe(400);
    expect((await find({ tenant_id: T1, roles: Array.from({ length: 21 }, (_, i) => `r${i}`) })).status).toBe(400);
  });

  it('returns active people with an email who hold the chosen roles — system roles by key, custom roles by id — once each, only in that center', async () => {
    const owners = (await (await find({ tenant_id: T1, roles: ['owner'] })).json()).data;
    expect(owners).toEqual([{ email: `owner${sfx}@example.test`, name: 'Owner One', locale: 'bn', user_id: expect.stringMatching(/^[0-9a-f-]{36}$/) }]);             // no-email owner and other center's owner are left out
    const two = (await (await find({ tenant_id: T1, roles: ['owner', 'accounts_manager', 'receptionist'] })).json()).data.map((x: any) => x.email).sort();
    expect(two).toEqual([`acct${sfx}@example.test`, `clerk${sfx}@example.test`, `fee${sfx}@example.test`, `owner${sfx}@example.test`].sort());   // the suspended clerk is not told
    const byId = (await (await find({ tenant_id: T1, roles: [customRoleId] })).json()).data;
    expect(byId.map((x: any) => x.email)).toEqual([`fee${sfx}@example.test`]);
    const both = (await (await find({ tenant_id: T1, roles: ['receptionist', customRoleId] })).json()).data.filter((x: any) => x.email === `fee${sfx}@example.test`);
    expect(both).toHaveLength(1);                                                                                  // holds both roles: still one email
    expect((await (await find({ tenant_id: T2, roles: ['receptionist'] })).json()).data).toEqual([]);
    expect((await (await find({ tenant_id: T1, roles: ['no_such_role'] })).json()).data).toEqual([]);
  });
});
