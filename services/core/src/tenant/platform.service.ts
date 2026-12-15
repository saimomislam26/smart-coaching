import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Pool } from 'pg';
import { AppError, JwtClaims, enqueueEvent, notFound, paged, parsePage, withTenant } from '../lib';
import { DB, withPlatform } from '../db-schema';
import { AUTH_PROVISIONER, AuthProvisioner } from './auth-provisioner';
import { PG_POOL } from './tenant.service';
import { GRACE_MAX, graceDays } from './platform-settings';

import { getPlan } from './plans';
import { planAlertRoles } from './plan-alerts';
const uuidLike = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

/** Platform endpoints are for the platform team only (a center login must never reach them, whatever its permissions). */
export function platformOnly(c: JwtClaims) {
  if (c.user_type !== 'platform') throw new AppError('PLATFORM_ONLY', 403, 'Only the platform team can do this');
}

type Action = 'approve' | 'suspend' | 'reactivate';
const TRANSITIONS: Record<Action, { from: string; to: 'active' | 'suspended'; event: string }> = {
  approve: { from: 'pending', to: 'active', event: 'tenant.approved' },
  suspend: { from: 'active', to: 'suspended', event: 'tenant.suspended' },
  reactivate: { from: 'suspended', to: 'active', event: 'tenant.reactivated' },
};

const LIST_COLS = 't.id, t.name, t.slug, t.tenant_type, t.status, t.plan_code, t.plan_expires_at, t.phone, t.email, t.created_at';

@Injectable()
export class PlatformService {
  private log = new Logger('platform');
  constructor(@Inject(PG_POOL) private pool: Pool, @Inject(AUTH_PROVISIONER) private auth: AuthProvisioner) {}

  async list(c: JwtClaims, q: Record<string, string | undefined>) {
    platformOnly(c);
    const p = parsePage(q);
    const where = ['true'];
    const args: unknown[] = [];
    const arg = (v: unknown) => { args.push(v); return `$${args.length}`; };
    if (q.status) where.push(`t.status = ${arg(q.status)}`);
    if (q.type) where.push(`t.tenant_type = ${arg(q.type)}`);
    if (q.plan) where.push(`t.plan_code = ${arg(q.plan)}`);
    if (q.q) {
      const n = arg(`%${q.q.replace(/[%_]/g, '')}%`);
      where.push(`(t.name ILIKE ${n} OR t.slug ILIKE ${n} OR t.phone ILIKE ${n})`);
    }
    const sql = where.join(' AND ');
    return withPlatform(this.pool, async (db) => {
      const total = (await db.query(`SELECT count(*)::int n FROM (SELECT 1 FROM tenants t WHERE ${sql} LIMIT 10001) c`, args)).rows[0].n;
      const rows = (await db.query(
        `SELECT ${LIST_COLS} FROM tenants t WHERE ${sql} ORDER BY (t.status='pending') DESC, t.created_at DESC LIMIT ${p.limit} OFFSET ${p.offset}`,
        args,
      )).rows;
      return paged(rows, total, p);
    });
  }

  async detail(c: JwtClaims, id: string) {
    platformOnly(c);
    if (!uuidLike(id)) throw notFound('Center');
    const t = (await withPlatform(this.pool, (db) => db.query('SELECT * FROM tenants WHERE id=$1', [id]))).rows[0];
    if (!t) throw notFound('Center');
    // usage numbers live in tables protected by RLS: read them in that center's own context
    const usage = await withTenant(this.pool, id, async (db) => ({
      branches: (await db.query('SELECT count(*)::int n FROM branches WHERE deleted_at IS NULL')).rows[0].n,
      feature_flags: (await db.query(`SELECT value FROM tenant_settings WHERE key='features.flags'`)).rows[0]?.value ?? {},
    }));
    return { ...t, usage };
  }

