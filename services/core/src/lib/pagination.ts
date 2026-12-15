import { AppError } from './errors';

export interface PageQuery { page: number; limit: number; offset: number }

/** Counting and deep paging are what make big lists slow, so both are bounded: the total stops at COUNT_CAP ("10,000+"),
 *  and OFFSET paging stops at MAX_DEEP rows (people narrow down with search / filters, or use `after` where a list supports it). */
export const COUNT_CAP = 10000;
export const MAX_DEEP = 10000;

export function parsePage(q: { page?: string | number; limit?: string | number }, maxLimit = 100): PageQuery {
  const page = Math.max(1, Number(q.page ?? 1) || 1);
  const limit = Math.min(maxLimit, Math.max(1, Number(q.limit ?? 20) || 20));
  if ((page - 1) * limit > MAX_DEEP) {
    throw new AppError('PAGE_TOO_DEEP', 422, 'This list is too long to page that far. Use the search or a filter to narrow it down.');
  }
  return { page, limit, offset: (page - 1) * limit };
}

export const paged = <T>(data: T[], total: number, p: PageQuery) => ({
  data,
  meta: { page: p.page, limit: p.limit, total: Math.min(total, COUNT_CAP), ...(total > COUNT_CAP ? { total_capped: true } : {}), has_more: total > p.page * p.limit },
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Keyset ("after this row") paging for append-only logs. Cost does not grow with depth: the database seeks straight to the cursor
// row through the (tenant_id, created_at DESC, id DESC) index instead of counting and skipping rows. No total is computed.
// Select the row's time as `created_at::text AS _ts` (keeps the microseconds) and order by `created_at DESC, id DESC`.
// ---------------------------------------------------------------------------------------------------------------------------------
export interface Keyset { limit: number; after: { ts: string; id: string } | null }
const KS_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KS_TS = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?([+-]\d{2}(:?\d{2})?|Z)$/;

export function parseKeyset(q: { cursor?: string; limit?: string | number }, maxLimit = 100): Keyset {
  const limit = Math.min(maxLimit, Math.max(1, Number(q.limit ?? 20) || 20));
  if (!q.cursor) return { limit, after: null };
  try {
    const [ts, id] = JSON.parse(Buffer.from(String(q.cursor), 'base64url').toString('utf8'));
    if (typeof ts === 'string' && typeof id === 'string' && KS_TS.test(ts) && KS_UUID.test(id)) return { limit, after: { ts, id } };
  } catch { /* falls through */ }
  throw new AppError('BAD_CURSOR', 422, 'The page marker is not valid — go back to the newest page.');
}

/** Adds the "older than the cursor" condition to `where` and returns the order clause (fetches limit + 1 to know if more exist). */
export function keysetWhere(k: Keyset, args: unknown[], where: string[], col = 'created_at', idCol = 'id'): string {
  if (k.after) { args.push(k.after.ts, k.after.id); where.push(`(${col}, ${idCol}) < ($${args.length - 1}::timestamptz, $${args.length}::uuid)`); }
  return `ORDER BY ${col} DESC, ${idCol} DESC LIMIT ${k.limit + 1}`;
}

/** `rows` were fetched with limit + 1; returns the page plus the cursor of its last row when more exist. */
export function keysetPage<T extends { _ts: string; id: string }>(rows: T[], k: Keyset) {
  const more = rows.length > k.limit; const page = rows.slice(0, k.limit); const last = page[page.length - 1];
  return {
    data: page.map(({ _ts, ...r }) => r),
    meta: { limit: k.limit, has_more: more, next_cursor: more && last ? Buffer.from(JSON.stringify([last._ts, last.id])).toString('base64url') : null },
  };
}
