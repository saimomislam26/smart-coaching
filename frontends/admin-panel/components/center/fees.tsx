'use client';
import { confirmAction } from '@/components/ui/dialog';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { IconChip } from '@/components/ui/icon';
import { errorText, input, type Paged } from './common';
import { Pager } from '@/components/ui/pager';
import { PickSelect } from './pick-select';
import { SkeletonRows } from '../ui/skeleton';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
const MODELS = ['monthly', 'batch_monthly', 'subject_monthly', 'per_class', 'one_time', 'installment', 'admission', 'registration', 'exam', 'material', 'custom', 'free'];
const TARGETS = ['class_id', 'batch_id', 'subject_id', 'teacher_id', 'branch_id'] as const;
const SOURCES: Record<(typeof TARGETS)[number], string> = { class_id: '/classes', batch_id: '/batches', subject_id: '/subjects', teacher_id: '/teachers', branch_id: '/branches' };
type Target = (typeof TARGETS)[number];
type Rule = { amount: string; priority?: number; session_id?: string | null } & Partial<Record<Target, string | null>>;
interface Step { percent: number; due_offset_days: number }
interface Plan { id: string; name: string; model: string; amount: string; due_day: number | null; grace_days: number; late_fee_type: string; late_fee_value: string; installment_template: Step[] | null; is_active: boolean; rule_count?: number; rules?: Rule[] }
interface Item { id: string; name: string }
interface Enrollment { id: string; student_name: string; student_code: string; batch_name: string }
interface Quote { amount: string; lines: { amount: string; rule_id: string | null; subject_id: string | null }[]; installments: { seq: number; amount: string; due_offset_days: number }[] }

const EMPTY = { name: '', model: 'monthly', amount: '', due_day: '', grace_days: '0', late_fee_type: 'none', late_fee_value: '', parts: [{ percent: '50', days: '0' }, { percent: '50', days: '30' }] };
type Form = typeof EMPTY;
const noAmount = (m: string) => m === 'free' || m === 'scholarship';