  /**
   * Status change. Auth is updated FIRST (it blocks/allows sign-in); if Core's own update then fails, Auth is put back.
   * Allowed: pending -> approve, active -> suspend, suspended -> reactivate.
   */
  async transition(c: JwtClaims, id: string, action: Action) {
    platformOnly(c);
    if (!uuidLike(id)) throw notFound('Center');
    await this.change(id, action, c.sub);
    return this.detail(c, id);
  }

  /**
   * The one place a center's status changes (manual by the platform team, or by the plan-expiry job).
   * Auth is updated FIRST (it blocks/allows sign-in); if Core's own update then fails, Auth is put back.
   * Allowed: pending -> approve, active -> suspend, suspended -> reactivate.
   */
  async change(id: string, action: Action, actorId: string | null, reason: 'manual' | 'plan_expired' = 'manual') {
    const rule = TRANSITIONS[action];
    const cur = (await withPlatform(this.pool, (db) => db.query('SELECT status, plan_expires_at, signup_payment_due FROM tenants WHERE id=$1', [id]))).rows[0];
    if (!cur) throw notFound('Center');
    if (cur.status !== rule.from) throw new AppError('INVALID_TRANSITION', 422, `Cannot ${action} a center that is ${cur.status}`);
    if (action === 'approve' && cur.signup_payment_due) throw new AppError('SIGNUP_PAYMENT_PENDING', 422, 'This center has not paid for its plan yet');
    // an expired plan must be extended first, otherwise the expiry job would suspend the center again within seconds
    if (action === 'reactivate' && cur.plan_expires_at && new Date(cur.plan_expires_at) <= new Date()) {
      throw new AppError('PLAN_EXPIRED', 422, "This center's plan has ended. Set a new end date for the plan first.");
    }

    await this.auth.setStatus(id, rule.to, reason); // may throw -> nothing changed in Core
    try {
    const roles = await planAlertRoles(this.pool, id);                  // who the owner wants told (plan alerts)
      await withPlatform(this.pool, async (db) => {
        const r = await db.query(
          `UPDATE tenants SET status=$2, updated_at=now(),
                  suspended_reason = CASE WHEN $2='suspended' THEN $4 ELSE NULL END,
                  -- the end date was saved at sign-up and is kept on approval; only if it ALREADY passed while the center waited
                  -- (it would be suspended the same minute) is the period restarted from approval
                  plan_started_at    = CASE WHEN $5 AND plan_period_days IS NOT NULL AND (plan_expires_at IS NULL OR plan_expires_at <= now()) THEN now() ELSE plan_started_at END,
                  plan_expires_at    = CASE WHEN $5 AND plan_period_days IS NOT NULL AND (plan_expires_at IS NULL OR plan_expires_at <= now()) THEN now() + make_interval(days => plan_period_days) ELSE plan_expires_at END,
                  plan_reminder_sent_at = CASE WHEN $5 THEN NULL ELSE plan_reminder_sent_at END,
                  plan_grace_notice_sent_at = CASE WHEN $5 THEN NULL ELSE plan_grace_notice_sent_at END
            WHERE id=$1 AND status=$3
        RETURNING name, email, default_locale, plan_code, plan_expires_at`,
          [id, rule.to, rule.from, reason, action === 'approve'],
        );
        const plan = await getPlan(db, r.rows[0]?.plan_code ?? '');
        if (!r.rowCount) throw new AppError('INVALID_TRANSITION', 409, 'The center was changed by someone else. Reload and retry.');
        await enqueueEvent(db, { type: rule.event, tenantId: id, actorId, payload: { tenant_id: id, status: rule.to, from: rule.from, ...(rule.to === 'suspended' ? { reason } : {}),
          // who to tell and what to say (used by Notify's emails)
          name: r.rows[0].name, email: r.rows[0].email, locale: r.rows[0].default_locale, plan_code: r.rows[0].plan_code, plan_name: plan?.name ?? null, plan_name_bn: plan?.name_bn ?? null, plan_expires_at: r.rows[0].plan_expires_at, notify_roles: roles } }, DB.schema);
      });
    } catch (e) {
      this.log.error(`core update failed after auth status change for ${id}; reverting auth: ${String(e)}`);
      await this.auth.setStatus(id, rule.from as 'pending' | 'active' | 'suspended').catch((re) => this.log.error(`auth revert failed for ${id}: ${String(re)}`));
      throw e;
    }
    this.log.log(JSON.stringify({ event: `platform.tenant.${action}`, tenant_id: id, actor: actorId, reason }));
  }

