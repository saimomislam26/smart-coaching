import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { Pool } from 'pg';
import { enqueueEvent } from '../lib';
import { DB, withPlatform } from '../db-schema';
import { PlatformService } from './platform.service';
import { PlanOnlineService } from './plan-online.service';
import { PG_POOL } from './tenant.service';
import { REMINDER_DAYS, getPlan, planOrDefault } from './plans';
import { USAGE_LIMIT, usageOf } from './plan-guard';
import { graceDays } from './platform-settings';
import { planAlertRoles } from './plan-alerts';
import { withTenant } from '../lib';

/**
 * Ends plans at the exact moment they run out (checked every 15 seconds, so at most ~15 s late): active centers whose `plan_expires_at` has passed are
 * suspended the same way the platform team does it (sign-in blocked, everyone signed out) with reason `plan_expired`.
 * Also sends ONE "ends soon" reminder per period (event `tenant.plan_expiring`, delivered by the Notify service).
 * Safe with several Core instances: a database advisory lock lets only one run at a time.
 */
const USAGE_PASS_EVERY_MS = Number(process.env.PLAN_USAGE_ALERT_EVERY_MS ?? 3_600_000);

@Injectable()
export class PlanExpiryService {
  private log = new Logger('plan-expiry');
  private timer?: NodeJS.Timeout;
  private lastUsagePass = 0;
  constructor(@Inject(PG_POOL) private pool: Pool, @Inject(PlatformService) private platform: PlatformService, @Optional() @Inject(PlanOnlineService) private online?: PlanOnlineService) {}

  start(everyMs = Number(process.env.PLAN_EXPIRY_INTERVAL_MS ?? 15_000)) {
    if (this.timer || process.env.PLAN_EXPIRY_JOB === 'off') return;
    this.timer = setInterval(() => { this.runOnce().catch((e) => this.log.error(`plan expiry run failed: ${String(e)}`)); }, everyMs);
    this.timer.unref();
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = undefined; }

