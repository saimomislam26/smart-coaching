'use client';
import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { Card } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import type { Paged } from './common';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
interface Stu { id: string; name: string; student_code?: string }
interface Line { fee: string; cycle: string; already_billed: boolean; amount: string; discounts: { name: string; amount: string }[]; total: string }
interface Preview { student_name: string; month: string; items: Line[]; subtotal: string; discount_total: string; total: string }

/** What a student would pay this month after discounts, before any invoice is made. Nothing is saved. */
export function PricePreview({ text, onError }: { text: C; onError: (m: string) => void }) {
  const p = text.bill.pv;
  const [q, setQ] = useState(''); const [found, setFound] = useState<Stu[]>([]); const [data, setData] = useState<Preview | null>(null);
  useEffect(() => {
    if (q.trim().length < 2) { setFound([]); return; }
    const h = setTimeout(() => { apiFetch<Paged<Stu>>(`/students?status=active&limit=6&q=${encodeURIComponent(q.trim())}`).then((r) => setFound(r.data)).catch(() => setFound([])); }, 250);
    return () => clearTimeout(h);
  }, [q]);
  async function choose(s: Stu) {
    setQ(''); setFound([]);
    try { setData(await apiFetch<Preview>(`/billing/students/${s.id}/fee-preview`)); } catch { onError(p.failed); }
  }
  return (
    <Card className="mt-6">
      <h2 className="font-medium">{p.title}</h2>
      <p className="mt-1 text-sm text-muted">{p.hint}</p>
      <div className="mt-3 max-w-sm">
        <Field id="pv-search" label={p.search} value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
        {found.length > 0 && <ul className="mt-1 divide-y divide-line rounded-xl border border-line bg-surface text-sm">{found.map((s) => <li key={s.id}><button type="button" className="w-full px-3 py-2 text-left hover:bg-surface-2" onClick={() => void choose(s)}>{s.name}{s.student_code ? ` · ${s.student_code}` : ''}</button></li>)}</ul>}
      </div>
      {data && (
        <div id="pv-result" className="mt-4 text-sm">
          <p className="font-medium">{data.student_name} · {data.month}</p>
          {data.items.length === 0 ? <p className="mt-2 text-muted">{p.none}</p> : (
            <ul className="mt-2 divide-y divide-line">
              {data.items.map((l, i) => (
                <li key={i} className="py-2">
                  <div className="flex justify-between gap-3"><span>{l.fee}{l.already_billed && <span className="ml-2 text-muted">({p.billed})</span>}</span><span>৳{l.amount}</span></div>
                  {l.discounts.map((d, k) => <div key={k} className="flex justify-between gap-3 text-success"><span>− {d.name}</span><span>−৳{d.amount}</span></div>)}
                </li>
              ))}
            </ul>
          )}
          <div className="mt-2 flex justify-between border-t border-line pt-2 font-medium"><span>{p.total}</span><span>৳{data.total}</span></div>
          {Number(data.discount_total) > 0 && <p className="text-muted">{p.saves.replace('{n}', data.discount_total)}</p>}
        </div>
      )}
    </Card>
  );
}
