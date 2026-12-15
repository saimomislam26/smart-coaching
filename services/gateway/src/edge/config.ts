export interface Upstreams { auth: string; core: string; billing: string; notify: string }
export interface RateRule { windowMs: number; max: number }
export interface GatewayConfig {
  upstreams: Upstreams;
  corsOrigins: string[];
  /** requests per window, per client IP. `strict` applies to login/OTP/payment-style endpoints. */
  limits: { general: RateRule; strict: RateRule };
  upstreamTimeoutMs: number;
  /** each part of the aggregated dashboard has this long before it is reported as unavailable */
  dashboardTimeoutMs: number;
}

export function configFromEnv(env = process.env): GatewayConfig {
  return {
    upstreams: {
      auth: env.AUTH_URL ?? 'http://localhost:4101',
      core: env.CORE_URL ?? 'http://localhost:4102',
      billing: env.BILLING_URL ?? 'http://localhost:4103',
      notify: env.NOTIFY_URL ?? 'http://localhost:4104',
    },
    corsOrigins: (env.CORS_ORIGINS ?? 'http://localhost:3100,http://localhost:3200').split(',').map((s) => s.trim()).filter(Boolean),
    limits: {
      general: { windowMs: 60_000, max: Number(env.RATE_LIMIT_GENERAL ?? 300) },
      strict: { windowMs: 60_000, max: Number(env.RATE_LIMIT_STRICT ?? 10) },
    },
    upstreamTimeoutMs: Number(env.UPSTREAM_TIMEOUT_MS ?? 30_000),
    dashboardTimeoutMs: Number(env.DASHBOARD_TIMEOUT_MS ?? 4_000),
  };
}

/** Maps `/api/v1/<rest>` to an upstream + upstream path. Unknown prefixes go to core (resources have no prefix). */
export function resolveRoute(rest: string, u: Upstreams): { base: string; path: string; service: keyof Upstreams } {
  const first = rest.split('/')[0].split('?')[0];
  if (first === 'auth') return { base: u.auth, path: '/' + rest, service: 'auth' };
  if (first === 'billing') return { base: u.billing, path: '/' + rest, service: 'billing' };
  if (first === 'notify') return { base: u.notify, path: '/' + rest, service: 'notify' };
  return { base: u.core, path: '/' + rest, service: 'core' };
}

const PUBLIC = [
  /^POST auth\/login$/, /^POST auth\/refresh$/, /^POST auth\/password\/(forgot|reset)$/, /^POST auth\/invite\/accept$/,
  /^POST tenants\/register$/, // center / solo-tutor sign-up
  /^POST tenants\/[0-9a-f-]{36}\/signup-payment$/,   // a new center asks for a fresh payment page until it has paid
  /^POST plan\/payments\/callback\/[0-9a-f-]{36}\/(success|fail|cancel|ipn)$/,   // SSLCommerz, for a center paying its plan; core asks SSLCommerz before believing it
  /^GET plans$/,               // plan catalog shown on the sign-up wizard
  /^POST billing\/online-payments\/callback\/[0-9a-f-]{36}\/(success|fail|cancel|ipn)$/,   // the payment gateway; billing checks with it
];
/** A center's plan ended: the owner's renewal-only session may call only these (sign-in/out, the plan, and paying for it). Everything else is 403 PLAN_ENDED. */
const LAPSED_OK = [/^(GET|POST) auth\//, /^GET plan$/, /^GET plan\/payments$/, /^POST plan\/payments\/initiate$/, /^GET plans$/];
export const lapsedMayCall = (method: string, rest: string) => LAPSED_OK.some((r) => r.test(`${method} ${rest.split('?')[0].replace(/\/$/, '')}`));
export const isPublicRoute = (method: string, rest: string) => PUBLIC.some((r) => r.test(`${method} ${rest.split('?')[0].replace(/\/$/, '')}`));

const STRICT = [/^auth\/login$/,/^auth\/password\//, /^auth\/invite\//, /^tenants\/register$/, /^tenants\/[0-9a-f-]{36}\/signup-payment$/, /^billing\/online-payments\/initiate$/, /^billing\/me\/promo$/, /^billing\/promo\/redeem$/, /^plan\/payments\/initiate$/];
export const isStrictRoute = (rest: string) => STRICT.some((r) => r.test(rest.split('?')[0].replace(/\/$/, '')));
