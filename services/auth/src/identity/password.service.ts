import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { AppError, JwtClaims, enqueueEvent } from '../lib';
import { DB, withClaims, withSystem } from '../db-schema';
import { hashPassword, passwordProblem, verifyPassword } from '../security/password';
import { INVITE_TTL_MINUTES, OTP_MAX_ATTEMPTS, OTP_MAX_PER_HOUR, OTP_TTL_MINUTES, hashOtp, newOtp, otpMatches } from '../security/otp';
import { IdentityService, PG_POOL } from './identity.service';

export type OtpPurpose = 'password_reset' | 'invite';
interface TenantRef { tenant_id?: string; tenant_slug?: string }

const invalidOtp = () => new AppError('INVALID_OTP', 400, 'The code is invalid or has expired');

@Injectable()
export class PasswordService {
  constructor(@Inject(PG_POOL) private pool: Pool, @Inject(IdentityService) private identity: IdentityService) {}

  /**
   * Creates an OTP and queues `auth.otp.requested` (the Notify service delivers it) in ONE transaction.
   * Returns false when throttled (max 5 per user/purpose per hour).
   */
  async issueOtp(db: PoolClient, user: any, purpose: OtpPurpose): Promise<boolean> {
    const recent = await db.query(`SELECT count(*)::int n FROM otp_codes WHERE user_id=$1 AND purpose=$2 AND created_at > now() - interval '1 hour'`, [user.id, purpose]);
    if (recent.rows[0].n >= OTP_MAX_PER_HOUR) return false;
    await db.query(`UPDATE otp_codes SET consumed_at=now() WHERE user_id=$1 AND purpose=$2 AND consumed_at IS NULL`, [user.id, purpose]);
    const code = newOtp();
    const channel = user.phone ? 'sms' : 'email';
    const ttl = purpose === 'invite' ? INVITE_TTL_MINUTES : OTP_TTL_MINUTES;
    await db.query(
      `INSERT INTO otp_codes(tenant_id,user_id,purpose,code_hash,channel,expires_at) VALUES ($1,$2,$3,$4,$5, now() + make_interval(mins => $6))`,
      [user.tenant_id, user.id, purpose, hashOtp(code), channel, ttl],
    );
    // enough context for Notify to write a proper message with a working link (which app to open, which center)
    const slug = user.tenant_id ? (await db.query('SELECT slug FROM tenant_status WHERE tenant_id=$1', [user.tenant_id])).rows[0]?.slug ?? null : null;
    await enqueueEvent(db, {
      type: 'auth.otp.requested', tenantId: user.tenant_id,
      payload: {
        user_id: user.id, purpose, channel, to: user.phone ?? user.email, code, expires_in_minutes: ttl, locale: user.locale,
        user_type: user.user_type, display_name: user.display_name, tenant_slug: slug,
        // when the account has both, the email is also given so Notify can send it by email even if the preferred channel is SMS
        email: user.email ?? null,
      },
    }, DB.schema);
    return true;
  }

  /** Always resolves the same way — never reveals whether the account exists. */
  async forgot(identifier: string, ref: TenantRef): Promise<void> {
    let user: any = null;
    try { user = await this.identity.lookupUser(identifier.trim(), ref); } catch { /* ambiguous → silently ignore */ }
    if (!user || user.status === 'disabled' || user.status === 'suspended') return;
    await withSystem(this.pool, (db) => this.issueOtp(db, user, user.password_hash ? 'password_reset' : 'invite'));
  }

  async reset(identifier: string, otp: string, newPassword: string, ref: TenantRef): Promise<void> {
    return this.redeem('password_reset', identifier, otp, newPassword, ref);
  }

  async acceptInvite(identifier: string, otp: string, password: string, ref: TenantRef): Promise<void> {
    return this.redeem('invite', identifier, otp, password, ref);
  }

