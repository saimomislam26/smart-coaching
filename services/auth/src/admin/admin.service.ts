import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { AppError, JwtClaims, hasPermission, normalizeBdPhone, paged, parsePage, notFound } from '../lib';
import { withClaims } from '../db-schema';
import { PERMISSIONS, validTenantPermissionKey } from '../rbac/catalog';
import { emitAudit } from '../identity/audit-events';
import { PasswordService } from '../identity/password.service';
import { IdentityService, PG_POOL } from '../identity/identity.service';

const PUBLIC_USER = `u.id, u.tenant_id, u.user_type, u.display_name, u.phone, u.email, u.status, u.locale, u.last_login_at, u.created_at, u.profile_ref_id,
  COALESCE((SELECT array_agg(DISTINCT r.key ORDER BY r.key) FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=u.id), '{}') AS roles`;

export interface RoleAssignment { role_id: string; scope_type?: 'tenant' | 'branch'; branch_id?: string }

/** The caller's tenant — these endpoints are for tenant staff only (platform users have no tenant). */
export function tenantOf(c: JwtClaims): string {
  if (!c.tenant_id) throw new AppError('TENANT_ONLY', 403, 'This action is only available inside a center');
  return c.tenant_id;
}

/** Nobody may hand out permissions they do not hold themselves. */
export function assertCanGrant(c: JwtClaims, keys: string[]) {
  const missing = keys.filter((k) => !hasPermission(c.perms ?? [], k));
  if (missing.length) throw new AppError('PRIVILEGE_ESCALATION', 403, `You cannot grant permissions you do not have: ${missing.slice(0, 3).join(', ')}`);
}

const uuidLike = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

@Injectable()
export class AdminService {
  constructor(
    @Inject(PG_POOL) private pool: Pool,
    @Inject(IdentityService) private identity: IdentityService,
    @Inject(PasswordService) private passwords: PasswordService,
  ) {}

  // ---------------- permissions & roles ----------------
  permissionCatalog() {
    const groups: Record<string, { key: string; resource: string; action: string }[]> = {};
    for (const p of PERMISSIONS.filter((x) => x.module !== 'platform')) (groups[p.module] ??= []).push({ key: p.key, resource: p.resource, action: p.action });
    return { data: Object.entries(groups).map(([module, permissions]) => ({ module, permissions })) };
  }

  async listRoles(c: JwtClaims) {
    const t = tenantOf(c);
    const { rows } = await withClaims(this.pool, c, (db) => db.query(
      `SELECT r.id, r.key, r.name, r.description, r.is_system, r.tenant_id,
              COALESCE((SELECT array_agg(permission_key ORDER BY permission_key) FROM role_permissions WHERE role_id=r.id), '{}') AS permission_keys,
              (SELECT count(*)::int FROM user_roles ur WHERE ur.role_id=r.id AND ur.tenant_id = $1) AS user_count
         FROM roles r WHERE r.tenant_id = $1
            OR (r.tenant_id IS NULL AND r.scope='tenant' AND NOT EXISTS (SELECT 1 FROM roles c WHERE c.tenant_id=$1 AND c.key=r.key))
        ORDER BY r.is_system DESC, r.name`,
      [t],
    ));
    return { data: rows };
  }

  private async customRole(db: Pool | PoolClient, c: JwtClaims, id: string) {
    if (!uuidLike(id)) throw notFound('Role');
    const r = (await db.query(`SELECT * FROM roles WHERE id=$1 AND (tenant_id=$2 OR (tenant_id IS NULL AND scope='tenant'))`, [id, tenantOf(c)])).rows[0];
    if (!r) throw notFound('Role');
    if (r.is_system) throw new AppError('ROLE_READ_ONLY', 403, 'System roles cannot be changed');
    return r;
  }

  private checkKeys(keys: string[]) {
    const bad = keys.filter((k) => !validTenantPermissionKey(k));
    if (bad.length) throw new AppError('INVALID_PERMISSION', 422, `Unknown permission: ${bad.slice(0, 3).join(', ')}`);
  }

