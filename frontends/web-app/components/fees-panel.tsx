'use client';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, apiFetch } from '@/lib/auth-client';
import { Button } from './ui/button';
import { Card } from './ui/card';
import { Field } from './ui/field';
import { Icon } from './ui/icon';
import { Pager } from './ui/pager';

import { printInvoice, type InvoiceDetail } from '@/lib/print-invoice';
export type FeeText = typeof import('@/lib/i18n').dictionaries.en.feesp;
interface Invoice { id: string; invoice_no: string; student_name: string; description: string; due_date: string; total: string; balance: string; pending_total: string; status: string; overdue: boolean; discount_total: string; late_fee_total: string; waiver_total: string }
interface Payment { id: string; invoice_no: string; amount: string; method: string; transaction_ref: string | null; status: string; receipt_no: string | null; verification_note: string | null }
interface PageMeta { page: number; limit: number; has_more: boolean }
interface Mine { students?: { id: string; name: string }[]; total_due: string; invoices: Invoice[]; invoices_meta?: PageMeta; payments: Payment[]; payments_meta?: PageMeta; pay_to: Record<string, string | null>; online?: { available: boolean; test_mode: boolean } }
interface Receipt { receipt_no: string; issued_at: string; student_name: string; student_code: string; invoice_no: string; description: string; amount: string; method: string; status: string; transaction_ref: string | null; invoice_balance: string }
// Online payment (SSLCommerz) is built but hidden for now: set to true to show the "Pay online" button
const SHOW_ONLINE = false;
const METHODS = ['bkash', 'nagad', 'rocket', 'bank_transfer'];
const input = 'h-11 rounded-xl border border-line bg-surface px-3 text-sm';

