/**
 * Auth security tests (task 1.15): brute force, token tampering, privilege escalation.
 * Each test describes an ATTACK and asserts it fails; where a limit is a known/accepted trade-off it is said so.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import 'reflect-metadata';
import * as path from 'node:path';
import * as os from 'node:os';
import * as fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { Module, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { SignJWT, generateKeyPair } from 'jose';
import { fixturePool } from './fx';
import { loadEnv, runMigrations, AuthModule, JwtVerifier, ProblemFilter } from '../src/lib';
import { TokenService } from '../src/security/tokens';
import { IdentityModule } from '../src/identity/identity.module';
import { IdentityService } from '../src/identity/identity.service';
import { seedRbac } from '../src/rbac/seed';
import { DB } from '../src/db-schema';

loadEnv();
const SCHEMA = 'sectest';
DB.schema = SCHEMA;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${SCHEMA}` });
const fx = fixturePool(SCHEMA);
const T1 = randomUUID(); const T2 = randomUUID();
const sfx = Math.floor(Math.random() * 1e6).toString().padStart(6, '0');
let seq = 0;
const newPhone = () => `017${sfx}${String(++seq).padStart(2, '0')}`;            // 11 digits, unique per call
const PW = 'Passw0rd!x';
let base = ''; let app: any; let svc: IdentityService; let tokens: TokenService;
let role: Record<string, string> = {};

const call = (method: string, p: string, token?: string, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (r: Response) => { const t = await r.text(); try { return JSON.parse(t); } catch { return t; } };
const login = async (identifier: string, password = PW, extra: object = {}) => {
  const r = await call('POST', '/auth/login', undefined, { identifier, password, return_refresh_token: true, ...extra });
  return { status: r.status, body: await json(r), res: r };
};
const accessOf = async (identifier: string, extra: object = {}) => (await login(identifier, PW, extra)).body.access_token as string;
const lastOtp = async (to: string) => (await fx.query(`SELECT payload FROM outbox WHERE event_type='auth.otp.requested' AND payload->>'to' = $1 ORDER BY occurred_at DESC LIMIT 1`, [to])).rows[0]?.payload as any;

let nameSeq = 0;
/** Creates a user and returns its phone + id. */
async function mk(tenant: string | null, type: string, roleKey: string, extra: Record<string, unknown> = {}) {
  const phone = newPhone();
  const u = await svc.createUser(fx, { tenant_id: tenant, user_type: type, display_name: `${roleKey} ${++nameSeq}`, phone, password: PW, roleKeys: [roleKey], ...extra } as any);
  return { phone, id: u.id as string };
}
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const unb64 = (s: string) => JSON.parse(Buffer.from(s, 'base64url').toString());

let owner1: { phone: string; id: string }; let owner2: { phone: string; id: string };
let cadmin: { phone: string; id: string }; let recep: { phone: string; id: string };
let ownerTok: string;

