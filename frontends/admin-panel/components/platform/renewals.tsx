'use client';
import Link from 'next/link';
import { useState } from 'react';
import { IconChip } from '@/components/ui/icon';
import { Button } from '@/components/ui/button';
import { StatusBadge } from './status-badge';
import { date } from './types';
import { money } from './charts';
import { LBL } from './labels';
import { ErrorLine, ListCard, PagedFooter, Skeleton, field, usePaged, usePlans } from './list-kit';

type P = typeof import('@/lib/i18n').dictionaries.en.p;
interface Row { id: string; name: string; slug: string; status: string; plan_code: string; plan_name: string; price_bdt: number; plan_expires_at: string | null; phone: string | null; email: string | null; days_left: number | null }
interface Counts { d7: number; d30: number; d60: number; d90: number; grace: number; lapsed: number }
const TABS: [string, keyof Counts][] = [['7', 'd7'], ['30', 'd30'], ['60', 'd60'], ['90', 'd90'], ['grace', 'grace'], ['lapsed', 'lapsed']];

/** Centers whose plan is about to end, has ended (grace period) or lapsed — one tab each, with search, plan filter and paging. */
export function PlatformRenewals({ text, bn }: { text: P; bn: boolean }) {
  const L = bn ? LBL.bn : LBL.en; const r = L.rn;
  const plans = usePlans();
  const [win, setWin] = useState('30'); const [q, setQ] = useState(''); const [plan, setPlan] = useState('');
  const { res, page, setPage, error, busy } = usePaged<Row, { counts: Counts }>('/platform/renewals', { window: win, q, plan }, 15, text.errors);
  const names: Record<string, string> = { '7': r.w7, '30': r.w30, '60': r.w60, '90': r.w90, grace: r.grace, lapsed: r.lapsed };
  const cols = [r.cols.center, r.cols.plan, r.cols.ends, r.cols.left, r.cols.contact, r.cols.status];
  const when = (d: number | null) => (d === null ? '—' : d > 0 ? r.days.replace('{n}', String(d)) : d === 0 ? r.today : r.ago.replace('{n}', String(-d)));
  return (
    <>
      <div className="page-head"><div><h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight"><IconChip name="clock" />{r.title}</h1><p className="mt-1 text-sm text-muted">{r.sub}</p></div></div>
      <div role="tablist" aria-label={r.title} className="mt-5 flex flex-wrap gap-2">
        {TABS.map(([k, c]) => (
          <button key={k} role="tab" aria-selected={win === k} onClick={() => setWin(k)} className={`inline-flex h-9 items-center gap-2 rounded-full border px-3.5 text-sm ${win === k ? 'border-accent bg-accent/10 font-medium text-accent' : 'border-line text-muted hover:text-fg'}`}>
            {names[k]}<span className="rounded-full bg-surface-2 px-2 text-xs tabular-nums text-fg">{res?.counts[c] ?? '·'}</span></button>
        ))}
      </div>
      <div className="filters mt-4">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={L.search} aria-label={L.search} className={field} />
        <select value={plan} onChange={(e) => setPlan(e.target.value)} aria-label={L.allPlans} className={field}><option value="">{L.allPlans}</option>{plans.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}</select>
        {(q || plan) && <Button type="button" variant="secondary" className="h-10" onClick={() => { setQ(''); setPlan(''); }}>{L.clear}</Button>}
      </div>
      <ErrorLine msg={error} />
      <ListCard>
        <table className="rtable w-full min-w-[720px] text-left text-sm">
          <thead className="border-b border-line text-xs text-muted"><tr>{cols.map((h) => <th key={h} className="px-5 py-3 font-medium">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">
            {res?.data.map((x) => (
              <tr key={x.id} className="hover:bg-surface-2/60">
                <td className="px-5 py-3"><Link href={`/platform/centers/${x.id}`} className="block font-medium hover:text-accent">{x.name}</Link><span className="block text-xs text-muted">{x.slug}</span></td>
                <td data-label={cols[1]} className="px-5 py-3">{x.plan_name}{x.price_bdt > 0 && <span className="block text-xs text-muted">{money(x.price_bdt)}</span>}</td>
                <td data-label={cols[2]} className="px-5 py-3 tabular-nums text-muted">{date(x.plan_expires_at)}</td>
                <td data-label={cols[3]} className="px-5 py-3"><span className={`text-xs font-medium ${x.days_left !== null && x.days_left <= 7 ? 'text-danger' : 'text-warn'}`}>{when(x.days_left)}</span></td>
                <td data-label={cols[4]} className="px-5 py-3 text-xs text-muted">{x.phone ?? '—'}<span className="block">{x.email ?? ''}</span></td>
                <td data-label={cols[5]} className="px-5 py-3"><StatusBadge status={x.status} label={x.status === 'suspended' ? r.suspended : r.active} /></td>
              </tr>
            ))}
            {res && res.data.length === 0 && <tr><td colSpan={6} className="px-5 py-10 text-center text-muted">{L.none}</td></tr>}
            {!res && !error && <Skeleton cols={6} label={L.loading} />}
          </tbody>
        </table>
      </ListCard>
      <PagedFooter bn={bn} page={page} setPage={setPage} meta={res?.meta} busy={busy} />
    </>
  );
}
