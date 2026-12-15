import { Inject, Injectable, Optional } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { AppError, JwtClaims, normalizeBdPhone } from '../lib';
import { systemQuery, withClaims, withSystem } from '../db-schema';
import { hashPassword, verifyPassword, passwordProblem } from '../security/password';
import { TokenService, newRefreshToken, sessionIdOf, sha256, ACCESS_TTL_SECONDS } from '../security/tokens';
import { CENTER_DIRECTORY, CenterDirectory } from './center-directory';
import { emitAudit } from './audit-events';

export const PG_POOL = 'PG_POOL';
export const TOKENS = 'TOKEN_SERVICE';

const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;
const REFRESH_DAYS = 30;

export interface ClientInfo { ip?: string; userAgent?: string }
export interface LoginInput { identifier: string; password: string; tenant_id?: string; tenant_slug?: string }
export interface TokenPair { access_token: string; refresh_token: string; expires_in: number; user: PublicUser; lapsed?: boolean }
/** One center a person can enter: its name and logo (from Core), what they are there (guardian / student …) and, for a guardian, how many children. */
export interface CenterCardOut { tenant_id: string; slug: string | null; name: string; logo_url: string | null; user_type: string; children_count?: number; current?: boolean }
/** Several centers share this person's login: nothing is opened yet — the client picks one (and signs in again with `tenant_id`). Only sent after the password was right. */
export interface ChooseCenter { choose_center: true; centers: CenterCardOut[] }
export type LoginResult = TokenPair | ChooseCenter;
export interface PublicUser { id: string; tenant_id: string | null; user_type: string; display_name: string; locale: string; must_change_password: boolean }

@Injectable()
export class IdentityService {
  constructor(@Inject(PG_POOL) private pool: Pool, @Inject(TOKENS) private tokens: TokenService, @Optional() @Inject(CENTER_DIRECTORY) private directory?: CenterDirectory) {}

  /** One statement in SYSTEM scope — only the pre-login flows below may use this (see db-schema.ts). */
  private sq(sql: string, params?: unknown[]) { return systemQuery(this.pool, sql, params); }

  // ---------- login ----------
  async login(input: LoginInput, client: ClientInfo): Promise<LoginResult> {
    const identifier = input.identifier.trim();
    const found = await this.lookupUser(identifier, input);

    const fail = async (reason: string, status = 401, code = 'INVALID_CREDENTIALS', msg = 'Invalid credentials', who: any = found): Promise<never> => {
      await this.recordLogin(who?.tenant_id ?? null, who?.id ?? null, identifier, false, reason, client);
      throw new AppError(code, status, msg);
    };

    if (!found) { await verifyPassword(null, input.password); return fail('unknown_user'); }
    if (found.locked_until && new Date(found.locked_until) > new Date()) {
      return fail('locked', 423, 'ACCOUNT_LOCKED', 'Too many failed attempts. Try again later.');
    }
    const ok = await verifyPassword(found.password_hash, input.password);
    if (!ok) {
      // a person with several centers has one password: the failures count for all of their logins together
      const { rows } = await this.sq(
        `UPDATE users SET failed_attempts = failed_attempts + 1,
                locked_until = CASE WHEN failed_attempts + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE locked_until END
         WHERE id = $1 OR ($4::uuid IS NOT NULL AND account_id = $4) RETURNING id, failed_attempts`,
        [found.id, MAX_FAILURES, LOCK_MINUTES, found.account_id],
      );
      const mine = rows.find((r) => r.id === found.id) ?? rows[0];
      return fail(mine.failed_attempts >= MAX_FAILURES ? 'locked_now' : 'bad_password');
    }

    // The right password for a person who is in several centers and did not say which one: let them choose (never before the password is right).
    let user = found;
    const lapsedHere = !!found.tenant_id && await this.lapsedOwner(found);      // an owner of a center whose plan ended signs in straight to the renewal page
    if (found.account_id && !input.tenant_id && !input.tenant_slug && !lapsedHere) {
      const open = await this.memberships(found.account_id);
      if (open.length === 0) return fail('no_open_center', 403, 'ACCOUNT_INACTIVE', 'This account is not active');
      if (open.length > 1) {
        await this.sq('UPDATE users SET failed_attempts=0, locked_until=NULL, last_login_at=now() WHERE account_id=$1', [found.account_id]);
        await this.recordLogin(found.tenant_id, found.id, identifier, true, 'choose_center', client);
        return { choose_center: true, centers: await this.cards(open, null) };
      }
      user = open[0];
    }

    if (user.status !== 'active') return fail(`status_${user.status}`, 403, 'ACCOUNT_INACTIVE', 'This account is not active', user);
    if (user.tenant_id) {
      const t = await this.sq('SELECT status, suspended_reason FROM tenant_status WHERE tenant_id=$1', [user.tenant_id]);
      if (t.rows[0]?.status === 'pending') return fail('tenant_pending', 403, 'TENANT_PENDING', 'This center is waiting for approval', user);
      if (t.rows[0] && t.rows[0].status !== 'active') {
        if (t.rows[0].status === 'suspended' && t.rows[0].suspended_reason === 'plan_expired') {
          if (!(await this.isOwner(user.id))) return fail('tenant_plan_ended', 403, 'TENANT_PLAN_ENDED', "This center's plan has ended. The center owner can renew it.", user);
        } else return fail('tenant_suspended', 403, 'TENANT_SUSPENDED', 'This center is suspended', user);
      }
    }

    await this.sq('UPDATE users SET failed_attempts=0, locked_until=NULL, last_login_at=now() WHERE id=$1 OR ($2::uuid IS NOT NULL AND account_id=$2)', [user.id, user.account_id]);
    await this.recordLogin(user.tenant_id, user.id, identifier, true, null, client);
    return this.openSession(user, client);
  }

