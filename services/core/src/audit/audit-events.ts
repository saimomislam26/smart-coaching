import type { HandlerRegistration } from '../lib';
import { audit } from '../people/audit';

/** Only these kinds of lines may arrive from outside: Auth (role changes, user status, sign-ins) and Billing (money actions). */
const ALLOWED = /^(users|auth|fees)\.[a-z_.]+$/;

/**
 * Auth → Core: a line for the center's audit trail (role changes, suspensions, sign-ins). The event id makes a replay harmless
 * (the receiver ignores an event it already processed).
 */
export const auditHandlers: HandlerRegistration[] = [{
  pattern: 'audit.recorded',
  handler: async (evt, db) => {
    const p = evt.payload as { action?: string; detail?: object };
    if (!evt.tenant_id || typeof p?.action !== 'string' || !ALLOWED.test(p.action)) return;
    await db.query("SELECT set_config('app.tenant_id', $1, true)", [evt.tenant_id]);
    await audit(db, evt.tenant_id, evt.actor?.id ?? null, p.action, p.detail && typeof p.detail === 'object' ? p.detail : {});
  },
}];
