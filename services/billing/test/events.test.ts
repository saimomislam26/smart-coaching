import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import * as http from 'node:http';
import { Pool } from 'pg';
import { loadEnv, runMigrations, runWithContext, withTransaction, enqueueEvent, OutboxRelay, dispatchEvent, verifyRequest, newEventId, EventEnvelope, matchesPattern } from '../src/lib';

loadEnv();
const SECRET = 'test-secret';
// everything runs in a throwaway schema so the service's real tables are never touched
const enq = (db: any, evt: any) => enqueueEvent(db, evt, 'libtest');
const disp = (pool: Pool, c: string, h: any, e: any) => dispatchEvent(pool, c, h, e, undefined, 'libtest');
let pool: Pool; let server: http.Server; let url = '';
let received: { env: EventEnvelope; verified: boolean }[] = [];
let failNext = 0;

beforeAll(async () => {
  pool = new Pool({ connectionString: process.env.DATABASE_URL });
  await pool.query('DROP SCHEMA IF EXISTS libtest CASCADE');
  await pool.query('CREATE SCHEMA libtest');
  await runMigrations(pool, 'libtest', '/none');
  server = http.createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      if (failNext > 0) { failNext--; res.statusCode = 500; return res.end(); }
      const v = verifyRequest({ producer: SECRET }, req.headers, req.method!, req.url!, data);
      received.push({ env: JSON.parse(data), verified: v.ok });
      res.statusCode = v.ok ? 202 : 401; res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, r));
  url = `http://127.0.0.1:${(server.address() as any).port}/internal/events`;
});
afterAll(async () => { server.close(); await pool.query('DROP SCHEMA IF EXISTS libtest CASCADE'); await pool.end(); });
beforeEach(async () => { received = []; failNext = 0; await pool.query('TRUNCATE libtest.outbox CASCADE'); });

const relay = (over: object = {}) => new OutboxRelay(pool, { serviceName: 'producer', schema: 'libtest', subscriptions: [{ pattern: 'demo.*', url, secret: SECRET }], backoff: () => 0, ...over });

describe('pattern matching', () => {
  it('matches exact, prefix wildcard and *', () => {
    expect(matchesPattern('demo.*', 'demo.created')).toBe(true);
    expect(matchesPattern('demo.created', 'demo.created')).toBe(true);
    expect(matchesPattern('*', 'x.y')).toBe(true);
    expect(matchesPattern('demo.*', 'other.created')).toBe(false);
    expect(matchesPattern('demo.*', 'demonstration.x')).toBe(false);
  });
});

describe('outbox -> signed HTTP delivery', () => {
  it('delivers a committed event once, signed, with request_id', async () => {
    await runWithContext({ requestId: 'req-1', tenantId: '33333333-3333-4333-8333-333333333333' }, () => withTransaction(pool, (db) => enq(db, { type: 'demo.created', payload: { n: 1 } })));
    const r = relay();
    await r.tick(); await r.tick();
    expect(received).toHaveLength(1);
    expect(received[0].verified).toBe(true);
    expect(received[0].env).toMatchObject({ type: 'demo.created', request_id: 'req-1', payload: { n: 1 } });
  });
  it('does not deliver when the business transaction rolls back', async () => {
    await expect(withTransaction(pool, async (db) => { await enq(db, { type: 'demo.never', payload: {} }); throw new Error('rollback'); })).rejects.toThrow();
    await relay().tick();
    expect(received).toHaveLength(0);
  });
  it('ignores events nobody subscribed to', async () => {
    await withTransaction(pool, (db) => enq(db, { type: 'unrelated.event', payload: {} }));
    await relay().tick();
    expect(received).toHaveLength(0);
  });
  it('retries after a failure and eventually delivers', async () => {
    failNext = 2;
    await withTransaction(pool, (db) => enq(db, { type: 'demo.retry', payload: {} }));
    const r = relay();
    for (let i = 0; i < 4; i++) await r.tick();
    expect(received).toHaveLength(1);
    const d = await pool.query('SELECT status, attempts FROM libtest.outbox_deliveries');
    expect(d.rows[0]).toMatchObject({ status: 'delivered', attempts: 3 });
  });
  it('marks a delivery dead after maxAttempts', async () => {
    failNext = 99;
    await withTransaction(pool, (db) => enq(db, { type: 'demo.dead', payload: {} }));
    const r = relay({ maxAttempts: 2 });
    for (let i = 0; i < 4; i++) await r.tick();
    const d = await pool.query('SELECT status, attempts FROM libtest.outbox_deliveries');
    expect(d.rows[0]).toMatchObject({ status: 'dead', attempts: 2 });
    expect(received).toHaveLength(0);
  });
});

describe('receiver idempotency', () => {
  it('processes an event once and skips duplicates; rolls back handler failures', async () => {
    const calls: string[] = [];
    const env: EventEnvelope = { event_id: newEventId(), type: 'demo.x', version: 1, tenant_id: null, occurred_at: new Date().toISOString(), actor: null, request_id: null, payload: {} };
    const handlers = [{ pattern: 'demo.*', handler: async (e: EventEnvelope) => { calls.push(e.event_id); } }];
    expect(await disp(pool, 'svc', handlers, env)).toBe('processed');
    expect(await disp(pool, 'svc', handlers, env)).toBe('duplicate');
    expect(calls).toHaveLength(1);
    expect(await disp(pool, 'svc', handlers, { ...env, event_id: newEventId(), type: 'other.x' })).toBe('ignored');

    const bad: EventEnvelope = { ...env, event_id: newEventId() };
    await expect(disp(pool, 'svc', [{ pattern: '*', handler: async () => { throw new Error('boom'); } }], bad)).rejects.toThrow('boom');
    // failure rolled back the processed marker -> a retry can succeed
    expect(await disp(pool, 'svc', handlers, bad)).toBe('processed');
  });
});
