import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { AppError } from '../lib';
import { withSystem } from '../db-schema';
import { IdentityService, PG_POOL } from './identity.service';

export interface ProvisionInput {
  tenant_id: string;
  slug: string;
  status: 'pending' | 'active';
  owner: { display_name: string; phone?: string; email?: string; password: string };
}

/** Called by Core (internal API) during tenant registration and for later status changes. */
@Injectable()
export class TenantProvisionService {
  constructor(@Inject(PG_POOL) private pool: Pool, @Inject(IdentityService) private identity: IdentityService) {}

  /**
   * Atomically: tenant_status row + the tenant's own copies of the tenant-level system roles + the owner login.
   * Idempotent for the same tenant_id (a retry returns the existing owner).
   */
  async provision(i: ProvisionInput): Promise<{ owner_user_id: string }> {
    return withSystem(this.pool, async (db) => {
      const existing = (await db.query('SELECT slug FROM tenant_status WHERE tenant_id=$1', [i.tenant_id])).rows[0];
      if (existing) {
        const owner = (await db.query(`SELECT u.id FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id WHERE u.tenant_id=$1 AND r.key='owner' ORDER BY u.created_at LIMIT 1`, [i.tenant_id])).rows[0];
        return { owner_user_id: owner?.id };
      }
      const slugTaken = await db.query('SELECT 1 FROM tenant_status WHERE slug=$1', [i.slug]);
      if (slugTaken.rowCount) throw new AppError('SLUG_TAKEN', 409, 'This center code is already taken');

      await db.query('INSERT INTO tenant_status(tenant_id,slug,status) VALUES ($1,$2,$3)', [i.tenant_id, i.slug, i.status]);

      // each tenant gets its own copy of every tenant-level system role (so templates stay untouched)
      const templates = (await db.query(`SELECT id, key, name, description FROM roles WHERE tenant_id IS NULL AND scope='tenant'`)).rows;
      for (const t of templates) {
        const copy = (await db.query(
          `INSERT INTO roles(tenant_id,key,name,description,is_system,scope) VALUES ($1,$2,$3,$4,true,'tenant') RETURNING id`,
          [i.tenant_id, t.key, t.name, t.description],
        )).rows[0];
        await db.query('INSERT INTO role_permissions(role_id,permission_key) SELECT $1, permission_key FROM role_permissions WHERE role_id=$2', [copy.id, t.id]);
      }

      let owner;
      try {
        owner = await this.identity.createUser(db, { tenant_id: i.tenant_id, user_type: 'staff', display_name: i.owner.display_name, phone: i.owner.phone, email: i.owner.email, password: i.owner.password, roleKeys: ['owner'] });
      } catch (e: any) {
        if (e?.code === '23505') throw new AppError('USER_EXISTS', 409, 'Owner phone/email already exists');
        throw e;
      }
      return { owner_user_id: owner.id };
    });
  }

  /** Saga compensation: remove everything provisioned for a tenant that failed to register in Core. */
  async rollback(tenantId: string): Promise<void> {
    await withSystem(this.pool, async (db) => {
      const used = await db.query('SELECT 1 FROM login_history WHERE tenant_id=$1 AND success LIMIT 1', [tenantId]);
      if (used.rowCount) throw new AppError('TENANT_IN_USE', 409, 'Tenant already has activity and cannot be rolled back');
      await db.query('DELETE FROM sessions WHERE tenant_id=$1', [tenantId]);
      await db.query('DELETE FROM users WHERE tenant_id=$1', [tenantId]);
      await db.query('DELETE FROM roles WHERE tenant_id=$1', [tenantId]);
      await db.query('DELETE FROM tenant_status WHERE tenant_id=$1', [tenantId]);
    });
  }

  /** approve / suspend / reactivate (used by platform admin actions, task 1.11). Suspending signs everyone out. */
  async setStatus(tenantId: string, status: 'active' | 'suspended' | 'pending', reason: 'manual' | 'plan_expired' = 'manual'): Promise<void> {
    await withSystem(this.pool, async (db) => {
      const r = await db.query("UPDATE tenant_status SET status=$2, suspended_reason=CASE WHEN $2='suspended' THEN $3 ELSE NULL END, updated_at=now() WHERE tenant_id=$1", [tenantId, status, reason]);
      if (!r.rowCount) throw new AppError('NOT_FOUND', 404, 'Tenant not found');
      if (status === 'suspended') await db.query(`UPDATE sessions SET revoked_at=now(), revoked_reason='tenant_suspended' WHERE tenant_id=$1 AND revoked_at IS NULL`, [tenantId]);
    });
  }
}
