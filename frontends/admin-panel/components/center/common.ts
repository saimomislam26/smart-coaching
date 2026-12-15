import { ApiError } from '@/lib/auth-client';

/** Friendly text for an API failure: the dictionary entry for its code, plus any field-level problems the server listed. */
export function errorText(errors: Record<string, string>, e: unknown): string {
  const code = e instanceof ApiError ? e.code : 'UNKNOWN';
  const base = errors[code] ?? errors.UNKNOWN;
  const details = e instanceof ApiError && e.errors.length ? ` (${e.errors.map((x) => (x.field ? `${x.field}: ` : '') + x.message).slice(0, 3).join('; ')})` : '';
  return base + details;
}

/** Same rule as the server: `*`, exact key, or any `a.b.*` prefix wildcard. */
export function can(perms: readonly string[], required: string): boolean {
  if (perms.includes('*') || perms.includes(required)) return true;
  const parts = required.split('.');
  for (let i = parts.length - 1; i >= 1; i--) if (perms.includes(`${parts.slice(0, i).join('.')}.*`)) return true;
  return false;
}

export const input = 'h-10 min-w-0 max-w-full rounded-xl border border-line bg-surface px-3 text-sm text-fg placeholder:text-muted/60 disabled:opacity-60';
export interface Paged<T> { data: T[]; meta: { page: number; limit: number; total: number; total_capped?: boolean; has_more?: boolean } }
