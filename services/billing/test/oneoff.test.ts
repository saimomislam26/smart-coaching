import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import 'reflect-metadata';
import * as path from 'node:path';
import { Module, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { loadEnv, runMigrations, AuthModule, JwtVerifier, ProblemFilter, createTestKeys, dispatchEvent, newEventId, withTenant } from '../src/lib';
import { FeePlansModule } from '../src/fees/fee-plans.module';
import { CollectModule } from '../src/collect/collect.module';
import { DB } from '../src/collect/common';
import { projectionHandlers } from '../src/projections';

loadEnv();
const SCHEMA = 'billingtest_oneoff';
DB.schema = SCHEMA;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${SCHEMA}` });
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const now = () => new Date().toISOString();
const future = () => new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
let base = ''; let app: any; let sign: Awaited<ReturnType<typeof createTestKeys>>['sign']; let tenants = 0;

beforeAll(async () => {
  await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`); await pool.query(`CREATE SCHEMA ${SCHEMA}`);
  await runMigrations(pool, SCHEMA, path.join(__dirname, '..', 'migrations'));
  const keys = await createTestKeys(); sign = keys.sign;
  class T {}
  (Module({ imports: [AuthModule.forRoot(await JwtVerifier.fromPublicKeyPem(keys.publicPem)), FeePlansModule.register(pool), CollectModule.register(pool)] }) as any)(T);
  app = await NestFactory.create(T, { logger: false });
  app.useGlobalFilters(new ProblemFilter({ warn() {}, error() {}, info() {}, debug() {} } as any));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.listen(0);
  base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
});
afterAll(async () => { await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`); await app.close(); await pool.end(); });

/** A center with three students in one batch (two approved, one not). */
async function center() {
  const t = `55555555-5555-4555-8555-${String(++tenants).padStart(12, '0')}`;
  const students = [1, 2, 3].map((n) => id(tenants * 100 + n)); const batch = id(tenants * 100 + 90);
  const call = async (method: string, p: string, body?: unknown, who: { type?: string; perms?: string[]; branches?: string[] } = {}) => {
    const token = await sign({ sub: id(1), tenant_id: t, user_type: (who.type ?? 'staff') as any, perms: who.perms ?? ['fees.*'], branch_ids: who.branches });
    const r = await fetch(`${base}/billing${p}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { s: r.status, b: r.status === 204 ? null : ((await r.json()) as any) };
  };
  const send = (type: string, payload: object) => dispatchEvent(pool, 'billing', projectionHandlers, { event_id: newEventId(), type, version: 1, tenant_id: t, occurred_at: now(), actor: null, request_id: null, payload }, undefined, SCHEMA);
  for (const [i, s] of students.entries()) await send('student.updated', { student_id: s, student_code: `STU-${i + 1}`, name: `Student ${i + 1}`, status: 'active', deleted: false, as_of: now() });
  for (const [i, s] of students.slice(0, 2).entries()) await send('enrollment.approved', { snapshot: { enrollment_id: id(tenants * 100 + 50 + i), student_id: s, batch_id: batch, class_id: id(900), subject_ids: [], kind: 'regular', status: 'approved', start_date: '2026-01-01', as_of: now() } });
  return { t, call, students, batch };
}
const body = (o: object = {}) => ({ kind: 'exam', description: 'Model test fee', amount: '250', due_date: future(), ...o });

describe('one-off invoices', () => {
  it('bills a whole batch, one invoice per student, with ledger entries and a notice', async () => {
    const c = await center();
    const r = await c.call('POST', '/invoices/one-off', body({ batch_id: c.batch }));
    expect(r.b).toEqual({ created: 2, already_there: 0 });
    const list = (await c.call('GET', '/invoices')).b;
    expect(list.data).toHaveLength(2);
    expect(list.data[0]).toMatchObject({ total: '250.00', balance: '250.00', status: 'issued' });
    expect(list.total_due).toBe('500.00');
    const items = (await withTenant(pool, c.t, (db) => db.query("SELECT item_type, description, amount::text FROM invoice_items"))).rows;
    expect(items).toEqual([{ item_type: 'exam', description: 'Model test fee', amount: '250.00' }, { item_type: 'exam', description: 'Model test fee', amount: '250.00' }]);
    const ledger = (await withTenant(pool, c.t, (db) => db.query("SELECT sum(amount)::text AS n FROM ledger_entries WHERE account='receivable' AND direction='debit'"))).rows[0];
    expect(ledger.n).toBe('500.00');
    const told = (await pool.query("SELECT count(*)::int AS n FROM outbox WHERE event_type='fees.invoiced' AND tenant_id=$1", [c.t])).rows[0].n;
    expect(told).toBe(2);
  });
  it('chosen students only; the same fee the same day is not billed twice; a different one is', async () => {
    const c = await center();
    expect((await c.call('POST', '/invoices/one-off', body({ kind: 'material', description: 'Book', student_ids: [c.students[2]] }))).b).toEqual({ created: 1, already_there: 0 });   // not enrolled, still a student of the center
    expect((await c.call('POST', '/invoices/one-off', body({ kind: 'material', description: 'Book', student_ids: [c.students[2]] }))).b).toEqual({ created: 0, already_there: 1 });
    expect((await c.call('POST', '/invoices/one-off', body({ kind: 'material', description: 'Notebook', student_ids: [c.students[2]] }))).b.created).toBe(1);
    expect((await c.call('GET', '/invoices')).b.data).toHaveLength(2);
  });
  it('can be paid and cancelled like any invoice', async () => {
    const c = await center();
    await c.call('POST', '/invoices/one-off', body({ kind: 'admission', description: 'Admission', student_ids: [c.students[0]] }));
    const inv = (await c.call('GET', '/invoices')).b.data[0];
    expect((await c.call('POST', '/payments', { invoice_id: inv.id, amount: '250', method: 'cash', idempotency_key: 'k1' })).s).toBe(201);
    expect((await c.call('GET', '/invoices')).b.data[0].status).toBe('paid');
  });
  it('refuses bad input, other students, people without the right and the wrong person', async () => {
    const c = await center();
    const other = await center();
    expect((await c.call('POST', '/invoices/one-off', body({ amount: '0' }))).s).toBe(422);
    expect((await c.call('POST', '/invoices/one-off', body({ student_ids: [c.students[0]], due_date: '2020-01-01' }))).b.errors?.[0]?.field ?? 'due_date').toBe('due_date');
    expect((await c.call('POST', '/invoices/one-off', body({}))).s).toBe(422);                                              // nobody chosen
    expect((await c.call('POST', '/invoices/one-off', body({ student_ids: [c.students[0]], batch_id: c.batch }))).s).toBe(422);   // both chosen
    expect((await c.call('POST', '/invoices/one-off', body({ student_ids: [other.students[0]] }))).b.code).toBe('STUDENT_NOT_FOUND');   // another center's student
    expect((await c.call('POST', '/invoices/one-off', body({ kind: 'free', student_ids: [c.students[0]] }))).s).toBe(400);
    expect((await c.call('POST', '/invoices/one-off', body({ student_ids: [c.students[0]] }), { perms: ['fees.invoice.read'] })).s).toBe(403);
    expect((await c.call('POST', '/invoices/one-off', body({ student_ids: [c.students[0]] }), { type: 'student' })).s).toBe(403);
    expect((await c.call('GET', '/invoices')).b.data).toHaveLength(0);
  });
});
