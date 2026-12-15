'use client';
import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { Card } from '@/components/ui/card';
import { MoreReports } from './billing-more-reports';
import { ReportLists } from './billing-report-lists';
import { SkeletonBlock } from '../ui/skeleton';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
interface Overview {
  as_of: string;
  totals: { invoiced_this_month: string; collected_this_month: string; outstanding: string; overdue: string; overdue_count: number; open_count: number; waiting_check: string; waiting_count: number; collection_rate_pct: number | null };
  monthly: { month: string; invoiced: string; collected: string }[];
  by_method: { method: string; amount: string; count: number }[];
  aging: { bucket: string; amount: string; count: number }[];
  top_dues: { student_id: string; student_name: string; student_code: string; balance: string; invoices: number; oldest_due: string; days_overdue: number }[];
}
const money = (s: string | number) => `৳${Number(s).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

function Stat({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: 'warn' }) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className={`mt-1 text-xl font-semibold ${tone === 'warn' ? 'text-danger' : ''}`}>{value}</p>
      {note && <p className="mt-0.5 text-xs text-muted">{note}</p>}
    </div>
  );
}

/** The owner's money page: this month at a glance, six months of billed vs received, who owes for how long, and downloads. */
export function Reports({ text, fail }: { text: C; fail: (e: unknown) => void }) {
  const r = text.bill.reports;
  const [o, setO] = useState<Overview | null>(null);
  useEffect(() => { void apiFetch<Overview>('/billing/reports/overview').then(setO).catch(fail); }, [fail]);

  if (!o) return <SkeletonBlock label={text.common.loading} rows={4} className="mt-4" />;
  const t = o.totals;
  const max = Math.max(1, ...o.monthly.flatMap((m) => [Number(m.invoiced), Number(m.collected)]));
  const methodMax = Math.max(1, ...o.by_method.map((m) => Number(m.amount)));
  return (
    <div className="mt-4 grid gap-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label={r.billed} value={money(t.invoiced_this_month)} note={r.thisMonth} />
        <Stat label={r.received} value={money(t.collected_this_month)} note={t.collection_rate_pct === null ? r.thisMonth : r.rate.replace('{n}', String(t.collection_rate_pct))} />
        <Stat label={r.outstanding} value={money(t.outstanding)} note={r.invoicesOpen.replace('{n}', String(t.open_count))} />
        <Stat label={r.overdue} value={money(t.overdue)} note={r.invoicesOpen.replace('{n}', String(t.overdue_count))} tone={Number(t.overdue) > 0 ? 'warn' : undefined} />
      </div>
      {t.waiting_count > 0 && <p className="rounded-xl bg-surface-2 px-4 py-2 text-sm">{r.waiting.replace('{n}', String(t.waiting_count)).replace('{a}', money(t.waiting_check))}</p>}

      <Card>
        <h2 className="text-base font-semibold">{r.sixMonths}</h2>
        <div className="mt-3 flex items-center gap-4 text-xs text-muted">
          <span className="flex items-center gap-1.5"><i className="inline-block size-2.5 rounded-sm bg-accent" />{r.billed}</span>
          <span className="flex items-center gap-1.5"><i className="inline-block size-2.5 rounded-sm bg-success" />{r.received}</span>
        </div>
        <ul className="mt-3 grid grid-cols-6 gap-2" aria-label={r.sixMonths}>
          {o.monthly.map((m) => (
            <li key={m.month} className="flex flex-col items-center gap-1">
              <div className="flex h-36 w-full items-end justify-center gap-1" title={`${m.month}: ${money(m.invoiced)} / ${money(m.collected)}`}>
                <span className="w-1/3 rounded-t bg-accent" style={{ height: `${(Number(m.invoiced) / max) * 100}%` }} />
                <span className="w-1/3 rounded-t bg-success" style={{ height: `${(Number(m.collected) / max) * 100}%` }} />
              </div>
              <span className="text-[11px] text-muted">{m.month.slice(2)}</span>
              <span className="text-[11px]">{money(m.collected)}</span>
            </li>
          ))}
        </ul>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h2 className="text-base font-semibold">{r.ageing}</h2>
          <ul className="mt-3 grid gap-2">
            {o.aging.map((a) => (
              <li key={a.bucket} className="flex items-center justify-between rounded-xl bg-surface-2 px-3 py-2 text-sm">
                <span>{r.buckets[a.bucket] ?? a.bucket}</span><span><strong>{money(a.amount)}</strong> <span className="text-muted">· {a.count}</span></span>
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <h2 className="text-base font-semibold">{r.byMethod}</h2>
          {o.by_method.length === 0 ? <p className="empty-note mt-3">{r.nothing}</p> : (
            <ul className="mt-3 grid gap-2.5">
              {o.by_method.map((m) => (
                <li key={m.method} className="text-sm">
                  <div className="flex justify-between"><span>{text.bill.methods[m.method] ?? m.method}</span><strong>{money(m.amount)}</strong></div>
                  <div className="mt-1 h-2 rounded-full bg-surface-2"><div className="h-2 rounded-full bg-accent" style={{ width: `${(Number(m.amount) / methodMax) * 100}%` }} /></div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card>
        <h2 className="text-base font-semibold">{r.topDues}</h2>
        {o.top_dues.length === 0 ? <p className="empty-note mt-3">{r.noDues}</p> : (
          <table className="rtable mt-3 w-full text-sm">
            <thead><tr className="text-left text-muted"><th>{r.student}</th><th>{r.invoices}</th><th>{r.oldest}</th><th className="text-right">{r.balance}</th></tr></thead>
            <tbody>
              {o.top_dues.map((d) => (
                <tr key={d.student_id}>
                  <td data-label={r.student}>{d.student_name} <span className="font-mono text-xs text-muted">{d.student_code}</span></td>
                  <td data-label={r.invoices}>{d.invoices}</td>
                  <td data-label={r.oldest}>{d.oldest_due}{d.days_overdue > 0 && <span className="text-danger"> · {r.daysLate.replace('{n}', String(d.days_overdue))}</span>}</td>
                  <td data-label={r.balance} className="text-right font-semibold">{money(d.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <MoreReports text={text} fail={fail} />

      <ReportLists text={text} fail={fail} />
    </div>
  );
}
