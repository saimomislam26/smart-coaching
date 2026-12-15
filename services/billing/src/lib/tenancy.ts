import type { Pool, PoolClient } from 'pg';
import { getContext } from './context';
import { AppError } from './errors';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** SQL that turns on tenant isolation for a table that has a tenant_id column. */
export function rlsSql(schema: string, table: string): string {
  return `
ALTER TABLE ${schema}.${table} ENABLE ROW LEVEL SECURITY;
ALTER TABLE ${schema}.${table} FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON ${schema}.${table};
CREATE POLICY tenant_isolation ON ${schema}.${table}
  USING      (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);`;
}

/**
 * Runs `fn` in ONE transaction with `app.tenant_id` set (transaction-local), so Postgres RLS
 * restricts every statement to that tenant. Commits on success, rolls back on error.
 */
export async function withTenant<T>(pool: Pool, tenantId: string, fn: (db: PoolClient) => Promise<T>): Promise<T> {
  if (!UUID.test(tenantId)) throw new AppError('TENANT_REQUIRED', 400, 'A valid tenant is required');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

/** Same, taking the tenant from the active request context (set after JWT verification). */
export function withContextTenant<T>(pool: Pool, fn: (db: PoolClient) => Promise<T>): Promise<T> {
  const tenantId = getContext()?.tenantId;
  if (!tenantId) throw new AppError('TENANT_REQUIRED', 401, 'No tenant in request context');
  return withTenant(pool, tenantId, fn);
}

/** Transaction without a tenant (platform/system work, e.g. outbox relay). RLS-protected rows stay invisible. */
export async function withTransaction<T>(pool: Pool, fn: (db: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const r = await fn(client);
    await client.query('COMMIT');
    return r;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}
