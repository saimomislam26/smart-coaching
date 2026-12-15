import { AppError } from '../lib';

/**
 * Online payment providers behind one interface, created by a factory. Billing code only ever sees `PaymentGateway`.
 *
 * To add a provider (SSLCommerz is the first, M7):
 *   1. write `payments/<name>.gateway.ts` implementing PaymentGateway,
 *   2. register it:  paymentGateways.register({ code: '<name>', requiredSettings: [...], create: (s, mode) => new NameGateway(s, mode) }).
 * Nothing else in billing changes: `payments.method` and `gateway_transactions.provider` accept any registered code.
 */
export type GatewayMode = 'sandbox' | 'live';
/** Provider credentials. They are handed in (not read from the environment by the adapter), so each center can have its own. */
export type GatewaySettings = Record<string, string>;

export interface InitiateRequest {
  transactionId: string;                       // ours; unique, sent to the provider and returned by it
  amount: string;                              // "1500.00", computed by the server, never taken from the browser
  currency: 'BDT';
  customer: { name: string; phone: string; email?: string };
  description: string;
  urls: { success: string; fail: string; cancel: string; notify: string };
}
export interface InitiateResult { redirectUrl: string; providerSessionId?: string }

export interface VerifiedPayment {
  status: 'paid' | 'failed' | 'cancelled' | 'pending' | 'risk';
  transactionId: string;
  amount: string;
  currency: string;
  providerPaymentId?: string;
  raw: unknown;                                // kept for audit
}

export interface PaymentGateway {
  readonly code: string;
  initiate(request: InitiateRequest): Promise<InitiateResult>;
  /**
   * `notification` is what the provider (or the customer's browser) sent us and is NOT trusted: an adapter must ask the provider's
   * server for the real state. The caller still compares transaction id, amount and currency with its own record.
   */
  verify(notification: Record<string, string>): Promise<VerifiedPayment>;
  /** Are these credentials accepted by the provider? */
  testConnection(): Promise<{ ok: boolean; message: string }>;
}

export interface GatewayProvider {
  code: string;                                // lower case, e.g. 'sslcommerz'
  requiredSettings: string[];
  create(settings: GatewaySettings, mode: GatewayMode): PaymentGateway;
}

export class PaymentGatewayFactory {
  private providers = new Map<string, GatewayProvider>();

  register(provider: GatewayProvider): this {
    if (!/^[a-z][a-z0-9_]{1,29}$/.test(provider.code)) throw new Error(`Invalid payment gateway code: ${provider.code}`);
    if (this.providers.has(provider.code)) throw new Error(`Payment gateway already registered: ${provider.code}`);
    this.providers.set(provider.code, provider);
    return this;
  }
  available(): string[] { return [...this.providers.keys()].sort(); }

  create(code: string, settings: GatewaySettings, mode: GatewayMode): PaymentGateway {
    const p = this.providers.get(code);
    if (!p) throw new AppError('PAYMENT_GATEWAY_UNKNOWN', 422, `Online payment through "${code}" is not available`);
    const missing = p.requiredSettings.filter((k) => !settings[k]?.trim());
    if (missing.length) throw new AppError('PAYMENT_GATEWAY_NOT_CONFIGURED', 422, `The payment gateway is missing: ${missing.join(', ')}`);
    return p.create(settings, mode);
  }
}

export const paymentGateways = new PaymentGatewayFactory();