  /** Platform-wide settings (today: how many days a center keeps working after its plan ended). */
  async settings(c: JwtClaims) { platformOnly(c); return { plan_grace_days: await graceDays(this.pool) }; }
  async saveSettings(c: JwtClaims, d: { plan_grace_days: number }) {
    platformOnly(c);
    if (!Number.isInteger(d.plan_grace_days) || d.plan_grace_days < 0 || d.plan_grace_days > GRACE_MAX) throw new AppError('VALIDATION_ERROR', 422, `The grace period must be 0 to ${GRACE_MAX} days`);
    await withPlatform(this.pool, (db) => db.query(`INSERT INTO platform_settings(key,value,updated_by) VALUES ('plan_grace_days',$1::jsonb,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_by=EXCLUDED.updated_by, updated_at=now()`, [JSON.stringify(d.plan_grace_days), c.sub]));
    this.log.log(JSON.stringify({ event: 'platform.settings.updated', actor: c.sub, plan_grace_days: d.plan_grace_days }));
    return { plan_grace_days: d.plan_grace_days };
  }

  async setPlan(c: JwtClaims, id: string, d: { plan_code: string; plan_expires_at?: string | null }) {
    platformOnly(c);
    if (!uuidLike(id)) throw notFound('Center');
    if (!(await getPlan(this.pool, d.plan_code))) throw new AppError('INVALID_PLAN', 422, 'Unknown plan — pick one from the plan list');
    if (d.plan_expires_at && Number.isNaN(Date.parse(d.plan_expires_at))) throw new AppError('VALIDATION_ERROR', 422, 'Invalid plan_expires_at');
    const state = await withPlatform(this.pool, async (db) => {
      const r = await db.query(
        `UPDATE tenants SET plan_code=$2, plan_expires_at=$3, plan_reminder_sent_at=NULL, plan_grace_notice_sent_at=NULL, plan_started_at=COALESCE(plan_started_at, now()), updated_at=now()
          WHERE id=$1 RETURNING status, suspended_reason`, [id, d.plan_code, d.plan_expires_at ?? null]);
      if (!r.rowCount) throw notFound('Center');
      await enqueueEvent(db, { type: 'tenant.plan_changed', tenantId: id, actorId: c.sub, payload: { tenant_id: id, plan_code: d.plan_code, plan_expires_at: d.plan_expires_at ?? null } }, DB.schema);
      return r.rows[0] as { status: string; suspended_reason: string | null };
    });
    // extending the plan of a center that was suspended BECAUSE its plan ended brings it back; a center suspended by hand stays suspended
    const endsLater = !d.plan_expires_at || new Date(d.plan_expires_at) > new Date();
    if (state.status === 'suspended' && state.suspended_reason === 'plan_expired' && endsLater) await this.change(id, 'reactivate', c.sub);
    return this.detail(c, id);
  }

  private analyticsCache: { at: number; months: number; data: unknown } | null = null;

