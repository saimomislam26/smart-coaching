// Browser-side auth helper. The access token lives in memory only; the refresh token is an httpOnly
// cookie set by the gateway, so a page reload silently signs the user back in via refresh().
export const API = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:4100';

export interface SessionUser {
  id: string; tenant_id: string | null; user_type: 'platform' | 'staff' | 'teacher' | 'student' | 'guardian';
  display_name: string; locale: string; must_change_password: boolean;
}
export interface AuthResult { access_token: string; expires_in: number; user: SessionUser; lapsed?: boolean }

export interface FieldProblem { field?: string; message: string }
export class ApiError extends Error {
  constructor(public code: string, public status: number, message: string, public errors: FieldProblem[] = []) { super(message); }
}

/** Same non-sensitive hint cookie as the website (account type only) so the website header can show "Open admin panel". */
export const HINT_COOKIE = 'sc_hint';
const writeHint = (type: string) => { try { document.cookie = `${HINT_COOKIE}=${type}; path=/; max-age=2592000; samesite=lax`; } catch { /* no document */ } };
export const clearHint = () => { try { document.cookie = `${HINT_COOKIE}=; path=/; max-age=0; samesite=lax`; } catch { /* ignore */ } };

let accessToken: string | null = null;
export const getAccessToken = () => accessToken;

async function post(path: string, body?: unknown, auth = false): Promise<Response> {
  return fetch(`${API}/api/v1${path}?app=admin`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json', ...(auth && accessToken ? { authorization: `Bearer ${accessToken}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function toResult(res: Response): Promise<AuthResult> {
  if (!res.ok) {
    const p = await res.json().catch(() => ({}));
    throw new ApiError(p.code ?? 'UNKNOWN', res.status, p.title ?? 'Request failed');
  }
  const data: AuthResult = await res.json();
  accessToken = data.access_token;
  writeHint(data.user.user_type);
  return data;
}

export async function login(identifier: string, password: string, tenantSlug?: string): Promise<AuthResult> {
  let res: Response;
  try {
    res = await post('/auth/login', { identifier, password, ...(tenantSlug ? { tenant_slug: tenantSlug } : {}) });
  } catch {
    throw new ApiError('NETWORK', 0, 'Network error');
  }
  return toResult(res);
}

/** Restores the session from the refresh cookie. Returns null when signed out. */
export async function restoreSession(): Promise<AuthResult | null> {
  // A busy or briefly unreachable server (429 / 5xx / network) is not a sign-out: wait a moment and ask again before giving up.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await post('/auth/refresh', {});
      if (res.ok) return await toResult(res);
      if (res.status === 401) { clearHint(); return null; }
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

/** Authenticated JSON call to the gateway. On 401 it silently refreshes the session once and retries. */
export async function apiFetch<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const send = () =>
    fetch(`${API}/api/v1${path}`, {
      method: init.method ?? 'GET',
      credentials: 'include',
      headers: { ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  let res: Response;
  try { res = await send(); } catch { throw new ApiError('NETWORK', 0, 'Network error'); }
  if (res.status === 401 && (await restoreSession())) res = await send().catch(() => { throw new ApiError('NETWORK', 0, 'Network error'); });
  if (!res.ok) {
    const p = await res.json().catch(() => ({}));
    throw new ApiError(p.code ?? 'UNKNOWN', res.status, p.title ?? 'Request failed', Array.isArray(p.errors) ? p.errors : []);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

/** Fetches a file (CSV template, export, error report) with the same token refresh as apiFetch. */
export async function apiBlob(path: string): Promise<{ blob: Blob; filename: string }> {
  const send = () => fetch(`${API}/api/v1${path}`, { credentials: 'include', headers: accessToken ? { authorization: `Bearer ${accessToken}` } : {} });
  let res: Response;
  try { res = await send(); } catch { throw new ApiError('NETWORK', 0, 'Network error'); }
  if (res.status === 401 && (await restoreSession())) res = await send().catch(() => { throw new ApiError('NETWORK', 0, 'Network error'); });
  if (!res.ok) {
    const p = await res.json().catch(() => ({}));
    throw new ApiError(p.code ?? 'UNKNOWN', res.status, p.title ?? 'Request failed', Array.isArray(p.errors) ? p.errors : []);
  }
  const name = /filename="?([^";]+)"?/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'download.csv';
  return { blob: await res.blob(), filename: name };
}

/** First sign-in of an invited person: the invite code + their own new password. */
export async function acceptInvite(identifier: string, otp: string, password: string, tenantSlug?: string): Promise<void> {
  let res: Response;
  try { res = await post('/auth/invite/accept', { identifier, otp, password, ...(tenantSlug ? { tenant_slug: tenantSlug } : {}) }); } catch { throw new ApiError('NETWORK', 0, 'Network error'); }
  if (!res.ok) { const p = await res.json().catch(() => ({})); throw new ApiError(p.code === 'VALIDATION_ERROR' ? 'WEAK_PASSWORD' : (p.code ?? 'UNKNOWN'), res.status, p.title ?? 'Request failed'); }
}
