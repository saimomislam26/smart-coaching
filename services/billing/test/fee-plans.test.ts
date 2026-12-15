import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import 'reflect-metadata';
import * as path from 'node:path';
import { Module, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { loadEnv, runMigrations, AuthModule, JwtVerifier, ProblemFilter, createTestKeys, dispatchEvent, newEventId } from '../src/lib';
import { FeePlansModule } from '../src/fees/fee-plans.module';
import { projectionHandlers } from '../src/projections';

loadEnv();
const SCHEMA = 'billingtest_fees';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${SCHEMA}` });
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let base = ''; let app: any; let sign: Awaited<ReturnType<typeof createTestKeys>>['sign'];
const call = async (method: string, p: string, o: { tenant?: string | null; perms?: string[]; body?: unknown } = {}) => {
  const token = await sign({ sub: id(1), tenant_id: o.tenant === undefined ? A : o.tenant, user_type: 'staff' as any, perms: o.perms ?? ['fees.*'] });
  const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  return { s: r.status, b: r.status === 204 ? null : ((await r.json()) as any) };
};
const create = (body: object, tenant = A) => call('POST', '/billing/fee-plans', { body, tenant });

beforeAll(async () => {
  await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await pool.query(`CREATE SCHEMA ${SCHEMA}`);
  await runMigrations(pool, SCHEMA, path.join(__dirname, '..', 'migrations'));
  const keys = await createTestKeys(); sign = keys.sign;
  class T {}
  (Module({ imports: [AuthModule.forRoot(await JwtVerifier.fromPublicKeyPem(keys.publicPem)), FeePlansModule.register(pool)] }) as any)(T);
  app = await NestFactory.create(T, { logger: false });
  app.useGlobalFilters(new ProblemFilter({ warn() {}, error() {}, info() {}, debug() {} } as any));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  await app.listen(0);
  base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
});
afterAll(async () => { await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`); await app.close(); await pool.end(); });