  /**
   * Everything the platform dashboard draws: money, growth, plans, geography, usage, risk. Money and centers come from tenants / plan_payments
   * (platform-readable). Usage (students, classes, attendance) lives behind each center's row-level security, so it is counted center by center
   * (one small query each) and the whole answer is cached for a minute. For thousands of centers move this to a nightly roll-up table.
   */
  async analytics(c: JwtClaims, monthsRaw?: string) {
    platformOnly(c);
    const months = Math.min(24, Math.max(3, Number(monthsRaw) || 12));
    if (this.analyticsCache && this.analyticsCache.months === months && Date.now() - this.analyticsCache.at < 60_000) return this.analyticsCache.data;
    const data = await withPlatform(this.pool, async (db) => {
      const tz = 'Asia/Dhaka';
      const one = async (sql: string, a: unknown[] = []) => (await db.query(sql, a)).rows[0];
      const all = async (sql: string, a: unknown[] = []) => (await db.query(sql, a)).rows;
      const monthKeys: string[] = (await all(`SELECT to_char(m, 'YYYY-MM') k FROM generate_series(date_trunc('month', now() AT TIME ZONE $1) - ($2::int - 1) * interval '1 month', date_trunc('month', now() AT TIME ZONE $1), interval '1 month') m ORDER BY 1`, [tz, months])).map((r) => r.k);
      const key = (col: string) => `to_char(date_trunc('month', ${col} AT TIME ZONE '${tz}'), 'YYYY-MM')`;

      const centers = await all(`SELECT t.id, t.name, t.slug, t.status, t.tenant_type, t.plan_code, t.plan_expires_at, t.suspended_reason, t.created_at, t.business_models, t.address->>'district' AS district,
                                        COALESCE(p.price_bdt, 0) AS price, COALESCE(t.plan_period_days, p.period_days, 30) AS period
                                   FROM tenants t LEFT JOIN plans p ON p.code = t.plan_code`);
      const plans = await all('SELECT code, name, price_bdt, period_days, is_active FROM plans ORDER BY sort_order, code');
      const planName = new Map(plans.map((x) => [x.code, x.name as string]));
      const now = Date.now(); const day = 86_400_000;
      const count = (f: (x: any) => boolean) => centers.filter(f).length;
      const active = centers.filter((x) => x.status === 'active');
      const paying = active.filter((x) => x.price > 0 && (!x.plan_expires_at || new Date(x.plan_expires_at).getTime() > now));
      const trials = active.filter((x) => x.price === 0);
      const expiresIn = (x: any, d: number) => x.plan_expires_at && new Date(x.plan_expires_at).getTime() > now && new Date(x.plan_expires_at).getTime() <= now + d * day;

      const pay = await all(`SELECT ${key('COALESCE(paid_at, created_at)')} AS k, count(*)::int n, COALESCE(sum(amount_bdt),0)::int amt FROM plan_payments WHERE status = 'succeeded' GROUP BY 1`);
      const payBy = new Map(pay.map((x) => [x.k, x]));
      const money = await one(`SELECT COALESCE(sum(amount_bdt),0)::int total,
          COALESCE(sum(amount_bdt) FILTER (WHERE COALESCE(paid_at, created_at) > now() - interval '30 days'),0)::int d30,
          COALESCE(sum(amount_bdt) FILTER (WHERE COALESCE(paid_at, created_at) <= now() - interval '30 days' AND COALESCE(paid_at, created_at) > now() - interval '60 days'),0)::int d60
        FROM plan_payments WHERE status = 'succeeded'`);
      const paymentStatus = await all("SELECT status AS k, count(*)::int n, COALESCE(sum(amount_bdt),0)::int amt FROM plan_payments GROUP BY 1 ORDER BY 2 DESC");
      const paymentProvider = await all("SELECT provider AS k, count(*)::int n, COALESCE(sum(amount_bdt),0)::int amt FROM plan_payments WHERE status='succeeded' GROUP BY 1 ORDER BY 3 DESC");
      const paymentMethod = await all("SELECT COALESCE(NULLIF(card_type,''), NULLIF(card_brand,''), 'other') AS k, count(*)::int n, COALESCE(sum(amount_bdt),0)::int amt FROM plan_payments WHERE status='succeeded' GROUP BY 1 ORDER BY 3 DESC LIMIT 8");
      const revenueByPlan = await all("SELECT plan_code AS k, count(*)::int n, COALESCE(sum(amount_bdt),0)::int amt FROM plan_payments WHERE status='succeeded' GROUP BY 1 ORDER BY 3 DESC");
      const recentPayments = await all(`SELECT pp.id, pp.created_at, COALESCE(pp.paid_at, pp.created_at) AS at, pp.amount_bdt, pp.plan_code, pp.status, pp.provider, pp.purpose, t.name AS center
                                          FROM plan_payments pp JOIN tenants t ON t.id = pp.tenant_id ORDER BY COALESCE(pp.paid_at, pp.created_at) DESC LIMIT 8`);
      const newBy = new Map((await all(`SELECT ${key('created_at')} AS k, count(*)::int n FROM tenants GROUP BY 1`)).map((x) => [x.k, x.n as number]));
      const before = centers.filter((x) => (new Date(x.created_at).toISOString().slice(0, 7)) < monthKeys[0]).length;

      // usage, center by center (row-level security)
      const usage: { id: string; name: string; plan: string; students: number; teachers: number; batches: number; sessions: number; marked: number; present: number }[] = [];
      for (const x of centers.filter((c2) => c2.status !== 'pending')) {
        await db.query("SELECT set_config('app.tenant_id', $1, true)", [x.id]);
        const u = await one(`SELECT (SELECT count(*) FROM students WHERE deleted_at IS NULL AND status = 'active')::int students,
              (SELECT count(*) FROM teachers WHERE deleted_at IS NULL AND status = 'active')::int teachers,
              (SELECT count(*) FROM batches WHERE deleted_at IS NULL AND status IN ('open','running'))::int batches,
              (SELECT count(*) FROM class_sessions WHERE starts_at > now() - interval '30 days' AND starts_at <= now() AND status <> 'cancelled')::int sessions,
              (SELECT count(*) FROM student_attendance WHERE marked_at > now() - interval '30 days')::int marked,
              (SELECT count(*) FROM student_attendance WHERE marked_at > now() - interval '30 days' AND status IN ('present','late'))::int present`);
        usage.push({ id: x.id, name: x.name, plan: x.plan_code, ...u });
      }
      await db.query("SELECT set_config('app.tenant_id', '', true)");
      const sum = (k: 'students' | 'teachers' | 'batches' | 'sessions' | 'marked' | 'present') => usage.reduce((a, b) => a + b[k], 0);
      const bucket = (n: number) => (n === 0 ? '0' : n <= 25 ? '1–25' : n <= 100 ? '26–100' : n <= 500 ? '101–500' : '500+');
      const sizeOrder = ['0', '1–25', '26–100', '101–500', '500+'];
      const sizes = sizeOrder.map((k) => ({ k, n: usage.filter((u) => bucket(u.students) === k).length }));
      const tally = (f: (x: any) => string | string[] | null, rows = centers) => {
        const m = new Map<string, number>();
        for (const r of rows) { const v = f(r); for (const k of (Array.isArray(v) ? v : [v])) if (k) m.set(k, (m.get(k) ?? 0) + 1); }
        return [...m].map(([k, n]) => ({ k, n })).sort((a, b) => b.n - a.n);
      };
      const monthlyValue = (x: any) => Math.round((x.price * 30) / Math.max(1, x.period));
      const thisM = monthKeys[monthKeys.length - 1]; const lastM = monthKeys[monthKeys.length - 2];
      return {
        generated_at: new Date().toISOString(), months: monthKeys,
        kpis: {
          centers_total: centers.length, centers_active: active.length, centers_pending: count((x) => x.status === 'pending'), centers_suspended: count((x) => x.status === 'suspended'), centers_closed: count((x) => x.status === 'closed'),
          new_30d: count((x) => new Date(x.created_at).getTime() > now - 30 * day), new_prev_30d: count((x) => { const t = new Date(x.created_at).getTime(); return t <= now - 30 * day && t > now - 60 * day; }),
          revenue_total: money.total, revenue_30d: money.d30, revenue_prev_30d: money.d60,
          revenue_this_month: payBy.get(thisM)?.amt ?? 0, revenue_last_month: payBy.get(lastM)?.amt ?? 0,
          mrr_estimate: paying.reduce((a, x) => a + monthlyValue(x), 0), paying_centers: paying.length, trial_centers: trials.length,
          arpu: paying.length ? Math.round(paying.reduce((a, x) => a + monthlyValue(x), 0) / paying.length) : 0,
          paid_share_percent: active.length ? Math.round((paying.length / active.length) * 100) : 0,
          expiring_7d: count((x) => x.status === 'active' && expiresIn(x, 7)), expiring_30d: count((x) => x.status === 'active' && expiresIn(x, 30)),
          lapsed: count((x) => x.status === 'suspended' && x.suspended_reason === 'plan_expired'),
          students: sum('students'), teachers: sum('teachers'), batches: sum('batches'), classes_30d: sum('sessions'),
          attendance_marked_30d: sum('marked'), attendance_rate_30d: sum('marked') ? Math.round((sum('present') / sum('marked')) * 100) : null,
          avg_students: usage.length ? Math.round(sum('students') / usage.length) : 0,
        },
        series: {
          revenue: monthKeys.map((k) => ({ month: k, amount: payBy.get(k)?.amt ?? 0, payments: payBy.get(k)?.n ?? 0 })),
          new_centers: monthKeys.map((k) => ({ month: k, count: newBy.get(k) ?? 0 })),
          total_centers: (() => { let run = before; return monthKeys.map((k) => ({ month: k, count: (run += newBy.get(k) ?? 0) })); })(),
        },
        breakdown: {
          plans: plans.map((pl) => ({ code: pl.code, name: pl.name, price: pl.price_bdt, centers: count((x) => x.plan_code === pl.code && x.status === 'active'), monthly_value: active.filter((x) => x.plan_code === pl.code).reduce((a, x) => a + monthlyValue(x), 0) })).filter((x) => x.centers > 0),
          status: tally((x) => x.status), type: tally((x) => x.tenant_type), district: tally((x) => x.district ?? 'Unknown').slice(0, 10), models: tally((x) => x.business_models ?? []),
          size: sizes, revenue_by_plan: revenueByPlan.map((x) => ({ k: planName.get(x.k) ?? x.k, n: x.n, amt: x.amt })),
          payment_status: paymentStatus, payment_provider: paymentProvider, payment_method: paymentMethod,
        },
        tops: {
          by_students: [...usage].sort((a, b) => b.students - a.students).slice(0, 8).map((u) => ({ id: u.id, name: u.name, plan: planName.get(u.plan) ?? u.plan, students: u.students, teachers: u.teachers, batches: u.batches })),
          expiring: active.filter((x) => expiresIn(x, 30)).sort((a, b) => +new Date(a.plan_expires_at) - +new Date(b.plan_expires_at)).slice(0, 8).map((x) => ({ id: x.id, name: x.name, plan: planName.get(x.plan_code) ?? x.plan_code, plan_expires_at: x.plan_expires_at, days_left: Math.ceil((new Date(x.plan_expires_at).getTime() - now) / day) })),
          recent_payments: recentPayments,
        },
      };
    });
    this.analyticsCache = { at: Date.now(), months, data };
    return data;
  }

