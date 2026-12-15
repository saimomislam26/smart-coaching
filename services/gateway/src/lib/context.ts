import { AsyncLocalStorage } from 'node:async_hooks';

/** Per-request (or per-event / per-job) context, available anywhere via AsyncLocalStorage. */
export interface RequestContext {
  requestId: string;
  tenantId?: string;
  userId?: string;
  traceId?: string;
}

const als = new AsyncLocalStorage<RequestContext>();

export const runWithContext = <T>(ctx: RequestContext, fn: () => T): T => als.run(ctx, fn);
export const getContext = (): RequestContext | undefined => als.getStore();

/** Mutate the active context (e.g. after the JWT has been verified). */
export function setContext(patch: Partial<RequestContext>): void {
  const store = als.getStore();
  if (store) Object.assign(store, patch);
}
