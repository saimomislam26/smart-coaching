import type { Pool } from 'pg';
import { PERMISSIONS, SYSTEM_ROLES } from './catalog';

/** Idempotent: safe to run on every start. Updates names/permissions of system roles to match code. */
export async function seedRbac(pool: Pool): Promise<void> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query("SELECT set_config('app.system', 'on', true)");   // seeding the system roles is a system-scope job
    for (const p of PERMISSIONS) {
      await c.query(
        `INSERT INTO permissions(key,module,resource,action) VALUES ($1,$2,$3,$4)
         ON CONFLICT (key) DO UPDATE SET module=EXCLUDED.module, resource=EXCLUDED.resource, action=EXCLUDED.action`,
        [p.key, p.module, p.resource, p.action],
      );
    }
    for (const r of SYSTEM_ROLES) {
      const { rows } = await c.query(
        `INSERT INTO roles(tenant_id,key,name,is_system,scope) VALUES (NULL,$1,$2,true,$3)
         ON CONFLICT (COALESCE(tenant_id,'00000000-0000-0000-0000-000000000000'), key) DO UPDATE SET name=EXCLUDED.name, is_system=true, scope=EXCLUDED.scope
         RETURNING id`,
        [r.key, r.name, r.tenantLevel ? 'tenant' : 'platform'],
      );
      const id = rows[0].id;
      await c.query('DELETE FROM role_permissions WHERE role_id=$1 AND permission_key <> ALL($2)', [id, r.perms]);
      for (const k of r.perms) await c.query('INSERT INTO role_permissions(role_id,permission_key) VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, k]);
    }
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}