  /** Plan payments of all centers, newest first: filter by outcome / purpose / plan / provider / center name / date range. `summary` totals the filtered rows. */
  async payments(c: JwtClaims, q: Record<string, string | undefined>) {
    platformOnly(c);
    const p = parsePage(q);
    const where = ['true']; const args: unknown[] = [];
    const arg = (v: unknown) => { args.push(v); return `$${args.length}`; };
    const at = 'COALESCE(pp.paid_at, pp.created_at)';
    if (q.status) where.push(`pp.status = ${arg(q.status)}`);
    if (q.purpose) where.push(`pp.purpose = ${arg(q.purpose)}`);
    if (q.plan) where.push(`pp.plan_code = ${arg(q.plan)}`);
    if (q.provider) where.push(`pp.provider = ${arg(q.provider)}`);
    if (q.q) where.push(`t.name ILIKE ${arg(`%${q.q.replace(/[%_]/g, '')}%`)}`);
    const day = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
    if (q.from && day.test(q.from)) where.push(`${at} >= (${arg(q.from)}::date)::timestamp AT TIME ZONE 'Asia/Dhaka'`);
    if (q.to && day.test(q.to)) where.push(`${at} < ((${arg(q.to)}::date) + 1)::timestamp AT TIME ZONE 'Asia/Dhaka'`);
    const sql = where.join(' AND ');
    return withPlatform(this.pool, async (db) => {
      const sum = (await db.query(`SELECT count(*)::int n, COALESCE(sum(pp.amount_bdt) FILTER (WHERE pp.status='succeeded'),0)::int paid FROM plan_payments pp JOIN tenants t ON t.id = pp.tenant_id WHERE ${sql}`, args)).rows[0];
      const rows = (await db.query(
        `SELECT pp.id, ${at} AS at, pp.amount_bdt, pp.plan_code, pp.status, pp.provider, pp.purpose, t.id AS center_id, t.name AS center
           FROM plan_payments pp JOIN tenants t ON t.id = pp.tenant_id WHERE ${sql} ORDER BY ${at} DESC, pp.id LIMIT ${p.limit} OFFSET ${p.offset}`, args)).rows;
      return { ...paged(rows, sum.n, p), summary: { count: sum.n, paid_bdt: sum.paid } };
    });
  }

