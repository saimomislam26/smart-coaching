import { AppError } from '../errors';
import { getContext } from '../context';
import { signRequest } from './signing';

export interface InternalClientOptions {
  /** this service's name, sent as x-internal-caller */
  caller: string;
  /** secret the CALLEE has registered for this caller (callee's INTERNAL_KEYS[caller]) */
  secret: string;
  /** base URL of the callee, e.g. http://localhost:4102 */
  baseUrl: string;
  timeoutMs?: number;
  retries?: number;
}

/** Signed HTTP client for calling another service's /internal API (timeout + retry on network errors / 5xx for GET). */
export class InternalClient {
  constructor(private o: InternalClientOptions) {}

  async request<T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const attempts = method === 'GET' ? (this.o.retries ?? 2) + 1 : 1; // never auto-retry non-idempotent calls
    let lastErr: unknown;
    for (let i = 0; i < attempts; i++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), this.o.timeoutMs ?? 5000);
      try {
        const res = await fetch(this.o.baseUrl + path, {
          method,
          body: payload,
          signal: ctrl.signal,
          headers: {
            'content-type': 'application/json',
            'x-request-id': getContext()?.requestId ?? '',
            ...signRequest(this.o.secret, this.o.caller, method, path.split('?')[0], payload),
          },
        });
        const text = await res.text();
        if (res.status >= 500 && i < attempts - 1) { lastErr = new Error(`HTTP ${res.status}`); continue; }
        if (!res.ok) {
          // 4xx from the callee is a business answer (e.g. 409 SLUG_TAKEN): pass its code and message through
          if (res.status >= 400 && res.status < 500) {
            let p: any = {};
            try { p = JSON.parse(text); } catch { /* not JSON */ }
            throw new AppError(p.code ?? 'INTERNAL_CALL_FAILED', res.status, p.title ?? `Internal call ${method} ${path} failed (${res.status})`);
          }
          throw new AppError('INTERNAL_CALL_FAILED', 502, `Internal call ${method} ${path} failed (${res.status})`);
        }
        return (text ? JSON.parse(text) : undefined) as T;
      } catch (e) {
        if (e instanceof AppError) throw e;
        lastErr = e;
      } finally { clearTimeout(timer); }
    }
    throw new AppError('INTERNAL_CALL_FAILED', 503, `Internal call ${method} ${path} unavailable: ${String(lastErr)}`);
  }
  get = <T = unknown>(path: string) => this.request<T>('GET', path);
  post = <T = unknown>(path: string, body?: unknown) => this.request<T>('POST', path, body);
}
