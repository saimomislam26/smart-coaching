'use client';
import { IconChip, type IconName } from '@/components/ui/icon';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ApiError, apiFetch } from '@/lib/auth-client';
import { Button } from '@/components/ui/button';
import { type CenterRow } from './types';
import { slot } from './charts';
import { SkeletonBlock } from '../ui/skeleton';

export type P = typeof import('@/lib/i18n').dictionaries.en.p;
interface KV { k: string; n: number; amt?: number }
interface Analytics {
  generated_at: string; months: string[];
  kpis: Record<string, number | null>;
  series: { revenue: { month: string; amount: number; payments: number }[]; new_centers: { month: string; count: number }[]; total_centers: { month: string; count: number }[] };
  breakdown: { plans: { code: string; name: string; price: number; centers: number; monthly_value: number }[]; status: KV[]; type: KV[]; district: KV[]; models: KV[]; size: KV[]; revenue_by_plan: { k: string; n: number; amt: number }[]; payment_status: KV[]; payment_provider: KV[]; payment_method: KV[] };
  tops: { by_students: { id: string; name: string; plan: string; students: number; teachers: number; batches: number }[]; expiring: { id: string; name: string; plan: string; plan_expires_at: string; days_left: number }[]; recent_payments: { id: string; at: string; amount_bdt: number; plan_code: string; status: string; provider: string; purpose: string; center: string }[] };
}

export type { Analytics };
export const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: m.endsWith('-01') ? '2-digit' : undefined, timeZone: 'UTC' });
export const Section = ({ title, children }: { title: string; children: ReactNode }) => <section className="mt-8 first:mt-5"><h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted">{title}</h2>{children}</section>;
export const fillDays = (s: string, n: number) => s.replace('{n}', String(n));

export interface Ctx {
  data: Analytics; text: P; a: P['an']; c: P['an']['c']; pending: CenterRow[];
  n: (key: string) => number; k: Record<string, number | null>; fill: (s: string, v: number | string) => string;
  planColor: (code: string) => string; label: (m: string) => string; stateText: (s: string) => string;
}

/** Shared page frame for the dashboard pages that read the analytics numbers: title, months filter, refresh, loading and error states. */
export function AnalyticsPage({ text, title, icon, showMonths = true, children }: { text: P; title: string; icon: IconName; showMonths?: boolean; children: (x: Ctx) => ReactNode }) {
  const a = text.an;
  const [data, setData] = useState<Analytics | null>(null);
  const [pending, setPending] = useState<CenterRow[]>([]);
  const [months, setMonths] = useState(12);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setError(''); setBusy(true);
    try {
      const [an, list] = await Promise.all([apiFetch<Analytics>(`/platform/analytics?months=${months}`), apiFetch<{ data: CenterRow[] }>('/platform/tenants?status=pending&limit=5')]);
      setData(an); setPending(list.data);
    } catch (e) { setError(text.errors[e instanceof ApiError ? e.code : 'UNKNOWN'] ?? text.errors.UNKNOWN); } finally { setBusy(false); }
  }, [text, months]);
  useEffect(() => { void load(); }, [load]);
  const k = data?.kpis ?? {};
  const ctx = data ? {
    data, text, a, c: a.c, pending, k,
    n: (key: string) => (k[key] ?? 0) as number,
    fill: (s: string, v: number | string) => s.replace('{n}', String(v)),
    planColor: (code: string) => slot(Math.max(0, data.breakdown.plans.findIndex((p) => p.code === code))),
    label: monthLabel, stateText: (s: string) => a.c.pay[s] ?? s,
  } : null;
  return (
    <div className="viz">
      <div className="page-head flex-wrap gap-3">
        <h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight"><IconChip name={icon} />{title}</h1>
        <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
          {showMonths && <label className="inline-flex items-center gap-2">{a.months}
            <select aria-label={a.months} className="h-9 rounded-xl border border-line bg-surface px-2 text-fg" value={months} onChange={(e) => setMonths(Number(e.target.value))}>{[6, 12, 24].map((m) => <option key={m} value={m}>{m}</option>)}</select>
          </label>}
          {data && <span className="text-xs">{a.updated} {new Date(data.generated_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span>}
          <Button type="button" variant="secondary" className="h-9" disabled={busy} onClick={() => void load()}>{busy ? '…' : a.retry}</Button>
        </div>
      </div>
      {error && <p role="alert" className="mt-4 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{error} <button onClick={load} className="underline">{text.retry}</button></p>}
      {!data && !error && <SkeletonBlock label={a.loading} rows={5} className="mt-6" />}
      {ctx && <div className={busy ? 'opacity-60 transition-opacity' : 'transition-opacity'}>{children(ctx)}</div>}
    </div>
  );
}