  private isOwner = async (userId: string): Promise<boolean> => (await this.sq("SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=$1 AND r.key='owner'", [userId])).rowCount === 1;
  /** True when this user owns a center that is suspended only because its plan ended. */
  private async lapsedOwner(u: any): Promise<boolean> {
    const t = (await this.sq('SELECT status, suspended_reason FROM tenant_status WHERE tenant_id=$1', [u.tenant_id])).rows[0];
    return t?.status === 'suspended' && t.suspended_reason === 'plan_expired' && u.status === 'active' && await this.isOwner(u.id);
  }

  // ---------- one person, several centers ----------
  /** The centers where this person has an active login in an active center. */
  private async memberships(accountId: string) {
    return (await this.sq(
      `SELECT u.*, ts.slug FROM users u JOIN tenant_status ts ON ts.tenant_id = u.tenant_id
        WHERE u.account_id=$1 AND u.deleted_at IS NULL AND u.status='active' AND ts.status='active' ORDER BY u.created_at`, [accountId])).rows;
  }
  private async cards(rows: any[], currentTenant: string | null): Promise<CenterCardOut[]> {
    const info = await (this.directory?.cards(rows.map((r) => r.tenant_id)) ?? Promise.resolve(new Map()));
    const kids = new Map<string, number>((await this.sq(
      `SELECT guardian_user_id AS id, count(*)::int n FROM guardian_links WHERE active AND guardian_user_id = ANY($1) GROUP BY 1`, [rows.map((r) => r.id)])).rows.map((r) => [r.id, r.n]));
    return rows.map((r) => ({
      tenant_id: r.tenant_id, slug: r.slug ?? null, name: info.get(r.tenant_id)?.name ?? r.slug ?? '—', logo_url: info.get(r.tenant_id)?.logo_url ?? null, user_type: r.user_type,
      ...(r.user_type === 'guardian' ? { children_count: kids.get(r.id) ?? 0 } : {}), ...(currentTenant ? { current: r.tenant_id === currentTenant } : {}),
    }));
  }

  /** The centers of the signed-in person (one entry when the person has just one). */
  async myCenters(c: JwtClaims): Promise<{ data: CenterCardOut[] }> {
    const me = (await this.sq('SELECT * FROM users WHERE id=$1 AND deleted_at IS NULL', [c.sub])).rows[0];
    if (!me) throw new AppError('INVALID_TOKEN', 401, 'User no longer exists');
    const rows = me.account_id ? await this.memberships(me.account_id) : (await this.sq(`SELECT u.*, ts.slug FROM users u JOIN tenant_status ts ON ts.tenant_id=u.tenant_id WHERE u.id=$1 AND ts.status='active'`, [me.id])).rows;
    return { data: await this.cards(rows, me.tenant_id) };
  }

