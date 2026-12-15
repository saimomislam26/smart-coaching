'use client';
import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { printGroupReceipt, type GroupReceipt } from '@/lib/print-invoice';
import { input, type Paged } from './common';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
type Act = (fn: () => Promise<string>) => Promise<boolean>;
interface Stu { id: string; name: string; student_code?: string }
interface Inv { id: string; invoice_no: string; description: string; due_date: string; balance: string; pending_total: string }
const METHODS = ['cash', 'bkash', 'nagad', 'rocket', 'bank_transfer'];
const open = (i: Inv) => Math.max(0, Math.round((Number(i.balance) - Number(i.pending_total)) * 100));

/** Money that covers several invoices of one student at once (the family pays a few months together). */
export function PayMany({ text, act, busy, centerName, onError }: { text: C; act: Act; busy: boolean; centerName: string; onError: (m: string) => void }) {
  const g = text.bill.group;
  const [q, setQ] = useState(''); const [found, setFound] = useState<Stu[]>([]); const [stu, setStu] = useState<Stu | null>(null);
  const [invs, setInvs] = useState<Inv[]>([]); const [picked, setPicked] = useState<string[]>([]);
  const [f, setF] = useState({ amount: '', method: 'cash', ref: '', phone: '', key: crypto.randomUUID() });
  const [last, setLast] = useState<string | null>(null);
  useEffect(() => {
    if (q.trim().length < 2) { setFound([]); return; }
    const h = setTimeout(() => { apiFetch<Paged<Stu>>(`/students?status=active&limit=8&q=${encodeURIComponent(q.trim())}`).then((r) => setFound(r.data)).catch(() => setFound([])); }, 250);
    return () => clearTimeout(h);
  }, [q]);
  async function choose(s: Stu) {
    setStu(s); setQ(''); setFound([]); setLast(null);
    const r = await apiFetch<Paged<Inv>>(`/billing/invoices?student_id=${s.id}&status=unpaid&limit=100`).catch(() => null);
    const list = (r?.data ?? []).filter((i) => open(i) > 0).sort((a, b) => a.due_date.localeCompare(b.due_date));
    setInvs(list); setPicked(list.map((i) => i.id));
    setF((x) => ({ ...x, amount: (list.reduce((n, i) => n + open(i), 0) / 100).toFixed(2), key: crypto.randomUUID() }));
  }
  const toggle = (i: Inv, on: boolean) => {
    const next = on ? [...picked, i.id] : picked.filter((x) => x !== i.id);
    setPicked(next); setF((x) => ({ ...x, amount: (invs.filter((v) => next.includes(v.id)).reduce((n, v) => n + open(v), 0) / 100).toFixed(2) }));
  };
  const needsRef = f.method !== 'cash';
  const ready = stu && picked.length > 0 && Number(f.amount) > 0 && (!needsRef || f.ref.trim().length >= 3);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!stu) return;
    await act(async () => {
      const r = await apiFetch<{ group_id: string; total: string; payments: unknown[]; status: string }>('/billing/payments/group', {
        method: 'POST', body: { student_id: stu.id, amount: f.amount, method: f.method, invoice_ids: picked, ...(needsRef ? { transaction_ref: f.ref.trim() } : {}), ...(f.phone.trim() ? { payer_phone: f.phone.trim() } : {}), idempotency_key: f.key },
      });
      setLast(r.status === 'completed' ? r.group_id : null);
      const left = invs.filter((i) => !picked.includes(i.id));
      setInvs(left); setPicked(left.map((i) => i.id)); setF((x) => ({ ...x, amount: (left.reduce((n, i) => n + open(i), 0) / 100).toFixed(2), ref: '', key: crypto.randomUUID() }));
      return (r.status === 'completed' ? g.done : g.waiting).replace('{a}', r.total).replace('{n}', String(r.payments.length));
    });
  }
  async function print() {
    if (!last) return;
    try {
      const d = await apiFetch<GroupReceipt>(`/billing/payments/groups/${last}/receipt`);
      const b = text.bill;
      if (!printGroupReceipt(centerName, d, { receipt: b.receipt, student: b.student, method: b.printInv.method, transaction: b.ref, date: b.date, invoice: b.invoiceNo, item: b.printInv.item, amount: b.printInv.amount, stillDue: b.stillDue, total: b.printInv.total, methods: b.printInv.methods })) onError(b.popupBlocked);
    } catch { onError(text.errors.UNKNOWN); }
  }

  return (
    <Card className="mt-4">
      <p className="text-sm text-muted">{g.hint}</p>
      {!stu ? (
        <div className="mt-3 grid gap-2">
          <input id="pm-search" aria-label={g.search} placeholder={g.search} className={`${input} h-11`} value={q} onChange={(e) => setQ(e.target.value)} />
          <ul className="grid gap-1">{found.map((s) => <li key={s.id}><button type="button" className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-surface-2" onClick={() => void choose(s)}>{s.name} <span className="font-mono text-xs text-muted">{s.student_code}</span></button></li>)}</ul>
        </div>
      ) : (
        <form onSubmit={submit} className="mt-3 grid gap-3">
          <p className="flex items-center justify-between text-sm"><span><strong>{stu.name}</strong> <span className="font-mono text-xs text-muted">{stu.student_code}</span></span><Button type="button" variant="ghost" className="h-8 px-3" onClick={() => { setStu(null); setInvs([]); setLast(null); }}>{g.change}</Button></p>
          {invs.length === 0 ? <p className="empty-note">{g.none}</p> : (
            <>
              <ul className="rounded-xl border border-line p-1">
                {invs.map((i) => (
                  <li key={i.id}><label className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-surface-2"><input type="checkbox" checked={picked.includes(i.id)} onChange={(e) => toggle(i, e.target.checked)} />
                    <span className="min-w-0 flex-1 truncate">{i.description} <span className="text-xs text-muted">{i.invoice_no} · {text.bill.dueOn} {i.due_date}</span></span><strong className="tabular-nums">৳{(open(i) / 100).toFixed(2)}</strong></label></li>
                ))}
              </ul>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field id="pm-amount" label={g.amount} inputMode="decimal" pattern="\d{1,8}(\.\d{1,2})?" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required />
                <label htmlFor="pm-method" className="grid gap-1.5 text-sm"><span className="text-muted">{text.bill.printInv.method}</span>
                  <select id="pm-method" className={`${input} h-11`} value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>{METHODS.map((m) => <option key={m} value={m}>{text.bill.methods[m]}</option>)}</select></label>
                {needsRef && <Field id="pm-ref" label={g.ref} value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} required minLength={3} maxLength={60} />}
                {needsRef && <Field id="pm-phone" label={g.phone} inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />}
              </div>
              <p className="text-xs text-muted">{g.order}</p>
              <div><Button type="submit" disabled={busy || !ready}>{g.take}</Button></div>
            </>
          )}
          {last && <div><Button type="button" variant="secondary" onClick={() => void print()}>{g.print}</Button></div>}
        </form>
      )}
    </Card>
  );
}
