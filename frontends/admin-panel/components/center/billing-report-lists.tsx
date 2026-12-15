'use client';
import { useCallback, useEffect, useState } from 'react';
import { apiBlob, apiFetch } from '@/lib/auth-client';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Pager } from '@/components/ui/pager';
import { Field } from '@/components/ui/field';
import { input } from './common';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
interface Meta { page: number; limit: number; total: number; total_capped?: boolean; has_more?: boolean }
interface Due { invoice_no: string; student_name: string | null; student_code: string | null; description: string | null; due_date: string; balance: string; days_overdue: number }
interface Got { payment_no: string; date: string; student_name: string | null; student_code: string | null; method: string; amount: string; refunded: string; status: string }
const SIZE = 10;
const money = (s: string | number) => `৳${Number(s).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const todayStr = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
const firstOfMonth = () => `${todayStr().slice(0, 7)}-01`;
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));

async function save(path: string, fail: (e: unknown) => void) {
  try { const { blob, filename } = await apiBlob(path); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url); }
  catch (e) { fail(e); }
}

/** Two lists the owner works from every day, read 10 rows at a time from the server: who still owes, and payments received in a period. Search, page and download. */
export function ReportLists({ text, fail }: { text: C; fail: (e: unknown) => void }) {
  const r = text.bill.reports; const pg = text.common.pg;
  // ---- who owes
  const [dq, setDq] = useState(''); const [dp, setDp] = useState(1);
  const [dues, setDues] = useState<{ data: Due[]; meta: Meta; total: string } | null>(null);
  useEffect(() => {
    let alive = true;
    const h = setTimeout(() => { apiFetch<{ data: Due[]; meta: Meta; total: string }>(`/billing/reports/dues?limit=${SIZE}&page=${dp}${dq.trim() ? `&q=${encodeURIComponent(dq.trim())}` : ''}`).then((x) => { if (alive) setDues(x); }).catch(fail); }, dq ? 250 : 0);
    return () => { alive = false; clearTimeout(h); };
  }, [dq, dp, fail]);
  // ---- payments received
  const [range, setRange] = useState({ from: firstOfMonth(), to: todayStr() });
  const [gq, setGq] = useState(''); const [gp, setGp] = useState(1);
  const [got, setGot] = useState<{ data: Got[]; meta: Meta; total: string } | null>(null);
  const loadGot = useCallback(() => {
    if (!range.from || !range.to || range.from > range.to) return () => undefined;
    let alive = true;
    const h = setTimeout(() => { apiFetch<{ data: Got[]; meta: Meta; total: string }>(`/billing/reports/collections?from=${range.from}&to=${range.to}&limit=${SIZE}&page=${gp}${gq.trim() ? `&q=${encodeURIComponent(gq.trim())}` : ''}`).then((x) => { if (alive) setGot(x); }).catch(fail); }, gq ? 250 : 0);
    return () => { alive = false; clearTimeout(h); };
  }, [range, gq, gp, fail]);
  useEffect(() => loadGot(), [loadGot]);

  const count = (m: Meta) => `${m.total}${m.total_capped ? '+' : ''}`;
  return (
    <div className="grid gap-4">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><h2 className="text-base font-semibold">{r.owesTitle}</h2>{dues && <p className="text-xs text-muted" id="owes-total">{fill(r.listTotal, { n: count(dues.meta), amount: money(dues.total) })}</p>}</div>
          <Button type="button" variant="secondary" className="h-9" onClick={() => void save('/billing/reports/dues/export', fail)}>{r.dlDues}</Button>
        </div>
        <input type="search" id="owes-search" aria-label={r.search} placeholder={r.search} className={`${input} mt-3 h-10 w-full max-w-sm`} value={dq} onChange={(e) => { setDp(1); setDq(e.target.value); }} />
        {dues && dues.data.length === 0 ? <p className="empty-note mt-3">{dq ? pg.noMatch : r.noDues}</p> : (
          <table className="mt-3 w-full text-left text-sm responsive-table" id="owes-table">
            <thead className="border-b border-line text-xs text-muted"><tr>{[r.colStudent, r.colInvoice, r.colDue, r.colBalance].map((h) => <th key={h} className="py-2 pr-3 font-medium">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-line">
              {(dues?.data ?? []).map((d) => (
                <tr key={d.invoice_no}>
                  <td data-label={r.colStudent} className="py-2 pr-3">{d.student_name ?? '—'} <span className="font-mono text-xs text-muted">{d.student_code}</span></td>
                  <td data-label={r.colInvoice} className="py-2 pr-3 font-mono text-xs">{d.invoice_no}</td>
                  <td data-label={r.colDue} className="py-2 pr-3 tabular-nums">{d.due_date}{d.days_overdue > 0 && <span className="ml-1 text-xs text-danger">+{d.days_overdue}d</span>}</td>
                  <td data-label={r.colBalance} className="py-2 tabular-nums">{money(d.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {dues && <Pager page={dp} hasMore={!!dues.meta.has_more} total={dues.meta.total} size={SIZE} capped={dues.meta.total_capped} onPage={setDp} text={pg} />}
      </Card>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><h2 className="text-base font-semibold">{r.receivedTitle}</h2>{got && <p className="text-xs text-muted" id="received-total">{fill(r.listTotal, { n: count(got.meta), amount: money(got.total) })}</p>}</div>
          <Button type="button" variant="secondary" className="h-9" disabled={!range.from || !range.to || range.from > range.to} onClick={() => void save(`/billing/reports/collections/export?from=${range.from}&to=${range.to}`, fail)}>{r.dlCollections}</Button>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_2fr] sm:items-end">
          <Field id="rp-from" label={r.from} type="date" max={range.to} value={range.from} onChange={(e) => { setGp(1); setRange({ ...range, from: e.target.value }); }} />
          <Field id="rp-to" label={r.to} type="date" min={range.from} max={todayStr()} value={range.to} onChange={(e) => { setGp(1); setRange({ ...range, to: e.target.value }); }} />
          <input type="search" id="received-search" aria-label={r.search} placeholder={r.search} className={`${input} h-11 w-full`} value={gq} onChange={(e) => { setGp(1); setGq(e.target.value); }} />
        </div>
        {got && got.data.length === 0 ? <p className="empty-note mt-3">{gq ? pg.noMatch : r.nothing}</p> : (
          <table className="mt-3 w-full text-left text-sm responsive-table" id="received-table">
            <thead className="border-b border-line text-xs text-muted"><tr>{[r.colDate, r.colStudent, r.colMethod, r.colAmount].map((h) => <th key={h} className="py-2 pr-3 font-medium">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-line">
              {(got?.data ?? []).map((p) => (
                <tr key={p.payment_no}>
                  <td data-label={r.colDate} className="py-2 pr-3 tabular-nums">{p.date}</td>
                  <td data-label={r.colStudent} className="py-2 pr-3">{p.student_name ?? '—'} <span className="font-mono text-xs text-muted">{p.student_code}</span></td>
                  <td data-label={r.colMethod} className="py-2 pr-3">{p.method}</td>
                  <td data-label={r.colAmount} className="py-2 tabular-nums">{money(Number(p.amount) - Number(p.refunded))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {got && <Pager page={gp} hasMore={!!got.meta.has_more} total={got.meta.total} size={SIZE} capped={got.meta.total_capped} onPage={setGp} text={pg} />}
      </Card>
    </div>
  );
}
