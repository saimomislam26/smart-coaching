import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { AppError, normalizeBdPhone } from '../lib';
import { withSystem } from '../db-schema';
import { IdentityService, PG_POOL } from './identity.service';
import { PasswordService } from './password.service';

export interface AccountInviteInput {
  tenant_id: string;
  user_type: 'guardian' | 'teacher' | 'student';
  profile_ref_id: string;
  display_name: string;
  phone?: string;
  email?: string;
  locale?: string;
}

/**
 * Called by Core (signed internal API) when a center invites a guardian or teacher to sign in.
 * Creates the login (role = the user type), links it to the Core record through `profile_ref_id` and sends the invite code.
 * Idempotent per profile: asking again re-sends the invite while the person has not accepted yet.
 */
@Injectable()
export class AccountInviteService {
  constructor(@Inject(PG_POOL) private pool: Pool, @Inject(IdentityService) private identity: IdentityService, @Inject(PasswordService) private passwords: PasswordService) {}

  async invite(i: AccountInviteInput): Promise<{ user_id: string; status: string; resent: boolean }> {
    if (!i.phone && !i.email) throw new AppError('CONTACT_REQUIRED', 422, 'A phone number or an email is needed to send the invite');
    if (i.phone && !normalizeBdPhone(i.phone)) throw new AppError('VALIDATION_ERROR', 422, 'Invalid Bangladesh phone number');
    return withSystem(this.pool, async (db) => {
      if (!(await db.query("SELECT 1 FROM tenant_status WHERE tenant_id=$1", [i.tenant_id])).rowCount) throw new AppError('TENANT_NOT_FOUND', 404, 'Unknown center');
      const existing = (await db.query('SELECT * FROM users WHERE tenant_id=$1 AND user_type=$2 AND profile_ref_id=$3 AND deleted_at IS NULL FOR UPDATE', [i.tenant_id, i.user_type, i.profile_ref_id])).rows[0];
      if (existing) {
        if (existing.status !== 'invited') throw new AppError('ACCOUNT_ACTIVE', 409, 'This person already has an account — use "reset password" if they cannot sign in');
        await this.passwords.issueOtp(db, existing, 'invite');
        return { user_id: existing.id as string, status: 'invited', resent: true };
      }
      let user;
      try {
        await db.query('SAVEPOINT create_user');
        user = await this.identity.createUser(db, { tenant_id: i.tenant_id, user_type: i.user_type, display_name: i.display_name.trim(), phone: i.phone, email: i.email, roleKeys: [i.user_type], profile_ref_id: i.profile_ref_id });
        await db.query('RELEASE SAVEPOINT create_user');
      } catch (e: any) {
        if (e?.code === '23505') throw new AppError('USER_EXISTS', 409, 'Another account already uses this phone or email');
        throw e;
      }
      if (i.locale === 'en' || i.locale === 'bn') await db.query('UPDATE users SET locale=$2 WHERE id=$1', [user.id, i.locale]);
      await this.passwords.issueOtp(db, { ...user, locale: i.locale ?? user.locale }, 'invite');
      return { user_id: user.id as string, status: 'invited', resent: false };
    });
  }
}