  async createRole(c: JwtClaims, d: { name: string; description?: string; permission_keys: string[] }) {
    const t = tenantOf(c);
    const keys = [...new Set(d.permission_keys)];
    this.checkKeys(keys); assertCanGrant(c, keys);
    const key = 'custom_' + d.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
    return withClaims(this.pool, c, async (db) => {
      const dup = await db.query('SELECT 1 FROM roles WHERE tenant_id=$1 AND key=$2', [t, key]);
      if (dup.rowCount) throw new AppError('ROLE_EXISTS', 409, 'A role with this name already exists');
      const r = (await db.query('INSERT INTO roles(tenant_id,key,name,description,is_system) VALUES ($1,$2,$3,$4,false) RETURNING id,key,name,description', [t, key, d.name.trim(), d.description ?? null])).rows[0];
      for (const k of keys) await db.query('INSERT INTO role_permissions(role_id,permission_key) VALUES ($1,$2)', [r.id, k]);
      await emitAudit(db, t, c.sub, 'users.role.created', { role_id: r.id, name: r.name, permissions: keys });
      return { ...r, is_system: false, permission_keys: keys };
    });
  }

  async updateRole(c: JwtClaims, id: string, d: { name?: string; description?: string; permission_keys?: string[] }) {
    return withClaims(this.pool, c, async (db) => {
      await this.customRole(db, c, id);
      const before = (await db.query('SELECT r.name, coalesce(array_agg(rp.permission_key ORDER BY rp.permission_key) FILTER (WHERE rp.permission_key IS NOT NULL), \'{}\') AS perms FROM roles r LEFT JOIN role_permissions rp ON rp.role_id=r.id WHERE r.id=$1 GROUP BY r.id', [id])).rows[0];
      if (d.permission_keys) {
        const keys = [...new Set(d.permission_keys)];
        this.checkKeys(keys); assertCanGrant(c, keys);
        await db.query('DELETE FROM role_permissions WHERE role_id=$1', [id]);
        for (const k of keys) await db.query('INSERT INTO role_permissions(role_id,permission_key) VALUES ($1,$2)', [id, k]);
      }
      await db.query('UPDATE roles SET name=COALESCE($2,name), description=COALESCE($3,description) WHERE id=$1', [id, d.name?.trim() ?? null, d.description ?? null]);
      await emitAudit(db, c.tenant_id, c.sub, 'users.role.updated', { role_id: id, before: { name: before?.name, permissions: before?.perms ?? [] }, after: { name: d.name?.trim() ?? before?.name, permissions: d.permission_keys ? [...new Set(d.permission_keys)].sort() : before?.perms ?? [] } });
      return { status: 'updated', note: 'Permission changes reach signed-in users at their next token refresh (within 15 minutes).' };
    });
  }

  async deleteRole(c: JwtClaims, id: string) {
    await withClaims(this.pool, c, async (db) => {
      await this.customRole(db, c, id);
      const used = await db.query('SELECT 1 FROM user_roles WHERE role_id=$1 LIMIT 1', [id]);
      if (used.rowCount) throw new AppError('ROLE_IN_USE', 409, 'This role is assigned to users');
      const gone = (await db.query('DELETE FROM roles WHERE id=$1 RETURNING name', [id])).rows[0];
      await emitAudit(db, c.tenant_id, c.sub, 'users.role.deleted', { role_id: id, name: gone?.name ?? null });
    });
  }

  // ---------------- users ----------------
  async listUsers(c: JwtClaims, q: Record<string, string | undefined>) {
    const t = tenantOf(c);
    const p = parsePage(q);
    const where = ['u.tenant_id = $1', 'u.deleted_at IS NULL'];
    const args: unknown[] = [t];
    const arg = (v: unknown) => { args.push(v); return `$${args.length}`; };
    if (q.type) where.push(`u.user_type = ${arg(q.type)}`);
    if (q.status) where.push(`u.status = ${arg(q.status)}`);
    if (q.role) where.push(`EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=u.id AND r.key = ${arg(q.role)})`);
    if (q.ids) { const ids = q.ids.split(',').filter(uuidLike).slice(0, 100); where.push(`u.id = ANY(${arg(ids)}::uuid[])`); }
    if (q.q) { const n = arg(`%${q.q.replace(/[%_]/g, '')}%`); where.push(`(u.display_name ILIKE ${n} OR u.phone ILIKE ${n} OR u.email ILIKE ${n})`); }
    const sql = where.join(' AND ');
    return withClaims(this.pool, c, async (db) => {
      const total = (await db.query(`SELECT count(*)::int n FROM (SELECT 1 FROM users u WHERE ${sql} LIMIT 10001) c`, args)).rows[0].n;
      const { rows } = await db.query(`SELECT ${PUBLIC_USER} FROM users u WHERE ${sql} ORDER BY u.created_at DESC LIMIT ${p.limit} OFFSET ${p.offset}`, args);
      return paged(rows, total, p);
    });
  }

