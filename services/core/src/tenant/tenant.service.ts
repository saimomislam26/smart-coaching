import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { AppError, JwtClaims, enqueueEvent, normalizeBdPhone, notFound, withTenant } from '../lib';
import { importTemplate } from '../academic/import-template';
import { DB, withPlatform } from '../db-schema';
import { defaultSettings } from './settings-schemas';
import { AUTH_PROVISIONER, AuthProvisioner } from './auth-provisioner';
import { assertRoom, currentPlan, isOwner, usageOf } from './plan-guard';
import { PLAN_PAYMENTS, PlanChargeResult, PlanPayments, planGatewayOn } from './payments';
import { DEFAULT_PLAN, PlanInfo, getPlan, listPlans } from './plans';
import { graceDays } from './platform-settings';

export const PG_POOL = 'PG_POOL';
export const tenantOf = (c: JwtClaims): string => {
  if (!c.tenant_id) throw new AppError('TENANT_ONLY', 403, 'This action is only available inside a center');
  return c.tenant_id;
};

export const slugify = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/g, '');
export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;

export interface RegisterInput {
  tenant_type: 'coaching_center' | 'solo_tutor';
  name: string; slug?: string; phone?: string; email?: string; address?: Record<string, unknown>;
  business_models?: string[]; mediums?: string[]; curricula?: string[]; plan_code?: string; default_locale?: 'bn' | 'en'; starter_template?: string;
  owner: { display_name: string; phone?: string; email?: string; password: string };
}

@Injectable()
export class TenantService {
  private log = new Logger('tenant');
  constructor(
    @Inject(PG_POOL) private pool: Pool,
    @Inject(AUTH_PROVISIONER) private auth: AuthProvisioner,
    @Inject(PLAN_PAYMENTS) private payments: PlanPayments,
  ) {}

  // ---------------- registration (task 1.8 / 1.9) ----------------
  /**
   * Saga: (1) Auth creates tenant status + role copies + owner (one transaction, idempotent by tenant id)
   *       (2) Core creates tenant, main branch, default settings/calendar/session + `tenant.created` (one transaction)
   *       If (2) fails, Auth is asked to roll back, so no orphan login is left behind.
   */
  async register(i: RegisterInput) {
    if (!i.owner.phone && !i.owner.email) throw new AppError('VALIDATION_ERROR', 422, 'Owner phone or email is required');
    if (i.owner.phone && !normalizeBdPhone(i.owner.phone)) throw new AppError('VALIDATION_ERROR', 422, 'Invalid owner phone number');
    const slug = (i.slug ?? slugify(i.name)).toLowerCase();
    if (!SLUG_RE.test(slug)) throw new AppError('VALIDATION_ERROR', 422, 'Center code must be 3–40 characters: letters, digits and hyphens');

    let plan = i.plan_code ? await getPlan(this.pool, i.plan_code) : await getPlan(this.pool, DEFAULT_PLAN);
    if (!i.plan_code && (!plan || !plan.is_active)) plan = (await listPlans(this.pool, { onlyActive: true }))[0];      // no plan chosen and the default is retired: the first one on offer
    if (!plan || !plan.is_active) throw new AppError('INVALID_PLAN', 422, 'Unknown plan');          // a retired plan cannot be chosen at sign-up

    const taken = await withPlatform(this.pool, (db) => db.query('SELECT 1 FROM tenants WHERE slug=$1', [slug]));
    if (taken.rowCount) throw new AppError('SLUG_TAKEN', 409, 'This center code is already taken');

    const id = randomUUID();
    // a paid plan with online payment set up: the center waits (pending) until SSLCommerz confirms the money; approval (automatic or by the team) comes after
    const online = plan.price_bdt > 0 && plan.period_days > 0 && planGatewayOn();
    const status = !online && process.env.TENANT_AUTO_APPROVE === 'true' ? 'active' : 'pending';
    const owner = await this.auth.provision({ tenant_id: id, slug, status, owner: i.owner });   // may throw: nothing to clean up yet

    const models = i.business_models ?? [];
    try {
      let payment: PlanChargeResult | null = null;
      if (plan.price_bdt > 0 && !online) {            // paid plan, online payment not set up: the dummy payment (dev only)
        payment = await this.payments.charge({ tenantId: id, planCode: plan.code, amountBdt: plan.price_bdt, periodDays: plan.period_days });
        if (payment.status !== 'succeeded') throw new AppError('PAYMENT_FAILED', 402, 'The payment did not go through');
      }
      await withTenant(this.pool, id, async (db) => {
        await this.createTenantRows(db, { id, slug, status, i: { ...i, email: i.email ?? i.owner.email }, models, ownerUserId: owner.owner_user_id, plan, payment });
        if (online) await db.query('UPDATE tenants SET signup_payment_due=true WHERE id=$1', [id]);
      });
    } catch (e) {
      this.log.error(`registration failed after Auth provisioning; rolling back tenant ${id}: ${String(e)}`);
      await this.auth.rollback(id).catch((re) => this.log.error(`auth rollback failed for ${id}: ${String(re)}`));
      throw e;
    }
    const ends = (await withPlatform(this.pool, (db) => db.query('SELECT plan_expires_at FROM tenants WHERE id=$1', [id]))).rows[0]?.plan_expires_at ?? null;
    return { tenant: { id, name: i.name.trim(), slug, tenant_type: i.tenant_type, status, plan_code: plan.code, plan_expires_at: online ? null : ends }, owner_user_id: owner.owner_user_id, payment_required: online, next: online ? 'await_payment' : status === 'active' ? 'login' : 'await_approval' };
  }


