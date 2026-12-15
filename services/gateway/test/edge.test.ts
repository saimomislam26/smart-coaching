import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import 'reflect-metadata';
import * as http from 'node:http';
import { Module, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { JwtVerifier, createTestKeys, ProblemFilter, requestContextMiddleware } from '../src/lib';
import { GatewayModule } from '../src/edge/gateway.module';
import { GatewayConfig, resolveRoute, isPublicRoute, isStrictRoute, lapsedMayCall } from '../src/edge/config';
import { RateLimiter } from '../src/edge/rate-limit';

type Seen = { service: string; method: string; url: string; headers: http.IncomingHttpHeaders; body: string };
let seen: Seen[] = [];
let billingDown = false;
const servers: http.Server[] = [];
const fake = async (service: string) => {
  const s = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ service, method: req.method!, url: req.url!, headers: req.headers, body });
      res.setHeader('content-type', 'application/json');
      if (billingDown && req.url!.startsWith('/billing/reports/overview')) { res.statusCode = 503; return res.end('{}'); }
      if (req.url!.startsWith('/billing/reports/overview')) return res.end(JSON.stringify({ totals: { overdue: '0.00' } }));
      if (req.url === '/auth/login') res.setHeader('set-cookie', ['sc_refresh=abc; HttpOnly; Path=/', 'other=1']);
      res.end(JSON.stringify({ from: service, url: req.url }));
    });
  });
  await new Promise<void>((r) => s.listen(0, r));
  servers.push(s);
  return `http://127.0.0.1:${(s.address() as any).port}`;
};

let base = ''; let app: any; let token = ''; let tick = 0;
const call = (p: string, init: RequestInit = {}) => fetch(base + p, init);

beforeAll(async () => {
  const [auth, core, billing, notify] = await Promise.all(['auth', 'core', 'billing', 'notify'].map(fake));
  const keys = await createTestKeys();
  token = await keys.sign({ sub: 'u1', tenant_id: 't1', user_type: 'staff', perms: ['*'] });
  const cfg: GatewayConfig = {
    upstreams: { auth, core, billing, notify },
    corsOrigins: ['http://localhost:3200'],
    limits: { general: { windowMs: 60_000, max: 1000 }, strict: { windowMs: 60_000, max: 3 } },
    upstreamTimeoutMs: 2000,
    dashboardTimeoutMs: 500,
  };
  const verifier = await JwtVerifier.fromPublicKeyPem(keys.publicPem);
  class T {}
  (Module({ imports: [GatewayModule.register(cfg, verifier, new RateLimiter(() => tick))] }) as any)(T);
  app = await NestFactory.create(T, { logger: false, rawBody: true });
  const log: any = { info() {}, warn() {}, error() {}, debug() {}, child: () => log };
  app.use(requestContextMiddleware(log));
  app.useGlobalFilters(new ProblemFilter(log));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.listen(0);
  base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
});
afterAll(async () => { await app.close(); servers.forEach((s) => s.close()); });

describe('plan-ended (lapsed) sessions', () => {
  it('may only sign out / refresh, see and pay the plan', () => {
    for (const [m, p] of [['GET', 'auth/me'], ['POST', 'auth/logout'], ['POST', 'auth/refresh'], ['GET', 'plan'], ['GET', 'plan/payments'], ['POST', 'plan/payments/initiate'], ['GET', 'plans']]) expect(lapsedMayCall(m, p)).toBe(true);
    for (const [m, p] of [['GET', 'students'], ['POST', 'students'], ['GET', 'dashboard'], ['PUT', 'settings/x'], ['GET', 'billing/invoices'], ['POST', 'plan'], ['GET', 'platform/tenants']]) expect(lapsedMayCall(m, p)).toBe(false);
  });
});

describe('route table', () => {
  it('maps prefixes to services', () => {
    const u = { auth: 'A', core: 'C', billing: 'B', notify: 'N' };
    expect(resolveRoute('auth/login', u)).toMatchObject({ base: 'A', path: '/auth/login' });
    expect(resolveRoute('billing/invoices?x=1', u)).toMatchObject({ base: 'B', path: '/billing/invoices?x=1' });
    expect(resolveRoute('notify/messages', u).service).toBe('notify');
    expect(resolveRoute('students/1', u)).toMatchObject({ base: 'C', path: '/students/1' });
  });
  it('knows public and strict routes', () => {
    expect(isPublicRoute('POST', 'auth/login')).toBe(true);
    expect(isPublicRoute('GET', 'auth/me')).toBe(false);
    expect(isPublicRoute('GET', 'plans')).toBe(true);        // plan catalog for the sign-up wizard
    expect(isPublicRoute('POST', 'plans')).toBe(false);
    expect(isPublicRoute('POST', 'students')).toBe(false);
    expect(isPublicRoute('POST', 'tenants/register')).toBe(true);
    expect(isStrictRoute('tenants/register')).toBe(true);
    expect(isStrictRoute('auth/password/forgot')).toBe(true);
    expect(isStrictRoute('students')).toBe(false);
    expect(isStrictRoute('auth/refresh')).toBe(false);       // restoring a session needs a secret cookie; it must not be throttled like a password guess
  });
});