  /** Move to another center of the same person without typing the password again: opens a session there and closes this one. */
  async switchCenter(c: JwtClaims, tenantId: string, client: ClientInfo): Promise<TokenPair> {
    const me = (await this.sq('SELECT * FROM users WHERE id=$1 AND deleted_at IS NULL', [c.sub])).rows[0];
    if (!me) throw new AppError('INVALID_TOKEN', 401, 'User no longer exists');
    const target = me.account_id ? (await this.memberships(me.account_id)).find((m) => m.tenant_id === tenantId) : null;
    if (!target) throw new AppError('CENTER_NOT_AVAILABLE', 404, 'You have no active login in that center');
    await this.recordLogin(target.tenant_id, target.id, me.email ?? me.phone ?? me.id, true, 'switch_center', client);
    const pair = await this.openSession(target, client);
    if (c.sid && target.id !== me.id) await this.sq(`UPDATE sessions SET revoked_at=now(), revoked_reason='switched_center' WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL`, [c.sid, me.id]);
    return pair;
  }

  /** Finds the account for a phone/email (+ optional center). Throws TENANT_REQUIRED if it exists in several centers. */
  async lookupUser(identifier: string, input: { tenant_id?: string; tenant_slug?: string }) {
    const phone = normalizeBdPhone(identifier);
    const email = identifier.includes('@') ? identifier.toLowerCase() : null;
    if (!phone && !email) return null;

    let tenantId = input.tenant_id ?? null;
    if (!tenantId && input.tenant_slug) {
      const t = await this.sq('SELECT tenant_id FROM tenant_status WHERE slug=$1', [input.tenant_slug.toLowerCase()]);
      if (!t.rows[0]) return null;
      tenantId = t.rows[0].tenant_id;
    }
    const { rows } = await this.sq(
      `SELECT * FROM users WHERE deleted_at IS NULL
         AND ((($1::text IS NOT NULL) AND phone = $1) OR (($2::text IS NOT NULL) AND lower(email) = $2))
         AND ($3::uuid IS NULL OR tenant_id = $3)`,
      [phone, email, tenantId],
    );
    if (rows.length > 1) {
      // several logins of ONE person (same account_id) are not ambiguous; a login that is only invited, not accepted yet, does not count
      const live = rows.filter((r) => r.status !== 'invited'); const pool = live.length ? live : rows;
      if (pool.length === 1) return pool[0];
      const g = pool[0].account_id;
      if (g && pool.every((r) => r.account_id === g)) return pool[0];
      throw new AppError('TENANT_REQUIRED', 409, 'Please choose your center to sign in');
    }
    return rows[0] ?? null;
  }

  // ---------- sessions & tokens ----------
  private async openSession(user: any, client: ClientInfo): Promise<TokenPair> {
    const sid = randomUUID();
    const rt = newRefreshToken(sid);
    await this.sq(
      `INSERT INTO sessions(id,tenant_id,user_id,refresh_token_hash,ip,user_agent,device_name,last_used_at,expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,now(), now() + make_interval(days => $8))`,
      [sid, user.tenant_id, user.id, rt.hash, client.ip ?? null, client.userAgent ?? null, deviceName(client.userAgent), REFRESH_DAYS],
    );
    const access = await this.accessTokenFor(user, sid);
    return { access_token: access, refresh_token: rt.token, expires_in: ACCESS_TTL_SECONDS, user: publicUser(user), ...(await this.lapsedFlag(user)) };
  }