  /** All Core rows of a new tenant, in the caller's transaction (used by registration and the dev demo seed). */
  async createTenantRows(db: PoolClient, a: { id: string; slug: string; status: string; i: Omit<RegisterInput, 'owner'>; models: string[]; ownerUserId: string | null; plan?: PlanInfo; payment?: PlanChargeResult | null; noExpiry?: boolean }) {
    const { id, slug, status, i, models } = a;
    const plan = a.plan ?? { code: 'trial', name: '', price_bdt: 0, period_days: 0 };
    const ownerPhone = i.phone ? normalizeBdPhone(i.phone) : null;
    await db.query(
      `INSERT INTO tenants(id,name,slug,tenant_type,business_models,status,owner_user_id,phone,email,address,mediums,curricula,plan_code,plan_period_days,default_locale,plan_started_at,plan_expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$16,
               CASE WHEN $15::boolean THEN now() END,
               CASE WHEN $15::boolean THEN now() + make_interval(days => $14) END)`,
      // the end date is saved at sign-up (now + plan period) so the platform team sees it at once and can edit it; the plan only
      // ENDS a center that is active (see PlanExpiryService), and approval restarts the period only if the saved date already passed
      [id, i.name.trim(), slug, i.tenant_type, models, status, a.ownerUserId, ownerPhone, i.email ?? null, i.address ? JSON.stringify(i.address) : null, i.mediums ?? [], i.curricula ?? [], plan.code, plan.period_days || null, !a.noExpiry && plan.period_days > 0, i.default_locale ?? 'bn'],
    );
    if (a.payment) {
      await db.query(`INSERT INTO plan_payments(tenant_id,plan_code,amount_bdt,period_days,provider,status,reference) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [id, plan.code, plan.price_bdt, plan.period_days, a.payment.provider, a.payment.status, a.payment.reference]);
    }
    await db.query(`INSERT INTO branches(tenant_id,name,code,is_main) VALUES ($1,$2,'MAIN',true)`, [id, i.tenant_type === 'solo_tutor' ? 'Home' : 'Main Branch']);
    for (const [key, value] of Object.entries(defaultSettings({ tenant_type: i.tenant_type, business_models: models }))) {
      await db.query('INSERT INTO tenant_settings(tenant_id,key,value,updated_by) VALUES ($1,$2,$3,$4)', [id, key, JSON.stringify(value), a.ownerUserId]);
    }
    // Bangladesh default: Friday closed
    for (let d = 0; d < 7; d++) {
      await db.query('INSERT INTO operating_days(tenant_id,weekday,is_open,open_time,close_time) VALUES ($1,$2,$3,$4,$5)', [id, d, d !== 5, d !== 5 ? '08:00' : null, d !== 5 ? '21:00' : null]);
    }
    const y = new Date().getFullYear();
    await db.query(`INSERT INTO academic_sessions(tenant_id,name,start_date,end_date,is_current) VALUES ($1,$2,$3,$4,true)`, [id, String(y), `${y}-01-01`, `${y}-12-31`]);
    if (i.starter_template) await importTemplate(db, id, i.starter_template);   // optional: Class 1–12, groups and subjects ready on day one
    await enqueueEvent(db, { type: 'tenant.created', tenantId: id, actorId: a.ownerUserId, payload: { tenant_id: id, slug, tenant_type: i.tenant_type, plan_code: plan.code, status, owner_user_id: a.ownerUserId } }, DB.schema);
  }

  /** Dev only (SEED_DEMO_DATA=true): the Core side of the demo center that Auth seeds (same fixed tenant id). */
  async ensureDemoTenant() {
    if (process.env.SEED_DEMO_DATA !== 'true') return;
    const id = '11111111-1111-4111-8111-000000000001';
    if ((await withPlatform(this.pool, (db) => db.query('SELECT 1 FROM tenants WHERE id=$1', [id]))).rowCount) return;
    const premium = await getPlan(this.pool, 'premium');
    await withTenant(this.pool, id, (db) => this.createTenantRows(db, { id, slug: 'demo-center', status: 'active', i: { tenant_type: 'coaching_center', name: 'Demo Coaching Center', phone: '01700000001', mediums: ['bangla'], curricula: ['nctb'] }, models: ['class_based'], ownerUserId: null, noExpiry: true, plan: premium }));
    this.log.log('demo tenant created (dev only)');
  }

  // ---------------- profile ----------------
  async getProfile(c: JwtClaims) {
    const t = tenantOf(c);
    const row = (await withTenant(this.pool, t, (db) => db.query('SELECT * FROM tenants WHERE id=$1', [t]))).rows[0];
    if (!row) throw notFound('Tenant');
    if (!isOwner(c)) for (const k of ['plan_code', 'plan_expires_at', 'plan_period_days', 'plan_started_at', 'plan_reminder_sent_at']) delete row[k];   // staff do not see the plan
    return row;
  }

  async updateProfile(c: JwtClaims, d: Partial<{ name: string; phone: string; email: string; address: Record<string, unknown>; mediums: string[]; curricula: string[]; business_models: string[]; default_locale: string }>) {
    const t = tenantOf(c);
    const phone = d.phone === undefined ? undefined : normalizeBdPhone(d.phone);
    if (d.phone !== undefined && !phone) throw new AppError('VALIDATION_ERROR', 422, 'Invalid phone number');
    await withTenant(this.pool, t, (db) => db.query(
      `UPDATE tenants SET name=COALESCE($2,name), phone=COALESCE($3,phone), email=COALESCE($4,email), address=COALESCE($5,address),
              mediums=COALESCE($6,mediums), curricula=COALESCE($7,curricula), business_models=COALESCE($8,business_models),
              default_locale=COALESCE($9,default_locale), updated_at=now() WHERE id=$1`,
      [t, d.name?.trim() ?? null, phone ?? null, d.email ?? null, d.address ? JSON.stringify(d.address) : null, d.mediums ?? null, d.curricula ?? null, d.business_models ?? null, d.default_locale ?? null],
    ));
    return this.getProfile(c);
  }

  /** The plans a new center can choose from (public: the sign-up wizard). Retired plans are hidden. */
  async publicPlans() {
    return { data: (await listPlans(this.pool, { onlyActive: true })).map(({ is_active, sort_order, ...p }) => p) };
  }

  /** This center's plan with its limits, what is used so far and what is included (the "Your plan" card). ONLY THE OWNER sees it: staff do not need to know the plan. */
  async getPlan(c: JwtClaims) {
    if (!isOwner(c) || c.user_type !== 'staff') throw new AppError('FORBIDDEN', 403, 'Only the center owner can see the plan');
    const t = tenantOf(c);
    return withTenant(this.pool, t, async (db) => {
      const r = (await db.query('SELECT plan_code, plan_expires_at, status, suspended_reason FROM tenants WHERE id=$1', [t])).rows[0];
      const plan = await currentPlan(db, t);
      if (!plan) throw notFound('Plan');
      const { is_active, sort_order, ...p } = plan;
      const days = await graceDays(db); const ends = r?.plan_expires_at ? new Date(r.plan_expires_at) : null;
      const grace = { days, suspends_at: ends ? new Date(ends.getTime() + days * 86_400_000).toISOString() : null, in_grace: !!ends && ends <= new Date() && r.status === 'active' };
      return { ...p, plan_code: plan.code, plan_expires_at: r?.plan_expires_at ?? null, status: r?.status, lapsed: r?.status === 'suspended' && r?.suspended_reason === 'plan_expired', grace, usage: await usageOf(db) };
    });
  }

  // ---------------- branches ----------------
  async listBranches(c: JwtClaims, includeInactive: boolean) {
    const t = tenantOf(c);
    const r = await withTenant(this.pool, t, (db) => db.query(`SELECT * FROM branches WHERE deleted_at IS NULL ${includeInactive ? '' : 'AND is_active'} ORDER BY is_main DESC, name`));
    return { data: r.rows };
  }

  async createBranch(c: JwtClaims, d: { name: string; code: string; phone?: string; address?: Record<string, unknown> }) {
    const t = tenantOf(c);
    return withTenant(this.pool, t, async (db) => {
      const n = (await db.query('SELECT count(*)::int n FROM branches WHERE deleted_at IS NULL')).rows[0].n;
      const flags = (await db.query(`SELECT value FROM tenant_settings WHERE key='features.flags'`)).rows[0]?.value ?? {};
      if (n >= 1 && !flags.multi_branch) throw new AppError('BRANCH_LIMIT', 403, 'Enable the multi-branch feature to add more branches');
      await assertRoom(db, t, 'branches', c);
      try {
        return (await db.query('INSERT INTO branches(tenant_id,name,code,phone,address) VALUES ($1,$2,$3,$4,$5) RETURNING *', [t, d.name.trim(), d.code.toUpperCase(), d.phone ?? null, d.address ? JSON.stringify(d.address) : null])).rows[0];
      } catch (e: any) {
        if (e?.code === '23505') throw new AppError('BRANCH_CODE_EXISTS', 409, 'A branch with this code already exists');
        throw e;
      }
    });
  }

  async getBranch(c: JwtClaims, id: string) {
    const t = tenantOf(c);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('Branch');
    const r = (await withTenant(this.pool, t, (db) => db.query('SELECT * FROM branches WHERE id=$1 AND deleted_at IS NULL', [id]))).rows[0];
    if (!r) throw notFound('Branch');
    return r;
  }

  async updateBranch(c: JwtClaims, id: string, d: Partial<{ name: string; phone: string; address: Record<string, unknown>; is_active: boolean }>) {
    await this.getBranch(c, id);
    const t = tenantOf(c);
    await withTenant(this.pool, t, async (db) => {
      const cur = (await db.query('SELECT is_main FROM branches WHERE id=$1', [id])).rows[0];
      if (cur.is_main && d.is_active === false) throw new AppError('MAIN_BRANCH', 422, 'The main branch cannot be deactivated');
      await db.query('UPDATE branches SET name=COALESCE($2,name), phone=COALESCE($3,phone), address=COALESCE($4,address), is_active=COALESCE($5,is_active), updated_at=now() WHERE id=$1',
        [id, d.name?.trim() ?? null, d.phone ?? null, d.address ? JSON.stringify(d.address) : null, d.is_active ?? null]);
    });
    return this.getBranch(c, id);
  }

  async deleteBranch(c: JwtClaims, id: string) {
    await this.getBranch(c, id);
    const t = tenantOf(c);
    await withTenant(this.pool, t, async (db) => {
      const cur = (await db.query('SELECT is_main FROM branches WHERE id=$1', [id])).rows[0];
      if (cur.is_main) throw new AppError('MAIN_BRANCH', 422, 'The main branch cannot be deleted');
      await db.query('UPDATE branches SET deleted_at=now(), is_active=false WHERE id=$1', [id]);
    });
  }
}