describe('proxying', () => {
  it('forwards public login with body, request id and set-cookie headers', async () => {
    seen = [];
    const r = await call('/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-request-id': 'rid-1' }, body: JSON.stringify({ identifier: 'a', password: 'b' }) });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ from: 'auth', url: '/auth/login' });
    expect(seen[0].body).toBe('{"identifier":"a","password":"b"}');
    expect(seen[0].headers['x-request-id']).toBeTruthy();
    expect(r.headers.getSetCookie()).toHaveLength(2);
  });

  it('blocks protected routes without a valid token (never reaches upstream)', async () => {
    seen = [];
    expect((await call('/api/v1/students')).status).toBe(401);
    expect((await call('/api/v1/students', { headers: { authorization: 'Bearer abc.def.ghi' } })).status).toBe(401);
    const [h, p, s] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, 'base64url').toString()), tenant_id: 'other' })).toString('base64url');
    expect((await call('/api/v1/students', { headers: { authorization: `Bearer ${h}.${forged}.${s}` } })).status).toBe(401);
    expect(seen).toHaveLength(0);
  });

  it('routes authenticated calls to the right service and keeps the query string', async () => {
    seen = [];
    const auth = { authorization: `Bearer ${token}` };
    expect((await (await call('/api/v1/students?page=2', { headers: auth })).json() as any).from).toBe('core');
    expect((await (await call('/api/v1/billing/invoices', { headers: auth })).json() as any).from).toBe('billing');
    expect((await (await call('/api/v1/auth/me', { headers: auth })).json() as any).from).toBe('auth');
    expect(seen.map((x) => x.url)).toEqual(['/students?page=2', '/billing/invoices', '/auth/me']);
    expect(seen[0].headers.authorization).toBe(`Bearer ${token}`);
  });

  it('returns 502 when the upstream is down', async () => {
    const dead = http.createServer(); await new Promise<void>((r) => dead.listen(0, r));
    const port = (dead.address() as any).port; dead.close();
    const realCore = GatewayModule.cfg.upstreams.core;
    GatewayModule.cfg.upstreams.core = `http://127.0.0.1:${port}`;
    const r = await call('/api/v1/students', { headers: { authorization: `Bearer ${token}` } });
    GatewayModule.cfg.upstreams.core = realCore;
    expect(r.status).toBe(502);
  });
});

describe('edge protections', () => {
  it('rate-limits strict endpoints with Retry-After, then recovers', async () => {
    tick += 61_000; // fresh window (an earlier test already used the login bucket)
    const hit = () => call('/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    for (let i = 0; i < 3; i++) expect((await hit()).status).toBe(200);
    const blocked = await hit();
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    tick += 61_000; // next window
    expect((await hit()).status).toBe(200);
  });

  it('answers CORS preflight only for allowed origins', async () => {
    const ok = await call('/api/v1/auth/login', { method: 'OPTIONS', headers: { origin: 'http://localhost:3200', 'access-control-request-method': 'POST' } });
    expect(ok.status).toBe(204);
    expect(ok.headers.get('access-control-allow-origin')).toBe('http://localhost:3200');
    expect(ok.headers.get('access-control-allow-credentials')).toBe('true');
    const bad = await call('/api/v1/auth/login', { method: 'OPTIONS', headers: { origin: 'http://evil.example' } });
    expect(bad.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('accepts browser error reports without auth', async () => {
    const r = await call('/api/v1/client-logs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: 'boom', url: '/x', app: 'web-app' }) });
    expect(r.status).toBe(204);
  });
});

describe('dashboard in one call', () => {
  it('needs a token, fans out to core and billing, and keeps working when billing is down', async () => {
    expect((await call('/api/v1/dashboard')).status).toBe(401);
    seen = []; billingDown = false;
    const ok = await (await call('/api/v1/dashboard', { headers: { authorization: `Bearer ${token}` } })).json() as any;
    expect(ok.partial).toEqual([]);
    expect(ok.money).toMatchObject({}); expect(ok).toHaveProperty('generated_at');
    expect(seen.map((s) => s.service).sort()).toEqual(['billing', 'core', 'core', 'core', 'core', 'core']);
    expect(seen.every((s) => s.headers.authorization === `Bearer ${token}`)).toBe(true);
    billingDown = true;
    const res = await call('/api/v1/dashboard', { headers: { authorization: `Bearer ${token}` } });
    const part = await res.json() as any;
    billingDown = false;
    expect(res.status).toBe(200);
    expect(part.money).toBeNull(); expect(part.partial).toEqual(['money']);
    expect(part).toHaveProperty('today');
  });
});