export function FeesPage({ text }: { text: C }) {
  const f = text.fees;
  const [rows, setRows] = useState<Plan[] | null>(null);
  const [page, setPage] = useState(1); const [hasMore, setHasMore] = useState(false);       // fee plans: 10 a page, paged by the server
  const [form, setForm] = useState<Form>(EMPTY);
  const [editId, setEditId] = useState<string | null>(null);
  const [open, setOpen] = useState<Plan | null>(null);              // the plan whose prices are shown
  const [rules, setRules] = useState<Rule[]>([]);
  const [dirty, setDirty] = useState(false);
  const [draft, setDraft] = useState<{ target: Target; value: string; amount: string }>({ target: 'class_id', value: '', amount: '' });
  const [lists, setLists] = useState<Partial<Record<Target, Item[]>>>({});
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [enrollmentId, setEnrollmentId] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);

  const fail = useCallback((e: unknown) => setError(errorText(text.errors, e)), [text]);
  const load = useCallback(async () => {
    try { const r = await apiFetch<Paged<Plan>>(`/billing/fee-plans?limit=10&page=${page}`); setRows(r.data); setHasMore(!!r.meta.has_more); }
    catch (e) { fail(e); }
  }, [fail, page]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    // names for the price rules; a list this person may not read simply stays empty
    for (const t of TARGETS) void apiFetch<{ data: Item[] }>(`${SOURCES[t]}?limit=100`).then((r) => setLists((l) => ({ ...l, [t]: r.data }))).catch(() => undefined);
    void apiFetch<Paged<Enrollment>>('/enrollments?status=approved&limit=100').then((r) => setEnrollments(r.data)).catch(() => undefined);
  }, []);

  async function act(fn: () => Promise<unknown>, done: string) {
    setBusy(true); setError(''); setOk('');
    try { await fn(); setOk(done); await load(); return true; }
    catch (e) { fail(e); return false; }
    finally { setBusy(false); }
  }

  const name = (t: Target, id: string) => lists[t]?.find((x) => x.id === id)?.name ?? id.slice(0, 8);
  const ruleLabel = (r: Rule) => TARGETS.filter((t) => r[t]).map((t) => `${f.targets[t]}: ${name(t, r[t]!)}`).join(' + ') || f.targets.other;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const body = {
      name: form.name.trim(), model: form.model, amount: noAmount(form.model) ? '0' : form.amount,
      due_day: form.due_day ? Number(form.due_day) : null, grace_days: Number(form.grace_days || 0),
      late_fee_type: form.late_fee_type, ...(form.late_fee_type !== 'none' ? { late_fee_value: form.late_fee_value } : {}),
      installment_template: form.model === 'installment' ? form.parts.map((p) => ({ percent: Number(p.percent), due_offset_days: Number(p.days) })) : null,
    };
    const done = await act(() => apiFetch(editId ? `/billing/fee-plans/${editId}` : '/billing/fee-plans', { method: editId ? 'PATCH' : 'POST', body }), editId ? f.updated : f.created);
    if (done) { setForm(EMPTY); setEditId(null); setQuote(null); }
  }
  function edit(p: Plan) {
    setEditId(p.id); setError(''); setOk('');
    setForm({ name: p.name, model: p.model, amount: p.amount, due_day: p.due_day ? String(p.due_day) : '', grace_days: String(p.grace_days), late_fee_type: p.late_fee_type, late_fee_value: p.late_fee_type === 'none' ? '' : p.late_fee_value,
      parts: p.installment_template?.map((s) => ({ percent: String(s.percent), days: String(s.due_offset_days) })) ?? EMPTY.parts });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  async function showPrices(p: Plan) {
    setError(''); setOk(''); setQuote(null); setEnrollmentId(''); setDirty(false);
    try { const full = await apiFetch<Plan>(`/billing/fee-plans/${p.id}`); setOpen(full); setRules(full.rules ?? []); }
    catch (e) { fail(e); }
  }
  function addRule() {
    if (!draft.value || !draft.amount) return;
    setRules([...rules, { [draft.target]: draft.value, amount: draft.amount }]);
    setDraft({ ...draft, value: '', amount: '' }); setDirty(true); setQuote(null);
  }
  async function saveRules() {
    if (!open) return;
    const body = { rules: rules.map((r) => ({ ...Object.fromEntries(TARGETS.filter((t) => r[t]).map((t) => [t, r[t]])), ...(r.session_id ? { session_id: r.session_id } : {}), amount: r.amount, priority: r.priority ?? 0 })) };
    if (await act(() => apiFetch(`/billing/fee-plans/${open.id}/rules`, { method: 'PUT', body }), f.pricesSaved)) setDirty(false);
  }
  async function check(id: string) {
    setEnrollmentId(id); setQuote(null); setError('');
    if (!open || !id) return;
    try { setQuote(await apiFetch<Quote>(`/billing/fee-plans/${open.id}/preview`, { method: 'POST', body: { enrollment_id: id } })); }
    catch (e) { fail(e); }
  }

  const sel = (id: string, label: string, value: string, onChange: (v: string) => void, options: [string, string][]) => (
    <label htmlFor={id} className="grid gap-1.5 text-sm">
      <span className="text-muted">{label}</span>
      <select id={id} className={`${input} h-11 w-full`} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );

  return (
    <>
      <div className="page-head"><h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight"><IconChip name="wallet" />{f.title}</h1></div>
      <p className="mt-2 text-sm text-muted">{f.sub}</p>
      {error && <Alert>{error}</Alert>}
      {ok && <Alert kind="success">{ok}</Alert>}

      <Card className="mt-6">
        <h2 className="font-medium">{editId ? f.editTitle : f.add}</h2>
        <form onSubmit={save} className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field id="fp-name" label={f.name} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required maxLength={120} placeholder={f.nameHint} />
          {sel('fp-model', f.model, form.model, (v) => setForm({ ...form, model: v }), MODELS.map((m) => [m, f.models[m]]))}
          {!noAmount(form.model) && <Field id="fp-amount" label={form.model === 'subject_monthly' ? f.amountPerSubject : f.amount} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} required inputMode="decimal" pattern="\d{1,8}(\.\d{1,2})?" title={f.amountHint} />}
          <Field id="fp-due" label={f.dueDay} type="number" min={1} max={28} value={form.due_day} onChange={(e) => setForm({ ...form, due_day: e.target.value })} />
          <Field id="fp-grace" label={f.graceDays} type="number" min={0} max={90} value={form.grace_days} onChange={(e) => setForm({ ...form, grace_days: e.target.value })} />
          {!noAmount(form.model) && sel('fp-late', f.lateFee, form.late_fee_type, (v) => setForm({ ...form, late_fee_type: v }), Object.entries(f.lateTypes))}
          {!noAmount(form.model) && form.late_fee_type !== 'none' && <Field id="fp-latev" label={f.lateValue} value={form.late_fee_value} onChange={(e) => setForm({ ...form, late_fee_value: e.target.value })} required inputMode="decimal" pattern="\d{1,8}(\.\d{1,2})?" />}

          {form.model === 'installment' && (
            <fieldset className="grid gap-2 sm:col-span-2 lg:col-span-3">
              <legend className="mb-1 text-sm text-muted">{f.parts}</legend>
              {form.parts.map((p, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="w-6 text-muted">{i + 1}.</span>
                  <input aria-label={`${f.percent} ${i + 1}`} className={`${input} w-24`} type="number" min={0.01} max={100} step="0.01" required value={p.percent} onChange={(e) => setForm({ ...form, parts: form.parts.map((x, j) => (j === i ? { ...x, percent: e.target.value } : x)) })} />
                  <span>% · {f.dueAfter}</span>
                  <input aria-label={`${f.days} ${i + 1}`} className={`${input} w-24`} type="number" min={0} max={730} required value={p.days} onChange={(e) => setForm({ ...form, parts: form.parts.map((x, j) => (j === i ? { ...x, days: e.target.value } : x)) })} />
                  <span>{f.days}</span>
                  {form.parts.length > 2 && <Button type="button" variant="ghost" className="h-8 px-3" onClick={() => setForm({ ...form, parts: form.parts.filter((_, j) => j !== i) })}>{text.common.remove}</Button>}
                </div>
              ))}
              <div><Button type="button" variant="ghost" className="h-8 px-3" onClick={() => setForm({ ...form, parts: [...form.parts, { percent: '', days: '' }] })}>{f.addPart}</Button></div>
            </fieldset>
          )}

          <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
            <Button type="submit" disabled={busy}>{editId ? text.common.save : text.common.add}</Button>
            {editId && <Button type="button" variant="ghost" onClick={() => { setEditId(null); setForm(EMPTY); }}>{text.common.cancel}</Button>}
          </div>
        </form>
      </Card>

      <Card className="rcard mt-6 overflow-x-auto p-0 sm:p-0">
        <table className="rtable w-full min-w-[560px] text-left text-sm">
          <tbody className="divide-y divide-line">
            {rows?.map((p) => (
              <tr key={p.id} className={p.is_active ? '' : 'opacity-60'}>
                <td className="px-5 py-3">
                  <span className="font-medium">{p.name}</span>
                  {!p.is_active && <span className="ml-2 rounded-full border border-line px-2 py-0.5 text-xs text-muted">{f.off}</span>}
                  <div className="text-xs text-muted">{f.models[p.model] ?? p.model} · ৳{p.amount}{p.rule_count ? ` · ${f.overrides.replace('{n}', String(p.rule_count))}` : ''}</div>
                </td>
                <td className="actions px-5 py-3 text-right">
                  <span className="inline-flex flex-wrap justify-end gap-1">
                    <Button type="button" variant="ghost" className="h-8 px-3" onClick={() => showPrices(p)}>{f.prices}</Button>
                    <Button type="button" variant="ghost" className="h-8 px-3" onClick={() => edit(p)}>{text.common.edit}</Button>
                    <Button type="button" variant="ghost" className="h-8 px-3" disabled={busy} onClick={() => act(() => apiFetch(`/billing/fee-plans/${p.id}`, { method: 'PATCH', body: { is_active: !p.is_active } }), f.updated)}>{p.is_active ? f.turnOff : f.turnOn}</Button>
                    <Button type="button" variant="ghost" className="h-8 px-3 !text-danger" disabled={busy} onClick={async () => { if ((await confirmAction(f.confirmDelete, { title: p.name, confirm: text.common.delete, danger: true })) && (await act(() => apiFetch(`/billing/fee-plans/${p.id}`, { method: 'DELETE' }), f.deleted)) && open?.id === p.id) setOpen(null); }}>{text.common.delete}</Button>
                  </span>
                </td>
              </tr>
            ))}
            {rows && rows.length === 0 && <tr><td className="px-5 py-10 text-center text-muted">{f.empty}</td></tr>}
            {!rows && !error && <SkeletonRows label={text.common.loading} />}
          </tbody>
        </table>
      </Card>
      <Pager page={page} hasMore={hasMore} onPage={setPage} text={text.common.pg} />

      {open && (
        <Card className="mt-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-medium">{f.pricesFor.replace('{name}', open.name)}</h2>
            <Button type="button" variant="ghost" className="h-8 px-3" onClick={() => setOpen(null)}>{text.common.close}</Button>
          </div>
          <p className="mt-1 text-sm text-muted">{f.pricesHint}</p>

          <ul className="mt-3 divide-y divide-line text-sm">
            {rules.map((r, i) => (
              <li key={i} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>{ruleLabel(r)}</span>
                <span className="flex items-center gap-2"><span className="font-medium">৳{r.amount}</span>
                  <Button type="button" variant="ghost" className="h-8 px-3" onClick={() => { setRules(rules.filter((_, j) => j !== i)); setDirty(true); setQuote(null); }}>{text.common.remove}</Button></span>
              </li>
            ))}
            {rules.length === 0 && <li className="py-3 text-muted">{f.noRules}</li>}
          </ul>

          <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_2fr_1fr_auto] sm:items-end">
            {sel('fr-target', f.priceFor, draft.target, (v) => setDraft({ ...draft, target: v as Target, value: '' }), TARGETS.map((t) => [t, f.targets[t]]))}
            <label htmlFor="fr-value" className="grid gap-1.5 text-sm"><span className="text-muted">{f.which}</span><PickSelect key={draft.target} id="fr-value" label={f.which} path={SOURCES[draft.target]} className={`${input} h-11`} value={draft.value} empty={f.choose} searchLabel={text.common.pg.pick} onChange={(v, it) => { setDraft({ ...draft, value: v }); if (it) setLists((l) => ({ ...l, [draft.target]: [...(l[draft.target] ?? []).filter((x) => x.id !== it.id), { id: it.id, name: it.name }] })); }} /></label>
            <Field id="fr-amount" label={f.amount} value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })} inputMode="decimal" />
            <Button type="button" variant="ghost" disabled={!draft.value || !/^\d{1,8}(\.\d{1,2})?$/.test(draft.amount)} onClick={addRule}>{f.addPrice}</Button>
          </div>
          <div className="mt-3"><Button type="button" disabled={busy || !dirty} onClick={saveRules}>{f.savePrices}</Button>{dirty && <span className="ml-3 text-sm text-muted">{f.unsaved}</span>}</div>

          <div className="mt-6 border-t border-line pt-4">
            <h3 className="font-medium">{f.checkTitle}</h3>
            <div className="mt-2 max-w-md">
              {sel('fc-enrollment', f.checkLabel, enrollmentId, check, [['', f.choose], ...enrollments.map((e): [string, string] => [e.id, `${e.student_name} (${e.student_code}) — ${e.batch_name}`])])}
            </div>
            {quote && (
              <div className="mt-3 text-sm" role="status">
                <p className="text-lg font-semibold">৳{quote.amount}</p>
                <p className="text-muted">{quote.lines.some((l) => l.rule_id) ? f.usedRule : f.usedDefault}{quote.lines.length > 1 ? ` · ${quote.lines.map((l) => `${l.subject_id ? name('subject_id', l.subject_id) : ''} ৳${l.amount}`).join(' + ')}` : ''}</p>
                {quote.installments.map((p) => <p key={p.seq} className="text-muted">{p.seq}. ৳{p.amount} · {f.dueAfter} {p.due_offset_days} {f.days}</p>)}
                {dirty && <p className="text-muted">{f.checkSaved}</p>}
              </div>
            )}
          </div>
        </Card>
      )}
    </>
  );
}