  private async userInTenant(db: Pool | PoolClient, c: JwtClaims, id: string) {
    if (!uuidLike(id)) throw notFound('User');
    const u = (await db.query('SELECT * FROM users WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL', [id, tenantOf(c)])).rows[0];
    if (!u) throw notFound('User');   // other centers' users look exactly like missing ones
    return u;
  }

  async getUser(c: JwtClaims, id: string) {
    return withClaims(this.pool, c, async (db) => {
      const u = await this.userInTenant(db, c, id);
      return (await db.query(`SELECT ${PUBLIC_USER} FROM users u WHERE u.id=$1`, [u.id])).rows[0];
    });
  }

  /** Creates a staff/teacher login, assigns roles, and sends an invite code (the user sets their own password). */
  async createUser(c: JwtClaims, d: { user_type: 'staff' | 'teacher'; display_name: string; phone?: string; email?: string; roles: RoleAssignment[] }) {
    const t = tenantOf(c);
    if (!d.phone && !d.email) throw new AppError('VALIDATION_ERROR', 422, 'Phone or email is required');
    if (d.phone && !normalizeBdPhone(d.phone)) throw new AppError('VALIDATION_ERROR', 422, 'Invalid Bangladesh phone number');
    return withClaims(this.pool, c, async (db) => {
      await this.assertAssignable(db, c, d.roles);
      let user;
      try {
        user = await this.identity.createUser(db, { tenant_id: t, user_type: d.user_type, display_name: d.display_name.trim(), phone: d.phone, email: d.email });
      } catch (e: any) {
        if (e?.code === '23505') throw new AppError('USER_EXISTS', 409, 'A user with this phone or email already exists');
        throw e;
      }
      await this.writeRoles(db, t, user.id, d.roles);
      await this.passwords.issueOtp(db, user, 'invite');
      return (await db.query(`SELECT ${PUBLIC_USER} FROM users u WHERE u.id=$1`, [user.id])).rows[0];
    });
  }

  async updateUser(c: JwtClaims, id: string, d: { display_name?: string; phone?: string; email?: string; locale?: string }) {
    await withClaims(this.pool, c, async (db) => {
      const u = await this.userInTenant(db, c, id);
      const phone = d.phone === undefined ? u.phone : normalizeBdPhone(d.phone);
      if (d.phone !== undefined && !phone) throw new AppError('VALIDATION_ERROR', 422, 'Invalid Bangladesh phone number');
      try {
        await db.query(
          'UPDATE users SET display_name=COALESCE($2,display_name), phone=$3, email=COALESCE($4,email), locale=COALESCE($5,locale), updated_at=now() WHERE id=$1',
          [u.id, d.display_name?.trim() ?? null, phone, d.email?.toLowerCase() ?? null, d.locale ?? null],
        );
      } catch (e: any) {
        if (e?.code === '23505') throw new AppError('USER_EXISTS', 409, 'A user with this phone or email already exists');
        throw e;
      }
    });
    return this.getUser(c, id);
  }

  private async otherActiveOwners(db: Pool | PoolClient, tenantId: string, excludeUserId: string) {
    const r = await db.query(
      `SELECT count(DISTINCT u.id)::int n FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id
        WHERE u.tenant_id=$1 AND u.id <> $2 AND u.status='active' AND u.deleted_at IS NULL AND r.key='owner'`,
      [tenantId, excludeUserId],
    );
    return r.rows[0].n as number;
  }