  private async redeem(purpose: OtpPurpose, identifier: string, code: string, newPassword: string, ref: TenantRef): Promise<void> {
    const weak = passwordProblem(newPassword);
    if (weak) throw new AppError('WEAK_PASSWORD', 422, weak);
    let user: any = null;
    try { user = await this.identity.lookupUser(identifier.trim(), ref); } catch { /* ambiguous */ }
    if (!user) throw invalidOtp();

    const hash = await hashPassword(newPassword);
    const outcome = await withSystem(this.pool, async (db) => {
      const { rows } = await db.query(
        `SELECT * FROM otp_codes WHERE user_id=$1 AND purpose=$2 AND consumed_at IS NULL AND expires_at > now()
          ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
        [user.id, purpose],
      );
      const row = rows[0];
      if (!row || row.attempts >= OTP_MAX_ATTEMPTS) return 'invalid' as const;
      if (!otpMatches(code, row.code_hash)) {
        // count the failure (committed), burn the code once attempts are used up
        await db.query('UPDATE otp_codes SET attempts = attempts + 1, consumed_at = CASE WHEN attempts + 1 >= $2 THEN now() ELSE NULL END WHERE id=$1', [row.id, OTP_MAX_ATTEMPTS]);
        return 'invalid' as const;
      }
      // A guardian/student who accepts an invitation with an email that already has a login in ANOTHER center joins that person: they must type the
      // existing password (the code only proves the email), then both logins share the password and one sign-in offers both centers.
      let finalHash = hash; let groupId: string | null = user.account_id ?? null;
      if (purpose === 'invite' && user.email && ['guardian', 'student'].includes(user.user_type)) {
        const sib = (await db.query(
          `SELECT id, account_id, password_hash FROM users WHERE lower(email)=lower($1) AND id<>$2 AND user_type IN ('guardian','student')
              AND status='active' AND password_hash IS NOT NULL AND deleted_at IS NULL ORDER BY created_at`, [user.email, user.id])).rows;
        if (sib.length) {
          if (!(await verifyPassword(sib[0].password_hash, newPassword))) return 'account_exists' as const;   // nothing was changed, the code stays valid
          finalHash = sib[0].password_hash;
          groupId = sib.find((x) => x.account_id)?.account_id ?? randomUUID();
          await db.query('UPDATE users SET account_id=$1 WHERE id = ANY($2)', [groupId, sib.map((x) => x.id)]);
        }
      }
      await db.query('UPDATE otp_codes SET consumed_at=now() WHERE id=$1', [row.id]);
      // a reset changes the password of every center login of this person and signs them out everywhere
      await db.query(
        `UPDATE users SET password_hash=$2, must_change_password=false, failed_attempts=0, locked_until=NULL,
                status = CASE WHEN status='invited' THEN 'active' ELSE status END, updated_at=now(),
                account_id = CASE WHEN id=$1 THEN COALESCE($3::uuid, account_id) ELSE account_id END
          WHERE id=$1 OR ($3::uuid IS NOT NULL AND account_id=$3 AND $4::boolean)`,
        [user.id, finalHash, groupId, purpose === 'password_reset'],
      );
      await db.query(`UPDATE sessions SET revoked_at=now(), revoked_reason='password_reset' WHERE revoked_at IS NULL AND user_id IN (SELECT id FROM users WHERE id=$1 OR ($2::uuid IS NOT NULL AND account_id=$2 AND $3::boolean))`, [user.id, groupId, purpose === 'password_reset']);
      return 'ok' as const;
    });
    if (outcome === 'account_exists') throw new AppError('ACCOUNT_EXISTS', 409, 'You already have a Smart Coaching login with this email — type that same password to add this center');
    if (outcome !== 'ok') throw invalidOtp();
  }

  /** Signed-in user changes their password; all OTHER sessions are signed out. */
  async change(claims: JwtClaims, current: string, next: string): Promise<void> {
    const weak = passwordProblem(next);
    if (weak) throw new AppError('WEAK_PASSWORD', 422, weak);
    const u = (await withClaims(this.pool, claims, (db) => db.query('SELECT * FROM users WHERE id=$1 AND deleted_at IS NULL', [claims.sub]))).rows[0];
    if (!u || !(await verifyPassword(u.password_hash, current))) throw new AppError('INVALID_CREDENTIALS', 401, 'Current password is incorrect');
    if (current === next) throw new AppError('WEAK_PASSWORD', 422, 'New password must differ from the current one');
    const hash = await hashPassword(next);
    // one password for all of this person's centers (rows of other centers are only reachable in system scope; the group id comes from the row we just verified)
    await withSystem(this.pool, async (db) => {
      const ids = (await db.query('SELECT id FROM users WHERE id=$1 OR ($2::uuid IS NOT NULL AND account_id=$2)', [u.id, u.account_id])).rows.map((r) => r.id);
      await db.query('UPDATE users SET password_hash=$2, must_change_password=false, updated_at=now() WHERE id = ANY($1)', [ids, hash]);
      await db.query(`UPDATE sessions SET revoked_at=now(), revoked_reason='password_changed' WHERE user_id = ANY($1) AND revoked_at IS NULL AND id <> $2`, [ids, claims.sid ?? '00000000-0000-4000-8000-000000000000']);
    });
  }
}
