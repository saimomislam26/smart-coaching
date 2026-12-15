'use client';
import Link from 'next/link';
import { IconChip } from '@/components/ui/icon';
import { useEffect, useState } from 'react';
import { ApiError, apiFetch } from '@/lib/auth-client';
import { Avatar, Card } from '@/components/ui/card';
import { StatusBadge } from './status-badge';
import { date, dateTime, daysLeft, type CenterRow, type Paged } from './types';

type P = typeof import('@/lib/i18n').dictionaries.en.p;
const LIMIT = 15;
const field = 'h-10 rounded-xl border border-line bg-surface px-3 text-sm text-fg';

export function CentersList({ text }: { text: P }) {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState(() => (typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('status') ?? ''));
  const [type, setType] = useState('');
  const [page, setPage] = useState(1);
  const [res, setRes] = useState<Paged<CenterRow> | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {   // small delay so typing in the search box does not fire a request per key
      const params = new URLSearchParams({ page: String(page), limit: String(LIMIT) });
      if (q.trim()) params.set('q', q.trim());
      if (status) params.set('status', status);
      if (type) params.set('type', type);
      try { const r = await apiFetch<Paged<CenterRow>>(`/platform/tenants?${params}`); if (alive) { setRes(r); setError(''); } }
      catch (e) { if (alive) setError(text.errors[e instanceof ApiError ? e.code : 'UNKNOWN'] ?? text.errors.UNKNOWN); }
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [q, status, type, page, text]);

  const pages = res ? Math.max(1, Math.ceil(res.meta.total / LIMIT)) : 1;
  const reset = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(1); };

  return (
    <>
      <div className="page-head"><h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight"><IconChip name="building" />{text.centersTitle}</h1></div>
      <div className="filters mt-5">
        <input value={q} onChange={(e) => reset(setQ)(e.target.value)} placeholder={text.search} aria-label={text.search} className={`${field}`} />
        <select value={status} onChange={(e) => reset(setStatus)(e.target.value)} aria-label={text.status} className={field}>
          <option value="">{text.all}</option>
          {Object.entries(text.statuses).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={type} onChange={(e) => reset(setType)(e.target.value)} aria-label={text.type} className={field}>
          <option value="">{text.allTypes}</option>
          {Object.entries(text.types).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>

      {error && <p role="alert" className="mt-4 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}

      <Card className="rcard mt-4 overflow-x-auto p-0 sm:p-0">
        <table className="rtable w-full min-w-[760px] text-left text-sm">
          <thead className="border-b border-line text-xs text-muted">
            <tr>{[text.cols.name, text.cols.type, text.cols.status, text.cols.plan, text.cols.ends, text.cols.created].map((h) => <th key={h} className="px-5 py-3 font-medium">{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-line">
            {res?.data.map((c) => (
              <tr key={c.id} className="hover:bg-surface-2/60">
                <td className="px-5 py-3"><span className="flex items-center gap-3"><Avatar name={c.name} />
                  <span className="min-w-0"><Link href={`/platform/centers/${c.id}`} className="block font-medium text-fg hover:text-accent">{c.name}</Link>
                  <span className="block text-xs text-muted">{c.slug}</span></span></span>
                </td>
                <td data-label={text.cols.type} className="px-5 py-3 text-muted">{text.types[c.tenant_type] ?? c.tenant_type}</td>
                <td data-label={text.cols.status} className="px-5 py-3"><StatusBadge status={c.status} label={text.statuses[c.status] ?? c.status} /></td>
                <td data-label={text.cols.plan} className="px-5 py-3 capitalize text-muted">{c.plan_code}</td>
                <td data-label={text.cols.ends} className="px-5 py-3 text-muted">{c.plan_expires_at ? <>{dateTime(c.plan_expires_at)}{(() => { const d = daysLeft(c.plan_expires_at); return d !== null ? <span className={`block text-xs ${d <= 3 ? 'text-warn' : ''}`}>{d > 0 ? `${d} ${text.detail.daysLeft}` : text.detail.ended}</span> : null; })()}</> : '—'}</td>
                <td data-label={text.cols.created} className="px-5 py-3 text-muted">{date(c.created_at)}</td>
              </tr>
            ))}
            {res && res.data.length === 0 && <tr><td colSpan={6} className="px-5 py-10 text-center text-muted">{text.none}</td></tr>}
            {!res && !error && [0, 1, 2].map((i) => <tr key={i}><td colSpan={6} className="px-5 py-4"><div className="skeleton h-9" aria-label={text.loading} /></td></tr>)}
          </tbody>
        </table>
      </Card>

      {res && (
        <div className="mt-3 flex items-center justify-between text-sm text-muted">
          <span>{res.meta.total} {text.total} · {text.page} {page} {text.of} {pages}</span>
          <span className="flex gap-2">
            <button disabled={page <= 1} onClick={() => setPage(page - 1)} className="h-9 rounded-full border border-line px-4 disabled:opacity-40">{text.prev}</button>
            <button disabled={page >= pages} onClick={() => setPage(page + 1)} className="h-9 rounded-full border border-line px-4 disabled:opacity-40">{text.next}</button>
          </span>
        </div>
      )}
    </>
  );
}