beforeAll(async () => {
  await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await pool.query(`CREATE SCHEMA ${SCHEMA}`);
  await runMigrations(pool, SCHEMA, path.join(__dirname, '..', 'migrations'));
  await seedRbac(pool);
  tokens = await TokenService.create({} as any, fs.mkdtempSync(path.join(os.tmpdir(), 'keys-')));
  class T {}
  (Module({ imports: [AuthModule.forRoot(JwtVerifier.fromJwks(tokens.jwks)), IdentityModule.register(pool, tokens)] }) as any)(T);
  app = await NestFactory.create(T, { logger: false });
  app.useGlobalFilters(new ProblemFilter({ warn() {}, error() {}, info() {}, debug() {} } as any));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.listen(0);
  base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  svc = new IdentityService(pool, tokens);
  await fx.query('INSERT INTO tenant_status(tenant_id,slug) VALUES ($1,$2),($3,$4)', [T1, `sec-a-${sfx}`, T2, `sec-b-${sfx}`]);
  role = Object.fromEntries((await fx.query('SELECT key,id FROM roles WHERE tenant_id IS NULL')).rows.map((r) => [r.key, r.id]));
  owner1 = await mk(T1, 'staff', 'owner'); owner2 = await mk(T2, 'staff', 'owner');
  cadmin = await mk(T1, 'staff', 'center_admin'); recep = await mk(T1, 'staff', 'receptionist');
  ownerTok = await accessOf(owner1.phone);
});
afterAll(async () => { await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`); await app.close(); await pool.end(); await fx.end(); });

// ====================================================================== BRUTE FORCE
describe('brute force & credential attacks', () => {
  it('every spelling of the same phone feeds ONE lockout counter (no bypass by changing format)', async () => {
    const u = await mk(T1, 'staff', 'receptionist');
    const forms = [u.phone, '+88' + u.phone, '88' + u.phone, ' ' + u.phone + ' ', u.phone.replace(/^017/, '+88017')];
    for (const f of forms) expect((await login(f, 'WrongPass1')).status).toBe(401);
    const locked = await login(u.phone, PW);
    expect(locked.status).toBe(423); expect(locked.body.code).toBe('ACCOUNT_LOCKED');
  });

  it('email identifiers are case/space-insensitive for lockout too', async () => {
    const email = `Brute${sfx}@Example.test`;
    await svc.createUser(fx, { tenant_id: T1, user_type: 'staff', display_name: 'Mail', email, password: PW, roleKeys: ['receptionist'] });
    for (const f of [email, email.toLowerCase(), email.toUpperCase(), ` ${email} `, email]) await login(f, 'WrongPass1');
    expect((await login(email.toLowerCase(), PW)).status).toBe(423);
  });

  it('lockout is per account: neighbours, and the same phone in another center, are unaffected', async () => {
    const a = await mk(T1, 'staff', 'receptionist'); const bystander = await mk(T1, 'staff', 'receptionist');
    const sharedPhone = newPhone();
    await svc.createUser(fx, { tenant_id: T1, user_type: 'staff', display_name: 'Same1', phone: sharedPhone, password: PW, roleKeys: ['receptionist'] });
    await svc.createUser(fx, { tenant_id: T2, user_type: 'staff', display_name: 'Same2', phone: sharedPhone, password: PW, roleKeys: ['receptionist'] });
    for (let i = 0; i < 5; i++) await login(sharedPhone, 'WrongPass1', { tenant_slug: `sec-a-${sfx}` });
    expect((await login(sharedPhone, PW, { tenant_slug: `sec-a-${sfx}` })).status).toBe(423);
    expect((await login(sharedPhone, PW, { tenant_slug: `sec-b-${sfx}` })).status).toBe(200);       // other center, same phone
    for (let i = 0; i < 5; i++) await login(a.phone, 'WrongPass1');
    expect((await login(bystander.phone, PW)).status).toBe(200);
  });

  it('hammering a locked account does not extend the lock (no permanent-lockout DoS) and it expires', async () => {
    const u = await mk(T1, 'staff', 'receptionist');
    for (let i = 0; i < 5; i++) await login(u.phone, 'WrongPass1');
    const first = (await fx.query('SELECT locked_until, failed_attempts FROM users WHERE id=$1', [u.id])).rows[0];
    for (let i = 0; i < 10; i++) await login(u.phone, 'WrongPass1');
    const second = (await fx.query('SELECT locked_until FROM users WHERE id=$1', [u.id])).rows[0];
    expect(new Date(second.locked_until).getTime()).toBe(new Date(first.locked_until).getTime());
    await fx.query(`UPDATE users SET locked_until = now() - interval '1 minute' WHERE id=$1`, [u.id]);
    const ok = await login(u.phone, PW);
    expect(ok.status).toBe(200);
    expect((await fx.query('SELECT failed_attempts, locked_until FROM users WHERE id=$1', [u.id])).rows[0]).toMatchObject({ failed_attempts: 0, locked_until: null });
  });

  it('unknown account, wrong password and unknown email look identical to the caller', async () => {
    const real = await mk(T1, 'staff', 'receptionist');
    const a = await login(real.phone, 'WrongPass1'); const b = await login('01999999999', 'WrongPass1'); const c = await login('nobody@nowhere.test', 'WrongPass1');
    for (const r of [b, c]) { expect(r.status).toBe(a.status); expect(r.body.code).toBe(a.body.code); expect(r.body.title ?? r.body.message).toBe(a.body.title ?? a.body.message); }
  });

  it('credential stuffing across many unknown accounts: always a clean 401, nothing locks, every attempt is logged', async () => {
    const before = (await fx.query(`SELECT count(*)::int n FROM login_history WHERE failure_reason='unknown_user'`)).rows[0].n;
    for (let i = 0; i < 12; i++) expect((await login(`01888${String(i).padStart(6, '0')}`, 'Winter2026!')).status).toBe(401);
    const after = (await fx.query(`SELECT count(*)::int n FROM login_history WHERE failure_reason='unknown_user'`)).rows[0].n;
    expect(after - before).toBe(12);
  });

  it('hostile inputs never reach SQL or crash the server (injection strings, huge values)', async () => {
    for (const identifier of [`' OR '1'='1`, `x'; DROP TABLE users;--`, '01700000000" OR 1=1 --', 'a'.repeat(500)]) {
      const r = await login(identifier, `' OR '1'='1`); expect(r.status, identifier.slice(0, 20)).toBeGreaterThanOrEqual(400); expect(r.status).toBeLessThan(500);
    }
    expect((await login(owner1.phone, PW, { tenant_slug: `x' OR 1=1 --` })).status).toBe(401);
    expect((await login(owner1.phone, PW, { tenant_id: 'not-a-uuid' })).status).toBe(400);
    const t0 = Date.now();
    expect((await login(owner1.phone, 'p'.repeat(100_000))).status).toBe(400);                  // length-capped before the slow hash runs
    expect(Date.now() - t0).toBeLessThan(3000);
    expect((await fx.query('SELECT count(*)::int n FROM users')).rows[0].n).toBeGreaterThan(3); // table still there
  });

  it('a password-reset code is bound to one account and one purpose', async () => {
    const x = await mk(T1, 'staff', 'receptionist'); const y = await mk(T1, 'staff', 'receptionist');
    await call('POST', '/auth/password/forgot', undefined, { identifier: x.phone });
    const code = (await lastOtp('+88' + x.phone)).code;
    // X's code cannot reset Y
    expect((await call('POST', '/auth/password/reset', undefined, { identifier: y.phone, otp: code, new_password: 'Hijack123x' })).status).toBe(400);
    // …and a reset code cannot be used as an invite code for X
    expect((await call('POST', '/auth/invite/accept', undefined, { identifier: x.phone, otp: code, password: 'Hijack123x' })).status).toBe(400);
    expect((await login(y.phone, PW)).status).toBe(200); expect((await login(x.phone, PW)).status).toBe(200);   // nobody's password changed
  });

  it('weak new passwords are refused on reset, invite and change', async () => {
    const u = await mk(T1, 'staff', 'receptionist');
    await call('POST', '/auth/password/forgot', undefined, { identifier: u.phone });
    const code = (await lastOtp('+88' + u.phone)).code;
    for (const weak of ['abcdefgh', '12345678', 'Ab1']) {
      const r = await call('POST', '/auth/password/reset', undefined, { identifier: u.phone, otp: code, new_password: weak });
      expect([400, 422], weak).toContain(r.status);
    }
    const tok = await accessOf(u.phone);
    for (const weak of ['abcdefgh', '12345678']) expect([400, 422]).toContain((await call('POST', '/auth/password/change', tok, { current_password: PW, new_password: weak })).status);
    expect((await login(u.phone, PW)).status).toBe(200);
  });

  it('guessing a refresh-token secret for a real session fails without killing that session', async () => {
    const u = await mk(T1, 'staff', 'receptionist');
    const l = await login(u.phone); const sid = l.body.refresh_token.split('.')[0];
    for (let i = 0; i < 5; i++) expect((await call('POST', '/auth/refresh', undefined, { refresh_token: `${sid}.${Buffer.from(String(i)).toString('base64url')}` })).status).toBe(401);
    expect((await call('POST', '/auth/refresh', undefined, { refresh_token: l.body.refresh_token })).status).toBe(200);   // the real owner of the session is unaffected
  });
});