  /** Rotates the refresh token. Replaying an already-rotated token revokes the session (theft signal). */
  async refresh(token: string, client: ClientInfo): Promise<TokenPair> {
    const sid = sessionIdOf(token);
    if (!/^[0-9a-f-]{36}$/i.test(sid)) throw invalidRefresh();
    const h = sha256(token);
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.system', 'on', true)");   // refresh is pre-login: the session id inside the secret token is the key
      const { rows } = await c.query('SELECT * FROM sessions WHERE id=$1 FOR UPDATE', [sid]);
      const s = rows[0];
      if (!s || s.revoked_at || new Date(s.expires_at) < new Date()) { await c.query('ROLLBACK'); throw invalidRefresh(); }
      if (s.refresh_token_hash !== h) {
        if (s.prev_refresh_token_hash === h) {
          // Two tabs/requests refreshing at once: the loser holds the just-rotated token. Within the leeway that is a race, not theft.
          const leeway = Number(process.env.REFRESH_REUSE_LEEWAY_SECONDS ?? 10);
          if (leeway > 0 && s.last_used_at && Date.now() - new Date(s.last_used_at).getTime() < leeway * 1000) { await c.query('ROLLBACK'); throw invalidRefresh(); }
          await c.query(`UPDATE sessions SET revoked_at=now(), revoked_reason='refresh_reuse_detected' WHERE id=$1`, [sid]);
          await c.query('COMMIT');
          throw new AppError('REFRESH_REUSE_DETECTED', 401, 'Session revoked for security. Please sign in again.');
        }
        await c.query('ROLLBACK');
        throw invalidRefresh();
      }
      const u = (await c.query('SELECT * FROM users WHERE id=$1 AND deleted_at IS NULL', [s.user_id])).rows[0];
      if (!u || u.status !== 'active') {
        await c.query(`UPDATE sessions SET revoked_at=now(), revoked_reason='user_inactive' WHERE id=$1`, [sid]);
        await c.query('COMMIT');
        throw invalidRefresh();
      }
      const next = newRefreshToken(sid);
      await c.query(
        `UPDATE sessions SET prev_refresh_token_hash=refresh_token_hash, refresh_token_hash=$2, last_used_at=now(),
                ip=COALESCE($3, ip), user_agent=COALESCE($4, user_agent) WHERE id=$1`,
        [sid, next.hash, client.ip ?? null, client.userAgent ?? null],
      );
      await c.query('COMMIT');
      return { access_token: await this.accessTokenFor(u, sid), refresh_token: next.token, expires_in: ACCESS_TTL_SECONDS, user: publicUser(u), ...(await this.lapsedFlag(u)) };
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }

  async logout(c: JwtClaims) {
    if (c.sid) await withClaims(this.pool, c, (db) => db.query(`UPDATE sessions SET revoked_at=now(), revoked_reason='logout' WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL`, [c.sid, c.sub]));
  }
  async logoutAll(c: JwtClaims) {
    await withClaims(this.pool, c, (db) => db.query(`UPDATE sessions SET revoked_at=now(), revoked_reason='logout_all' WHERE user_id=$1 AND revoked_at IS NULL`, [c.sub]));
  }

  private async lapsedFlag(u: any): Promise<{ lapsed?: true }> { return u.tenant_id && (await this.lapsedOwner({ ...u, status: 'active' })) ? { lapsed: true } : {}; }

  // ---------- claims ----------
  async accessTokenFor(user: any, sid: string): Promise<string> {
    return this.tokens.signAccess(await withSystem(this.pool, (db) => this.buildClaims(db, user, sid)));
  }

  async buildClaims(db: Pool | PoolClient, user: any, sid: string): Promise<Omit<JwtClaims, 'exp' | 'iat' | 'iss'>> {
    const roles = (await db.query(
      `SELECT r.key, ur.scope_type, ur.branch_id,
              COALESCE(array_agg(rp.permission_key) FILTER (WHERE rp.permission_key IS NOT NULL), '{}') AS perms
         FROM user_roles ur JOIN roles r ON r.id = ur.role_id
         LEFT JOIN role_permissions rp ON rp.role_id = r.id
        WHERE ur.user_id = $1 GROUP BY r.key, ur.scope_type, ur.branch_id`,
      [user.id],
    )).rows;
    let perms = [...new Set(roles.flatMap((r) => r.perms as string[]))].sort();
    // plan ended (center suspended for it): the owner keeps a renewal-only session — reading and paying for the plan, nothing else
    const ts = user.tenant_id ? (await db.query('SELECT status, suspended_reason FROM tenant_status WHERE tenant_id=$1', [user.tenant_id])).rows[0] : null;
    const lapsed = ts?.status === 'suspended' && ts.suspended_reason === 'plan_expired';
    if (lapsed) perms = roles.some((r) => r.key === 'owner') ? ['tenant.profile.read', 'tenant.profile.update'] : [];
    const tenantWide = roles.some((r) => r.scope_type === 'tenant');
    const branch_ids = tenantWide ? [] : [...new Set(roles.map((r) => r.branch_id).filter(Boolean))];
    let linked: string[] | undefined;
    if (user.user_type === 'guardian') {
      linked = (await db.query('SELECT student_id FROM guardian_links WHERE guardian_user_id=$1 AND active', [user.id])).rows.map((r) => r.student_id);
    }
    return {
      sub: user.id,
      tenant_id: user.tenant_id,
      user_type: user.user_type,
      roles: [...new Set(roles.map((r) => r.key as string))],
      perms,
      branch_ids,
      ...(linked ? { linked_student_ids: linked } : {}),
      ...(user.profile_ref_id ? { profile_ref_id: user.profile_ref_id } : {}),
      sid,
      ...(lapsed ? { lapsed: true } : {}),
    };
  }

