// Browser-side auth helper. The access token lives in memory only; the refresh token is an httpOnly
// cookie set by the gateway, so a page reload silently signs the user back in via refresh().
export const API = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:4100';

export interface SessionUser {
  id: string; tenant_id: string | null; user_type: 'platform' | 'staff' | 'teacher' | 'student' | 'guardian';
  display_name: string; locale: string; must_change_password: boolean;
}
export interface AuthResult { access_token: string; expires_in: number; user: SessionUser }
/** One center a person belongs to (name and logo come from the center; `children_count` only for a guardian). */
export interface CenterCard { tenant_id: string; slug: string | null; name: string; logo_url: string | null; user_type: string; children_count?: number; current?: boolean }
/** Several centers share this login: pick one, then sign in again with its `tenant_id`. */
export interface ChooseCenter { choose_center: true; centers: CenterCard[] }

export class ApiError extends Error {
  constructor(public code: string, public status: number, message: string) { super(message); }
}

/** Non-sensitive hint (account type only, no token) so server-rendered pages can show "My portal" instead of "Sign in" at once.
 *  The real session is the httpOnly refresh cookie; this cookie never grants anything. Shared by the website and the admin panel (same host). */
export const HINT_COOKIE = 'sc_hint';
const writeHint = (type: string) => { try { document.cookie = `${HINT_COOKIE}=${type}; path=/; max-age=2592000; samesite=lax`; } catch { /* no document (SSR) */ } };
export const clearHint = () => { try { document.cookie = `${HINT_COOKIE}=; path=/; max-age=0; samesite=lax`; } catch { /* ignore */ } };

let accessToken: string | null = null;
export const getAccessToken = () => accessToken;

