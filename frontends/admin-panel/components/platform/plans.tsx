'use client';
import { confirmAction } from '@/components/ui/dialog';
import { useCallback, useEffect, useState } from 'react';
import { IconChip } from '@/components/ui/icon';
import { ApiError, apiFetch } from '@/lib/auth-client';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, Pill } from '@/components/ui/card';

type P = typeof import('@/lib/i18n').dictionaries.en.p;
export const LIMIT_KEYS = ['max_active_students', 'max_teachers', 'max_active_batches', 'max_branches', 'max_import_rows'] as const;
export const FEATURE_KEYS = ['portal_logins', 'waiting_list', 'bulk_actions', 'export_csv', 'priority_support'] as const;
type LimitKey = (typeof LIMIT_KEYS)[number];
export interface PlanRow {
  code: string; name: string; name_bn: string | null; description: string | null; description_bn: string | null; price_bdt: number; period_days: number;
  limits: Record<LimitKey, number | null>; features: string[]; is_active: boolean; sort_order: number; centers: number;
}
interface Form { code: string; name: string; name_bn: string; description: string; description_bn: string; price_bdt: string; period_days: string; sort_order: string; is_active: boolean; limits: Record<LimitKey, string>; features: string[] }
const blank: Form = { code: '', name: '', name_bn: '', description: '', description_bn: '', price_bdt: '0', period_days: '30', sort_order: '100', is_active: true, limits: { max_active_students: '', max_teachers: '', max_active_batches: '', max_branches: '', max_import_rows: '' }, features: ['portal_logins'] };
const fromPlan = (p: PlanRow): Form => ({
  code: p.code, name: p.name, name_bn: p.name_bn ?? '', description: p.description ?? '', description_bn: p.description_bn ?? '', price_bdt: String(p.price_bdt), period_days: String(p.period_days), sort_order: String(p.sort_order), is_active: p.is_active,
  limits: Object.fromEntries(LIMIT_KEYS.map((k) => [k, p.limits[k] === null ? '' : String(p.limits[k])])) as Form['limits'], features: p.features,
});
const field = 'h-10 rounded-xl border border-line bg-surface px-3 text-sm text-fg disabled:opacity-60';

