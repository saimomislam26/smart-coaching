'use client';
import { ShowMore } from '@/components/ui/pager';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ask } from '@/components/ui/dialog';
import { SkeletonBlock } from '../ui/skeleton';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
type Act = (fn: () => Promise<string>) => Promise<boolean>;
interface Req { id: string; invoice_no: string; student_name: string; student_code: string; amount: string; invoice_balance: string; reason: string; status: string; decision_note: string | null; requested_at: string }

/** Forgiving a fee can be asked for by one person and agreed to (or refused) by another. */
export function Waivers({ text, act, busy, fail }: { text: C; act: Act; busy: boolean; fail: (e: unknown) => void }) {
  const w = text.bill.waivers;
  const [nReq, setNReq] = useState(5); const [nDone, setNDone] = useState(5);
  const [rows, setRows] = useState<Req[] | null>(null); const [done, setDone] = useState<Req[]>([]);
  const load = useCallback(async () => {
    try {
      const [a, b] = await Promise.all([apiFetch<{ data: Req[] }>('/billing/waiver-requests'), apiFetch<{ data: Req[] }>('/billing/waiver-requests?status=decided')]);
      setRows(a.data); setDone(b.data);
    } catch (e) { fail(e); }
  }, [fail]);
  useEffect(() => { void load(); }, [load]);
  const decide = async (fn: () => Promise<string>) => { if (await act(fn)) await load(); };
  async function refuse(r: Req) {
    const a = await ask({ title: w.reject, message: `${r.student_name} · ${r.invoice_no}`, confirm: w.reject, danger: true, fields: [{ name: 'reason', label: w.why, minLength: 3, maxLength: 300 }] });
    if (a) await decide(async () => { await apiFetch(`/billing/waiver-requests/${r.id}/reject`, { method: 'POST', body: { reason: a.reason } }); return w.rejected; });
  }
  if (!rows) return <SkeletonBlock label={text.common.loading} rows={4} className="mt-4" />;
  return (
    <div className="mt-4 grid gap-3">
      <p className="text-sm text-muted">{w.hint}</p>
      {rows.length === 0 ? <Card><p className="empty-note">{w.none}</p></Card> : rows.slice(0, nReq).map((r) => (
        <Card key={r.id}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="font-medium">{r.student_name} <span className="font-mono text-xs text-muted">{r.student_code}</span></p>
              <p className="text-sm text-muted">{r.invoice_no} · {w.owes.replace('{b}', r.invoice_balance)}</p>
              <p className="mt-1 text-sm">{w.asks.replace('{a}', r.amount)} — “{r.reason}”</p>
              <p className="text-xs text-muted">{r.requested_at}</p>
            </div>
            <div className="flex gap-2">
              <Button type="button" disabled={busy} onClick={() => void decide(async () => { await apiFetch(`/billing/waiver-requests/${r.id}/approve`, { method: 'POST', body: {} }); return w.approved; })}>{w.approve}</Button>
              <Button type="button" variant="secondary" disabled={busy} onClick={() => void refuse(r)}>{w.reject}</Button>
            </div>
          </div>
        </Card>
      ))}
      <ShowMore shown={nReq} total={rows.length} step={5} onMore={setNReq} label={text.common.pg.showMore} />
      {done.length > 0 && (
        <details className="rounded-2xl border border-line p-3 text-sm">
          <summary className="cursor-pointer text-muted">{w.history}</summary>
          <ul className="mt-2 grid gap-1.5">
            {done.slice(0, nDone).map((r) => <li key={r.id}>{r.student_name} · {r.invoice_no} · ৳{r.amount} · <strong>{r.status === 'approved' ? w.approvedTag : w.rejectedTag}</strong>{r.decision_note ? ` — ${r.decision_note}` : ''}</li>)}
          </ul>
          <ShowMore shown={nDone} total={done.length} step={5} onMore={setNDone} label={text.common.pg.showMore} />
        </details>
      )}
    </div>
  );
}
