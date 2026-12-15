'use client';
import Link from 'next/link';
import { useState } from 'react';
import { IconChip } from '@/components/ui/icon';
import { Button } from '@/components/ui/button';
import { date } from './types';
import { money } from './charts';
import { LBL } from './labels';
import { ErrorLine, ListCard, PagedFooter, Skeleton, field, usePaged, usePlans } from './list-kit';

type P = typeof import('@/lib/i18n').dictionaries.en.p;
interface Row { id: string; at: string; amount_bdt: number; plan_code: string; status: string; provider: string; purpose: string; center_id: string; center: string }

/** Every plan payment, newest first, filterable by outcome, purpose, plan, center and dates, with paging. */
export function PlatformPayments({ text, bn }: { text: P; bn: boolean }) {
  const L = bn ? LBL.bn : LBL.en; const y = L.py;
  const plans = usePlans();
  const [f, setF] = useState({ q: '', status: '', purpose: '', plan: '', from: '', to: '' });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const { res, page, setPage, error, busy } = usePaged<Row, { summary: { count: number; paid_bdt: number } }>('/platform/payments', f, 15, text.errors);
  const cols = [y.cols.when, y.cols.center, y.cols.plan, y.cols.purpose, y.cols.amount, y.cols.status];
  const any = Object.values(f).some(Boolean);
  return (
    <>
      <div className="page-head"><div><h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight"><IconChip name="wallet" />{y.title}</h1><p className="mt-1 text-sm text-muted">{y.sub}</p></div></div>
      <div className="filters mt-5">
        <input value={f.q} onChange={set('q')} placeholder={L.search} aria-label={L.search} className={field} />
        <select value={f.status} onChange={set('status')} aria-label={L.allStatus} className={field}><option value="">{L.allStatus}</option>{Object.entries(y.states).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select value={f.purpose} onChange={set('purpose')} aria-label={L.allPurpose} className={field}><option value="">{L.allPurpose}</option>{Object.entries(y.purposes).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select value={f.plan} onChange={set('plan')} aria-label={L.allPlans} className={field}><option value="">{L.allPlans}</option>{plans.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}</select>
        <label className="inline-flex items-center gap-2 text-sm text-muted">{L.from}<input type="date" value={f.from} onChange={set('from')} className={field} /></label>
        <label className="inline-flex items-center gap-2 text-sm text-muted">{L.to}<input type="date" value={f.to} onChange={set('to')} className={field} /></label>
        {any && <Button type="button" variant="secondary" className="h-10" onClick={() => setF({ q: '', status: '', purpose: '', plan: '', from: '', to: '' })}>{L.clear}</Button>}
      </div>
      {res && <p className="mt-3 text-sm text-muted">{y.total}: <b className="text-fg tabular-nums">{res.summary.count}</b> · {y.paid}: <b className="text-fg tabular-nums">{money(res.summary.paid_bdt)}</b></p>}
      <ErrorLine msg={error} />
      <ListCard>
        <table className="rtable w-full min-w-[720px] text-left text-sm">
          <thead className="border-b border-line text-xs text-muted"><tr>{cols.map((h, i) => <th key={h} className={`px-5 py-3 font-medium ${i === 4 ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">
            {res?.data.map((x) => (
              <tr key={x.id} className="hover:bg-surface-2/60">
                <td className="px-5 py-3 tabular-nums text-muted">{date(x.at)}</td>
                <td data-label={cols[1]} className="px-5 py-3"><Link href={`/platform/centers/${x.center_id}`} className="font-medium hover:text-accent">{x.center}</Link></td>
                <td data-label={cols[2]} className="px-5 py-3 capitalize">{x.plan_code}</td>
                <td data-label={cols[3]} className="px-5 py-3 text-muted">{y.purposes[x.purpose] ?? x.purpose}<span className="block text-xs">{x.provider}</span></td>
                <td data-label={cols[4]} className="px-5 py-3 text-right tabular-nums">{money(x.amount_bdt)}</td>
                <td data-label={cols[5]} className="px-5 py-3"><span className="inline-flex items-center gap-1.5 text-xs"><span aria-hidden style={{ color: x.status === 'succeeded' ? 'var(--v-good)' : x.status === 'failed' ? 'var(--v-bad)' : 'var(--v-ink2)' }}>{x.status === 'succeeded' ? '✓' : x.status === 'failed' ? '✕' : '…'}</span>{y.states[x.status] ?? x.status}</span></td>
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
