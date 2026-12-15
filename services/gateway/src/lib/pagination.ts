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
