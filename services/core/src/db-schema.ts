import type { Pool, PoolClient } from 'pg';
import { withTransaction } from './lib';

/** Schema holding this service's tables. Always 'public' at runtime; tests point it at a throw-away schema. */
export const DB = { schema: 'public' };

/**
 * Platform-level transaction: tenants table is readable across tenants (RLS policy checks app.platform).
 * Only for code paths we control (registration slug check, platform admin) — never driven by user input.
 */
export function withPlatform<T>(pool: Pool, fn: (db: PoolClient) => Promise<T>): Promise<T> {
  return withTransaction(pool, async (db) => {
    await db.query("SELECT set_config('app.platform', 'on', true)");
    return fn(db);
  });
}