  /** Centers by plan end: `window` = 7 | 30 | 60 | 90 (ends within that many days), `grace` (ended, still working), `lapsed` (suspended because the plan ended). `counts` feeds the tabs. */
  async renewals(c: JwtClaims, q: Record<string, string | undefined>) {
    platformOnly(c);
    const p = parsePage(q);
    const w = q.window ?? '30';
    const where = ["t.status <> 'pending'"]; const args: unknown[] = [];
    const arg = (v: unknown) => { args.push(v); return `$${args.length}`; };
    let order = 't.plan_expires_at ASC';
    if (w === 'lapsed') { where.push("t.status = 'suspended' AND t.suspended_reason = 'plan_expired'"); order = 't.plan_expires_at DESC'; }
    else if (w === 'grace') where.push("t.status = 'active' AND t.plan_expires_at IS NOT NULL AND t.plan_expires_at <= now()");
    else { const d = [7, 30, 60, 90].includes(Number(w)) ? Number(w) : 30; where.push(`t.status = 'active' AND t.plan_expires_at > now() AND t.plan_expires_at <= now() + make_interval(days => ${d})`); }
    if (q.plan) where.push(`t.plan_code = ${arg(q.plan)}`);
    if (q.q) { const n = arg(`%${q.q.replace(/[%_]/g, '')}%`); where.push(`(t.name ILIKE ${n} OR t.slug ILIKE ${n})`); }
    const sql = where.join(' AND ');
    return withPlatform(this.pool, async (db) => {
      const total = (await db.query(`SELECT count(*)::int n FROM tenants t WHERE ${sql}`, args)).rows[0].n;
      const rows = (await db.query(
        `SELECT t.id, t.name, t.slug, t.status, t.plan_code, COALESCE(p.name, t.plan_code) AS plan_name, COALESCE(p.price_bdt, 0) AS price_bdt, t.plan_expires_at, t.phone, t.email,
                ceil(extract(epoch FROM (t.plan_expires_at - now())) / 86400)::int AS days_left
           FROM tenants t LEFT JOIN plans p ON p.code = t.plan_code WHERE ${sql} ORDER BY ${order}, t.id LIMIT ${p.limit} OFFSET ${p.offset}`, args)).rows;
      const counts = (await db.query(
        `SELECT count(*) FILTER (WHERE status='active' AND plan_expires_at > now() AND plan_expires_at <= now() + interval '7 days')::int d7,
                count(*) FILTER (WHERE status='active' AND plan_expires_at > now() AND plan_expires_at <= now() + interval '30 days')::int d30,
                count(*) FILTER (WHERE status='active' AND plan_expires_at > now() AND plan_expires_at <= now() + interval '60 days')::int d60,
                count(*) FILTER (WHERE status='active' AND plan_expires_at > now() AND plan_expires_at <= now() + interval '90 days')::int d90,
                count(*) FILTER (WHERE status='active' AND plan_expires_at <= now())::int grace,
                count(*) FILTER (WHERE status='suspended' AND suspended_reason='plan_expired')::int lapsed FROM tenants`)).rows[0];
      return { ...paged(rows, total, p), counts };
    });
  }

