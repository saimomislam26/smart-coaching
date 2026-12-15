import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';

export interface PlanCharge { tenantId: string; planCode: string; amountBdt: number; periodDays: number }
export interface PlanChargeResult { status: 'succeeded' | 'failed'; provider: string; reference: string }

/** Port for taking money for a plan. The real implementation arrives with subscription billing; for now it always succeeds. */
export interface PlanPayments { charge(c: PlanCharge): Promise<PlanChargeResult> }
export const PLAN_PAYMENTS = 'PLAN_PAYMENTS';

/** DUMMY: pretends the payment went through. Replace with the real gateway adapter (SSLCommerz / bKash …) later. */
export class DummyPlanPayments implements PlanPayments {
  private log = new Logger('plan-payments');
  async charge(c: PlanCharge): Promise<PlanChargeResult> {
    this.log.warn(JSON.stringify({ event: 'plan.payment.dummy_success', tenant_id: c.tenantId, plan: c.planCode, amount_bdt: c.amountBdt }));
    return { status: 'succeeded', provider: 'dummy', reference: `dummy_${randomUUID()}` };
  }
}

/** True when the platform's own SSLCommerz account is configured (PLATFORM_SSLCZ_STORE_ID / _PASSWORD). Empty = online plan payment is off. */
export const planGatewayOn = () => !!(process.env.PLATFORM_SSLCZ_STORE_ID?.trim() && process.env.PLATFORM_SSLCZ_STORE_PASSWORD?.trim());
