import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { AppError, JwtClaims, fromPaisa, notFound, toPaisa, withTenant } from '../lib';
import { PG_POOL } from '../fees/fee-plans.service';
import { GatewayMode, VerifiedPayment, paymentGateways } from '../payments/gateway';
import '../payments/sslcommerz.gateway';                       // registers the provider with the factory
import { open, seal } from '../payments/secrets';
import { NONE, Row, UUID, assertStaff, audit, bad, inTenant, nextNumber, ownStudents } from './common';
import { PaymentsService } from './payments.service';

const PROVIDER = 'sslcommerz';
const MIN_PAISA = 1000;                 // SSLCommerz accepts 10.00 to 500000.00 BDT
const MAX_PAISA = 50_000_000;
const urls = () => ({
  api: (process.env.PUBLIC_API_URL || 'http://localhost:4100/api/v1').replace(/\/$/, ''),
  web: (process.env.WEB_APP_URL || 'http://localhost:3200').replace(/\/$/, ''),
});
export type Outcome = 'success' | 'failed' | 'cancelled' | 'checking';
export type Notice = 'success' | 'fail' | 'cancel' | 'ipn' | 'check';

/**
 * Online payment through the center's own gateway account: the money goes straight to the center. Calls to the gateway are made
 * outside database transactions, so a slow gateway never holds a row lock.
 */
@Injectable()
export class OnlineService {
  constructor(@Inject(PG_POOL) private pool: Pool, @Inject(PaymentsService) private payments: PaymentsService) {}

  // ================= the center's account =================

  private owner(c: JwtClaims) {
    assertStaff(c);
    if ((c.branch_ids ?? []).length) throw new AppError('FORBIDDEN', 403, 'This is for staff who manage the whole center');
  }
  private async row(db: PoolClient): Promise<Row | undefined> {
    return (await db.query('SELECT provider, mode, enabled, account_id, secrets_enc, tested_at, test_ok FROM payment_gateways WHERE provider=$1', [PROVIDER])).rows[0];
  }
  private adapter(t: string, row: Row, mode: GatewayMode = row.mode) {
    return paymentGateways.create(PROVIDER, JSON.parse(open(row.secrets_enc, `${t}:${PROVIDER}`)), mode);
  }
  private view(t: string, row: Row | undefined) {
    return {
      configured: !!row, enabled: !!row?.enabled, mode: row?.mode ?? 'sandbox', store_id: row?.account_id ?? '',
      tested_at: row?.tested_at ?? null, test_ok: row?.test_ok ?? null,
      ipn_url: `${urls().api}/billing/online-payments/callback/${t}/ipn`,                  // to be entered in the SSLCommerz panel
    };
  }

  settings(c: JwtClaims) {
    return inTenant(this.pool, c, async (db, t) => { this.owner(c); return this.view(t, await this.row(db)); });
  }

  /** Saves the account and checks it with SSLCommerz at once. It can only be switched on when the check passes. */
  async save(c: JwtClaims, d: { store_id: string; store_password?: string; mode: GatewayMode; enabled: boolean }) {
    const before = await inTenant(this.pool, c, async (db) => { this.owner(c); return this.row(db); });
    const t = c.tenant_id!;
    const store_id = d.store_id.trim();
    let store_password = d.store_password?.trim();
    if (!store_password) {
      if (!before || before.account_id !== store_id) throw bad('store_password', 'Enter the store password');
      store_password = JSON.parse(open(before.secrets_enc, `${t}:${PROVIDER}`)).store_password as string;
    }
    const secrets = { store_id, store_password };
    const check = await paymentGateways.create(PROVIDER, secrets, d.mode).testConnection();
    const sealed = seal(JSON.stringify(secrets), `${t}:${PROVIDER}`);
    return inTenant(this.pool, c, async (db) => {
      const enabled = d.enabled && check.ok;
      await db.query(
        `INSERT INTO payment_gateways(tenant_id, provider, mode, enabled, account_id, secrets_enc, tested_at, test_ok, updated_by) VALUES ($1,$2,$3,$4,$5,$6,now(),$7,$8)
         ON CONFLICT (tenant_id, provider) DO UPDATE SET mode=EXCLUDED.mode, enabled=EXCLUDED.enabled, account_id=EXCLUDED.account_id, secrets_enc=EXCLUDED.secrets_enc,
           tested_at=now(), test_ok=EXCLUDED.test_ok, updated_by=EXCLUDED.updated_by, updated_at=now()`,
        [t, PROVIDER, d.mode, enabled, store_id, sealed, check.ok, c.sub]);
      await audit(db, t, c.sub, 'fees.gateway.saved', { store_id, mode: d.mode, enabled });
      return { ...this.view(t, await this.row(db)), connection: check };
    });
  }