  /** One pass. Returns what it did (used by tests and logs). */
  async runOnce(): Promise<{ suspended: string[]; reminded: string[]; skipped?: true }> {
    const lock = await this.pool.connect();
    try {
      const got = (await lock.query('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [`plan-expiry:${DB.schema}`])).rows[0].ok;
      if (!got) return { suspended: [], reminded: [], skipped: true };
      try {
        const grace = await graceDays(this.pool);            // set by the platform owner: days the center keeps working after its plan ended
        const due = (await withPlatform(this.pool, (db) => db.query(
          `SELECT id FROM tenants WHERE status='active' AND plan_expires_at IS NOT NULL AND plan_expires_at + make_interval(days => $1) <= now() ORDER BY plan_expires_at LIMIT 100`, [grace]))).rows;
        const suspended: string[] = [];
        for (const t of due) {
          try { await this.platform.change(t.id, 'suspend', null, 'plan_expired'); suspended.push(t.id); }
          catch (e) { this.log.error(`could not suspend ${t.id} for an ended plan: ${String(e)}`); }   // retried next minute
        }
        const reminded = await this.remind();
        await this.graceNotices(grace).catch((e) => this.log.error(`grace notices failed: ${String(e)}`));
        if (Date.now() - this.lastUsagePass > USAGE_PASS_EVERY_MS) { this.lastUsagePass = Date.now(); await this.online?.reconcile().catch((e) => this.log.error(`plan payment check failed: ${String(e)}`)); await this.usageAlerts().catch((e) => this.log.error(`usage alerts failed: ${String(e)}`)); }
        if (suspended.length || reminded.length) this.log.log(JSON.stringify({ event: 'plan.expiry.run', suspended: suspended.length, reminded: reminded.length }));
        return { suspended, reminded };
      } finally {
        await lock.query('SELECT pg_advisory_unlock(hashtext($1))', [`plan-expiry:${DB.schema}`]);
      }
    } finally { lock.release(); }
  }

  /** ONE notice when the plan has just ended and the grace period began: "renew within N days, then sign-in is limited to renewal". */
  private async graceNotices(days: number): Promise<string[]> {
    if (days <= 0) return [];
    return withPlatform(this.pool, async (db) => {
      const rows = (await db.query(
        `UPDATE tenants SET plan_grace_notice_sent_at = now()
          WHERE status='active' AND plan_expires_at IS NOT NULL AND plan_expires_at <= now() AND plan_expires_at + make_interval(days => $1) > now() AND plan_grace_notice_sent_at IS NULL
        RETURNING id, name, slug, email, default_locale, plan_code, plan_expires_at`, [days])).rows;
      for (const t of rows) {
        const notify_roles = await planAlertRoles(this.pool, t.id);
        const plan = await getPlan(this.pool, t.plan_code);
        const suspends_at = new Date(new Date(t.plan_expires_at).getTime() + days * 86_400_000).toISOString();
        await enqueueEvent(db, { type: 'tenant.plan_grace', tenantId: t.id, payload: { tenant_id: t.id, name: t.name, slug: t.slug, email: t.email, locale: t.default_locale, plan_code: t.plan_code, plan_name: plan?.name ?? null, plan_name_bn: plan?.name_bn ?? null, plan_expires_at: t.plan_expires_at, grace_days: days, suspends_at, notify_roles } }, DB.schema);
      }
      return rows.map((r) => r.id as string);
    });
  }

  private async remind(): Promise<string[]> {
    return withPlatform(this.pool, async (db) => {
      const rows = (await db.query(
        `UPDATE tenants SET plan_reminder_sent_at = now()
          WHERE status='active' AND plan_expires_at IS NOT NULL AND plan_expires_at > now()
            AND plan_expires_at <= now() + make_interval(days => $1) AND plan_reminder_sent_at IS NULL
        RETURNING id, name, slug, email, default_locale, plan_code, plan_expires_at`, [REMINDER_DAYS])).rows;
      for (const t of rows) {
        const daysLeft = Math.max(0, Math.ceil((new Date(t.plan_expires_at).getTime() - Date.now()) / 86_400_000));
        const notify_roles = await planAlertRoles(this.pool, t.id);
        const plan = await getPlan(this.pool, t.plan_code);
        await enqueueEvent(db, { type: 'tenant.plan_expiring', tenantId: t.id, payload: { tenant_id: t.id, name: t.name, slug: t.slug, email: t.email, locale: t.default_locale, plan_code: t.plan_code, plan_name: plan?.name ?? null, plan_name_bn: plan?.name_bn ?? null, plan_expires_at: t.plan_expires_at, days_left: daysLeft, notify_roles } }, DB.schema);
      }
      return rows.map((r) => r.id as string);
    });
  }

  /**
   * "Almost full" alerts: when a number of the plan reaches 90% (or 100%) the owner — and the roles the owner chose — get ONE email, then no more for a week
   * for that number (again after usage fell below 80% and rose again). Called about once an hour by the job; also callable on its own (tests).
   */
  async usageAlerts(): Promise<{ tenant_id: string; resources: string[] }[]> {
    const tenants = (await withPlatform(this.pool, (db) => db.query(`SELECT id, name, email, default_locale FROM tenants WHERE status='active'`))).rows;
    const sent: { tenant_id: string; resources: string[] }[] = [];
    for (const t of tenants) {
      const roles = await planAlertRoles(this.pool, t.id);
      const items = await withTenant(this.pool, t.id, async (db) => {
        const plan = await planOrDefault(db, (await db.query('SELECT plan_code FROM tenants WHERE id=$1', [t.id])).rows[0]?.plan_code ?? 'trial');
        if (!plan) return null;
        const usage = await usageOf(db);
        const out: { resource: string; used: number; max: number; level: 'high' | 'full' }[] = [];
        for (const [u, l] of USAGE_LIMIT) {
          if (u === 'branches') continue;                       // a branch count is a deliberate setup (Basic = 1 of 1), not growth worth an alert
          const max = plan.limits[l]; const used = usage[u];
          if (max === null || max <= 0) { await db.query('DELETE FROM plan_usage_alerts WHERE tenant_id=$1 AND resource=$2', [t.id, u]); continue; }
          if (used / max < 0.8) { await db.query('DELETE FROM plan_usage_alerts WHERE tenant_id=$1 AND resource=$2', [t.id, u]); continue; }
          const level = used >= max ? 'full' : used / max >= 0.9 ? 'high' : null;
          if (!level) continue;
          const prev = (await db.query("SELECT level FROM plan_usage_alerts WHERE tenant_id=$1 AND resource=$2 AND sent_at > now() - interval '7 days'", [t.id, u])).rows[0];
          if (prev && (prev.level === 'full' || prev.level === level)) continue;           // already told (same or worse) this week
          await db.query(`INSERT INTO plan_usage_alerts(tenant_id,resource,level) VALUES ($1,$2,$3) ON CONFLICT (tenant_id,resource) DO UPDATE SET level=EXCLUDED.level, sent_at=now()`, [t.id, u, level]);
          out.push({ resource: u, used, max, level });
        }
        if (!out.length) return null;
        await enqueueEvent(db, { type: 'tenant.plan_usage_high', tenantId: t.id, payload: { tenant_id: t.id, name: t.name, email: t.email, locale: t.default_locale, plan_name: plan.name, items: out, notify_roles: roles } }, DB.schema);
        return out;
      });
      if (items) sent.push({ tenant_id: t.id, resources: items.map((i) => i.resource) });
    }
    if (sent.length) this.log.log(JSON.stringify({ event: 'plan.usage.alerts', centers: sent.length }));
    return sent;
  }
}