  /** How much each center uses (students, teachers, open batches, classes held and attendance in the last 30 days), paged; only the rows on the page are counted. */
  async centerUsage(c: JwtClaims, q: Record<string, string | undefined>) {
    platformOnly(c);
    const p = parsePage(q);
    const where = ["t.status <> 'pending'"]; const args: unknown[] = [];
    const arg = (v: unknown) => { args.push(v); return `$${args.length}`; };
    if (q.status) where.push(`t.status = ${arg(q.status)}`);
    if (q.plan) where.push(`t.plan_code = ${arg(q.plan)}`);
    if (q.q) { const n = arg(`%${q.q.replace(/[%_]/g, '')}%`); where.push(`(t.name ILIKE ${n} OR t.slug ILIKE ${n})`); }
    const sql = where.join(' AND ');
    return withPlatform(this.pool, async (db) => {
      const total = (await db.query(`SELECT count(*)::int n FROM tenants t WHERE ${sql}`, args)).rows[0].n;
      const rows = (await db.query(
        `SELECT t.id, t.name, t.slug, t.status, t.plan_code, COALESCE(p.name, t.plan_code) AS plan_name, (p.limits->>'max_active_students')::int AS max_students
           FROM tenants t LEFT JOIN plans p ON p.code = t.plan_code WHERE ${sql} ORDER BY t.name, t.id LIMIT ${p.limit} OFFSET ${p.offset}`, args)).rows;
      const out: any[] = [];
      for (const x of rows) {
        await db.query("SELECT set_config('app.tenant_id', $1, true)", [x.id]);
        const u = (await db.query(`SELECT (SELECT count(*) FROM students WHERE deleted_at IS NULL AND status = 'active')::int students,
              (SELECT count(*) FROM teachers WHERE deleted_at IS NULL AND status = 'active')::int teachers,
              (SELECT count(*) FROM batches WHERE deleted_at IS NULL AND status IN ('open','running'))::int batches,
              (SELECT count(*) FROM class_sessions WHERE starts_at > now() - interval '30 days' AND starts_at <= now() AND status <> 'cancelled')::int classes_30d,
              (SELECT count(*) FROM student_attendance WHERE marked_at > now() - interval '30 days')::int marked,
              (SELECT count(*) FROM student_attendance WHERE marked_at > now() - interval '30 days' AND status IN ('present','late'))::int present`)).rows[0];
        out.push({ ...x, students: u.students, teachers: u.teachers, batches: u.batches, classes_30d: u.classes_30d, attendance_rate: u.marked ? Math.round((u.present / u.marked) * 100) : null });
      }
      await db.query("SELECT set_config('app.tenant_id', '', true)");
      return paged(out, total, p);
    });
  }

  async stats(c: JwtClaims) {
    platformOnly(c);
    return withPlatform(this.pool, async (db) => {
      const by = async (col: string) => Object.fromEntries((await db.query(`SELECT ${col} AS k, count(*)::int AS n FROM tenants GROUP BY 1`)).rows.map((r) => [r.k, r.n]));
      const total = (await db.query(`SELECT count(*)::int n, (count(*) FILTER (WHERE created_at > now() - interval '30 days'))::int recent FROM tenants`)).rows[0];
      return { total: total.n, new_last_30_days: total.recent, by_status: await by('status'), by_type: await by('tenant_type'), by_plan: await by('plan_code') };
    });
  }
}
