'use client';
import { useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { downloadXlsx, printTable, type Cell } from '@/lib/export';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field } from '@/components/ui/field';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
type Kind = 'revenue-batch' | 'revenue-subject' | 'cash';
interface Shown { kind: Kind; title: string; header: string[]; rows: Cell[][]; from: string; to: string }
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
const monthStart = () => `${today().slice(0, 7)}-01`;
const names = async (path: string) => Object.fromEntries((await apiFetch<{ data: { id: string; name: string }[] }>(`${path}?limit=200`).catch(() => ({ data: [] }))).data.map((x) => [x.id, x.name]));

/** Revenue by batch / subject and the cash summary, with Excel and print (PDF) output. Every download is noted in the activity log. */
export function MoreReports({ text, fail }: { text: C; fail: (e: unknown) => void }) {
  const r = text.bill.rep2; const methods = text.bill.methods;
  const [range, setRange] = useState({ from: monthStart(), to: today() });
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<Shown | null>(null);

  async function run(kind: Kind) {
    setBusy(true);
    try {
      const q = `from=${range.from}&to=${range.to}`;
      if (kind === 'cash') {
        const d = await apiFetch<{ by_method: { method: string; received: string; refunded: string; net: string }[]; totals: { received: string; refunded: string; net: string; discounts: string; forgiven: string; billed: string } }>(`/billing/reports/cash?${q}`);
        const rows: Cell[][] = [...d.by_method.map((m) => [methods[m.method] ?? m.method, Number(m.received), Number(m.refunded), Number(m.net)] as Cell[]), [r.total, Number(d.totals.received), Number(d.totals.refunded), Number(d.totals.net)], [r.discounts, null, null, Number(d.totals.discounts)], [r.forgiven, null, null, Number(d.totals.forgiven)]];
        setShown({ kind, title: r.cash, header: [r.way, r.received, r.refunded, r.net], rows, ...range });
      } else {
        const by = kind === 'revenue-batch' ? 'batch' : 'subject';
        const [d, nm] = await Promise.all([
          apiFetch<{ rows: { id: string | null; invoices: number; billed: string; discounts: string; forgiven: string; net: string; collected: string }[] }>(`/billing/reports/revenue?${q}&by=${by}`),
          names(by === 'batch' ? '/batches' : '/subjects'),
        ]);
        const rows: Cell[][] = d.rows.map((x) => [x.id ? (nm[x.id] ?? x.id.slice(0, 8)) : r.other, x.invoices, Number(x.billed), Number(x.discounts), Number(x.forgiven), Number(x.net), Number(x.collected)]);
        setShown({ kind, title: by === 'batch' ? r.byBatch : r.bySubject, header: [by === 'batch' ? r.batch : r.subject, r.invoices, r.billed, r.discounts, r.forgiven, r.net, r.collected], rows, ...range });
      }
    } catch (e) { fail(e); } finally { setBusy(false); }
  }
  const note = (format: 'xlsx' | 'print') => shown && void apiFetch('/billing/reports/exported', { method: 'POST', body: { report: shown.kind, rows: shown.rows.length, format } }).catch(() => {});
  async function xlsx() { if (!shown) return; try { await downloadXlsx(`${shown.kind}-${shown.from}_${shown.to}.xlsx`, shown.title.slice(0, 30), shown.header, shown.rows); note('xlsx'); } catch (e) { fail(e); } }
  function print() { if (!shown) return; if (!printTable(shown.title, `${shown.from} → ${shown.to}`, shown.header, shown.rows)) fail(new Error(r.popup)); else note('print'); }

  return (
    <div id="more-reports"><Card>
      <h2 className="text-base font-semibold">{r.title}</h2>
      <p className="mt-1 text-sm text-muted">{r.hint}</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field id="mr-from" label={r.from} type="date" max={range.to} value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
        <Field id="mr-to" label={r.to} type="date" min={range.from} max={today()} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" variant="secondary" disabled={busy} onClick={() => void run('revenue-batch')}>{r.byBatch}</Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => void run('revenue-subject')}>{r.bySubject}</Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => void run('cash')}>{r.cash}</Button>
      </div>
      {shown && (
        <div id="mr-result" className="mt-4">
          <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-medium">{shown.title} · {shown.from} → {shown.to}</p>
            <span className="inline-flex gap-2"><Button type="button" variant="ghost" className="h-8 px-3" onClick={() => void xlsx()}>{r.excel}</Button><Button type="button" variant="ghost" className="h-8 px-3" onClick={print}>{r.print}</Button></span></div>
          {shown.rows.length === 0 ? <p className="mt-2 text-sm text-muted">{r.none}</p> : (
            <div className="mt-2 overflow-x-auto"><table className="rtable w-full text-sm"><thead><tr>{shown.header.map((h) => <th key={h} className="px-3 py-2 text-left font-medium text-muted">{h}</th>)}</tr></thead>
              <tbody>{shown.rows.map((row, i) => <tr key={i} className="border-t border-line">{row.map((v, k) => <td key={k} className={`px-3 py-2 ${typeof v === 'number' ? 'tabular-nums' : ''}`} data-label={shown.header[k]}>{v === null ? '' : typeof v === 'number' && k > 0 ? v.toLocaleString('en-US', { maximumFractionDigits: 2 }) : v}</td>)}</tr>)}</tbody></table></div>
          )}
        </div>
      )}
    </Card></div>
  );
}