async function post(path: string, body?: unknown, auth = false): Promise<Response> {
  return fetch(`${API}/api/v1${path}?app=portal`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json', ...(auth && accessToken ? { authorization: `Bearer ${accessToken}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function toResult(res: Response): Promise<AuthResult>;
async function toResult(res: Response, allowChoice: true): Promise<AuthResult | ChooseCenter>;
async function toResult(res: Response, allowChoice = false): Promise<AuthResult | ChooseCenter> {
  if (!res.ok) {
    const p = await res.json().catch(() => ({}));
    throw new ApiError(p.code ?? 'UNKNOWN', res.status, p.title ?? 'Request failed');
  }
  const data = await res.json();
  if (allowChoice && data.choose_center) return data as ChooseCenter;        // nothing is signed in yet

  accessToken = data.access_token;
  writeHint(data.user.user_type);
  return data;
}

/** Signs in. A person who belongs to several centers gets `{ choose_center, centers }` instead (after the password was right) and signs in again with `tenantId`. */
export async function login(identifier: string, password: string, tenantSlug?: string, tenantId?: string): Promise<AuthResult | ChooseCenter> {
  let res: Response;
  try {
    res = await post('/auth/login', { identifier, password, ...(tenantSlug ? { tenant_slug: tenantSlug } : {}), ...(tenantId ? { tenant_id: tenantId } : {}) });
  } catch {
    throw new ApiError('NETWORK', 0, 'Network error');
  }
  return toResult(res, true);
}

export async function myCenters(): Promise<CenterCard[]> {
  return (await apiFetch<{ data: CenterCard[] }>('/auth/me/centers')).data;
}

/** Enter another of my centers without typing the password again (the new session replaces this one). */
export async function switchCenter(tenantId: string): Promise<AuthResult> {
  let res: Response;
  try { res = await post('/auth/switch', { tenant_id: tenantId }, true); } catch { throw new ApiError('NETWORK', 0, 'Network error'); }
  return toResult(res);
}

/** Restores the session from the refresh cookie. Returns null when signed out. */
export async function restoreSession(): Promise<AuthResult | null> {
  // A busy or briefly unreachable server (429 / 5xx / network) is not a sign-out: wait a moment and ask again before giving up.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await post('/auth/refresh', {});
      if (res.ok) return await toResult(res);
      if (res.status === 401) { clearHint(); return null; }       // really signed out → stop showing "My portal"
      if (res.status !== 429 && res.status < 500) return null;
      await new Promise((r) => setTimeout(r, Math.min(Number(res.headers.get('retry-after')) || 1, 4) * 1000));
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  return null;
}

export async function logout(): Promise<void> {
  try { await post('/auth/logout', undefined, true); } catch { /* ignore */ }
  accessToken = null;
  clearHint();
}

/** Step 1 of password reset — always succeeds (the server never reveals whether the account exists). */
export async function forgotPassword(identifier: string, tenantSlug?: string): Promise<void> {
  let res: Response;
  try { res = await post('/auth/password/forgot', { identifier, ...(tenantSlug ? { tenant_slug: tenantSlug } : {}) }); } catch { throw new ApiError('NETWORK', 0, 'Network error'); }
  if (!res.ok) { const p = await res.json().catch(() => ({})); throw new ApiError(p.code ?? 'UNKNOWN', res.status, p.title ?? 'Request failed'); }
}

export async function resetPassword(identifier: string, otp: string, newPassword: string, tenantSlug?: string): Promise<void> {
  let res: Response;
  try { res = await post('/auth/password/reset', { identifier, otp, new_password: newPassword, ...(tenantSlug ? { tenant_slug: tenantSlug } : {}) }); } catch { throw new ApiError('NETWORK', 0, 'Network error'); }
  if (!res.ok) { const p = await res.json().catch(() => ({})); throw new ApiError(p.code === 'VALIDATION_ERROR' ? 'WEAK_PASSWORD' : (p.code ?? 'UNKNOWN'), res.status, p.title ?? 'Request failed'); }
}

export interface RegisterInput {
  tenant_type: 'coaching_center' | 'solo_tutor'; name: string; slug?: string; email?: string; phone?: string; address?: { district?: string; line1?: string };
  business_models: string[]; mediums?: string[]; curricula?: string[]; plan_code?: string; default_locale?: 'bn' | 'en'; starter_template?: 'nctb';
  owner: { display_name: string; phone: string; email?: string; password: string };
}
export interface RegisterResult { tenant: { id: string; name: string; slug: string; status: string; plan_code?: string; plan_expires_at?: string | null }; next: 'login' | 'await_approval' | 'await_payment'; payment_required?: boolean; payment?: { redirect_url: string; amount_bdt: number } | null }

export async function registerCenter(input: RegisterInput): Promise<RegisterResult> {
  let res: Response;
  try { res = await post('/tenants/register', input); } catch { throw new ApiError('NETWORK', 0, 'Network error'); }
  if (!res.ok) { const p = await res.json().catch(() => ({})); throw new ApiError(p.code ?? 'UNKNOWN', res.status, p.title ?? 'Request failed'); }
  return res.json();
}

/** A new center whose first payment did not go through asks for a fresh SSLCommerz page. */
export async function signupPayment(tenantId: string): Promise<{ redirect_url: string; amount_bdt: number }> {
  let res: Response;
  try { res = await post(`/tenants/${encodeURIComponent(tenantId)}/signup-payment`, {}); } catch { throw new ApiError('NETWORK', 0, 'Network error'); }
  if (!res.ok) { const p = await res.json().catch(() => ({})); throw new ApiError(p.code ?? 'UNKNOWN', res.status, p.title ?? 'Request failed'); }
  return res.json();
}

/** Authenticated JSON call to the gateway. On 401 it silently refreshes the session once and retries. */
export async function apiFetch<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const send = () =>
    fetch(`${API}/api/v1${path}`, {
      method: init.method ?? 'GET', credentials: 'include',
      headers: { ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  let res: Response;
  try { res = await send(); } catch { throw new ApiError('NETWORK', 0, 'Network error'); }
  if (res.status === 401 && (await restoreSession())) res = await send().catch(() => { throw new ApiError('NETWORK', 0, 'Network error'); });
  if (!res.ok) { const p = await res.json().catch(() => ({})); throw new ApiError(p.code ?? 'UNKNOWN', res.status, p.title ?? 'Request failed'); }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export interface PlanLimits { max_active_students: number | null; max_teachers: number | null; max_active_batches: number | null; max_branches: number | null; max_import_rows: number | null }
export interface PlanInfo { code: string; name: string; name_bn?: string | null; description?: string | null; description_bn?: string | null; price_bdt: number; period_days: number; limits?: PlanLimits; features?: string[] }
/** Public: the plans a new center can choose from. */
export async function getPlans(): Promise<PlanInfo[]> {
  let res: Response;
  try { res = await fetch(`${API}/api/v1/plans`); } catch { throw new ApiError('NETWORK', 0, 'Network error'); }
  if (!res.ok) throw new ApiError('UNKNOWN', res.status, 'Could not load plans');
  return (await res.json()).data as PlanInfo[];
}

/** First sign-in of an invited person: the invite code + their own new password. */
export async function acceptInvite(identifier: string, otp: string, password: string, tenantSlug?: string): Promise<void> {
  let res: Response;
  try { res = await post('/auth/invite/accept', { identifier, otp, password, ...(tenantSlug ? { tenant_slug: tenantSlug } : {}) }); } catch { throw new ApiError('NETWORK', 0, 'Network error'); }
  if (!res.ok) { const p = await res.json().catch(() => ({})); throw new ApiError(p.code === 'VALIDATION_ERROR' ? 'WEAK_PASSWORD' : (p.code ?? 'UNKNOWN'), res.status, p.title ?? 'Request failed'); }
}
