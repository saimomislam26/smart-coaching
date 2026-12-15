import type { Pool, PoolClient } from 'pg';

type Q = Pick<Pool | PoolClient, 'query'>;
export const GRACE_DEFAULT = 3;
export const GRACE_MAX = 60;

/** Days a center keeps working after its plan ended, before it is suspended. Set by the platform owner (0 = suspend at once). */
export async function graceDays(q: Q): Promise<number> {
  try {
    const v = (await q.query("SELECT value FROM platform_settings WHERE key='plan_grace_days'")).rows[0]?.value;
    const n = Number(v);
    return Number.isInteger(n) && n >= 0 && n <= GRACE_MAX ? n : GRACE_DEFAULT;
  } catch { return GRACE_DEFAULT; }
}