  async remove(c: JwtClaims) {
    await inTenant(this.pool, c, async (db, t) => {
      this.owner(c);
      if (!(await db.query('DELETE FROM payment_gateways WHERE provider=$1', [PROVIDER])).rowCount) throw notFound('Online payment account');
      await audit(db, t, c.sub, 'fees.gateway.removed', {});
    });
  }

  /** What the portal needs to know. */
  async available(c: JwtClaims): Promise<{ available: boolean; test_mode: boolean }> {
    return inTenant(this.pool, c, async (db) => {
      const r = await this.row(db);
      return { available: !!r?.enabled, test_mode: r?.mode === 'sandbox' };
    });
  }

  // ================= paying =================

  /** A student or guardian starts paying what is open on one of their invoices. The amount is worked out here. */
  async initiate(c: JwtClaims, invoiceId: string, amount?: string) {
    const prepared = await inTenant(this.pool, c, async (db, t) => {
      const students = ownStudents(c);
      const gw = await this.row(db);
      if (!gw?.enabled) throw new AppError('ONLINE_PAYMENT_OFF', 422, 'This center does not take online payments');
      const i = (await db.query(
        `SELECT i.id, i.invoice_no, i.student_id, i.balance, i.status, s.full_name, coalesce(s.primary_guardian_phone, s.phone) AS phone
           FROM invoices i JOIN student_refs s ON s.student_id=i.student_id WHERE i.id=$1 AND i.student_id = ANY($2) FOR UPDATE OF i`, [invoiceId, students])).rows[0];
      if (!i) throw notFound('Invoice');
      if (i.status === 'void' || i.status === 'paid') throw new AppError('INVOICE_NOT_PAYABLE', 422, `This invoice is ${i.status}`);
      const pending = (await db.query("SELECT coalesce(sum(amount),0)::text AS n FROM payments WHERE invoice_id=$1 AND status='pending_verification'", [i.id])).rows[0].n;
      const open = toPaisa(i.balance) - toPaisa(pending);
      const pay = amount ? toPaisa(amount) : open;
      if (pay > open || open <= 0) throw new AppError('PAYMENT_EXCEEDS_DUE', 422, `Only ${fromPaisa(Math.max(open, 0))} is still open on this invoice`);
      if (pay < MIN_PAISA || pay > MAX_PAISA) throw new AppError('ONLINE_AMOUNT_LIMIT', 422, 'Online payments must be between 10 and 500000 taka');
      const tran = `SC${randomBytes(12).toString('hex').toUpperCase()}`;
      const money = fromPaisa(pay);
      const paymentId: string = (await db.query(
        `INSERT INTO payments(tenant_id, payment_no, student_id, invoice_id, amount, method, channel, status, transaction_ref, submitted_by)
         VALUES ($1,$2,$3,$4,$5,$6,'online','initiated',$7,$8) RETURNING id`,
        [t, await nextNumber(db, t, 'PAY'), i.student_id, i.id, money, PROVIDER, tran, c.sub])).rows[0].id;
      await db.query('INSERT INTO gateway_transactions(tenant_id, payment_id, provider, tran_id, amount, request_payload) VALUES ($1,$2,$3,$4,$5,$6)',
        [t, paymentId, PROVIDER, tran, money, JSON.stringify({ mode: gw.mode, portal: c.user_type })]);
      return { t, gw, tran, money, paymentId, name: i.full_name as string, phone: (i.phone as string) || '01700000000', invoiceNo: i.invoice_no as string };
    });

    const { t, tran, paymentId } = prepared;
    const back = `${urls().api}/billing/online-payments/callback/${t}`;
    try {
      const r = await this.adapter(t, prepared.gw).initiate({
        transactionId: tran, amount: prepared.money, currency: 'BDT', customer: { name: prepared.name, phone: prepared.phone },
        description: `Fee ${prepared.invoiceNo}`, urls: { success: `${back}/success`, fail: `${back}/fail`, cancel: `${back}/cancel`, notify: `${back}/ipn` },
      });
      await withTenant(this.pool, t, (db) => db.query('UPDATE gateway_transactions SET session_key=$2 WHERE tran_id=$1', [tran, r.providerSessionId ?? null]));
      return { payment_id: paymentId, redirect_url: r.redirectUrl };
    } catch (e) {
      await withTenant(this.pool, t, async (db) => {
        await db.query("UPDATE payments SET status='failed', verification_note=$2, updated_at=now() WHERE id=$1", [paymentId, 'Could not be started']);
        await db.query("UPDATE gateway_transactions SET status='failed' WHERE tran_id=$1", [tran]);
      });
      throw e;
    }
  }

  // ================= hearing back =================

  private find(db: PoolClient, tran: string, lock = false) {
    return db.query(
      `SELECT g.request_payload, p.id, p.status, p.amount, p.invoice_id FROM gateway_transactions g JOIN payments p ON p.id=g.payment_id
        WHERE g.tran_id=$1 AND g.provider=$2 ${lock ? 'FOR UPDATE OF p' : ''}`, [tran, PROVIDER]).then((r) => r.rows[0] as Row | undefined);
  }