function PlanForm({ text, editing, onDone, onCancel }: { text: P; editing: PlanRow | null; onDone: (m: string) => void; onCancel: () => void }) {
  const t = text.plans; const f = t.form;
  const [v, setV] = useState<Form>(editing ? fromPlan(editing) : blank);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const set = <K extends keyof Form>(k: K, x: Form[K]) => setV((p) => ({ ...p, [k]: x }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const int = (s: string) => /^\d+$/.test(s.trim());
    if (!editing && !/^[a-z][a-z0-9_-]{1,29}$/.test(v.code)) { setError(f.codeBad); return; }
    if (v.name.trim().length < 2) { setError(f.nameBad); return; }
    if (!int(v.price_bdt) || !int(v.period_days) || +v.period_days < 1 || !int(v.sort_order)) { setError(f.numberBad); return; }
    if (LIMIT_KEYS.some((k) => v.limits[k].trim() !== '' && !int(v.limits[k]))) { setError(f.limitBad); return; }
    setBusy(true); setError('');
    const body = {
      name: v.name.trim(), name_bn: v.name_bn.trim() || null, description: v.description.trim() || null, description_bn: v.description_bn.trim() || null,
      price_bdt: +v.price_bdt, period_days: +v.period_days, sort_order: +v.sort_order, is_active: v.is_active, features: v.features,
      limits: Object.fromEntries(LIMIT_KEYS.map((k) => [k, v.limits[k].trim() === '' ? null : +v.limits[k]])),
    };
    try {
      if (editing) await apiFetch(`/platform/plans/${editing.code}`, { method: 'PUT', body });
      else await apiFetch('/platform/plans', { method: 'POST', body: { code: v.code, ...body } });
      onDone(editing ? t.updated : t.created);
    } catch (err) { setError(text.errors[err instanceof ApiError ? err.code : 'UNKNOWN'] ?? text.errors.UNKNOWN); setBusy(false); }
  }

  return (
    <Card className="mt-6">
      <h2 className="font-medium">{editing ? `${t.edit}: ${editing.code}` : t.add}</h2>
      <form noValidate onSubmit={submit} className="mt-3 grid gap-4">
        <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
          {!editing && <label className="grid gap-1.5 text-sm"><span className="text-muted">{f.code}</span><input id="p-code" className={field} value={v.code} maxLength={30} onChange={(e) => set('code', e.target.value.toLowerCase())} placeholder="gold" /></label>}
          <label className="grid gap-1.5 text-sm"><span className="text-muted">{f.name}</span><input id="p-name" className={field} value={v.name} maxLength={60} onChange={(e) => set('name', e.target.value)} /></label>
          <label className="grid gap-1.5 text-sm"><span className="text-muted">{f.nameBn}</span><input id="p-name-bn" className={field} value={v.name_bn} maxLength={60} onChange={(e) => set('name_bn', e.target.value)} /></label>
          <label className="grid gap-1.5 text-sm"><span className="text-muted">{f.description}</span><input id="p-desc" className={field} value={v.description} maxLength={200} onChange={(e) => set('description', e.target.value)} /></label>
          <label className="grid gap-1.5 text-sm"><span className="text-muted">{f.descriptionBn}</span><input id="p-desc-bn" className={field} value={v.description_bn} maxLength={200} onChange={(e) => set('description_bn', e.target.value)} /></label>
          <label className="grid gap-1.5 text-sm"><span className="text-muted">{f.price}</span><input id="p-price" inputMode="numeric" className={field} value={v.price_bdt} onChange={(e) => set('price_bdt', e.target.value)} /></label>
          <label className="grid gap-1.5 text-sm"><span className="text-muted">{f.period}</span><input id="p-period" inputMode="numeric" className={field} value={v.period_days} onChange={(e) => set('period_days', e.target.value)} /></label>
          <label className="grid gap-1.5 text-sm"><span className="text-muted">{f.order}</span><input id="p-order" inputMode="numeric" className={field} value={v.sort_order} onChange={(e) => set('sort_order', e.target.value)} /></label>
          <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={v.is_active} onChange={(e) => set('is_active', e.target.checked)} />{f.active}</label>
        </fieldset>
        <fieldset disabled={busy}>
          <legend className="text-sm font-medium">{f.limits}</legend>
          <p className="text-xs text-muted">{f.limitsHint}</p>
          <div className="mt-2 grid gap-3 sm:grid-cols-3">
            {LIMIT_KEYS.map((k) => (
              <label key={k} className="grid gap-1.5 text-sm"><span className="text-muted">{t.limitNames[k]}</span>
                <input id={`p-${k}`} inputMode="numeric" className={field} value={v.limits[k]} placeholder={t.unlimited} onChange={(e) => setV((p) => ({ ...p, limits: { ...p.limits, [k]: e.target.value } }))} /></label>
            ))}
          </div>
        </fieldset>
        <fieldset disabled={busy}>
          <legend className="text-sm font-medium">{f.features}</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {FEATURE_KEYS.map((k) => (
              <label key={k} className="inline-flex items-center gap-2 rounded-full border border-line px-3 py-1.5 text-sm">
                <input type="checkbox" checked={v.features.includes(k)} onChange={(e) => set('features', e.target.checked ? [...v.features, k] : v.features.filter((x) => x !== k))} />{t.featureNames[k]}
              </label>
            ))}
          </div>
        </fieldset>
        <p className="text-xs text-muted">{f.applyNote}</p>
        {error && <Alert>{error}</Alert>}
        <div className="flex gap-2"><Button type="submit" disabled={busy}>{busy ? t.saving : t.save}</Button><Button type="button" variant="ghost" onClick={onCancel}>{t.cancel}</Button></div>
      </form>
    </Card>
  );
}

/** The platform team's plan catalog: prices, numbers, included abilities and visibility. Changes apply to every center on the plan at once. */
export function PlansPage({ text }: { text: P }) {
  const t = text.plans;
  const [rows, setRows] = useState<PlanRow[] | null>(null);
  const [form, setForm] = useState<{ plan: PlanRow | null } | null>(null);
  const [error, setError] = useState(''); const [ok, setOk] = useState('');

  const load = useCallback(async () => {
    try { setRows((await apiFetch<{ data: PlanRow[] }>('/platform/plans')).data); setError(''); }
    catch (e) { setRows([]); setError(text.errors[e instanceof ApiError ? e.code : 'UNKNOWN'] ?? text.errors.UNKNOWN); }
  }, [text]);
  useEffect(() => { void load(); }, [load]);

  async function remove(p: PlanRow) {
    if (!(await confirmAction(t.confirmDelete, { danger: true }))) return;
    setError(''); setOk('');
    try { await apiFetch(`/platform/plans/${p.code}`, { method: 'DELETE' }); setOk(t.deleted); await load(); }
    catch (e) { setError(text.errors[e instanceof ApiError ? e.code : 'UNKNOWN'] ?? text.errors.UNKNOWN); }
  }
  const lim = (v: number | null) => (v === null ? '∞' : String(v));

  return (
    <>
      <div className="page-head">
        <div><h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight"><IconChip name="tag" />{t.title}</h1><p className="mt-1 text-sm text-muted">{t.sub}</p></div>
        {!form && <Button type="button" onClick={() => { setOk(''); setError(''); setForm({ plan: null }); }}>{t.add}</Button>}
      </div>
      {error && <Alert>{error}</Alert>}
      {ok && <Alert kind="success">{ok}</Alert>}
      {form && <PlanForm key={form.plan?.code ?? 'new'} text={text} editing={form.plan} onCancel={() => setForm(null)} onDone={(m) => { setForm(null); setOk(m); void load(); }} />}
      <Card className="rcard mt-6 overflow-x-auto p-0 sm:p-0">
        <table className="rtable w-full min-w-[820px] text-left text-sm">
          <thead className="border-b border-line text-xs text-muted"><tr>{[t.cols.plan, t.cols.price, t.cols.limits, t.cols.features, t.cols.centers, ''].map((h, i) => <th key={i} className="px-5 py-3 font-medium">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">
            {rows?.map((p) => (
              <tr key={p.code} className={p.is_active ? '' : 'opacity-70'}>
                <td className="px-5 py-3"><span className="font-medium">{p.name}</span> <span className="font-mono text-xs text-muted">{p.code}</span>
                  {!p.is_active && <span className="ml-2"><Pill tone="muted">{t.hidden}</Pill></span>}
                  {p.description && <div className="text-xs text-muted">{p.description}</div>}</td>
                <td data-label={t.cols.price} className="px-5 py-3 text-base font-semibold tabular-nums">{p.price_bdt === 0 ? t.free : `৳${p.price_bdt}`}<div className="text-xs text-muted">{p.period_days} {t.days}</div></td>
                <td data-label={t.cols.limits} className="wide px-5 py-3 text-xs text-muted">{LIMIT_KEYS.map((k) => <div key={k}>{t.limitNames[k]}: <span className="tabular-nums text-fg">{lim(p.limits[k])}</span></div>)}</td>
                <td data-label={t.cols.features} className="wide px-5 py-3 text-xs">{p.features.length ? p.features.map((f) => t.featureNames[f] ?? f).join(' · ') : <span className="text-muted">—</span>}</td>
                <td data-label={t.cols.centers} className="px-5 py-3 tabular-nums">{p.centers}</td>
                <td className="actions px-5 py-3 text-right"><span className="inline-flex gap-1">
                  <Button type="button" variant="ghost" className="h-8 px-3" onClick={() => { setOk(''); setError(''); setForm({ plan: p }); }}>{t.edit}</Button>
                  <Button type="button" variant="ghost" className="h-8 px-3 !text-danger" disabled={p.centers > 0} title={p.centers > 0 ? t.inUse : undefined} onClick={() => void remove(p)}>{t.delete}</Button>
                </span></td>
              </tr>
            ))}
            {!rows && [0, 1, 2].map((i) => <tr key={i}><td colSpan={6} className="px-5 py-4"><div className="skeleton h-9" aria-label={text.loading} /></td></tr>)}
          </tbody>
        </table>
      </Card>
    </>
  );
}
