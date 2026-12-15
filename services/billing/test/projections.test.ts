import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as path from 'node:path';
import { Pool } from 'pg';
import { loadEnv, runMigrations, withTenant, withTransaction, dispatchEvent, newEventId, EventEnvelope } from '../src/lib';
import { projectionHandlers } from '../src/projections';

loadEnv();
const SCHEMA = 'billingtest';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${SCHEMA}` });
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = (s: number) => `2026-12-01T10:00:${String(s).padStart(2, '0')}.000000Z`;
const envelope = (type: string, tenant: string, payload: object): EventEnvelope => ({ event_id: newEventId(), type, version: 1, tenant_id: tenant, occurred_at: at(0), actor: null, request_id: null, payload });
const send = (e: EventEnvelope) => dispatchEvent(pool, 'billing', projectionHandlers, e, undefined, SCHEMA);
const rows = async (tenant: string, sql: string) => (await withTenant(pool, tenant, (db) => db.query(sql))).rows;
const student = (n: number, secs: number, extra: object = {}) => ({ student_id: id(n), student_code: `STU-${n}`, name: `Student ${n}`, phone: null, status: 'active', branch_id: null, class_id: id(900), deleted: false, primary_guardian_phone: '01711000000', as_of: at(secs), ...extra });
const enrollment = (n: number, secs: number, extra: object = {}) => ({ enrollment_id: id(n), student_id: id(1), batch_id: id(500), kind: 'regular', status: 'approved', start_date: '2026-12-01', end_date: null, class_id: id(900), branch_id: null, session_id: null, teacher_id: id(700), subject_ids: [id(801), id(802)], as_of: at(secs), ...extra });

beforeAll(async () => {
  await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await pool.query(`CREATE SCHEMA ${SCHEMA}`);
  await runMigrations(pool, SCHEMA, path.join(__dirname, '..', 'migrations'));
});
afterAll(async () => { await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`); await pool.end(); });

describe('student copy', () => {
  it('is created and then follows updates, grouping siblings by guardian phone', async () => {
    await send(envelope('student.updated', A, student(1, 1)));
    await send(envelope('student.updated', A, student(2, 1)));
    await send(envelope('student.updated', A, student(1, 5, { name: 'Renamed', status: 'suspended' })));
    const r = await rows(A, 'SELECT full_name, status, sibling_group_key FROM student_refs ORDER BY student_code');
    expect(r).toEqual([{ full_name: 'Renamed', status: 'suspended', sibling_group_key: '01711000000' }, { full_name: 'Student 2', status: 'active', sibling_group_key: '01711000000' }]);
  });
  it('ignores an older state that arrives late, and applies an event only once', async () => {
    await send(envelope('student.updated', A, student(1, 2, { name: 'Stale' })));
    expect((await rows(A, `SELECT full_name FROM student_refs WHERE student_id='${id(1)}'`))[0].full_name).toBe('Renamed');
    const e = envelope('student.updated', A, student(1, 9, { name: 'Newest' }));
    expect(await send(e)).toBe('processed');
    expect(await send(e)).toBe('duplicate');
  });
  it('marks a deleted student', async () => {
    await send(envelope('student.updated', A, student(2, 8, { deleted: true, primary_guardian_phone: null })));
    expect((await rows(A, `SELECT deleted, sibling_group_key FROM student_refs WHERE student_id='${id(2)}'`))[0]).toEqual({ deleted: true, sibling_group_key: null });
  });
});

describe('enrollment copy', () => {
  it('stores class, teacher, subjects and dates', async () => {
    await send(envelope('enrollment.approved', A, { snapshot: enrollment(10, 1) }));
    const [r] = await rows(A, "SELECT status, class_id, teacher_id, subject_ids::text[] AS subject_ids, to_char(start_date,'YYYY-MM-DD') AS start_date FROM enrollment_refs");
    expect(r).toEqual({ status: 'approved', class_id: id(900), teacher_id: id(700), subject_ids: [id(801), id(802)], start_date: '2026-12-01' });
  });
  it('a transfer closes the old enrollment and opens the new one', async () => {
    await send(envelope('enrollment.transferred', A, { snapshot: enrollment(10, 3, { status: 'transferred' }), new_snapshot: enrollment(11, 3, { batch_id: id(501) }) }));
    expect(await rows(A, 'SELECT enrollment_id, status FROM enrollment_refs ORDER BY enrollment_id')).toEqual([{ enrollment_id: id(10), status: 'transferred' }, { enrollment_id: id(11), status: 'approved' }]);
  });
  it('an event without a snapshot (sent by an older Core) changes nothing', async () => {
    await send(envelope('enrollment.withdrawn', A, { enrollment_id: id(11) }));
    expect((await rows(A, `SELECT status FROM enrollment_refs WHERE enrollment_id='${id(11)}'`))[0].status).toBe('approved');
  });
});

describe('schema guarantees', () => {
  it('one center cannot see another center’s rows', async () => {
    expect(await rows(B, 'SELECT 1 FROM student_refs')).toEqual([]);
    expect(await rows(B, 'SELECT 1 FROM enrollment_refs')).toEqual([]);
  });
  it('every table with a tenant_id has forced row-level security', async () => {
    const r = await pool.query(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
         JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname='tenant_id'
        WHERE n.nspname=$1 AND c.relkind='r' AND c.relname <> 'outbox' AND NOT (c.relrowsecurity AND c.relforcerowsecurity)`, [SCHEMA]);
    expect(r.rows).toEqual([]);
  });
  it('a row cannot point at another center’s fee plan', async () => {
    const plan = (await rows(A, `INSERT INTO fee_plans(tenant_id,name,model,billing_cycle) VALUES ('${A}','Monthly','monthly','monthly') RETURNING id`))[0].id;
    await expect(rows(B, `INSERT INTO fee_plan_rules(tenant_id,fee_plan_id,class_id,amount) VALUES ('${B}','${plan}','${id(900)}',100)`)).rejects.toThrow(/foreign key/);
  });
  it('ledger entries cannot be changed or removed', async () => {
    await rows(A, `INSERT INTO ledger_entries(tenant_id,account,direction,amount) VALUES ('${A}','cash','debit',100)`);
    await expect(rows(A, 'UPDATE ledger_entries SET amount=1')).rejects.toThrow(/append-only/);
    await expect(rows(A, 'DELETE FROM ledger_entries')).rejects.toThrow(/append-only/);
    await expect(withTransaction(pool, (db) => db.query('TRUNCATE ledger_entries'))).rejects.toThrow(/append-only/);
  });
});
