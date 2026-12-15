'use client';
import { useEffect, useState } from 'react';
import { ApiError, apiFetch } from '@/lib/auth-client';
import { Card } from '@/components/ui/card';
import { Pager } from '@/components/ui/pager';
import { LBL } from './labels';

export const field = 'h-10 rounded-xl border border-line bg-surface px-3 text-sm text-fg';
export interface PlanOpt { code: string; name: string }

/** Plans for the "plan" filter. */
export function usePlans() {
  const [plans, setPlans] = useState<PlanOpt[]>([]);
  useEffect(() => { apiFetch<PlanOpt[]>('/platform/plans').then((r) => setPlans(Array.isArray(r) ? r : (r as unknown as { data: PlanOpt[] }).data)).catch(() => setPlans([])); }, []);
  return plans;
}

/** Fetches a server-paged list; waits a moment after typing; goes back to page 1 whenever a filter changes. */
export function usePaged<T, X = unknown>(path: string, filters: Record<string, string>, limit: number, errors: Record<string, string>) {
  const [page, setPage] = useState(1);
  const [res, setRes] = useState<({ data: T[]; meta: { page: number; limit: number; total: number; has_more?: boolean } } & X) | null>(null);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const key = JSON.stringify(filters);
  useEffect(() => { setPage(1); }, [key]);
  useEffect(() => {
    let alive = true; setBusy(true);
    const t = setTimeout(async () => {
      const params = new URLSearchParams({ page: String(page), limit: String(limit) });
      for (const [k, v] of Object.entries(filters)) if (v.trim()) params.set(k, v.trim());
      try { const r = await apiFetch<NonNullable<typeof res>>(`${path}?${params}`); if (alive) { setRes(r); setError(''); } }
      catch (e) { if (alive) setError(errors[e instanceof ApiError ? e.code : 'UNKNOWN'] ?? errors.UNKNOWN ?? 'Error'); }
      finally { if (alive) setBusy(false); }
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [path, key, page, limit]); // eslint-disable-line react-hooks/exhaustive-deps
  return { res, page, setPage, error, busy };
}

export function PagedFooter({ bn, page, setPage, meta, busy }: { bn: boolean; page: number; setPage: (p: number) => void; meta: { total: number; limit: number; has_more?: boolean } | undefined; busy: boolean }) {
  const t = (bn ? LBL.bn : LBL.en).pg;
  if (!meta) return null;
  return <Pager page={page} hasMore={meta.has_more ?? page * meta.limit < meta.total} total={meta.total} size={meta.limit} onPage={setPage} text={t} busy={busy} />;
}

export function ListCard({ children }: { children: React.ReactNode }) { return <Card className="rcard mt-4 overflow-x-auto p-0 sm:p-0">{children}</Card>; }
export const Skeleton = ({ cols, label }: { cols: number; label: string }) => <>{[0, 1, 2].map((i) => <tr key={i}><td colSpan={cols} className="px-5 py-4"><div className="skeleton h-9" aria-label={label} /></td></tr>)}</>;
export const ErrorLine = ({ msg }: { msg: string }) => msg ? <p role="alert" className="mt-4 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{msg}</p> : null;