// ====================================================================== TOKEN TAMPERING
describe('token tampering & forgery', () => {
  const probe = async (t: string, label: string) => {
    for (const p of ['/auth/me', '/auth/users', '/auth/roles']) {
      const r = await call('GET', p, t);
      expect(r.status, `${label} → ${p}`).toBe(401);
    }
  };

  it('editing the payload (more permissions / another center / another user) invalidates the signature', async () => {
    const [h, p, s] = ownerTok.split('.');
    const claims = unb64(p);
    const t2 = { ...claims, tenant_id: T2 };
    const admin = { ...claims, perms: ['*'], roles: ['super_admin'], tenant_id: null, user_type: 'platform' };
    const other = { ...claims, sub: owner2.id };
    for (const [label, c] of [['other center', t2], ['super admin', admin], ['other user', other]] as const) await probe(`${h}.${b64(c)}.${s}`, label);
  });

  it('"alg: none" (unsigned) tokens are refused', async () => {
    const claims = unb64(ownerTok.split('.')[1]);
    await probe(`${b64({ alg: 'none', typ: 'JWT' })}.${b64(claims)}.`, 'alg none');
    await probe(`${b64({ alg: 'None', typ: 'JWT' })}.${b64(claims)}.`, 'alg None');
    await probe(`${b64({ alg: 'none', typ: 'JWT', kid: tokens.publicJwk.kid })}.${b64(claims)}.AAAA`, 'alg none + junk signature');
  });

  it('algorithm-confusion: HS256 signed with the PUBLIC key as the secret is refused', async () => {
    const claims = unb64(ownerTok.split('.')[1]);
    for (const secret of [tokens.publicJwk.n as string, JSON.stringify(tokens.publicJwk)]) {
      const t = await new SignJWT({ ...claims, perms: ['*'] }).setProtectedHeader({ alg: 'HS256', kid: tokens.publicJwk.kid }).setIssuer('smart-coaching-auth').setExpirationTime('15m').sign(new TextEncoder().encode(secret));
      await probe(t, 'HS256');
    }
  });

  it("a token signed with the attacker's own RSA key is refused — even when it copies the real key id and issuer", async () => {
    const { privateKey } = await generateKeyPair('RS256');
    const claims = unb64(ownerTok.split('.')[1]);
    for (const kid of [tokens.publicJwk.kid, 'unknown-kid', undefined]) {
      const t = await new SignJWT({ ...claims, perms: ['*'] }).setProtectedHeader({ alg: 'RS256', ...(kid ? { kid } : {}) }).setIssuer('smart-coaching-auth').setIssuedAt().setExpirationTime('15m').sign(privateKey);
      await probe(t, `forged kid=${kid}`);
    }
  });

  it('an expired token and one with the wrong issuer are refused', async () => {
    const { privateKey } = await generateKeyPair('RS256');
    const claims = unb64(ownerTok.split('.')[1]);
    await probe(await new SignJWT({ ...claims }).setProtectedHeader({ alg: 'RS256' }).setIssuer('someone-else').setExpirationTime('15m').sign(privateKey), 'wrong issuer');
    await probe(await new SignJWT({ ...claims }).setProtectedHeader({ alg: 'RS256' }).setIssuer('smart-coaching-auth').setIssuedAt(1).setExpirationTime(2).sign(privateKey), 'expired');
  });

  it('malformed Authorization headers and token-in-URL tricks give 401, never 500 or access', async () => {
    for (const h of ['', 'Bearer', 'Bearer ', 'Bearer  ', 'bearer ' + ownerTok, 'Basic ' + ownerTok, ownerTok, 'Bearer a.b', 'Bearer a.b.c', 'Bearer ' + 'x'.repeat(20000), `Bearer ${ownerTok} extra`]) {
      const r = await fetch(base + '/auth/me', { headers: h ? { authorization: h } : {} });
      expect([401, 431], h.slice(0, 25)).toContain(r.status);   // 431 = the 20 KB header is refused by the HTTP server itself
    }
    expect((await fetch(`${base}/auth/me?access_token=${ownerTok}`)).status).toBe(401);
    expect((await fetch(base + '/auth/me', { headers: { cookie: `access_token=${ownerTok}; sc_access=${ownerTok}` } })).status).toBe(401);
  });

  it('refresh tokens: tampered, truncated, swapped-session and random values are all refused', async () => {
    const u = await mk(T1, 'staff', 'receptionist'); const v = await mk(T1, 'staff', 'receptionist');
    const a = (await login(u.phone)).body.refresh_token as string; const b = (await login(v.phone)).body.refresh_token as string;
    const [sidA, secA] = a.split('.'); const [sidB] = b.split('.');
    const attempts = [a.slice(0, -1) + (a.endsWith('A') ? 'B' : 'A'), a.slice(0, -5), sidA, `${sidB}.${secA}`, `${sidA}.${sidB}`, 'x.y', '', ' ', `${randomUUID()}.${secA}`, `${sidA}'; DROP TABLE sessions;--.x`, '.', a + 'extra'];
    for (const t of attempts) {
      const r = await call('POST', '/auth/refresh', undefined, { refresh_token: t });
      expect([400, 401], t.slice(0, 20)).toContain(r.status);
    }
    expect((await call('POST', '/auth/refresh', undefined, { refresh_token: a })).status).toBe(200);   // genuine token unharmed by the attempts
  });

  it('after sign-out, suspension, password reset or password change the old session stops working at once', async () => {
    // logout
    const u1 = await mk(T1, 'staff', 'receptionist'); const l1 = await login(u1.phone);
    await call('POST', '/auth/logout', l1.body.access_token);
    expect((await call('GET', '/auth/me', l1.body.access_token)).status).toBe(401);
    expect((await call('POST', '/auth/refresh', undefined, { refresh_token: l1.body.refresh_token })).status).toBe(401);
    // admin suspends
    const u2 = await mk(T1, 'staff', 'receptionist'); const l2 = await login(u2.phone);
    expect((await call('POST', `/auth/users/${u2.id}/suspend`, ownerTok)).status).toBe(200);
    expect((await call('GET', '/auth/me', l2.body.access_token)).status).toBe(401);
    expect((await call('POST', '/auth/refresh', undefined, { refresh_token: l2.body.refresh_token })).status).toBe(401);
    expect((await login(u2.phone, PW)).status).toBe(403);
    // password reset by the user (e.g. after theft)
    const u3 = await mk(T1, 'staff', 'receptionist'); const l3 = await login(u3.phone);
    await call('POST', '/auth/password/forgot', undefined, { identifier: u3.phone });
    await call('POST', '/auth/password/reset', undefined, { identifier: u3.phone, otp: (await lastOtp('+88' + u3.phone)).code, new_password: 'Brand2New9x' });
    expect((await call('GET', '/auth/me', l3.body.access_token)).status).toBe(401);
    expect((await call('POST', '/auth/refresh', undefined, { refresh_token: l3.body.refresh_token })).status).toBe(401);
    // password change keeps ONLY the current session
    const u4 = await mk(T1, 'staff', 'receptionist'); const here = await login(u4.phone); const other = await login(u4.phone);
    expect((await call('POST', '/auth/password/change', here.body.access_token, { current_password: PW, new_password: 'Changed2x9z' })).status).toBe(204);
    expect((await call('GET', '/auth/me', other.body.access_token)).status).toBe(401);
    expect((await call('GET', '/auth/me', here.body.access_token)).status).toBe(200);
  });

  it('logging in cannot be steered into another identity: the body\'s tenant choice must still match real credentials', async () => {
    expect((await login(owner1.phone, PW, { tenant_id: T2 })).status).toBe(401);
    expect((await login(owner1.phone, PW, { tenant_slug: `sec-b-${sfx}` })).status).toBe(401);
    const ok = await login(owner1.phone, PW, { tenant_id: T1, perms: ['*'], roles: ['super_admin'], user_type: 'platform' } as any);
    expect(ok.status).toBe(200);
    const claims = unb64(ok.body.access_token.split('.')[1]);
    expect(claims.tenant_id).toBe(T1); expect(claims.user_type).toBe('staff'); expect(claims.perms).not.toContain('*');
  });

  it('the refresh cookie is HttpOnly + SameSite and never appears in the JSON body unless asked', async () => {
    const u = await mk(T1, 'staff', 'receptionist');
    const r = await call('POST', '/auth/login', undefined, { identifier: u.phone, password: PW });
    const cookie = r.headers.get('set-cookie') ?? '';
    expect(cookie).toMatch(/sc_refresh=/); expect(cookie).toMatch(/HttpOnly/i); expect(cookie).toMatch(/SameSite=Lax/i);
    expect(JSON.stringify(await r.json())).not.toContain('refresh_token');
  });

  it('secrets never come back from the API (password hashes, OTP hashes, refresh hashes, 2FA)', async () => {
    const bodies = await Promise.all(['/auth/users', '/auth/users/' + recep.id, '/auth/me', '/auth/sessions', '/auth/me/sessions', '/auth/login-history'].map(async (p) => JSON.stringify(await json(await call('GET', p, ownerTok)))));
    for (const b of bodies) for (const needle of ['password_hash', 'argon2', 'code_hash', 'refresh_token_hash', 'twofa_secret', 'failed_attempts']) expect(b, needle).not.toContain(needle);
  });
});

