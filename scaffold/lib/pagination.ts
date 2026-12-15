export interface PageQuery { page: number; limit: number; offset: number }

export function parsePage(q: { page?: string | number; limit?: string | number }, maxLimit = 100): PageQuery {
  const page = Math.max(1, Number(q.page ?? 1) || 1);
  const limit = Math.min(maxLimit, Math.max(1, Number(q.limit ?? 20) || 20));
  return { page, limit, offset: (page - 1) * limit };
}

export const paged = <T>(data: T[], total: number, p: PageQuery) => ({
  data,
  meta: { page: p.page, limit: p.limit, total },
});