/** A student's or guardian's fees: what is due, where to send the money, reporting a payment, and receipts. */
export function FeesPanel({ t, pn, locale, centerName }: { t: FeeText; pn: { prev: string; next: string; page: string }; locale: string; centerName: string }) {
  const [ip, setIp] = useState(1); const [pp, setPp] = useState(1);
  const [data, setData] = useState<Mine | null>(null);
  const [pay, setPay] = useState<{ invoice: Invoice; amount: string; method: string; ref: string; key: string } | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [promo, setPromo] = useState({ student: '', code: '' });
  const [next, setNext] = useState<{ name: string; total: string; discount_total: string }[]>([]);
  const msg = useCallback((e: unknown) => (t.errors as Record<string, string>)[e instanceof ApiError ? e.code : 'UNKNOWN'] ?? t.errors.UNKNOWN, [t]);
  // bills and payments come 5 at a time; the amount due is summed by the server over all of them
  const load = useCallback(() => apiFetch<Mine>(`/billing/me/fees?limit=5&invoices_page=${ip}&payments_page=${pp}`).then(setData).catch((e) => setNote({ ok: false, text: msg(e) })), [msg, ip, pp]);
  useEffect(() => { void load(); }, [load]);
  // what the next bill will be after discounts (a code just entered shows here at once)
  useEffect(() => {
    const list = data?.students ?? [];
    void Promise.all(list.map((s) => apiFetch<{ student_name: string; total: string; discount_total: string }>(`/billing/me/fee-preview?student_id=${s.id}`).catch(() => null))).then((r) => setNext(r.filter((x): x is NonNullable<typeof x> => !!x && Number(x.total) > 0).map((x) => ({ name: x.student_name, total: x.total, discount_total: x.discount_total }))));
  }, [data?.students, data?.invoices]);
  // back from SSLCommerz: say what happened, once
  useEffect(() => {
    const url = new URL(window.location.href);
    const result = url.searchParams.get('payment') as keyof FeeText['returned'] | null;
    if (!result || !(result in t.returned)) return;
    setNote({ ok: result === 'success' || result === 'checking', text: t.returned[result] });
    url.searchParams.delete('payment'); window.history.replaceState(null, '', url);
    document.getElementById('fees')?.scrollIntoView();
  }, [t]);

  async function payOnline(invoice: Invoice) {
    setBusy(true); setNote(null);
    try {
      const r = await apiFetch<{ redirect_url: string }>('/billing/online-payments/initiate', { method: 'POST', body: { invoice_id: invoice.id } });
      window.location.assign(r.redirect_url);                      // the SSLCommerz page; it sends the person back here
    } catch (err) { setNote({ ok: false, text: msg(err) }); setBusy(false); }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!pay) return;
    setBusy(true); setNote(null);
    try {
      await apiFetch('/billing/me/payments', { method: 'POST', body: { invoice_id: pay.invoice.id, amount: pay.amount, method: pay.method, transaction_ref: pay.ref, idempotency_key: pay.key } });
      setPay(null); setNote({ ok: true, text: t.sent }); await load();
    } catch (err) { setNote({ ok: false, text: msg(err) }); } finally { setBusy(false); }
  }

  const accounts = Object.entries(data?.pay_to ?? {}).filter(([, v]) => v) as [string, string][];
  return (
    <Card>
      <div id="fees" className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold"><Icon name="wallet" className="h-[18px] w-[18px] text-accent" />{t.title}</h3>
      </div>
      {data && <div className={'mt-3 flex items-center justify-between gap-3 rounded-xl px-4 py-3 ' + (Number(data.total_due) > 0 ? 'bg-warn/10' : 'bg-success/10')}><span className="text-sm text-muted">{t.totalDue}</span><strong id="total-due" className={'text-2xl tabular-nums ' + (Number(data.total_due) > 0 ? 'text-fg' : 'text-success')}>৳{data.total_due}</strong></div>}
      {note && <p role={note.ok ? 'status' : 'alert'} className={`mt-3 rounded-lg border px-3 py-2 text-sm ${note.ok ? 'border-success/30 bg-success/10 text-success' : 'border-danger/30 bg-danger/10 text-danger'}`}>{note.text}</p>}

      {data?.students && data.students.length > 0 && (
        <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); setBusy(true); setNote(null); const sid = promo.student || data.students![0].id; void apiFetch<{ name: string }>('/billing/me/promo', { method: 'POST', body: { student_id: sid, code: promo.code.trim() } }).then((r) => { setNote({ ok: true, text: t.promoDone.replace('{name}', r.name) }); setPromo({ ...promo, code: '' }); }).catch((err) => setNote({ ok: false, text: msg(err) })).finally(() => setBusy(false)); }}>
          {data.students.length > 1 && <select aria-label={t.promoFor} className={input} value={promo.student || data.students[0].id} onChange={(e) => setPromo({ ...promo, student: e.target.value })}>{data.students.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}
          <input id="promo-code" aria-label={t.promoTitle} placeholder={t.promoTitle} className={`${input} w-44`} value={promo.code} onChange={(e) => setPromo({ ...promo, code: e.target.value })} minLength={3} maxLength={20} required />
          <Button type="submit" variant="secondary" disabled={busy || promo.code.trim().length < 3}>{t.promoApply}</Button>
        </form>
      )}
      {next.length > 0 && <ul id="next-bill" className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-1 text-sm text-muted">{next.map((n) => <li key={n.name}>{t.nextBill.replace('{name}', n.name).replace('{n}', n.total)}{Number(n.discount_total) > 0 ? ` · ${t.nextSaves.replace('{n}', n.discount_total)}` : ''}</li>)}</ul>}
      {data && data.invoices.length === 0 && <p className="mt-3 text-sm text-muted">{t.none}</p>}
      <ul className="mt-3 grid gap-2">
        {data?.invoices.map((i) => {
          const open = Number(i.balance) - Number(i.pending_total);
          return (
            <li key={i.id} className={'rounded-xl border border-line border-l-4 p-4 text-sm ' + (i.status === 'paid' ? 'border-l-success' : i.overdue ? 'border-l-danger' : 'border-l-warn')}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <span className="min-w-0"><span className="block font-semibold">{i.description}</span><span className="block text-xs text-muted">{i.student_name} · {i.invoice_no}</span><span className="block text-xs text-muted">{t.dueOn} {i.due_date}</span></span>
                <span className="text-right"><span className="block text-xl font-semibold tabular-nums">৳{i.status === 'paid' ? i.total : i.balance}</span>
                  <span className={'mt-1 inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ' + (i.status === 'paid' ? 'bg-success/10 text-success' : i.overdue ? 'bg-danger/10 text-danger' : 'bg-surface-2 text-muted')}>{i.status === 'paid' ? t.paid : i.overdue ? t.overdue : t.unpaid}</span></span>
              </div>
              {[[t.discount, i.discount_total], [t.lateFee, i.late_fee_total], [t.waived, i.waiver_total]].filter(([, v]) => Number(v) > 0).map(([l, v]) => <span key={l} className="mr-3 text-xs text-muted">{l}: ৳{v}</span>)}
              {Number(i.pending_total) > 0 && <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-2.5 py-0.5 text-xs font-medium text-accent"><Icon name="clock" className="h-3.5 w-3.5" />{t.checking}: ৳{i.pending_total}</p>}
              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
              <Button type="button" variant="ghost" className="order-last ml-auto h-9 gap-1.5 px-3 text-muted" onClick={() => void apiFetch<InvoiceDetail>(`/billing/me/invoices/${i.id}`).then((d) => { if (!printInvoice(centerName, d, t.printInv)) setNote({ ok: false, text: t.popupBlocked }); }).catch((e) => setNote({ ok: false, text: msg(e) }))}><Icon name="file" className="h-4 w-4" />{t.printBtn}</Button>
              {i.status !== 'paid' && open > 0 && SHOW_ONLINE && data.online?.available && <Button type="button" disabled={busy} onClick={() => void payOnline(i)}>{t.payOnline} ৳{open.toFixed(2)}{data.online.test_mode ? ` (${t.testMode})` : ''}</Button>}
              {i.status !== 'paid' && open > 0 && pay?.invoice.id !== i.id && <Button type="button" variant="secondary" onClick={() => { setPay({ invoice: i, amount: open.toFixed(2), method: 'bkash', ref: '', key: crypto.randomUUID() }); setNote(null); }}>{t.iPaid}</Button>}
              </div>
              {pay?.invoice.id === i.id && (
                <div className="mt-3 border-t border-line pt-3">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted">{t.sendTo}</p>
                  {accounts.length ? <dl className="mt-1 grid gap-1">{accounts.map(([k, v]) => <div key={k} className="flex flex-wrap gap-2"><dt className="text-muted">{t.accountNames[k as keyof FeeText['accountNames']]}:</dt><dd className="font-medium">{v}</dd></div>)}</dl> : <p className="mt-1 text-muted">{t.noAccounts}</p>}
                  <form onSubmit={submit} className="mt-3 grid gap-3 sm:grid-cols-3">
                    <label className="grid gap-1.5 text-sm"><span className="text-muted">{t.method}</span><select id="fee-method" className={input} value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}>{METHODS.map((m) => <option key={m} value={m}>{t.methods[m as keyof FeeText['methods']]}</option>)}</select></label>
                    <Field id="fee-amount" label={t.amount} value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} required inputMode="decimal" pattern="\d{1,8}(\.\d{1,2})?" />
                    <Field id="fee-ref" label={t.ref} value={pay.ref} onChange={(e) => setPay({ ...pay, ref: e.target.value })} required maxLength={60} />
                    <div className="flex gap-2 sm:col-span-3"><Button type="submit" disabled={busy}>{t.send}</Button><Button type="button" variant="secondary" onClick={() => setPay(null)}>{t.cancel}</Button></div>
                  </form>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <Pager page={ip} hasMore={!!data?.invoices_meta?.has_more} onPage={setIp} text={pn} />

      {data && (data.payments.length > 0 || pp > 1) && (
        <>
          <p className="mt-6 text-xs font-medium uppercase tracking-wide text-muted">{t.history}</p>
          <ul className="mt-2 grid gap-2 text-sm">
            {data.payments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line px-3 py-2.5">
                <span><span className="font-semibold tabular-nums">৳{p.amount}</span> · {t.methods[p.method as keyof FeeText['methods']] ?? (p.method === 'sslcommerz' ? t.onlineName : t.cash)}{p.transaction_ref ? ` · ${p.transaction_ref}` : ''}
                  <span className="block text-xs text-muted">{p.invoice_no} · {p.status === 'completed' ? t.accepted : p.status === 'partially_refunded' ? t.partRefunded : p.status === 'pending_verification' ? t.checking : p.status === 'cancelled' ? t.cancelled : p.status === 'refunded' ? t.refunded : t.notAccepted}{p.status !== 'completed' && p.status !== 'partially_refunded' && p.verification_note ? `: ${p.verification_note}` : ''}</span></span>
                {p.receipt_no && <button type="button" className="text-xs text-accent hover:underline" onClick={() => apiFetch<Receipt>(`/billing/me/payments/${p.id}/receipt`).then(setReceipt).catch((e) => setNote({ ok: false, text: msg(e) }))}>{t.receipt} {p.receipt_no}</button>}
              </li>
            ))}
          </ul>
          <Pager page={pp} hasMore={!!data.payments_meta?.has_more} onPage={setPp} text={pn} />
        </>
      )}

      {receipt && (
        <div className="print-receipt mt-4 rounded-xl border border-line bg-surface p-4 text-sm">
          <style>{'@media print { body * { visibility: hidden } .print-receipt, .print-receipt * { visibility: visible } .print-receipt { position: absolute; left: 0; top: 0; width: 100% } .no-print { display: none !important } }'}</style>
          <p className="font-semibold">{centerName}</p>
          <p className="text-base font-semibold">{t.receipt} {receipt.receipt_no}</p>
          <p>{new Date(receipt.issued_at).toLocaleString(locale === 'bn' ? 'bn-BD' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Dhaka' })}</p>
          {receipt.status !== 'completed' && <p className="font-semibold text-danger">{receipt.status === 'refunded' ? t.refunded : receipt.status === 'partially_refunded' ? t.partRefunded : t.cancelled}</p>}
          <p>{receipt.student_name} ({receipt.student_code})</p>
          <p>{receipt.invoice_no} — {receipt.description}</p>
          <p>{t.methods[receipt.method as keyof FeeText['methods']] ?? (receipt.method === 'sslcommerz' ? t.onlineName : t.cash)}{receipt.transaction_ref ? ` · ${receipt.transaction_ref}` : ''}</p>
          <p className="mt-2 text-lg font-semibold">৳{receipt.amount}</p>
          <p>{t.stillDue}: ৳{receipt.invoice_balance}</p>
          <div className="no-print mt-3 flex gap-2"><Button type="button" onClick={() => window.print()}>{t.print}</Button><Button type="button" variant="secondary" onClick={() => setReceipt(null)}>{t.cancel}</Button></div>
        </div>
      )}
    </Card>
  );
}