  async me(claims: JwtClaims) {
    return withClaims(this.pool, claims, async (db) => {
      if (claims.sid) {
        const live = await db.query('SELECT 1 FROM sessions WHERE id=$1 AND revoked_at IS NULL AND expires_at > now()', [claims.sid]);
        if (live.rowCount !== 1) throw new AppError('SESSION_REVOKED', 401, 'Session is no longer active');
      }
      const u = (await db.query('SELECT * FROM users WHERE id=$1 AND deleted_at IS NULL', [claims.sub])).rows[0];
      if (!u) throw new AppError('INVALID_TOKEN', 401, 'User no longer exists');
      const fresh = await this.buildClaims(db, u, claims.sid ?? '');
      return { ...publicUser(u), phone: u.phone, email: u.email, roles: fresh.roles, perms: fresh.perms, branch_ids: fresh.branch_ids, linked_student_ids: fresh.linked_student_ids ?? [] };
    });
  }

  // ---------- user creation (used by seed now; invite/registration flows later) ----------
  async createUser(db: Pool | PoolClient, u: { tenant_id: string | null; user_type: string; display_name: string; phone?: string; email?: string; password?: string; roleKeys?: string[]; profile_ref_id?: string }) {
    const phone = u.phone ? normalizeBdPhone(u.phone) : null;
    if (u.phone && !phone) throw new AppError('VALIDATION_ERROR', 422, 'Invalid Bangladesh phone number');
    if (u.password) { const p = passwordProblem(u.password); if (p) throw new AppError('WEAK_PASSWORD', 422, p); }
    const { rows } = await db.query(
      `INSERT INTO users(tenant_id,user_type,display_name,phone,email,password_hash,status,profile_ref_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [u.tenant_id, u.user_type, u.display_name, phone, u.email?.toLowerCase() ?? null, u.password ? await hashPassword(u.password) : null, u.password ? 'active' : 'invited', u.profile_ref_id ?? null],
    );
    for (const key of u.roleKeys ?? []) {
      await db.query(
        `INSERT INTO user_roles(tenant_id,user_id,role_id)
         SELECT $1, $2, id FROM roles WHERE key=$3 AND (tenant_id = $1 OR tenant_id IS NULL)
          ORDER BY tenant_id NULLS LAST LIMIT 1`, // the tenant's own copy wins over the system template
        [u.tenant_id, rows[0].id, key],
      );
    }
    return rows[0];
  }

  private async recordLogin(tenant_id: string | null, user_id: string | null, identifier: string, success: boolean, reason: string | null, c: ClientInfo) {
    // sign-ins of a known person show in the center's audit trail (the "choose a center" step is not a sign-in yet)
    if (user_id && reason !== 'choose_center') await emitAudit(this.pool, tenant_id, user_id, success ? 'auth.login' : 'auth.login_failed', success ? { ip: c.ip ?? null, ...(reason ? { via: reason } : {}) } : { reason, ip: c.ip ?? null }).catch(() => undefined);
    return this.sq(
      'INSERT INTO login_history(tenant_id,user_id,identifier,success,failure_reason,ip,user_agent) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [tenant_id, user_id, identifier.slice(0, 120), success, reason, c.ip ?? null, c.userAgent ?? null],
    );
  }
}

const invalidRefresh = () => new AppError('INVALID_REFRESH_TOKEN', 401, 'Invalid or expired refresh token');
const publicUser = (u: any): PublicUser => ({ id: u.id, tenant_id: u.tenant_id, user_type: u.user_type, display_name: u.display_name, locale: u.locale, must_change_password: u.must_change_password });
function deviceName(ua?: string) {
  if (!ua) return null;
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Unknown';
  const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${br} on ${os}`;
}
