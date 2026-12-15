import type { Pool } from 'pg';
import { withTenant } from '../lib';

/** Which roles the owner chose to be told about the plan (ending soon / ended / usage almost full). The owner is always among them by default. */
export async function planAlertRoles(pool: Pool, tenantId: string): Promise<string[]> {
  try {
    const v = (await withTenant(pool, tenantId, (db) => db.query("SELECT value FROM tenant_settings WHERE key='notifications.plan_alerts'"))).rows[0]?.value;
    return Array.isArray(v?.roles) ? v.roles : ['owner'];
  } catch { return ['owner']; }
}
