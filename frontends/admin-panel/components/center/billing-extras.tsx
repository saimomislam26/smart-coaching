'use client';
import { confirmAction } from '@/components/ui/dialog';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { input, type Paged } from './common';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
/** Runs one change, shows its message or error, and reloads the lists of the page. */
type Act = (fn: () => Promise<string>) => Promise<boolean>;
interface Discount { id: string; name: string; kind: string; value_type: string; value: string; stackable: boolean; valid_from: string | null; valid_to: string | null; promo_code: string | null; max_uses: number | null; uses: number; students: { student_id: string; name: string; student_code: string }[] }
interface Billed { student_id: string; student_name: string; student_code: string }
const EMPTY = { name: '', kind: 'scholarship', value_type: 'percent', value: '', stackable: false, promo_code: '', max_uses: '', valid_from: '', valid_to: '' };
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));

export function Discounts({ text, act, busy, fail }: { text: C; act: Act; busy: boolean; fail: (e: unknown) => void }) {
  const b = text.bill;
  const [list, setList] = useState<Discount[]>([]);
  const [students, setStudents] = useState<[string, string][]>([]);
  const [form, setForm] = useState(EMPTY);
  const load = useCallback(async () => {
    await apiFetch<{ data: Discount[] }>('/billing/discounts').then((r) => setList(r.data)).catch(fail);
    await apiFetch<Paged<Billed>>('/billing/fee-assignments?limit=100')
      .then((r) => setStudents([...new Map(r.data.map((a) => [a.student_id, `${a.student_name} (${a.student_code})`])).entries()])).catch(() => undefined);
  }, [fail]);
  useEffect(() => { void load(); }, [load]);
  const run = async (fn: () => Promise<string>) => { const ok = await act(fn); await load(); return ok; };
  const worth = (d: Discount) => (d.value_type === 'percent' ? `${Number(d.value)}%` : `৳${d.value}`);

  return (
    <>
      <Card className="mt-4">
        <p className="text-sm text-muted">{b.discountHint}</p>
        <form className="mt-3 grid gap-3 sm:grid-cols-4 sm:items-end" onSubmit={async (e) => { e.preventDefault(); if (await run(async () => { await apiFetch('/billing/discounts', { method: 'POST', body: { name: form.name, kind: form.kind, value_type: form.value_type, value: form.value, stackable: form.stackable, ...(form.kind === 'promo' ? { promo_code: form.promo_code.trim(), ...(form.max_uses ? { max_uses: Number(form.max_uses) } : {}) } : {}), ...(form.valid_from ? { valid_from: form.valid_from } : {}), ...(form.valid_to ? { valid_to: form.valid_to } : {}) } }); return text.common.saved; })) setForm(EMPTY); }}>
          <Field id="dc-name" label={b.discountName} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required maxLength={80} />
          <label htmlFor="dc-kind" className="grid gap-1.5 text-sm"><span className="text-muted">{b.discountFor}</span>
            <select id="dc-kind" className={`${input} h-11`} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>{Object.entries(b.discountKinds).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label htmlFor="dc-type" className="grid gap-1.5 text-sm"><span className="text-muted">{b.discountType}</span>
            <select id="dc-type" className={`${input} h-11`} value={form.value_type} onChange={(e) => setForm({ ...form, value_type: e.target.value })}><option value="percent">{b.percent}</option><option value="flat">{b.flat}</option></select></label>
          <Field id="dc-value" label={b.discountValue} value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} required inputMode="decimal" pattern="\d{1,8}(\.\d{1,2})?" />
          {form.kind === 'promo' && <Field id="dc-code" label={b.promoCode} value={form.promo_code} onChange={(e) => setForm({ ...form, promo_code: e.target.value })} required minLength={3} maxLength={20} pattern="[A-Za-z0-9-]{3,20}" />}
          {form.kind === 'promo' && <Field id="dc-max" label={b.promoMax} type="number" min={1} value={form.max_uses} onChange={(e) => setForm({ ...form, max_uses: e.target.value })} />}
          <Field id="dc-from" label={b.validFrom} type="date" value={form.valid_from} onChange={(e) => setForm({ ...form, valid_from: e.target.value })} />
          <Field id="dc-to" label={b.validTo} type="date" min={form.valid_from || undefined} value={form.valid_to} onChange={(e) => setForm({ ...form, valid_to: e.target.value })} />
          <label className="flex items-center gap-2 text-sm sm:col-span-3"><input type="checkbox" checked={form.stackable} onChange={(e) => setForm({ ...form, stackable: e.target.checked })} />{b.stackable}</label>
          <Button type="submit" disabled={busy}>{text.common.add}</Button>
        </form>
      </Card>
      {list.map((d) => (
        <Card key={d.id} className="mt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span><span className="font-medium">{d.name}</span> · {worth(d)} · <span className="text-sm text-muted">{b.discountKinds[d.kind as keyof typeof b.discountKinds]}{d.stackable ? ` · ${b.stackableShort}` : ''}{d.promo_code ? ` · ${b.promoCode}: ${d.promo_code} (${d.uses}${d.max_uses ? `/${d.max_uses}` : ''})` : ''}{d.valid_from || d.valid_to ? ` · ${d.valid_from ?? '…'} → ${d.valid_to ?? '…'}` : ''}</span></span>
            <Button type="button" variant="ghost" className="h-8 px-3 !text-danger" disabled={busy} onClick={async () => { if (await confirmAction(b.confirmRemoveDiscount, { title: d.name, confirm: text.common.remove, danger: true })) await run(async () => { await apiFetch(`/billing/discounts/${d.id}`, { method: 'DELETE' }); return text.common.done; }); }}>{text.common.remove}</Button>
          </div>
          {d.kind === 'sibling' ? <p className="mt-2 text-sm text-muted">{b.siblingAuto}</p> : (
            <>
              <ul className="mt-2 flex flex-wrap gap-2 text-sm">
                {d.students.map((s) => (
                  <li key={s.student_id} className="flex items-center gap-1 rounded-full border border-line px-3 py-1">{s.name}
                    <button type="button" aria-label={`${text.common.remove} ${s.name}`} className="text-muted hover:text-danger" onClick={() => void run(async () => { await apiFetch(`/billing/discounts/${d.id}/students/${s.student_id}`, { method: 'DELETE' }); return text.common.done; })}>×</button></li>
                ))}
              </ul>
              <select id={`dc-give-${d.id}`} aria-label={b.giveTo} className={`${input} mt-2 h-10 w-full sm:w-80`} value="" disabled={busy}
                onChange={(e) => { const student_id = e.target.value; if (student_id) void run(async () => { await apiFetch(`/billing/discounts/${d.id}/students`, { method: 'POST', body: { student_id } }); return text.common.saved; }); }}>
                <option value="">{b.giveTo}</option>
                {students.filter(([id]) => !d.students.some((s) => s.student_id === id)).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </>
          )}
        </Card>
      ))}
    </>
  );
}

export function Automatic({ text, act, busy, fail }: { text: C; act: Act; busy: boolean; fail: (e: unknown) => void }) {
  const b = text.bill;
  const [s, setS] = useState<{ auto_invoice: boolean; invoice_day: number; invoice_on_join: boolean } | null>(null);
  useEffect(() => { void apiFetch<{ auto_invoice: boolean; invoice_day: number; invoice_on_join: boolean }>('/billing/settings').then(setS).catch(fail); }, [fail]);
  return (
    <>
      {s && (
        <Card className="mt-4">
          <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); void act(async () => { await apiFetch('/billing/settings', { method: 'PUT', body: s }); return text.common.saved; }); }}>
            <label className="flex items-center gap-2 text-sm"><input id="auto-on" type="checkbox" checked={s.auto_invoice} onChange={(e) => setS({ ...s, auto_invoice: e.target.checked })} />{b.autoInvoice}</label>
            <div className="max-w-40"><Field id="auto-day" label={b.autoDay} type="number" min={1} max={28} value={String(s.invoice_day)} onChange={(e) => setS({ ...s, invoice_day: Number(e.target.value) })} required /></div>
            <label className="flex items-center gap-2 text-sm"><input id="join-on" type="checkbox" checked={s.invoice_on_join} onChange={(e) => setS({ ...s, invoice_on_join: e.target.checked })} />{b.joinInvoice}</label>
            <div><Button type="submit" disabled={busy}>{text.common.save}</Button></div>
          </form>
        </Card>
      )}
      <Card className="mt-3">
        <p className="text-sm text-muted">{b.runHint}</p>
        <Button type="button" variant="secondary" className="mt-3" disabled={busy} onClick={() => void act(async () => { const r = await apiFetch<{ invoices_created: number; late_fees_added: number; overdue_notices: number }>('/billing/jobs/run', { method: 'POST', body: {} }); return fill(b.runDone, { i: r.invoices_created, l: r.late_fees_added, o: r.overdue_notices }); })}>{b.runNow}</Button>
      </Card>
    </>
  );
}