describe('fee plans', () => {
  it('create, read, update, delete', async () => {
    const r = await create({ name: 'Monthly tuition', code: 'MON', model: 'monthly', amount: '1500', due_day: 10 });
    expect(r.s).toBe(201);
    expect(r.b).toMatchObject({ amount: '1500.00', billing_cycle: 'monthly', late_fee_type: 'none', is_active: true, rules: [] });
    const u = await call('PATCH', `/billing/fee-plans/${r.b.id}`, { body: { amount: '1600.50', late_fee_type: 'flat', late_fee_value: '50' } });
    expect(u.b).toMatchObject({ name: 'Monthly tuition', amount: '1600.50', late_fee_value: '50.00', due_day: 10 });
    expect((await call('GET', '/billing/fee-plans')).b.data.map((p: any) => p.name)).toContain('Monthly tuition');
    expect((await call('DELETE', `/billing/fee-plans/${r.b.id}`)).s).toBe(204);
    expect((await call('GET', `/billing/fee-plans/${r.b.id}`)).s).toBe(404);
    expect((await create({ name: 'Monthly tuition', model: 'monthly', amount: '1' })).s).toBe(201);   // the name is free again
  });
  it('refuses bad input', async () => {
    await create({ name: 'Taken', model: 'monthly', amount: '1' });
    expect((await create({ name: 'taken', model: 'monthly', amount: '1' })).b.code).toBe('FEE_PLAN_EXISTS');
    for (const body of [
      { name: 'x', model: 'weekly', amount: '1' }, { name: 'x', model: 'monthly', amount: '-5' }, { name: 'x', model: 'monthly', amount: '1.234' },
      { name: 'x', model: 'monthly', amount: '1', due_day: 31 }, { name: 'x', model: 'monthly', amount: '1', late_fee_type: 'percent', late_fee_value: '150' },
      { name: 'x', model: 'monthly', amount: '1', late_fee_type: 'flat' }, { name: 'x', model: 'installment', amount: '1' },
      { name: 'x', model: 'installment', amount: '1', installment_template: [{ percent: 50, due_offset_days: 0 }, { percent: 40, due_offset_days: 30 }] },
      { name: 'x', model: 'installment', amount: '1', installment_template: [{ percent: 50, due_offset_days: 30 }, { percent: 50, due_offset_days: 0 }] },
    ]) expect((await create(body)).s, JSON.stringify(body)).toBeGreaterThanOrEqual(400);
  });
  it('a free plan has no amount or late fee', async () => {
    expect((await create({ name: 'Free seat', model: 'free', amount: '900', late_fee_type: 'flat', late_fee_value: '10' })).b).toMatchObject({ amount: '0.00', late_fee_type: 'none' });
  });
  it('previews an installment plan', async () => {
    const p = (await create({ name: 'Course in parts', model: 'installment', amount: '9000', installment_template: [{ percent: 50, due_offset_days: 0 }, { percent: 50, due_offset_days: 30 }] })).b;
    expect((await call('POST', `/billing/fee-plans/${p.id}/preview`, { body: {} })).b.installments.map((i: any) => i.amount)).toEqual(['4500.00', '4500.00']);
  });
  it('price overrides apply to a real enrollment from Billing’s own copy', async () => {
    await dispatchEvent(pool, 'billing', projectionHandlers, { event_id: newEventId(), type: 'enrollment.approved', version: 1, tenant_id: A, occurred_at: new Date().toISOString(), actor: null, request_id: null,
      payload: { snapshot: { enrollment_id: id(10), student_id: id(11), batch_id: id(500), class_id: id(900), subject_ids: [id(801)], kind: 'regular', status: 'approved', as_of: new Date().toISOString() } } }, undefined, SCHEMA);
    const p = (await create({ name: 'By class', model: 'monthly', amount: '1000' })).b;
    const put = await call('PUT', `/billing/fee-plans/${p.id}/rules`, { body: { rules: [{ class_id: id(900), amount: '900' }, { batch_id: id(500), amount: '1200' }] } });
    expect(put.s).toBe(200);
    expect(put.b.rules).toHaveLength(2);
    const v = await call('POST', `/billing/fee-plans/${p.id}/preview`, { body: { enrollment_id: id(10) } });
    expect(v.s).toBe(200);
    expect(v.b.amount).toBe('1200.00');
    expect((await call('POST', `/billing/fee-plans/${p.id}/preview`, { body: { class_id: id(900) } })).b.amount).toBe('900.00');
    expect((await call('PUT', `/billing/fee-plans/${p.id}/rules`, { body: { rules: [{ amount: '1' }] } })).s).toBe(422);
    expect((await call('PUT', `/billing/fee-plans/${p.id}/rules`, { body: { rules: [{ class_id: id(900), amount: '1' }, { class_id: id(900), amount: '2' }] } })).s).toBe(422);
    expect((await call('GET', `/billing/fee-plans/${p.id}`)).b.rules).toHaveLength(2);          // a refused save changes nothing
  });
  it('another center cannot see or touch a plan', async () => {
    const p = (await create({ name: 'Private', model: 'monthly', amount: '1' })).b;
    expect((await call('GET', '/billing/fee-plans', { tenant: B })).b.data).toEqual([]);
    for (const [m, url, body] of [['GET', ''], ['PATCH', '', { amount: '2' }], ['DELETE', ''], ['PUT', '/rules', { rules: [] }], ['POST', '/preview', {}]] as const)
      expect((await call(m, `/billing/fee-plans/${p.id}${url}`, { tenant: B, body })).s, m + url).toBe(404);
    expect((await call('POST', `/billing/fee-plans/${(await create({ name: 'Mine', model: 'monthly', amount: '1' }, B)).b.id}/preview`, { tenant: B, body: { enrollment_id: id(10) } })).s).toBe(422);
  });
  it('needs the right permission and a center account', async () => {
    expect((await call('GET', '/billing/fee-plans', { perms: ['students.*'] })).s).toBe(403);
    expect((await call('POST', '/billing/fee-plans', { perms: ['fees.rule.read'], body: { name: 'n', model: 'monthly' } })).s).toBe(403);
    expect((await call('GET', '/billing/fee-plans', { tenant: null })).s).toBe(403);
    expect((await fetch(base + '/billing/fee-plans')).status).toBe(401);
  });
});