  async setStatus(c: JwtClaims, id: string, status: 'active' | 'suspended') {
    await withClaims(this.pool, c, async (db) => {
      const u = await this.userInTenant(db, c, id);
      if (u.status === 'invited') throw new AppError('USER_NOT_ACTIVATED', 422, 'The user has not accepted the invite yet');
      if (status === 'suspended') {
        if (u.id === c.sub) throw new AppError('CANNOT_SUSPEND_SELF', 422, 'You cannot suspend your own account');
        const isOwner = (await db.query(`SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=$1 AND r.key='owner'`, [u.id])).rowCount;
        if (isOwner && !(await this.otherActiveOwners(db, u.tenant_id, u.id))) throw new AppError('LAST_OWNER', 422, 'The last active owner cannot be suspended');
      }
      await db.query('UPDATE users SET status=$2, updated_at=now() WHERE id=$1', [u.id, status]);
      if (status === 'suspended') await db.query(`UPDATE sessions SET revoked_at=now(), revoked_reason='user_suspended' WHERE user_id=$1 AND revoked_at IS NULL`, [u.id]);
      await emitAudit(db, u.tenant_id, c.sub, status === 'suspended' ? 'users.user.suspended' : 'users.user.activated', { user_id: u.id, name: u.display_name, before: u.status, after: status });
    });
    return this.getUser(c, id);
  }

  /** Admin-triggered reset: sends the user a fresh code and signs them out everywhere. */
  async adminReset(c: JwtClaims, id: string) {
    await withClaims(this.pool, c, async (db) => {
      const u = await this.userInTenant(db, c, id);
      await this.passwords.issueOtp(db, u, u.password_hash ? 'password_reset' : 'invite');
      await db.query(`UPDATE sessions SET revoked_at=now(), revoked_reason='admin_reset' WHERE user_id=$1 AND revoked_at IS NULL`, [u.id]);
      await emitAudit(db, u.tenant_id, c.sub, 'users.user.password_reset', { user_id: u.id, name: u.display_name });
    });
  }

  // ---------------- role assignment ----------------
  private async assertAssignable(db: Pool | PoolClient, c: JwtClaims, list: RoleAssignment[]) {
    const t = tenantOf(c);
    for (const a of list) {
      if ((a.scope_type ?? 'tenant') === 'branch' && !a.branch_id) throw new AppError('VALIDATION_ERROR', 422, 'branch_id is required for branch-scoped roles');
      const role = (await db.query(`SELECT id, key FROM roles WHERE id=$1 AND (tenant_id=$2 OR (tenant_id IS NULL AND scope='tenant'))`, [a.role_id, t])).rows[0];
      if (!role) throw new AppError('VALIDATION_ERROR', 422, 'Unknown role');
      const keys = (await db.query('SELECT permission_key FROM role_permissions WHERE role_id=$1', [role.id])).rows.map((r) => r.permission_key);
      assertCanGrant(c, keys); // can't hand out a role stronger than your own (e.g. only an owner can make an owner)
    }
  }

  private async writeRoles(db: PoolClient, tenantId: string, userId: string, list: RoleAssignment[]) {
    await db.query('DELETE FROM user_roles WHERE user_id=$1', [userId]);
    for (const a of list) {
      await db.query('INSERT INTO user_roles(tenant_id,user_id,role_id,scope_type,branch_id) VALUES ($1,$2,$3,$4,$5)', [tenantId, userId, a.role_id, a.scope_type ?? 'tenant', a.scope_type === 'branch' ? a.branch_id : null]);
    }
  }

  async setRoles(c: JwtClaims, id: string, list: RoleAssignment[]) {
    const t = tenantOf(c);
    await withClaims(this.pool, c, async (db) => {
      const u = await this.userInTenant(db, c, id);
      await this.assertAssignable(db, c, list);
      const wasOwner = (await db.query(`SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=$1 AND r.key='owner'`, [u.id])).rowCount;
      const keepsOwner = list.length > 0 && (await db.query(`SELECT 1 FROM roles WHERE id = ANY($1) AND key='owner'`, [list.map((a) => a.role_id)])).rowCount;
      if (wasOwner && !keepsOwner && !(await this.otherActiveOwners(db, t, u.id))) throw new AppError('LAST_OWNER', 422, 'The last active owner cannot lose the owner role');
      const before = (await db.query('SELECT r.key FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=$1 ORDER BY r.key', [u.id])).rows.map((r) => r.key);
      await this.writeRoles(db, t, u.id, list);
      const after = (await db.query('SELECT r.key FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=$1 ORDER BY r.key', [u.id])).rows.map((r) => r.key);
      await emitAudit(db, t, c.sub, 'users.roles.assigned', { user_id: u.id, name: u.display_name, before, after });
    });
    return this.getUser(c, id);
  }
}
