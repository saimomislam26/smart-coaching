import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';
import { withTenant, withTransaction, rlsSql, loadEnv } from '../src/lib';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const dbUrl = () => { loadEnv(); return process.env.DATABASE_URL!; };
const url = dbUrl();
let pool: Pool;

beforeAll(async () => {
  pool = new Pool({ connectionString: url });
  await pool.query('DROP TABLE IF EXISTS public.rls_probe');
  await pool.query('CREATE TABLE public.rls_probe (id serial PRIMARY KEY, tenant_id uuid NOT NULL, name text)');
  await pool.query(rlsSql('public', 'rls_probe'));
});
afterAll(async () => { await pool.query('DROP TABLE IF EXISTS public.rls_probe'); await pool.end(); });

describe('tenant isolation (RLS)', () => {
  it('each tenant sees only its own rows', async () => {
    await withTenant(pool, A, (db) => db.query("INSERT INTO public.rls_probe(tenant_id,name) VALUES ($1,'a1'),($1,'a2')", [A]));
    await withTenant(pool, B, (db) => db.query("INSERT INTO public.rls_probe(tenant_id,name) VALUES ($1,'b1')", [B]));
    const a = await withTenant(pool, A, (db) => db.query('SELECT name FROM public.rls_probe ORDER BY name'));
    const b = await withTenant(pool, B, (db) => db.query('SELECT name FROM public.rls_probe ORDER BY name'));
    expect(a.rows.map((r) => r.name)).toEqual(['a1', 'a2']);
    expect(b.rows.map((r) => r.name)).toEqual(['b1']);
  });
  it('without tenant context no rows are visible', async () => {
    const r = await withTransaction(pool, (db) => db.query('SELECT * FROM public.rls_probe'));
    expect(r.rowCount).toBe(0);
  });
  it('a tenant cannot insert rows for another tenant', async () => {
    await expect(withTenant(pool, A, (db) => db.query("INSERT INTO public.rls_probe(tenant_id,name) VALUES ($1,'evil')", [B]))).rejects.toThrow(/row-level security/);
  });
  it('a tenant cannot update or delete another tenant rows (silently 0 rows)', async () => {
    const u = await withTenant(pool, A, (db) => db.query("UPDATE public.rls_probe SET name='hacked' WHERE tenant_id=$1", [B]));
    const d = await withTenant(pool, A, (db) => db.query('DELETE FROM public.rls_probe WHERE tenant_id=$1', [B]));
    expect(u.rowCount).toBe(0); expect(d.rowCount).toBe(0);
  });
  it('tenant setting does not leak to the next pooled connection use', async () => {
    await withTenant(pool, A, (db) => db.query('SELECT 1'));
    const r = await withTransaction(pool, (db) => db.query("SELECT current_setting('app.tenant_id', true) AS t"));
    expect(r.rows[0].t === null || r.rows[0].t === '').toBe(true);
  });
  it('rejects a malformed tenant id (no SQL injection path)', async () => {
    await expect(withTenant(pool, "x'; DROP TABLE public.rls_probe;--", async () => 1)).rejects.toThrow();
  });
  it('rolls back on error', async () => {
    await expect(withTenant(pool, A, async (db) => { await db.query("INSERT INTO public.rls_probe(tenant_id,name) VALUES ($1,'tmp')", [A]); throw new Error('boom'); })).rejects.toThrow('boom');
    const r = await withTenant(pool, A, (db) => db.query("SELECT 1 FROM public.rls_probe WHERE name='tmp'"));
    expect(r.rowCount).toBe(0);
  });
});
