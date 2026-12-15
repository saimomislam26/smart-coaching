import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { AppError, JwtClaims, normalizeBdPhone, paged, parsePage } from '../lib';
import { IdentityService, PG_POOL } from '../identity/identity.service';
import { PasswordService } from '../identity/password.service';
import { withClaims } from '../db-schema';
import { assertCanGrant } from './admin.service';

export const PLATFORM_ROLE_KEYS = ['platform_admin', 'support'] as const;

function platformOnly(c: JwtClaims) {
  if (c.user_type !== 'platform') throw new AppError('PLATFORM_ONLY', 403, 'Only the platform team can do this');
}

const COLS = `u.id, u.user_type, u.display_name, u.phone, u.email, u.status, u.last_login_at, u.created_at,
  COALESCE((SELECT array_agg(DISTINCT r.key ORDER BY r.key) FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=u.id), '{}') AS roles`;

@Injectable()
export class PlatformUsersService {
  constructor(
    @Inject(PG_POOL) private pool: Pool,
    @Inject(IdentityService) private identity: IdentityService,
    @Inject(PasswordService) private passwords: PasswordService,
  ) {}

  private q(c: JwtClaims, sql: string, params?: unknown[]) { return withClaims(this.pool, c, (db) => db.query(sql, params)); }

  async list(c: JwtClaims, q: Record<string, string | undefined>) {
    platformOnly(c);
    const p = parsePage(q);
    const total = (await this.q(c, `SELECT count(*)::int n FROM (SELECT 1 FROM users u WHERE u.tenant_id IS NULL AND u.deleted_at IS NULL LIMIT 10001) c`)).rows[0].n;
    const { rows } = await this.q(c, `SELECT ${COLS} FROM users u WHERE u.tenant_id IS NULL AND u.deleted_at IS NULL ORDER BY u.created_at DESC LIMIT ${p.limit} OFFSET ${p.offset}`);
    return paged(rows, total, p);
  }

  /** Invites a platform team member (platform_admin or support). They set their password with the invite code. */
  async create(c: JwtClaims, d: { display_name: string; email?: string; phone?: string; role: string }) {
    platformOnly(c);
    if (!d.email && !d.phone) throw new AppError('VALIDATION_ERROR', 422, 'Email or phone is required');
    if (d.phone && !normalizeBdPhone(d.phone)) throw new AppError('VALIDATION_ERROR', 422, 'Invalid Bangladesh phone number');
    if (!(PLATFORM_ROLE_KEYS as readonly string[]).includes(d.role)) throw new AppError('VALIDATION_ERROR', 422, `role must be one of: ${PLATFORM_ROLE_KEYS.join(', ')}`);
    return withClaims(this.pool, c, async (db) => {
      const role = (await db.query(`SELECT id FROM roles WHERE tenant_id IS NULL AND key=$1 AND scope='platform'`, [d.role])).rows[0];
      const keys = (await db.query('SELECT permission_key FROM role_permissions WHERE role_id=$1', [role.id])).rows.map((r) => r.permission_key);
      assertCanGrant(c, keys); // a platform admin cannot hand out more than they hold
      let user;
      try {
        user = await this.identity.createUser(db, { tenant_id: null, user_type: 'platform', display_name: d.display_name.trim(), phone: d.phone, email: d.email, roleKeys: [d.role] });
      } catch (e: any) {
        if (e?.code === '23505') throw new AppError('USER_EXISTS', 409, 'A platform user with this email or phone already exists');
        throw e;
      }
      await this.passwords.issueOtp(db, user, 'invite');
      return (await db.query(`SELECT ${COLS} FROM users u WHERE u.id=$1`, [user.id])).rows[0];
    });
  }
}
