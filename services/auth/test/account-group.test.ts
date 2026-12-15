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
import { IdentityService } from '../src/identity/identity.service';
import { seedRbac } from '../src/rbac/seed';
import { DB } from '../src/db-schema';

loadEnv();
const SCHEMA = 'acctgrouptest';
DB.schema = SCHEMA;
process.env.INTERNAL_KEYS = JSON.stringify({ core: 'test-core-secret' });
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${SCHEMA}` });
const fx = fixturePool(SCHEMA);
let base = ''; let app: any;
const sfx = Math.floor(Math.random() * 1e6).toString(36);
const TA = randomUUID(); const TB = randomUUID(); const TC = randomUUID();
const NAMES: Record<string, string> = { [TA]: 'Alpha Coaching', [TB]: 'Beta Academy', [TC]: 'Gamma Care' };
const directory = { async cards(ids: string[]) { return new Map(ids.map((id) => [id, { name: NAMES[id], logo_url: id === TA ? `https://img.test/${id}.png` : null }])); } };
const PW = 'Passw0rd!x';

const internal = (body: unknown) => {
  const payload = JSON.stringify(body); const p = '/internal/auth/users';
  return fetch(base + p, { method: 'POST', body: payload, headers: { 'content-type': 'application/json', ...signRequest('test-core-secret', 'core', 'POST', p, payload) } });
};
const post = (p: string, body: unknown, token?: string) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
const get = (p: string, token: string) => fetch(base + p, { headers: { authorization: `Bearer ${token}` } });
const login = (identifier: string, password: string, extra: object = {}) => post('/auth/login', { identifier, password, return_refresh_token: true, ...extra });
const email = (n: string) => `${n}${sfx}@example.test`;

/** Invites a person to a center (as Core does) and returns their user id and the code from the queued message. */
async function invite(tenant: string, em: string, type: 'guardian' | 'student' = 'guardian') {
  const r = await (await internal({ tenant_id: tenant, user_type: type, profile_ref_id: randomUUID(), display_name: `Person ${em}`, email: em })).json();
  const ev = (await fx.query("SELECT payload FROM outbox WHERE event_type='auth.otp.requested' AND payload->>'user_id'=$1 ORDER BY occurred_at DESC LIMIT 1", [r.user_id])).rows[0];
  return { userId: r.user_id as string, code: ev.payload.code as string, slug: `${tenant === TA ? 'a' : tenant === TB ? 'b' : 'c'}-${sfx}` };
}
const accept = (i: { code: string; slug: string }, em: string, password: string) => post('/auth/invite/accept', { identifier: em, otp: i.code, password, tenant_slug: i.slug });
const hashOf = async (id: string) => (await fx.query('SELECT password_hash, account_id FROM users WHERE id=$1', [id])).rows[0];

