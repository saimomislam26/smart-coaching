'use client';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Avatar, Card, Pill } from '@/components/ui/card';
import { RowMenu } from '@/components/ui/row-menu';
import { ask, type DialogField } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { IconChip } from '@/components/ui/icon';
import { errorText, input, type Paged } from './common';
import { PickSelect } from './pick-select';
import { Pager } from '../ui/pager';
import { Automatic, Discounts } from './billing-extras';
import { OnlinePayment } from './billing-online';
import { OneOffFee } from './billing-oneoff';
import { Reports } from './billing-reports';
import { Waivers } from './billing-waivers';
import { PricePreview } from './billing-preview';
import { PayMany } from './billing-grouppay';
import { printInvoice, type InvoiceDetail } from '@/lib/print-invoice';
import { SkeletonBlock, SkeletonRows } from '../ui/skeleton';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
// 'online' (own SSLCommerz account) is built but hidden for now: add it back here to show the tab
const TABS = ['invoices', 'paymany', 'reports', 'waivers', 'oneoff', 'pending', 'assign', 'discounts', 'auto', 'accounts'] as const;
const METHODS = ['cash', 'bkash', 'nagad', 'rocket', 'bank_transfer'];
const ACCOUNT_KEYS = ['bkash', 'nagad', 'rocket', 'bank', 'instructions'] as const;
interface Invoice { id: string; invoice_no: string; student_name: string; student_code: string; description: string; due_date: string; total: string; balance: string; pending_total: string; status: string; overdue: boolean; discount_total: string; late_fee_total: string; waiver_total: string }
interface Payment { group_id?: string | null; id: string; payment_no: string; student_name: string; student_code: string; invoice_no: string; amount: string; refunded_total?: string; method: string; transaction_ref: string | null; payer_phone: string | null; status: string; receipt_no: string | null; created_at: string; verification_note: string | null }
interface Assignment { id: string; student_name: string; student_code: string; fee_plan_name: string; base_amount: string }
interface Receipt { receipt_no: string; issued_at: string; student_name: string; student_code: string; invoice_no: string; description: string; amount: string; method: string; status: string; transaction_ref: string | null; invoice_balance: string }
interface BatchFee { batch_id: string; fee_plan_id: string; fee_plan_name: string }
interface Item { id: string; name: string }
const month = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' }).slice(0, 7);
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));