// ====================================================================== PRIVILEGE ESCALATION
describe('privilege escalation', () => {
  let cadminTok: string;
  beforeAll(async () => { cadminTok = await accessOf(cadmin.phone); });
  const roleIn = async (tok: string, key: string) => ((await json(await call('GET', '/auth/roles', tok))).data as any[]).find((r) => r.key === key);

  it('a center admin (no role-assign right) cannot change anyone\'s roles — not even their own', async () => {
    const mine = (await call('PUT', `/auth/users/${cadmin.id}/roles`, cadminTok, { roles: [{ role_id: (await roleIn(ownerTok, 'owner')).id }] }));
    expect(mine.status).toBe(403);
    expect((await call('PUT', `/auth/users/${recep.id}/roles`, cadminTok, { roles: [{ role_id: (await roleIn(ownerTok, 'center_admin')).id }] })).status).toBe(403);
    expect((await call('POST', '/auth/roles', cadminTok, { name: 'Sneaky', permission_keys: ['users.user.read'] })).status).toBe(403);
  });

  it('inviting someone as OWNER is refused to a center admin (cannot hand out more than you hold), but a peer role is fine', async () => {
    const ownerRole = (await roleIn(ownerTok, 'owner')).id; const adminRole = (await roleIn(ownerTok, 'center_admin')).id;
    const bad = await call('POST', '/auth/users', cadminTok, { user_type: 'staff', display_name: 'Fake Owner', phone: newPhone(), roles: [{ role_id: ownerRole }] });
    expect(bad.status).toBe(403); expect((await json(bad)).code).toBe('PRIVILEGE_ESCALATION');
    const good = await call('POST', '/auth/users', cadminTok, { user_type: 'staff', display_name: 'Peer Admin', phone: newPhone(), roles: [{ role_id: adminRole }] });
    expect(good.status).toBe(201);
  });

  it('a delegated role-manager can only grant permissions they hold themselves (create, edit, assign, self-assign)', async () => {
    // a custom role: may manage roles + read users, but only holds fees.invoice.read besides
    const mgr = await json(await call('POST', '/auth/roles', ownerTok, { name: `RoleMgr ${sfx}`, permission_keys: ['users.role.create', 'users.role.update', 'users.role.assign', 'users.role.read', 'users.user.read', 'fees.invoice.read'] }));
    const u = await mk(T1, 'staff', 'receptionist'); await call('PUT', `/auth/users/${u.id}/roles`, ownerTok, { roles: [{ role_id: mgr.id }] });
    const tok = await accessOf(u.phone);
    // create a role with a permission they lack
    const c1 = await call('POST', '/auth/roles', tok, { name: 'Escalate', permission_keys: ['fees.payment.approve'] });
    expect(c1.status).toBe(403); expect((await json(c1)).code).toBe('PRIVILEGE_ESCALATION');
    // wildcard that covers things they lack
    expect((await call('POST', '/auth/roles', tok, { name: 'Wild', permission_keys: ['fees.*'] })).status).toBe(403);
    // a role within their means is OK, and editing it to add more is not
    const ok = await json(await call('POST', '/auth/roles', tok, { name: 'Small', permission_keys: ['fees.invoice.read'] }));
    expect(ok.id).toBeTruthy();
    expect((await call('PATCH', `/auth/roles/${ok.id}`, tok, { permission_keys: ['fees.invoice.read', 'fees.payment.approve'] })).status).toBe(403);
    // assigning the owner role (to someone else or to themselves) is refused
    const ownerRole = (await roleIn(ownerTok, 'owner')).id;
    expect((await call('PUT', `/auth/users/${recep.id}/roles`, tok, { roles: [{ role_id: ownerRole }] })).status).toBe(403);
    expect((await call('PUT', `/auth/users/${u.id}/roles`, tok, { roles: [{ role_id: ownerRole }] })).status).toBe(403);
    // …and the role they already have is the only thing they could "assign": nothing changed
    const after = (await fx.query(`SELECT r.key FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=$1`, [u.id])).rows.map((r) => r.key);
    expect(after).toEqual([`custom_rolemgr_${sfx}`]);
  });

  it('tenant roles can never carry platform or global (*) permissions', async () => {
    for (const keys of [['*'], ['platform.*'], ['platform.tenant.approve'], ['users.*', 'platform.user.create']]) {
      const r = await call('POST', '/auth/roles', ownerTok, { name: `Evil ${keys.join('')}`.slice(0, 50), permission_keys: keys });
      expect(r.status, keys.join()).toBe(422); expect((await json(r)).code).toBe('INVALID_PERMISSION');
    }
  });

  it('system roles are untouchable and platform roles are invisible/unassignable to a center', async () => {
    const owner = await roleIn(ownerTok, 'owner');
    expect((await call('PATCH', `/auth/roles/${owner.id}`, ownerTok, { permission_keys: ['users.user.read'] })).status).toBe(403);
    expect((await call('DELETE', `/auth/roles/${owner.id}`, ownerTok)).status).toBe(403);
    const names = ((await json(await call('GET', '/auth/roles', ownerTok))).data as any[]).map((r) => r.key);
    expect(names).not.toContain('super_admin'); expect(names).not.toContain('platform_admin');
    for (const k of ['super_admin', 'platform_admin', 'support']) {
      const r = await call('PUT', `/auth/users/${recep.id}/roles`, ownerTok, { roles: [{ role_id: role[k] }] });
      expect([404, 422], k).toContain(r.status);
    }
    expect((await fx.query(`SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=$1 AND r.scope='platform'`, [recep.id])).rowCount).toBe(0);
  });

  it('mass-assignment: extra fields in a profile update or invite cannot move a user between centers, types or states', async () => {
    const u = await mk(T1, 'staff', 'receptionist');
    const before = (await fx.query('SELECT tenant_id,user_type,status,password_hash FROM users WHERE id=$1', [u.id])).rows[0];
    await call('PATCH', `/auth/users/${u.id}`, ownerTok, { display_name: 'Renamed', tenant_id: T2, user_type: 'platform', status: 'disabled', password_hash: 'x', failed_attempts: 99, deleted_at: '2020-01-01', roles: ['owner'] });
    const after = (await fx.query('SELECT tenant_id,user_type,status,password_hash,display_name FROM users WHERE id=$1', [u.id])).rows[0];
    expect(after).toMatchObject({ tenant_id: before.tenant_id, user_type: before.user_type, status: before.status, password_hash: before.password_hash, display_name: 'Renamed' });
    for (const bad of ['platform', 'student', 'guardian', 'owner']) {
      const r = await call('POST', '/auth/users', ownerTok, { user_type: bad, display_name: 'X Y', phone: newPhone(), roles: [{ role_id: role.teacher }] });
      expect(r.status, bad).toBe(400);
    }
    const sneaky = await call('POST', '/auth/users', ownerTok, { user_type: 'staff', display_name: 'Other Center', phone: newPhone(), tenant_id: T2, roles: [{ role_id: role.teacher }] });
    if (sneaky.status === 201) expect((await json(sneaky)).tenant_id).toBe(T1);
  });

  it('inviting an existing phone cannot hijack or reset that account', async () => {
    const victim = await mk(T1, 'staff', 'receptionist');
    const r = await call('POST', '/auth/users', ownerTok, { user_type: 'staff', display_name: 'Dup', phone: victim.phone, roles: [{ role_id: role.teacher }] });
    expect(r.status).toBe(409);
    expect((await login(victim.phone, PW)).status).toBe(200);
  });

  it('students, guardians and teachers (and an invited-but-not-active user) cannot use any admin endpoint', async () => {
    const people = [await mk(T1, 'student', 'student'), await mk(T1, 'guardian', 'guardian'), await mk(T1, 'teacher', 'teacher')];
    const probes: [string, string, unknown?][] = [['GET', '/auth/users'], ['GET', `/auth/users/${recep.id}`], ['GET', '/auth/roles'], ['GET', '/auth/sessions'], ['GET', '/auth/login-history'], ['GET', '/auth/platform/users'],
      ['POST', '/auth/roles', { name: 'x y', permission_keys: [] }], ['POST', '/auth/users', { user_type: 'staff', display_name: 'a b', phone: '01700000099', roles: [] }],
      ['POST', `/auth/users/${recep.id}/suspend`], ['POST', `/auth/users/${recep.id}/reset-password`], ['PUT', `/auth/users/${recep.id}/roles`, { roles: [] }]];
    for (const p of people) {
      const tok = await accessOf(p.phone);
      for (const [m, path, body] of probes) expect((await call(m, path, tok, body)).status, `${m} ${path}`).toBe(403);
    }
    const invited = await svc.createUser(fx, { tenant_id: T1, user_type: 'staff', display_name: 'Pending', phone: newPhone(), roleKeys: ['owner'] });   // no password → status invited
    expect((await login(invited.phone, PW)).status).toBe(401);
  });

  it('platform accounts are separated from centers in both directions', async () => {
    const padmin = await svc.createUser(fx, { tenant_id: null, user_type: 'platform', display_name: 'PA', email: `pa${sfx}@x.test`, password: PW, roleKeys: ['platform_admin'] });
    const support = await svc.createUser(fx, { tenant_id: null, user_type: 'platform', display_name: 'SP', email: `sp${sfx}@x.test`, password: PW, roleKeys: ['support'] });
    const sup = await svc.createUser(fx, { tenant_id: null, user_type: 'platform', display_name: 'SU', email: `su${sfx}@x.test`, password: PW, roleKeys: ['super_admin'] });
    const [pt, st, ut] = [await accessOf(padmin.email), await accessOf(support.email), await accessOf(sup.email)];
    // even a super admin ('*') cannot act inside a center through the tenant endpoints
    for (const tok of [pt, ut]) for (const [m, p] of [['GET', '/auth/users'], ['GET', '/auth/roles'], ['GET', `/auth/users/${recep.id}`], ['POST', `/auth/users/${recep.id}/suspend`]] as const)
      expect((await call(m, p, tok)).status, `${m} ${p}`).toBe(403);
    // support cannot create platform users; platform admin can, but only the two platform roles (never super_admin)
    const body = (role: string) => ({ display_name: 'New Plat', email: `n${Math.random().toString(36).slice(2)}@x.test`, role });
    expect((await call('POST', '/auth/platform/users', st, body('support'))).status).toBe(403);
    expect([400, 422]).toContain((await call('POST', '/auth/platform/users', pt, body('super_admin'))).status);
    expect([400, 422]).toContain((await call('POST', '/auth/platform/users', pt, body('owner'))).status);
    expect((await call('POST', '/auth/platform/users', pt, body('support'))).status).toBe(201);
    // a center's owner cannot list or create platform users
    expect((await call('GET', '/auth/platform/users', ownerTok)).status).toBe(403);
    expect((await call('POST', '/auth/platform/users', ownerTok, body('support'))).status).toBe(403);
    // …and platform accounts are invisible in every center's user list
    const list = JSON.stringify(await json(await call('GET', '/auth/users?limit=100', ownerTok)));
    expect(list).not.toContain(`pa${sfx}@x.test`);
  });

  it('permission changes reach NEW tokens immediately (existing ones expire within 15 min — accepted trade-off)', async () => {
    const r = await json(await call('POST', '/auth/roles', ownerTok, { name: `Temp ${sfx}`, permission_keys: ['users.user.read'] }));
    const u = await mk(T1, 'staff', 'receptionist'); await call('PUT', `/auth/users/${u.id}/roles`, ownerTok, { roles: [{ role_id: r.id }] });
    const t1 = await accessOf(u.phone); expect((await call('GET', '/auth/users', t1)).status).toBe(200);
    await call('PATCH', `/auth/roles/${r.id}`, ownerTok, { permission_keys: ['users.role.read'] });
    const t2 = await accessOf(u.phone); expect((await call('GET', '/auth/users', t2)).status).toBe(403);
    // a refreshed token also reflects the change
    const l = await login(u.phone); const rf = await json(await call('POST', '/auth/refresh', undefined, { refresh_token: l.body.refresh_token }));
    expect((await call('GET', '/auth/users', rf.access_token)).status).toBe(403);
  });

  it('the last owner can neither be suspended nor demoted by anyone — including themselves', async () => {
    const solo = '33333333-3333-4333-8333-333333333333';
    await fx.query('INSERT INTO tenant_status(tenant_id,slug) VALUES ($1,$2)', [solo, `sec-c-${sfx}`]);
    // a tenant with its own role copies, one owner and a center admin
    const copy = await fx.query(`INSERT INTO roles(tenant_id,key,name,is_system,scope) SELECT $1,key,name,true,'tenant' FROM roles WHERE tenant_id IS NULL AND scope='tenant' RETURNING id,key`, [solo]);
    await fx.query(`INSERT INTO role_permissions(role_id,permission_key) SELECT c.id, rp.permission_key FROM roles c JOIN roles t ON t.tenant_id IS NULL AND t.key=c.key JOIN role_permissions rp ON rp.role_id=t.id WHERE c.tenant_id=$1`, [solo]);
    const o = await svc.createUser(fx, { tenant_id: solo, user_type: 'staff', display_name: 'Only Owner', phone: newPhone(), password: PW, roleKeys: ['owner'] });
    const a = await svc.createUser(fx, { tenant_id: solo, user_type: 'staff', display_name: 'Adm', phone: newPhone(), password: PW, roleKeys: ['center_admin'] });
    const ot = await accessOf(o.phone); const at = await accessOf(a.phone);
    expect((await call('POST', `/auth/users/${o.id}/suspend`, at)).status).toBeGreaterThanOrEqual(400);   // admin can't touch the owner
    expect((await call('POST', `/auth/users/${o.id}/suspend`, ot)).status).toBe(422);                  // owner can't suspend themselves
    const centerAdmin = copy.rows.find((r) => r.key === 'center_admin')!.id;
    const demote = await call('PUT', `/auth/users/${o.id}/roles`, ot, { roles: [{ role_id: centerAdmin }] });
    expect(demote.status).toBe(422); expect((await json(demote)).code).toBe('LAST_OWNER');
    expect((await fx.query('SELECT status FROM users WHERE id=$1', [o.id])).rows[0].status).toBe('active');
  });
});