beforeAll(async () => {
  await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await pool.query(`CREATE SCHEMA ${SCHEMA}`);
  await runMigrations(pool, SCHEMA, path.join(__dirname, '..', 'migrations'));
  await seedRbac(pool);
  const tokens = await TokenService.create({} as any, fs.mkdtempSync(path.join(os.tmpdir(), 'keys-')));
  class T {}
  (Module({ imports: [AuthModule.forRoot(JwtVerifier.fromJwks(tokens.jwks)), IdentityModule.register(pool, tokens, directory)] }) as any)(T);
  app = await NestFactory.create(T, { logger: false, rawBody: true });
  app.useGlobalFilters(new ProblemFilter({ warn() {}, error() {}, info() {}, debug() {} } as any));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.listen(0);
  base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  for (const [t, s] of [[TA, 'a'], [TB, 'b'], [TC, 'c']] as const) {
    await fx.query('INSERT INTO tenant_status(tenant_id,slug,status) VALUES ($1,$2,$3)', [t, `${s}-${sfx}`, 'active']);
    await fx.query(`INSERT INTO roles(tenant_id,key,name,is_system) SELECT $1,key,name,true FROM roles WHERE tenant_id IS NULL AND key IN ('guardian','student','teacher')`, [t]);
  }
});
afterAll(async () => { await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`); await app.close(); await pool.end(); await fx.end(); });

describe('one person in several centers', () => {
  const E = email('parent'); let a: any; let b: any;

  it('the first center works exactly as before (no choice to make)', async () => {
    a = await invite(TA, E);
    expect((await accept(a, E, PW)).status).toBe(204);
    const r = await login(E, PW);
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.choose_center).toBeUndefined(); expect(j.user.tenant_id).toBe(TA); expect(j.access_token).toBeTruthy();
    expect((await hashOf(a.userId)).account_id).toBeNull();                      // not grouped until there is a second center
  });

  it('joining a second center needs the existing password; a wrong one changes nothing and keeps the code', async () => {
    b = await invite(TB, E);
    const wrong = await accept(b, E, 'Another1pass');
    expect(wrong.status).toBe(409); expect((await wrong.json()).code).toBe('ACCOUNT_EXISTS');
    expect((await fx.query('SELECT status FROM users WHERE id=$1', [b.userId])).rows[0].status).toBe('invited');
    expect((await accept(b, E, PW)).status).toBe(204);                            // same code, right password
    const [ra, rb] = [await hashOf(a.userId), await hashOf(b.userId)];
    expect(ra.account_id).toBeTruthy(); expect(rb.account_id).toBe(ra.account_id);
    expect(rb.password_hash).toBe(ra.password_hash);
  });

  it('signing in shows the centers (name, logo, role, children) and opens nothing until one is chosen', async () => {
    await fx.query('INSERT INTO guardian_links(tenant_id,guardian_user_id,student_id) VALUES ($1,$2,$3),($1,$2,$4)', [TA, a.userId, randomUUID(), randomUUID()]);
    const r = await login(E, PW);
    expect(r.status).toBe(200); expect(r.headers.get('set-cookie')).toBeNull();
    const j = await r.json();
    expect(j.access_token).toBeUndefined(); expect(j.refresh_token).toBeUndefined();
    expect(j.choose_center).toBe(true);
    const byName = Object.fromEntries(j.centers.map((c: any) => [c.name, c]));
    expect(Object.keys(byName).sort()).toEqual(['Alpha Coaching', 'Beta Academy']);
    expect(byName['Alpha Coaching']).toMatchObject({ tenant_id: TA, slug: `a-${sfx}`, user_type: 'guardian', children_count: 2, logo_url: `https://img.test/${TA}.png` });
    expect(byName['Beta Academy']).toMatchObject({ tenant_id: TB, children_count: 0, logo_url: null });
  });

  it('the list is only shown after the right password', async () => {
    const r = await login(E, 'Wrong1password');
    expect(r.status).toBe(401); expect((await r.json()).centers).toBeUndefined();
  });

  it('choosing a center (tenant_id or center code) signs in there only', async () => {
    const viaId = await (await login(E, PW, { tenant_id: TB })).json();
    expect(viaId.user.tenant_id).toBe(TB); expect(viaId.user.id).toBe(b.userId);
    const viaSlug = await (await login(E, PW, { tenant_slug: `a-${sfx}` })).json();
    expect(viaSlug.user.tenant_id).toBe(TA);
    expect((await (await get('/auth/me', viaSlug.access_token)).json()).linked_student_ids).toHaveLength(2);   // Alpha's children only
    expect((await (await get('/auth/me', viaId.access_token)).json()).linked_student_ids).toEqual([]);
  });

  it('a signed-in person lists and switches centers without the password; the old session ends', async () => {
    const s = await (await login(E, PW, { tenant_id: TA })).json();
    const list = await (await get('/auth/me/centers', s.access_token)).json();
    expect(list.data.map((c: any) => [c.name, !!c.current])).toEqual(expect.arrayContaining([['Alpha Coaching', true], ['Beta Academy', false]]));
    const sw = await post('/auth/switch', { tenant_id: TB, return_refresh_token: true }, s.access_token);
    expect(sw.status).toBe(200);
    const next = await sw.json();
    expect(next.user.tenant_id).toBe(TB); expect(next.refresh_token).toBeTruthy();
    expect((await get('/auth/me', next.access_token)).status).toBe(200);
    expect((await get('/auth/me', s.access_token)).status).toBe(401);             // the Alpha session was closed
    expect((await post('/auth/switch', { tenant_id: TC }, next.access_token)).status).toBe(404);   // no login there
    expect((await post('/auth/switch', { tenant_id: randomUUID() }, next.access_token)).status).toBe(404);
  });

  it('a person with one center just sees that one; a center that is suspended is not offered', async () => {
    const lone = email('lone'); const l = await invite(TC, lone); await accept(l, lone, PW);
    const sess = await (await login(lone, PW)).json();
    expect((await (await get('/auth/me/centers', sess.access_token)).json()).data).toHaveLength(1);
    expect((await post('/auth/switch', { tenant_id: TA }, sess.access_token)).status).toBe(404);
    await fx.query("UPDATE tenant_status SET status='suspended' WHERE tenant_id=$1", [TB]);
    const r = await (await login(E, PW)).json();
    expect(r.choose_center).toBeUndefined(); expect(r.user.tenant_id).toBe(TA);   // only Alpha is open: straight in
    await fx.query("UPDATE tenant_status SET status='active' WHERE tenant_id=$1", [TB]);
  });

  it('changing the password in one center changes it for all; other devices everywhere are signed out', async () => {
    const A = await (await login(E, PW, { tenant_id: TA })).json(); const B = await (await login(E, PW, { tenant_id: TB })).json();
    const ch = await post('/auth/password/change', { current_password: PW, new_password: 'Brand9newpass' }, A.access_token);
    expect(ch.status).toBe(204);
    expect((await get('/auth/me', A.access_token)).status).toBe(200);             // the device that changed it stays
    expect((await get('/auth/me', B.access_token)).status).toBe(401);             // the Beta session did not
    expect((await login(E, PW, { tenant_id: TB })).status).toBe(401);
    expect((await login(E, 'Brand9newpass', { tenant_id: TB })).status).toBe(200);
    expect((await (await login(E, 'Brand9newpass')).json()).choose_center).toBe(true);
    // put it back for the next tests
    const back = await post('/auth/password/change', { current_password: 'Brand9newpass', new_password: PW }, (await (await login(E, 'Brand9newpass', { tenant_id: TA })).json()).access_token);
    expect(back.status).toBe(204);
  });

  it('forgot password by email (no center named) resets every center of the person', async () => {
    expect((await post('/auth/password/forgot', { identifier: E })).status).toBe(202);
    const ev = (await fx.query("SELECT payload FROM outbox WHERE event_type='auth.otp.requested' AND payload->>'purpose'='password_reset' AND payload->>'email'=$1 ORDER BY occurred_at DESC LIMIT 1", [E])).rows[0];
    expect(ev).toBeTruthy();
    expect((await post('/auth/password/reset', { identifier: E, otp: ev.payload.code, new_password: 'Reset7password' })).status).toBe(204);
    expect((await login(E, 'Reset7password', { tenant_id: TA })).status).toBe(200);
    expect((await login(E, 'Reset7password', { tenant_id: TB })).status).toBe(200);
    expect((await login(E, PW, { tenant_id: TB })).status).toBe(401);
  });

  it('failed attempts count for the whole person: five wrong passwords lock every center', async () => {
    const em = email('locky'); const x = await invite(TA, em); await accept(x, em, PW); const y = await invite(TB, em); await accept(y, em, PW);
    for (let i = 0; i < 5; i++) await login(em, 'Wrong1password', { tenant_id: TA });
    const r = await login(em, PW, { tenant_id: TB });
    expect(r.status).toBe(423);
  });

  it('students join the same way, and a guardian/student pair with one email is one person', async () => {
    const em = email('both'); const g = await invite(TA, em, 'guardian'); await accept(g, em, PW);
    const st = await invite(TB, em, 'student'); expect((await accept(st, em, 'Different1x')).status).toBe(409);
    expect((await accept(st, em, PW)).status).toBe(204);
    const j = await (await login(em, PW)).json();
    expect(j.centers.map((c: any) => c.user_type).sort()).toEqual(['guardian', 'student']);
  });

  it('staff of two centers with the same email are NOT merged (still must name the center)', async () => {
    const svc = new IdentityService(pool, await TokenService.create({} as any, fs.mkdtempSync(path.join(os.tmpdir(), 'keys-'))));
    const em = email('staff');
    await svc.createUser(fx, { tenant_id: TA, user_type: 'staff', display_name: 'S1', email: em, password: PW, roleKeys: [] });
    await svc.createUser(fx, { tenant_id: TB, user_type: 'staff', display_name: 'S2', email: em, password: PW, roleKeys: [] });
    const r = await login(em, PW);
    expect(r.status).toBe(409); expect((await r.json()).code).toBe('TENANT_REQUIRED');
  });
});