export function BillingPage({ text, locale }: { text: C; locale: string }) {
  const b = text.bill;
  const [tab, setTab] = useState<(typeof TABS)[number]>('invoices');
  const [invoices, setInvoices] = useState<Invoice[] | null>(null);
  const [due, setDue] = useState('0.00');
  const [filter, setFilter] = useState({ status: '', q: '' });
  const [period, setPeriod] = useState(month);
  const [pay, setPay] = useState<{ invoice: Invoice; amount: string; method: string; ref: string; key: string } | null>(null);
  const [pending, setPending] = useState<Payment[]>([]);
  const [done, setDone] = useState<Payment[]>([]);
  // every list is paged by the server: invoices 10 a page, payments to check 10, decided payments 5, fee assignments 10
  const [pg, setPg] = useState({ inv: 1, wait: 1, got: 1, asg: 1 });
  const [more, setMore] = useState({ inv: false, wait: false, got: false, asg: false });
  const [plans, setPlans] = useState<Item[]>([]);
  const [batches, setBatches] = useState<Item[]>([]);
  const [assign, setAssign] = useState({ plan: '', batch: '' });
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [batchFees, setBatchFees] = useState<BatchFee[]>([]);
  useEffect(() => {
    // names for the batch-fee list that were not in the first 100 batches: ask for just those
    const missing = [...new Set(batchFees.map((x) => x.batch_id))].filter((id) => !batches.some((b) => b.id === id)).slice(0, 20);
    for (const id of missing) void apiFetch<Item>(`/batches/${id}`).then((b) => setBatches((l) => (l.some((x) => x.id === b.id) ? l : [...l, { id: b.id, name: b.name }]))).catch(() => undefined);
  }, [batchFees, batches]);
  const [accounts, setAccounts] = useState<Record<string, string> | null>(null);   // no form until the saved values are here, so they cannot overwrite typing
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [error, setError] = useState('');
  const [centerName, setCenterName] = useState('');                              // printed on receipts
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);

  const reasonField = (label: string): DialogField => ({ name: 'reason', label, minLength: 3, maxLength: 300 });

  const fail = useCallback((e: unknown) => setError(errorText(text.errors, e)), [text]);
  const load = useCallback(async () => {
    try {
      const q = new URLSearchParams({ limit: '10', page: String(pg.inv), ...(filter.status ? { status: filter.status } : {}), ...(filter.q ? { q: filter.q } : {}) });
      const [inv, wait, got] = await Promise.all([
        apiFetch<Paged<Invoice> & { total_due: string }>(`/billing/invoices?${q}`),
        apiFetch<Paged<Payment>>(`/billing/payments?status=pending_verification&limit=10&page=${pg.wait}`),
        apiFetch<Paged<Payment>>(`/billing/payments?status=decided&limit=5&page=${pg.got}`),
      ]);
      setInvoices(inv.data); setDue(inv.total_due); setPending(wait.data); setDone(got.data);
      setMore((m) => ({ ...m, inv: !!inv.meta.has_more, wait: !!wait.meta.has_more, got: !!got.meta.has_more }));
    } catch (e) { fail(e); }
  }, [filter, pg.inv, pg.wait, pg.got, fail]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void apiFetch<{ name: string }>('/me/center').then((r) => setCenterName(r.name)).catch(() => undefined); }, []);

  const loadAssign = useCallback(async () => {
    // lists this person may not read stay empty
    await Promise.all([
      apiFetch<Paged<Item>>('/billing/fee-plans?active=true&limit=100').then((r) => setPlans(r.data)).catch(() => undefined),
      apiFetch<{ data: Item[] }>('/batches?limit=100').then((r) => setBatches(r.data)).catch(() => undefined),
      apiFetch<Paged<Assignment>>(`/billing/fee-assignments?limit=10&page=${pg.asg}`).then((r) => { setAssignments(r.data); setMore((m) => ({ ...m, asg: !!r.meta.has_more })); }).catch(() => undefined),
      apiFetch<{ data: BatchFee[] }>('/billing/batch-fees').then((r) => setBatchFees(r.data)).catch(() => undefined),
    ]);
  }, [pg.asg]);
  useEffect(() => {
    if (tab === 'assign') void loadAssign();
    if (tab === 'accounts') setAccounts(null);
    if (tab === 'accounts') void apiFetch<Record<string, string | null>>('/billing/payment-accounts').then((r) => setAccounts(Object.fromEntries(ACCOUNT_KEYS.map((k) => [k, r[k] ?? ''])))).catch(fail);
  }, [tab, loadAssign, fail]);

  async function act(fn: () => Promise<string>) {
    setBusy(true); setError(''); setOk('');
    try { setOk(await fn()); await load(); return true; }
    catch (e) { fail(e); await load(); return false; }
    finally { setBusy(false); }
  }
  const about = (p: Payment) => `${p.student_name} · ৳${p.amount} · ${p.invoice_no}${p.group_id ? ` · ${b.group.part}` : ''}`;
  async function takeBack(p: Payment, kind: 'mistake' | 'refund') {
    const title = kind === 'refund' ? b.refund : b.wasMistake;
    const left = (Number(p.amount) - Number(p.refunded_total ?? 0)).toFixed(2);
    const partOk = kind === 'refund' && !p.group_id;
    const wayField = kind === 'refund' ? [{ name: 'method', label: b.refundWay, value: ['cash', 'bkash', 'nagad', 'rocket'].includes(p.method) ? p.method : 'cash', options: ['cash', 'bkash', 'nagad', 'rocket'].map((m) => ({ value: m, label: b.methods[m] ?? m })) }] : [];
    const fields = [...wayField, ...(partOk ? [{ name: 'amount', label: fill(b.refundAmount, { n: left }), value: left, inputMode: 'decimal' as const, pattern: '[0-9]{1,8}([.][0-9]{1,2})?' }] : []), reasonField(kind === 'refund' ? b.refundReason : b.mistakeReason)];
    const a = await ask({ title, message: about(p), fields, confirm: title, danger: true });
    if (a) { setReceipt(null); await act(async () => { await apiFetch(p.group_id ? `/billing/payments/groups/${p.group_id}/reverse` : `/billing/payments/${p.id}/reverse`, { method: 'POST', body: { kind, reason: a.reason, ...(kind === 'refund' ? { method: a.method } : {}), ...(partOk && a.amount && a.amount !== left ? { amount: a.amount } : {}) } }); return partOk && a.amount && a.amount !== left ? b.partBack : b.takenBack; }); }
  }
  async function printIt(i: Invoice) {
    try { const d = await apiFetch<InvoiceDetail>(`/billing/invoices/${i.id}`); if (!printInvoice(centerName, d, b.printInv)) setError(b.popupBlocked); } catch (e) { fail(e); }
  }
  async function askWaive(i: Invoice) {
    const a = await ask({ title: b.askWaive, message: `${i.student_name} · ${i.invoice_no}`, confirm: b.askWaive,
      fields: [{ name: 'amount', label: b.waiveAmount, value: (Number(i.balance) - Number(i.pending_total)).toFixed(2), inputMode: 'decimal', pattern: '\\d{1,8}(\\.\\d{1,2})?' }, reasonField(b.waiveReason)] });
    if (a) await act(async () => { await apiFetch(`/billing/invoices/${i.id}/waiver-requests`, { method: 'POST', body: { amount: a.amount, reason: a.reason } }); return b.asked; });
  }
  async function waive(i: Invoice) {
    const a = await ask({ title: b.waive, message: `${i.student_name} · ${i.invoice_no}`, confirm: b.waive,
      fields: [{ name: 'amount', label: b.waiveAmount, value: (Number(i.balance) - Number(i.pending_total)).toFixed(2), inputMode: 'decimal', pattern: '\\d{1,8}(\\.\\d{1,2})?' }, reasonField(b.waiveReason)] });
    if (a) await act(async () => { await apiFetch(`/billing/invoices/${i.id}/waive`, { method: 'POST', body: { amount: a.amount, reason: a.reason } }); return b.waived; });
  }
  async function voidInvoice(i: Invoice) {
    const a = await ask({ title: b.voidIt, message: `${i.student_name} · ${i.invoice_no} · ৳${i.total}`, fields: [reasonField(b.voidReason)], confirm: b.voidIt, danger: true });
    if (a) await act(async () => { await apiFetch(`/billing/invoices/${i.id}/void`, { method: 'POST', body: { reason: a.reason } }); return b.voided; });
  }
  async function reject(p: Payment) {
    const a = await ask({ title: b.reject, message: about(p), fields: [reasonField(b.rejectReason)], confirm: b.reject, danger: true });
    if (a) await act(async () => { await apiFetch(p.group_id ? `/billing/payments/groups/${p.group_id}/reject` : `/billing/payments/${p.id}/reject`, { method: 'POST', body: { reason: a.reason } }); return b.rejected; });
  }
  /** Accepting a reported payment shows its receipt straight away, like money taken at the counter. */
  async function approve(p: Payment) {
    if (await act(async () => { await apiFetch(p.group_id ? `/billing/payments/groups/${p.group_id}/verify` : `/billing/payments/${p.id}/verify`, { method: 'POST', body: {} }); return b.received; })) {
      await showReceipt(p.id); window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }
  const showReceipt = (paymentId: string) => apiFetch<Receipt>(`/billing/payments/${paymentId}/receipt`).then(setReceipt).catch(fail);

  async function takePayment(e: React.FormEvent) {
    e.preventDefault();
    if (!pay) return;
    let id = ''; let status = '';
    const success = await act(async () => {
      const p = await apiFetch<{ id: string; status: string }>('/billing/payments', { method: 'POST', body: { invoice_id: pay.invoice.id, amount: pay.amount, method: pay.method, idempotency_key: pay.key, ...(pay.method !== 'cash' ? { transaction_ref: pay.ref } : {}) } });
      id = p.id; status = p.status;
      return p.status === 'completed' ? b.received : b.waiting;
    });
    if (success) { setPay(null); if (status === 'completed') await showReceipt(id); }
  }

  const select = (id: string, label: string, value: string, onChange: (v: string) => void, options: [string, string][]) => (
    <label htmlFor={id} className="grid gap-1.5 text-sm">
      <span className="text-muted">{label}</span>
      <select id={id} className={`${input} h-11 w-full`} value={value} onChange={(e) => onChange(e.target.value)}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
    </label>
  );
  // (the status chip is now a Pill in the table)

  return (
    <>
      <div className="page-head"><h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight"><IconChip name="wallet" />{b.title}</h1></div>
      <p className="mt-2 text-sm text-muted">{b.sub}</p>
      <div role="tablist" className="mt-4 flex flex-wrap gap-1">
        {TABS.map((t) => <Button key={t} type="button" role="tab" aria-selected={tab === t} variant={tab === t ? undefined : 'ghost'} className="h-9 px-4" onClick={() => { setTab(t); setError(''); setOk(''); setPay(null); }}>{b.tabs[t]}{t === 'pending' && pending.length ? ` (${pending.length})` : ''}</Button>)}
      </div>
      {error && <Alert>{error}</Alert>}
      {ok && <Alert kind="success">{ok}</Alert>}

      {receipt && (
        <Card className="print-receipt mt-4">
          <style>{'@media print { body * { visibility: hidden } .print-receipt, .print-receipt * { visibility: visible } .print-receipt { position: absolute; left: 0; top: 0; width: 100% } .no-print { display: none !important } }'}</style>
          <p className="font-semibold">{centerName}</p>
          <h2 className="text-lg font-semibold">{b.receipt} {receipt.receipt_no}</h2>
          {receipt.status !== 'completed' && <p className="mt-1 font-semibold text-danger">{b.paymentStatus[receipt.status] ?? receipt.status}</p>}
          <dl className="mt-3 grid gap-1 text-sm sm:grid-cols-[10rem_1fr]">
            <dt className="text-muted">{b.date}</dt><dd>{new Date(receipt.issued_at).toLocaleString(locale === 'bn' ? 'bn-BD' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Dhaka' })}</dd>
            <dt className="text-muted">{b.student}</dt><dd>{receipt.student_name} ({receipt.student_code})</dd>
            <dt className="text-muted">{b.invoiceNo}</dt><dd>{receipt.invoice_no} — {receipt.description}</dd>
            <dt className="text-muted">{b.method}</dt><dd>{b.methods[receipt.method] ?? receipt.method}{receipt.transaction_ref ? ` · ${receipt.transaction_ref}` : ''}</dd>
            <dt className="text-muted">{b.amountPaid}</dt><dd className="text-lg font-semibold">৳{receipt.amount}</dd>
            <dt className="text-muted">{b.stillDue}</dt><dd>৳{receipt.invoice_balance}</dd>
          </dl>
          <div className="no-print mt-4 flex gap-2"><Button type="button" onClick={() => window.print()}>{b.print}</Button><Button type="button" variant="ghost" onClick={() => setReceipt(null)}>{text.common.close}</Button></div>
        </Card>
      )}

      {tab === 'invoices' && (
        <>
          <Card className="mt-4">
            <div className="flex flex-wrap items-end gap-3">
              <Field id="bill-period" label={b.period} type="month" value={period} onChange={(e) => setPeriod(e.target.value)} />
              <Button type="button" disabled={busy || !period} onClick={() => act(async () => { const r = await apiFetch<{ created: number; already_there: number; skipped: number }>('/billing/invoices/generate', { method: 'POST', body: { period } }); return fill(b.generated, { n: r.created, a: r.already_there }) + (r.skipped ? ` ${fill(b.skipped, { n: r.skipped })}` : ''); })}>{b.generate}</Button>
            </div>
            <p className="mt-2 text-xs text-muted">{b.generateHint}</p>
          </Card>

          {pay && (
            <Card className="mt-4">
              <h2 className="font-medium">{fill(b.takeFor, { name: pay.invoice.student_name, no: pay.invoice.invoice_no })}</h2>
              <form onSubmit={takePayment} className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto_auto] sm:items-end">
                <Field id="pay-amount" label={b.amount} value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} required inputMode="decimal" pattern="\d{1,8}(\.\d{1,2})?" />
                {select('pay-method', b.method, pay.method, (v) => setPay({ ...pay, method: v }), METHODS.map((m) => [m, b.methods[m]]))}
                {pay.method !== 'cash' ? <Field id="pay-ref" label={b.ref} value={pay.ref} onChange={(e) => setPay({ ...pay, ref: e.target.value })} required /> : <span />}
                <Button type="submit" disabled={busy}>{b.receive}</Button>
                <Button type="button" variant="ghost" onClick={() => setPay(null)}>{text.common.cancel}</Button>
              </form>
            </Card>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <input id="bill-q" aria-label={text.common.search} placeholder={b.searchHint} className={`${input} w-64`} value={filter.q} onChange={(e) => { setPg((p) => ({ ...p, inv: 1 })); setFilter({ ...filter, q: e.target.value }); }} />
            <select id="bill-status" aria-label={b.status} className={input} value={filter.status} onChange={(e) => { setPg((p) => ({ ...p, inv: 1 })); setFilter({ ...filter, status: e.target.value }); }}>
              <option value="">{text.common.all}</option>
              {['unpaid', 'overdue', 'paid', 'void'].map((s) => <option key={s} value={s}>{b.statuses[s]}</option>)}
            </select>
            <span className="ml-auto text-sm">{b.totalDue}: <strong>৳{due}</strong></span>
          </div>

          <Card className="rcard mt-3 overflow-x-auto p-0 sm:p-0">
            <table className="rtable w-full min-w-[860px] text-left text-sm" id="invoice-table">
              <thead className="border-b border-line text-xs text-muted"><tr>{[b.invCols.student, b.invCols.invoice, b.invCols.due, b.invCols.amount, b.status, ''].map((h, i) => <th key={i} className="px-5 py-3 font-medium">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-line">
                {invoices?.map((i) => {
                  const open = i.status === 'issued' || i.status === 'partially_paid'; const unclaimed = Number(i.balance) > Number(i.pending_total); const paid = Math.max(0, Number(i.total) - Number(i.balance));
                  return (
                  <tr key={i.id} className={i.status === 'void' ? 'opacity-60' : ''}>
                    <td data-label={b.invCols.student} className="min-w-44 px-5 py-3"><span className="flex items-center gap-3"><Avatar name={i.student_name} /><span className="min-w-0"><span className="block whitespace-nowrap font-medium">{i.student_name}</span><span className="block font-mono text-xs text-muted">{i.student_code}</span></span></span></td>
                    <td data-label={b.invCols.invoice} className="px-5 py-3"><span className="block">{i.description}</span><span className="block whitespace-nowrap text-xs text-muted">{i.invoice_no}</span>
                      {[[b.discountLine, i.discount_total], [b.lateLine, i.late_fee_total], [b.waivedLine, i.waiver_total]].filter(([, v]) => Number(v) > 0).map(([l, v]) => <span key={l} className="mr-2 text-xs text-muted">{l}: ৳{v}</span>)}</td>
                    <td data-label={b.invCols.due} className={'whitespace-nowrap px-5 py-3 tabular-nums ' + (i.overdue ? 'font-medium text-danger' : 'text-muted')}>{i.due_date}</td>
                    <td data-label={b.invCols.amount} className="px-5 py-3 tabular-nums"><span className="block font-semibold">৳{i.total}</span>
                      {i.status === 'void' ? null : Number(i.balance) > 0 ? <span className={'block text-xs ' + (paid > 0 ? 'text-warn' : 'text-muted')}>{b.stillDue} ৳{i.balance}</span> : <span className="block text-xs text-success">{b.statuses.paid}</span>}
                      {Number(i.pending_total) > 0 && <span className="block text-xs text-accent">{b.waitingAmount} ৳{i.pending_total}</span>}</td>
                    <td data-label={b.status} className="px-5 py-3"><Pill tone={i.status === 'void' ? 'muted' : i.overdue ? 'danger' : i.status === 'paid' ? 'success' : i.status === 'partially_paid' ? 'warn' : 'muted'}>{i.overdue ? b.statuses.overdue : b.statuses[i.status] ?? i.status}</Pill></td>
                    <td className="actions px-5 py-3 text-right">
                      {open && (
                        <span className="inline-flex items-center justify-end gap-1.5">
                          <Button type="button" variant="secondary" className="h-8 px-3" disabled={!unclaimed} onClick={() => { setPay({ invoice: i, amount: (Number(i.balance) - Number(i.pending_total)).toFixed(2), method: 'cash', ref: '', key: crypto.randomUUID() }); setReceipt(null); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>{b.takePayment}</Button>
                          <RowMenu label={text.common.edit}>
                            <Button type="button" variant="ghost" disabled={busy || !unclaimed} onClick={() => waive(i)}>{b.waive}</Button>
                            <Button type="button" variant="ghost" disabled={busy || !unclaimed} onClick={() => void askWaive(i)}>{b.askWaive}</Button>
                            <Button type="button" variant="ghost" onClick={() => void printIt(i)}>{b.printBtn}</Button>
                            <Button type="button" variant="ghost" className="!text-danger" onClick={() => void voidInvoice(i)}>{b.voidIt}</Button>
                          </RowMenu>
                        </span>
                      )}
                      {!open && i.status !== 'void' && <Button type="button" variant="ghost" className="h-8 px-3" onClick={() => void printIt(i)}>{b.printBtn}</Button>}
                    </td>
                  </tr>
                  );
                })}
                {invoices && invoices.length === 0 && <tr><td colSpan={6} className="px-5 py-10 text-center text-muted">{b.noInvoices}</td></tr>}
                {!invoices && !error && <SkeletonRows label={text.common.loading} />}
              </tbody>
            </table>
          </Card>
          <Pager page={pg.inv} hasMore={more.inv} onPage={(n) => setPg((p) => ({ ...p, inv: n }))} text={{ ...text.common.pg }} />
        </>
      )}

      {tab === 'pending' && (
        <>
          <Card className="rcard mt-4 overflow-x-auto p-0 sm:p-0">
            <table className="rtable w-full min-w-[560px] text-left text-sm">
              <tbody className="divide-y divide-line">
                {pending.map((p) => (
                  <tr key={p.id}>
                    <td className="px-5 py-3">
                      <span className="font-medium">{p.student_name}</span> <span className="font-mono text-xs text-muted">{p.student_code}</span>
                      <div className="text-xs text-muted">{p.invoice_no} · {p.payment_no}</div>
                      <div><strong>৳{p.amount}</strong> · {b.methods[p.method]}{p.transaction_ref ? <> · <span className="font-mono">{p.transaction_ref}</span></> : null}{p.payer_phone ? ` · ${p.payer_phone}` : ''}</div>
                      {p.verification_note && <div className="text-xs text-warn">{p.verification_note}</div>}
                    </td>
                    <td className="actions px-5 py-3 text-right">
                      <span className="inline-flex flex-wrap justify-end gap-1">
                        <Button type="button" className="h-8 px-3" disabled={busy} onClick={() => void approve(p)}>{b.approve}</Button>
                        <Button type="button" variant="ghost" className="h-8 px-3 !text-danger" disabled={busy} onClick={() => void reject(p)}>{b.reject}</Button>
                      </span>
                    </td>
                  </tr>
                ))}
                {pending.length === 0 && <tr><td className="px-5 py-10 text-center text-muted">{b.nothingWaiting}</td></tr>}
              </tbody>
            </table>
          </Card>
          
          <Pager page={pg.wait} hasMore={more.wait} onPage={(n) => setPg((p) => ({ ...p, wait: n }))} text={{ ...text.common.pg }} />
          <h2 className="mt-6 font-medium">{b.recent}</h2>
          <Card className="mt-2">
            <ul className="divide-y divide-line text-sm">
              {done.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>{p.student_name} · ৳{p.amount} · {b.methods[p.method]} · {p.invoice_no}{Number(p.refunded_total ?? 0) > 0 && p.status === 'partially_refunded' && <span className="ml-2 text-danger">{fill(b.partRefunded, { n: p.refunded_total ?? '' })}</span>}{p.status !== 'completed' && p.status !== 'partially_refunded' && <span className="ml-2 text-danger">{b.paymentStatus[p.status] ?? p.status}</span>}</span>
                  <span className="inline-flex flex-wrap gap-1">
                    <Button type="button" variant="ghost" className="h-8 px-3" onClick={() => { void showReceipt(p.id); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>{p.receipt_no}</Button>
                    {(p.status === 'completed' || p.status === 'partially_refunded') && <>
                      {p.status === 'completed' && p.method !== 'sslcommerz' && <Button type="button" variant="ghost" className="h-8 px-3 !text-danger" disabled={busy} onClick={() => takeBack(p, 'mistake')}>{b.wasMistake}</Button>}
                      <Button type="button" variant="ghost" className="h-8 px-3" disabled={busy} onClick={() => takeBack(p, 'refund')}>{b.refund}</Button>
                    </>}
                  </span>
                </li>
              ))}
              {done.length === 0 && <li className="py-3 text-muted">{text.common.none}</li>}
            </ul>
          </Card>
          <Pager page={pg.got} hasMore={more.got} onPage={(n) => setPg((p) => ({ ...p, got: n }))} text={{ ...text.common.pg }} />
        </>
      )}

      {tab === 'assign' && (
        <>
          <Card className="mt-4">
            <p className="text-sm text-muted">{b.assignHint}</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
              {select('as-plan', b.feePlan, assign.plan, (v) => setAssign({ ...assign, plan: v }), [['', b.choose], ...plans.map((p): [string, string] => [p.id, p.name])])}
              <label className="grid gap-1.5 text-sm"><span className="text-muted">{b.batch}</span><PickSelect id="as-batch" label={b.batch} path="/batches" className={`${input} h-11`} value={assign.batch} onChange={(v) => setAssign({ ...assign, batch: v })} empty={b.choose} searchLabel={text.common.pg.pick} /></label>
              <Button type="button" disabled={busy || !assign.plan || !assign.batch} onClick={async () => { await act(async () => { const r = await apiFetch<{ created: number; already_assigned: number }>('/billing/fee-assignments', { method: 'POST', body: { fee_plan_id: assign.plan, batch_id: assign.batch } }); return fill(b.assigned, { n: r.created, a: r.already_assigned }); }); await loadAssign(); }}>{b.assignButton}</Button>
            </div>
          </Card>
          {batchFees.length > 0 && (
            <Card className="mt-3">
              <p className="text-sm text-muted">{b.followHint}</p>
              <ul className="mt-1 divide-y divide-line text-sm">
                {batchFees.map((x) => (
                  <li key={`${x.batch_id}-${x.fee_plan_id}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span>{batches.find((y) => y.id === x.batch_id)?.name ?? x.batch_id} → {x.fee_plan_name}</span>
                    <Button type="button" variant="ghost" className="h-8 px-3" disabled={busy} onClick={async () => { await act(async () => { await apiFetch(`/billing/batch-fees/${x.batch_id}/${x.fee_plan_id}`, { method: 'DELETE' }); return b.stopped; }); await loadAssign(); }}>{b.stop}</Button>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card className="mt-3">
            <ul className="divide-y divide-line text-sm">
              {assignments.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span><span className="font-medium">{a.student_name}</span> <span className="font-mono text-xs text-muted">{a.student_code}</span> · {a.fee_plan_name} · ৳{a.base_amount}</span>
                  <Button type="button" variant="ghost" className="h-8 px-3" disabled={busy} onClick={async () => { if (!(await ask({ title: b.stop, message: b.confirmStop, confirm: b.stop, danger: true }))) return; await act(async () => { await apiFetch(`/billing/fee-assignments/${a.id}`, { method: 'DELETE' }); return b.stopped; }); await loadAssign(); }}>{b.stop}</Button>
                </li>
              ))}
              {assignments.length === 0 && <li className="py-3 text-muted">{b.noAssignments}</li>}
            </ul>
          </Card>
          <Pager page={pg.asg} hasMore={more.asg} onPage={(n) => setPg((p) => ({ ...p, asg: n }))} text={{ ...text.common.pg }} />
        </>
      )}

      {tab === 'paymany' && <PayMany text={text} act={act} busy={busy} centerName={centerName} onError={setError} />}
      {tab === 'waivers' && <Waivers text={text} act={act} busy={busy} fail={fail} />}
      {tab === 'reports' && <Reports text={text} fail={fail} />}
      {tab === 'oneoff' && <OneOffFee text={text} act={act} busy={busy} />}
      {(tab as string) === 'online' && <OnlinePayment text={text} act={act} busy={busy} fail={fail} />}
      {tab === 'discounts' && <><Discounts text={text} act={act} busy={busy} fail={fail} /><PricePreview text={text} onError={setError} /></>}
      {tab === 'auto' && <Automatic text={text} act={act} busy={busy} fail={fail} />}

      {tab === 'accounts' && !accounts && !error && <SkeletonBlock label={text.common.loading} className="mt-4" />}
      {tab === 'accounts' && accounts && (
        <Card className="mt-4">
          <p className="text-sm text-muted">{b.accountsHint}</p>
          <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void act(async () => { await apiFetch('/billing/payment-accounts', { method: 'PUT', body: accounts }); return text.common.saved; }); }}>
            {ACCOUNT_KEYS.map((k) => <Field key={k} id={`acc-${k}`} label={b.accountFields[k]} value={accounts[k] ?? ''} onChange={(e) => setAccounts({ ...accounts, [k]: e.target.value })} />)}
            <div className="sm:col-span-2"><Button type="submit" disabled={busy}>{text.common.save}</Button></div>
          </form>
        </Card>
      )}
    </>
  );
}
