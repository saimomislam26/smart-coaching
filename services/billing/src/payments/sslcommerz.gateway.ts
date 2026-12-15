import { AppError } from '../lib';
import { GatewayMode, GatewaySettings, InitiateRequest, InitiateResult, PaymentGateway, VerifiedPayment, paymentGateways } from './gateway';

/**
 * SSLCommerz hosted checkout, integration v4.
 * Docs: https://sandbox-gw.sslcommerz.com/docs (session, IPN, order validation, transaction query).
 * Nothing posted to us is believed: `verify` always asks SSLCommerz's server.
 */
const bases = (): Record<GatewayMode, string> => ({
  sandbox: (process.env.SSLCZ_SANDBOX_URL || 'https://sandbox.sslcommerz.com').replace(/\/$/, ''),
  live: (process.env.SSLCZ_LIVE_URL || 'https://securepay.sslcommerz.com').replace(/\/$/, ''),
});
const PAID = ['VALID', 'VALIDATED'];
// Only these mean "it will not be paid". Anything else is still open: the sandbox answers PROCESSING for a page nobody has used yet.
const NOT_PAID = ['FAILED', 'CANCELLED', 'UNATTEMPTED', 'EXPIRED'];
type Json = Record<string, any>;

export class SslCommerzGateway implements PaymentGateway {
  readonly code = 'sslcommerz';
  private base: string;
  constructor(private settings: GatewaySettings, mode: GatewayMode) { this.base = bases()[mode]; }

  private async call(path: string, params: Record<string, string>, post = false): Promise<Json> {
    const query = new URLSearchParams({ ...params, store_id: this.settings.store_id, store_passwd: this.settings.store_password });
    try {
      const r = await fetch(post ? this.base + path : `${this.base}${path}?${query}`, {
        method: post ? 'POST' : 'GET', ...(post ? { body: query } : {}), signal: AbortSignal.timeout(15_000),
      });
      return (await r.json()) as Json;
    } catch {
      // the error object can carry the address with the password in it, so it is not passed on
      throw new AppError('PAYMENT_GATEWAY_UNAVAILABLE', 502, 'SSLCommerz could not be reached. Please try again.');
    }
  }

  async initiate(r: InitiateRequest): Promise<InitiateResult> {
    const res = await this.call('/gwprocess/v4/api.php', {
      total_amount: r.amount, currency: r.currency, tran_id: r.transactionId,
      success_url: r.urls.success, fail_url: r.urls.fail, cancel_url: r.urls.cancel, ipn_url: r.urls.notify,
      cus_name: r.customer.name.slice(0, 50), cus_phone: r.customer.phone.slice(0, 20), cus_email: r.customer.email || 'no-email@example.com',
      cus_add1: 'Bangladesh', cus_city: 'Dhaka', cus_postcode: '1000', cus_country: 'Bangladesh',   // required by SSLCommerz; a fee has no address
      product_name: r.description.slice(0, 250), product_category: 'education', product_profile: 'non-physical-goods',
      shipping_method: 'NO', num_of_item: '1', emi_option: '0',
    }, true);
    if (res.status !== 'SUCCESS' || !res.GatewayPageURL) {
      throw new AppError('PAYMENT_GATEWAY_REFUSED', 502, `SSLCommerz did not start the payment${res.failedreason ? `: ${String(res.failedreason).slice(0, 200)}` : ''}`);
    }
    return { redirectUrl: res.GatewayPageURL, providerSessionId: res.sessionkey };
  }

  async verify(n: Record<string, string>): Promise<VerifiedPayment> {
    if (n.val_id) {
      const v = await this.call('/validator/api/validationserverAPI.php', { val_id: n.val_id, format: 'json' });
      if (PAID.includes(v.status) && v.tran_id === n.tran_id) return this.result(v);
    }
    // no usable validation id: ask what happened to our transaction id (one id can have several attempts)
    const q = await this.call('/validator/api/merchantTransIDvalidationAPI.php', { tran_id: n.tran_id, format: 'json' });
    if (q.APIConnect !== 'DONE') throw new AppError('PAYMENT_GATEWAY_UNAVAILABLE', 502, 'SSLCommerz did not answer the check');
    const tries: Json[] = Array.isArray(q.element) ? q.element : [];
    const good = tries.find((x) => PAID.includes(x.status) && x.tran_id === n.tran_id);
    if (good) return this.result(good);
    const over = tries.length > 0 && tries.every((x) => NOT_PAID.includes(x.status));
    return { status: over ? 'failed' : 'pending', transactionId: n.tran_id, amount: '0.00', currency: 'BDT', raw: q };
  }

  private result(v: Json): VerifiedPayment {
    return {
      status: String(v.risk_level) === '1' ? 'risk' : 'paid',
      transactionId: v.tran_id,
      // amount and currency as charged in taka; currency_type is what the customer's card was billed in
      amount: Number(v.currency_amount ?? v.amount).toFixed(2),
      currency: v.currency_type ?? v.currency,
      providerPaymentId: v.bank_tran_id,
      raw: { ...v, card_no: undefined },
    };
  }

  async testConnection(): Promise<{ ok: boolean; message: string }> {
    const q = await this.call('/validator/api/merchantTransIDvalidationAPI.php', { tran_id: 'CONNECTION-CHECK', format: 'json' });
    if (q.APIConnect === 'DONE') return { ok: true, message: 'Connected' };
    return { ok: false, message: q.APIConnect === 'INACTIVE' ? 'This store is not active at SSLCommerz' : 'SSLCommerz did not accept this Store ID and password' };
  }
}

paymentGateways.register({ code: 'sslcommerz', requiredSettings: ['store_id', 'store_password'], create: (s, mode) => new SslCommerzGateway(s, mode) });
