import type { Pool, PoolClient } from 'pg';
import { AppError, JwtClaims, withTenant, withTransaction } from './lib';

/** Schema holding this service's tables. Always 'public' at runtime; tests point it at a throw-away schema. */
export const DB = { schema: 'public' };

/**
 * Every database access in Auth runs inside ONE of these scopes (Postgres RLS enforces them — see migration 0003):
 *  - withClaims   : a signed-in caller. Center users → their center only. Platform users → center-less rows only.
 *  - withSystem   : narrow pre-login / internal flows that must look across centers (login, refresh, OTP,
 *                   provisioning, seeding). Keep the work inside it small and keyed by a secret/identifier.
 * Code outside a scope sees no rows at all.
 */
export async function withClaims<T>(pool: Pool, c: JwtClaims, fn: (db: PoolClient) => Promise<T>): Promise<T> {
  if (c.tenant_id) return withTenant(pool, c.tenant_id, fn);
  if (c.user_type !== 'platform') throw new AppError('TENANT_REQUIRED', 403, 'This account has no center');
  return withTransaction(pool, async (db) => {
    await db.query("SELECT set_config('app.platform', 'on', true)");
    return fn(db);
  });
}

export function withSystem<T>(pool: Pool, fn: (db: PoolClient) => Promise<T>): Promise<T> {
  return withTransaction(pool, async (db) => {
    await db.query("SELECT set_config('app.system', 'on', true)");
    return fn(db);
  });
}

/** One statement in system scope (convenience for the pre-login flows). */
export const systemQuery = (pool: Pool, sql: string, params?: unknown[]) => withSystem(pool, (db) => db.query(sql, params));
