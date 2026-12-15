import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { withSystem } from '../db-schema';
import { PG_POOL } from './identity.service';

export interface RecipientOut { email: string; name: string; locale: string; user_id: string }

/**
 * Who holds these roles in a center (for plan alerts). `roles` are system role keys (e.g. "owner") or ids of custom roles. Only active people with an email,
 * one row per email. Called by Notify over the signed internal API.
 */
@Injectable()
export class RecipientsService {
  constructor(@Inject(PG_POOL) private pool: Pool) {}

  async find(tenantId: string, roles: string[]): Promise<{ data: RecipientOut[] }> {
    if (!roles.length) return { data: [] };
    const { rows } = await withSystem(this.pool, (db) => db.query(
      `SELECT DISTINCT ON (lower(u.email)) u.id AS user_id, u.email, u.display_name AS name, u.locale
         FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
        WHERE u.tenant_id = $1 AND u.deleted_at IS NULL AND u.status = 'active' AND u.email IS NOT NULL
          AND (r.key = ANY($2) OR r.id::text = ANY($2))
        ORDER BY lower(u.email), u.created_at`, [tenantId, roles]));
    return { data: rows.map((r) => ({ email: r.email, name: r.name, locale: r.locale, user_id: r.user_id })) };
  }
}