  /**
   * Finds out what really happened to one transaction and records it. Safe to call any number of times, with anything in
   * `notification`: only the gateway's own answer can mark a payment as paid.
   */
  async settle(t: string, tran: string, kind: Notice, notification: Record<string, string> = {}): Promise<{ outcome: Outcome; portal: string }> {
    const known = UUID.test(t) && tran ? await withTenant(this.pool, t, async (db) => {
      const x = await this.find(db, tran);
      return x ? { x, gw: await this.row(db) } : null;
    }) : null;
    if (!known) return { outcome: 'failed', portal: 'student' };
    const portal = known.x.request_payload?.portal === 'guardian' ? 'guardian' : 'student';
    if (['completed', 'refunded'].includes(known.x.status)) return { outcome: 'success', portal };
    if (known.x.status === 'pending_verification') return { outcome: 'checking', portal };
    if (!known.gw) return { outcome: 'checking', portal };

    let v: VerifiedPayment;
    try { v = await this.adapter(t, known.gw, known.x.request_payload?.mode ?? known.gw.mode).verify({ ...notification, tran_id: tran }); }
    catch { return { outcome: 'checking', portal }; }                               // asked again later by the hourly job

    const outcome = await withTenant(this.pool, t, async (db): Promise<Outcome> => {
      const p = (await this.find(db, tran, true))!;
      if (['completed', 'refunded'].includes(p.status)) return 'success';
      if (p.status === 'pending_verification') return 'checking';
      const note = (status: string) => db.query(
        `UPDATE gateway_transactions SET status=$2, validation_payload=$3, bank_tran_id=$4, validated_at=now(),
                ipn_payload=coalesce($5, ipn_payload), ipn_received_at=CASE WHEN $5::jsonb IS NULL THEN ipn_received_at ELSE now() END WHERE tran_id=$1`,
        [tran, status, JSON.stringify(v.raw ?? null), v.providerPaymentId ?? null, kind === 'ipn' ? JSON.stringify({ ...notification, card_no: undefined }) : null]);

      if (v.status === 'paid' || v.status === 'risk') {
        const i = (await db.query('SELECT balance, status FROM invoices WHERE id=$1 FOR UPDATE', [p.invoice_id])).rows[0];
        const problem = v.status === 'risk' ? 'SSLCommerz marked this payment as risky. Check it before accepting.'
          : v.currency !== 'BDT' || toPaisa(v.amount) !== toPaisa(p.amount) ? `The amount paid (${v.amount} ${v.currency}) does not match.`
            : i.status === 'void' || toPaisa(p.amount) > toPaisa(i.balance) ? 'Paid online, but the invoice no longer has this much open. Return the money from the SSLCommerz panel.' : null;
        if (problem) {                                       // money may have moved: a person decides
          await db.query("UPDATE payments SET status='pending_verification', verification_note=$2, updated_at=now() WHERE id=$1", [p.id, problem]);
          await note('risk');
          return 'checking';
        }
        await this.payments.complete(db, t, null, p.id);
        await db.query('UPDATE payments SET verification_note=NULL WHERE id=$1', [p.id]);
        await note('validated');
        return 'success';
      }
      const gaveUp: Outcome | null = kind === 'cancel' ? 'cancelled' : kind === 'fail' || v.status === 'failed' ? 'failed' : null;
      if (!gaveUp) return 'checking';
      await db.query("UPDATE payments SET status=$2, verification_note=$3, updated_at=now() WHERE id=$1 AND status='initiated'", [p.id, gaveUp, gaveUp === 'cancelled' ? 'Cancelled at SSLCommerz' : 'Not paid']);
      await note(gaveUp);
      return gaveUp;
    });
    return { outcome, portal };
  }

  /** Where the browser goes after the gateway sends it back to us. */
  async returnUrl(t: string, kind: Notice, body: Record<string, string>): Promise<string> {
    const r = await this.settle(t, String(body?.tran_id ?? '').slice(0, 40), kind, body ?? {});
    return `${urls().web}/${r.portal}?payment=${r.outcome}#fees`;
  }

  /** For payments we never heard back about (closed browser, notification not delivered). */
  async reconcile(t: string = NONE): Promise<void> {
    const open = await withTenant(this.pool, t, async (db) => (await db.query(
      `SELECT g.tran_id FROM gateway_transactions g JOIN payments p ON p.id=g.payment_id
        WHERE p.status='initiated' AND g.created_at < now() - interval '5 minutes' AND g.created_at > now() - interval '2 days' LIMIT 50`)).rows);
    for (const o of open) await this.settle(t, o.tran_id, 'check');
  }
}
