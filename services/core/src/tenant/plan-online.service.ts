import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Pool } from 'pg';
import { AppError, JwtClaims, enqueueEvent, withTenant } from '../lib';
import { DB, withPlatform } from '../db-schema';
import { PlatformService } from './platform.service';
import { PG_POOL, tenantOf } from './tenant.service';
import { getPlan } from './plans';

/**
 * Centers pay the PLATFORM for their plan through SSLCommerz. This is the platform's own account (env PLATFORM_SSLCZ_*), never a center's.
 * Core keeps its own small client: services do not share code. Nothing posted to us is believed — only SSLCommerz's own answer counts.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Json = Record<string, any>;
export type Notice = 'success' | 'fail' | 'cancel' | 'ipn' | 'check';
export type Outcome = 'success' | 'failed' | 'cancelled' | 'checking';
const NOT_PAID = ['FAILED', 'CANCELLED', 'UNATTEMPTED', 'EXPIRED'];     // anything else (PROCESSING, PENDING) is still open

const account = () => {
  const store_id = process.env.PLATFORM_SSLCZ_STORE_ID?.trim(); const store_passwd = process.env.PLATFORM_SSLCZ_STORE_PASSWORD?.trim();
  const mode = process.env.PLATFORM_SSLCZ_MODE === 'live' ? 'live' : 'sandbox';
  const base = (mode === 'live' ? process.env.SSLCZ_LIVE_URL || 'https://securepay.sslcommerz.com' : process.env.SSLCZ_SANDBOX_URL || 'https://sandbox.sslcommerz.com').replace(/\/$/, '');
  return store_id && store_passwd ? { store_id, store_passwd, mode, base } as const : null;
};
const urls = () => ({
  api: (process.env.PUBLIC_API_URL || 'http://localhost:4100/api/v1').replace(/\/$/, ''),
  admin: (process.env.ADMIN_APP_URL || 'http://localhost:3100').replace(/\/$/, ''),
  web: (process.env.WEB_APP_URL || 'http://localhost:3200').replace(/\/$/, ''),
});

async function call(path: string, params: Record<string, string>, post = false): Promise<Json> {
  const a = account(); if (!a) throw new AppError('PLAN_PAYMENT_NOT_SET_UP', 409, 'Online plan payment is not set up yet');
  const q = new URLSearchParams({ ...params, store_id: a.store_id, store_passwd: a.store_passwd });
  try {
    const r = await fetch(post ? a.base + path : `${a.base}${path}?${q}`, { method: post ? 'POST' : 'GET', ...(post ? { body: q } : {}), signal: AbortSignal.timeout(15_000) });
    return (await r.json()) as Json;
  } catch { throw new AppError('PAYMENT_GATEWAY_UNAVAILABLE', 502, 'SSLCommerz could not be reached. Please try again.'); }   // the error text could carry the password
}

@Injectable()
export class PlanOnlineService {
  private log = new Logger('plan-online');
  constructor(@Inject(PG_POOL) private pool: Pool, @Inject(PlatformService) private platform: PlatformService) {}

  available() { const a = account(); return { available: !!a, test_mode: a?.mode !== 'live' }; }

  /** The owner starts paying for a plan (default: the one the center has). The price is the plan's, never the caller's. */
  async initiate(c: JwtClaims, planCode?: string) {
    const t = tenantOf(c);
    if (c.user_type !== 'staff') throw new AppError('FORBIDDEN', 403, 'Only center staff can pay for the plan');
    if (!account()) throw new AppError('PLAN_PAYMENT_NOT_SET_UP', 409, 'Online plan payment is not set up yet');
    const mine = (await withPlatform(this.pool, (db) => db.query('SELECT plan_code, name, phone, email, signup_payment_due FROM tenants WHERE id=$1', [t]))).rows[0];
    return this.begin(t, mine, planCode ?? mine.plan_code, c.sub, mine.signup_payment_due ? 'signup' : planCode && planCode !== mine.plan_code ? 'change' : 'renewal');
  }

  /** Right after sign-up: the new center's first payment. Null when online payment is off or the plan is free. */
  async startSignup(t: string) {
    if (!account()) return null;
    const mine = (await withPlatform(this.pool, (db) => db.query('SELECT plan_code, name, phone, email, signup_payment_due FROM tenants WHERE id=$1', [t]))).rows[0];
    if (!mine?.signup_payment_due) throw new AppError('NOTHING_TO_PAY', 409, 'There is no sign-up payment to make');
    return this.begin(t, mine, mine.plan_code, null, 'signup');
  }

  /** The gateway page for a payment: remembers it first (with every detail we know), then asks SSLCommerz for a session. */
  private async begin(t: string, mine: Json, planCode: string, paidBy: string | null, purpose: 'signup' | 'renewal' | 'change') {
    const plan = await getPlan(this.pool, planCode);
    if (!plan || !plan.is_active) throw new AppError('INVALID_PLAN', 422, 'Unknown plan');
    if (plan.price_bdt <= 0 || plan.period_days <= 0) throw new AppError('PLAN_IS_FREE', 422, 'This plan is free');
    const tran = `PL${randomBytes(12).toString('hex').toUpperCase()}`;
    const a = account()!;
    await withTenant(this.pool, t, async (db) => {
      if (purpose === 'signup') await db.query("UPDATE plan_payments SET status='cancelled', note='Replaced by a new attempt', updated_at=now() WHERE purpose='signup' AND status='initiated'");
      await db.query(
        `INSERT INTO plan_payments(tenant_id,plan_code,amount_bdt,period_days,provider,status,reference,mode,paid_by,purpose,currency,payer_name,payer_phone,payer_email) VALUES ($1,$2,$3,$4,'sslcommerz','initiated',$5,$6,$7,$8,'BDT',$9,$10,$11)`,
        [t, plan.code, plan.price_bdt, plan.period_days, tran, a.mode, paidBy, purpose, String(mine.name).slice(0, 80), mine.phone ?? null, mine.email ?? null]);
    });
    const back = `${urls().api}/plan/payments/callback/${t}`;
    try {
      const r = await call('/gwprocess/v4/api.php', {
        total_amount: plan.price_bdt.toFixed(2), currency: 'BDT', tran_id: tran,
        success_url: `${back}/success`, fail_url: `${back}/fail`, cancel_url: `${back}/cancel`, ipn_url: `${back}/ipn`,
        cus_name: String(mine.name).slice(0, 50), cus_phone: String(mine.phone ?? '01700000000').slice(0, 20), cus_email: mine.email || 'no-email@example.com',
        cus_add1: 'Bangladesh', cus_city: 'Dhaka', cus_postcode: '1000', cus_country: 'Bangladesh',
        product_name: `Plan ${plan.name}`.slice(0, 250), product_category: 'subscription', product_profile: 'non-physical-goods', shipping_method: 'NO', num_of_item: '1', emi_option: '0',
      }, true);
      if (r.status !== 'SUCCESS' || !r.GatewayPageURL) throw new AppError('PAYMENT_GATEWAY_REFUSED', 502, `SSLCommerz did not start the payment${r.failedreason ? `: ${String(r.failedreason).slice(0, 200)}` : ''}`);
      await withTenant(this.pool, t, (db) => db.query("UPDATE plan_payments SET session_key=$2, updated_at=now() WHERE reference=$1", [tran, String(r.sessionkey ?? '').slice(0, 100) || null]));
      return { redirect_url: r.GatewayPageURL as string, amount_bdt: plan.price_bdt, plan_code: plan.code };
    } catch (e) {
      await withTenant(this.pool, t, (db) => db.query("UPDATE plan_payments SET status='failed', note='Could not be started', updated_at=now() WHERE reference=$1", [tran]));
      throw e;
    }
  }

  /** What really happened to one payment. Safe to repeat, with anything in `notification`. */
  async settle(t: string, tran: string, kind: Notice, notification: Record<string, string> = {}): Promise<Outcome> {
    if (!UUID.test(t) || !tran || !account()) return 'failed';
    const p = (await withTenant(this.pool, t, (db) => db.query('SELECT id, plan_code, amount_bdt, period_days, status, paid_by, purpose FROM plan_payments WHERE reference=$1 AND provider=$2', [tran, 'sslcommerz']))).rows[0];
    if (!p) return 'failed';
    if (Object.keys(notification).length && p.status !== 'succeeded') {   // kept for support only; never believed (card numbers and the secret verify fields are left out)
      const { card_no, verify_sign, verify_sign_sha2, ...rest } = notification as Record<string, string>; void card_no; void verify_sign; void verify_sign_sha2;
      await withTenant(this.pool, t, (db) => db.query('UPDATE plan_payments SET callback=$2, updated_at=now() WHERE id=$1', [p.id, JSON.stringify({ kind, at: new Date().toISOString(), ...rest })]));
    }
    if (p.status === 'succeeded') return 'success';
    if (p.status === 'needs_check') return 'checking';

    let paid: Json | null = null; let over = false; let waiting = false;
    try {
      if (notification.val_id) {
        const v = await call('/validator/api/validationserverAPI.php', { val_id: notification.val_id, format: 'json' });
        if (['VALID', 'VALIDATED'].includes(v.status) && v.tran_id === tran) paid = v;
      }
      if (!paid) {
        const q = await call('/validator/api/merchantTransIDvalidationAPI.php', { tran_id: tran, format: 'json' });
        if (q.APIConnect !== 'DONE') return 'checking';
        const tries: Json[] = Array.isArray(q.element) ? q.element : [];
        paid = tries.find((x) => ['VALID', 'VALIDATED'].includes(x.status) && x.tran_id === tran) ?? null;
        over = tries.length > 0 && tries.every((x) => NOT_PAID.includes(x.status));
        waiting = !paid && !over;
      }
    } catch { return 'checking'; }                         // asked again later

    if (!paid) {
      if (kind !== 'cancel' && kind !== 'fail' && !over) return 'checking';
      const outcome: Outcome = kind === 'cancel' ? 'cancelled' : 'failed';
      await withTenant(this.pool, t, (db) => db.query("UPDATE plan_payments SET status=$2, note=$3, updated_at=now() WHERE id=$1 AND status='initiated'", [p.id, outcome === 'cancelled' ? 'cancelled' : 'failed', outcome === 'cancelled' ? 'Cancelled at SSLCommerz' : 'Not paid']));
      void waiting;
      return outcome;
    }

    const wrong = String(paid.currency_type ?? paid.currency) !== 'BDT' || Math.round(Number(paid.currency_amount ?? paid.amount) * 100) !== p.amount_bdt * 100
      ? `The amount paid (${paid.currency_amount ?? paid.amount} ${paid.currency_type ?? paid.currency}) does not match the plan price.` : String(paid.risk_level) === '1' ? 'SSLCommerz marked this payment as risky.' : null;
    const safe = { ...paid, card_no: undefined };
    if (wrong) {                                           // money may have moved: the platform team decides
      await withTenant(this.pool, t, (db) => db.query("UPDATE plan_payments SET status='needs_check', note=$2, validation=$3, updated_at=now() WHERE id=$1", [p.id, wrong, JSON.stringify(safe)]));
      return 'checking';
    }
    await this.activate(t, p, safe);
    return 'success';
  }

  /** Money is in: the plan runs from the end of what is left (or from now) for one more period, and a center suspended for an ended plan comes back. */
  private async activate(t: string, p: { id: string; plan_code: string; period_days: number; paid_by: string | null }, validation: Json) {
    const v = validation;
    const done = await withPlatform(this.pool, async (db) => {
      const m = await db.query(
        `UPDATE plan_payments SET status='succeeded', validation=$2, note=NULL, updated_at=now(), paid_at=now(),
                val_id=$3, bank_tran_id=$4, gateway_status=$5, card_type=$6, card_brand=$7, card_issuer=$8, card_issuer_country=$9, store_amount=$10, currency=$11, risk_level=$12, gateway_tran_date=$13
          WHERE id=$1 AND status IN ('initiated','failed','cancelled') RETURNING id`,
        [p.id, JSON.stringify(validation), v.val_id ?? null, v.bank_tran_id ?? null, v.status ?? null, v.card_type ?? null, v.card_brand ?? null, v.card_issuer ?? null, v.card_issuer_country ?? null,
          v.store_amount && Number.isFinite(Number(v.store_amount)) ? Number(v.store_amount) : null, v.currency_type ?? v.currency ?? null, v.risk_level ?? null, v.tran_date ?? null]);
      if (!m.rowCount) return null;                        // another callback got here first
      // the first payment of a new center starts its plan today; a later one adds a period to what is left
      const first = (await db.query('SELECT signup_payment_due FROM tenants WHERE id=$1', [t])).rows[0]?.signup_payment_due === true;
      const r = await db.query(
        `UPDATE tenants SET plan_code=$2, plan_period_days=$3, plan_reminder_sent_at=NULL, plan_grace_notice_sent_at=NULL, updated_at=now(), signup_payment_due=false,
                plan_started_at = CASE WHEN $4 THEN now() ELSE COALESCE(plan_started_at, now()) END,
                plan_expires_at = CASE WHEN $4 THEN now() ELSE GREATEST(now(), COALESCE(plan_expires_at, now())) END + make_interval(days => $3)
          WHERE id=$1 RETURNING status, suspended_reason, plan_expires_at`, [t, p.plan_code, p.period_days, first]);
      if (first) r.rows[0].first = true;
      await enqueueEvent(db, { type: 'tenant.plan_changed', tenantId: t, actorId: p.paid_by, payload: { tenant_id: t, plan_code: p.plan_code, plan_expires_at: r.rows[0].plan_expires_at } }, DB.schema);
      return r.rows[0] as { status: string; suspended_reason: string | null; first?: boolean };
    });
    if (done?.first && done.status === 'pending' && process.env.TENANT_AUTO_APPROVE === 'true') await this.platform.change(t, 'approve', null).catch((e) => this.log.error(`approval after sign-up payment failed for ${t}: ${String(e)}`));
    if (done?.status === 'suspended' && done.suspended_reason === 'plan_expired') await this.platform.change(t, 'reactivate', p.paid_by);
    this.log.log(JSON.stringify({ event: 'plan.payment.succeeded', tenant_id: t, plan: p.plan_code }));
  }

  /** Where the browser goes after SSLCommerz sends it back. */
  async returnUrl(t: string, kind: Notice, body: Record<string, string>) {
    const tran = String(body?.tran_id ?? '').slice(0, 40);
    const o = await this.settle(t, tran, kind, body ?? {});
    const row = UUID.test(t) ? (await withPlatform(this.pool, (db) => db.query('SELECT p.purpose, p.reference, x.slug FROM plan_payments p JOIN tenants x ON x.id=p.tenant_id WHERE p.reference=$1', [tran]))).rows[0] : null;
    // a new center goes back to the sign-up site, a running one to its own admin page
    if (row?.purpose === 'signup') return `${urls().web}/register/payment?tenant=${t}&result=${o}&code=${encodeURIComponent(row.slug)}&ref=${encodeURIComponent(row.reference)}`;
    return `${urls().admin}/center?plan_payment=${o}`;
  }

  /** The sign-up page's "try again" for a center that has not paid yet. */
  async retrySignup(t: string) {
    if (!UUID.test(t)) throw new AppError('NOT_FOUND', 404, 'Center not found');
    return this.startSignup(t);
  }

  /** Payments we never heard back about (closed browser, no notification). Called by the plan job. */
  async reconcile() {
    if (!account()) return;
    const open = (await withPlatform(this.pool, (db) => db.query(
      "SELECT tenant_id, reference FROM plan_payments WHERE status='initiated' AND provider='sslcommerz' AND created_at < now() - interval '5 minutes' AND created_at > now() - interval '2 days' LIMIT 50"))).rows;
    for (const o of open) await this.settle(o.tenant_id, o.reference, 'check').catch((e) => this.log.warn(`plan payment check failed: ${String(e)}`));
  }

  /** The center's own payment history, newest first. */
  history(c: JwtClaims) {
    const t = tenantOf(c);
    return withTenant(this.pool, t, async (db) => ({ data: (await db.query("SELECT id, plan_code, amount_bdt, status, provider, reference, note, created_at FROM plan_payments WHERE status <> 'initiated' OR created_at > now() - interval '1 day' ORDER BY created_at DESC LIMIT 50")).rows }));
  }
}
