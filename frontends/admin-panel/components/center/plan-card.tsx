'use client';
import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { Button } from '@/components/ui/button';
import { errorText } from './common';
import { Alert } from '@/components/ui/alert';
import { Card } from '@/components/ui/card';
import { dateTime, daysLeft } from '@/components/platform/types';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
interface Limits { max_active_students: number | null; max_teachers: number | null; max_active_batches: number | null; max_branches: number | null; max_import_rows: number | null }
interface PlanPays { available: boolean; test_mode: boolean; data: { id: string; plan_code: string; amount_bdt: number; status: string; created_at: string }[] }
interface PlanView {
  plan_code: string; name: string; name_bn?: string | null; description?: string | null; price_bdt: number; period_days: number; plan_expires_at: string | null;
  limits: Limits; features: string[]; usage: { students: number; teachers: number; open_batches: number; branches: number };
}
const ROWS: [keyof PlanView['usage'], keyof Limits][] = [['students', 'max_active_students'], ['teachers', 'max_teachers'], ['open_batches', 'max_active_batches'], ['branches', 'max_branches']];
const FEATURES = ['portal_logins', 'waiting_list', 'bulk_actions', 'export_csv', 'priority_support'];

/** The owner's plan at a glance: which plan and price, the exact end moment, days left (amber when close), what is used against the limits, and what is included. */
export function PlanCard({ text, locale = 'en' }: { text: C; locale?: string }) {
  const p = text.plan;
  const [t, setT] = useState<PlanView | null>(null);
  const [pays, setPays] = useState<PlanPays | null>(null);
  const [busy, setBusy] = useState(false); const [note, setNote] = useState<{ ok: boolean; t: string } | null>(null);
  useEffect(() => { apiFetch<PlanView>('/plan').then(setT).catch(() => setT(null)); apiFetch<PlanPays>('/plan/payments').then(setPays).catch(() => setPays(null)); }, []);
  // back from SSLCommerz: say what happened, once
  useEffect(() => {
    const url = new URL(window.location.href); const r = url.searchParams.get('plan_payment');
    if (!r || !(r in { success: 1, failed: 1, cancelled: 1, checking: 1 })) return;
    const key = r === 'success' ? 'ok' : r as 'failed' | 'cancelled' | 'checking';
    setNote({ ok: r === 'success' || r === 'checking', t: p.pay[key] });
    url.searchParams.delete('plan_payment'); window.history.replaceState(null, '', url);
  }, [p]);
  async function renew() {
    setBusy(true); setNote(null);
    try { const r = await apiFetch<{ redirect_url: string }>('/plan/payments/initiate', { method: 'POST', body: {} }); window.location.assign(r.redirect_url); }
    catch (e) { setNote({ ok: false, t: errorText(text.errors, e) }); setBusy(false); }
  }
  if (!t) return null;
  const left = daysLeft(t.plan_expires_at);
  const close = left !== null && left <= 3;
  return (
    <Card className={`${close ? 'border-warn/50' : ''}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-medium">{p.title}: <span className="text-accent">{(locale === 'bn' && t.name_bn) || t.name}</span>
          <span className="ml-2 text-sm font-normal text-muted">{t.price_bdt === 0 ? p.free : p.price.replace('{n}', String(t.price_bdt)).replace('{d}', String(t.period_days))}</span></h2>
        <span className="text-sm text-muted">{t.plan_expires_at ? `${p.ends}: ${dateTime(t.plan_expires_at)}` : p.noEnd}</span>
      </div>
      {note && <div className="mt-2"><Alert kind={note.ok ? 'success' : 'error'}>{note.t}</Alert></div>}
      {left !== null && <p className={`mt-1 text-sm ${close ? 'text-warn' : 'text-muted'}`}>{left > 0 ? `${left} ${p.left}` : p.today}</p>}
      {pays?.available && t.price_bdt > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button type="button" disabled={busy} onClick={() => void renew()}>{p.pay.renew.replace('{d}', String(t.period_days)).replace('{n}', String(t.price_bdt))}{pays.test_mode ? ` (${p.pay.test})` : ''}</Button>
          <span className="text-xs text-muted">{p.pay.hint}{pays.test_mode ? ` ${p.pay.testNote}` : ''}</span>
        </div>
      )}
      {close && <p className="mt-2 text-sm text-warn">{left! > 0 ? p.soon : p.ended}</p>}

      <section aria-label={p.usageTitle} className="mt-4">
          <h3 className="text-sm font-medium">{p.usageTitle}</h3>
          <ul className="mt-2 grid gap-x-8 gap-y-3 text-sm sm:grid-cols-2">
            {ROWS.map(([u, l]) => {
              const used = t.usage[u]; const max = t.limits[l];
              const pct = max ? Math.min(100, Math.round((used / max) * 100)) : 0;
              const full = max !== null && used >= max;
              return (
                <li key={u}>
                  <div className="flex justify-between"><span>{p.usage[u]}</span><span className={`tabular-nums ${full ? 'font-medium text-danger' : 'text-muted'}`}>{used} / {max ?? p.unlimited}{full ? ` · ${p.full}` : ''}</span></div>
                  {max !== null && <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuenow={used} aria-valuemin={0} aria-valuemax={max} aria-label={p.usage[u]}>
                    <div className={`h-full ${full ? 'bg-danger' : pct >= 80 ? 'bg-warn' : 'bg-accent'}`} style={{ width: `${pct}%` }} /></div>}
                </li>
              );
            })}
            <li className="flex justify-between text-muted"><span>{p.importRows}</span><span className="tabular-nums">{t.limits.max_import_rows ?? p.unlimited}</span></li>
          </ul>
        </section>
      <details className="group mt-4 border-t border-line pt-3" open={!!note}>
        <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-medium text-accent">{p.featuresTitle}<span aria-hidden className="text-muted transition group-open:rotate-180">⌄</span></summary>
        <section aria-label={p.featuresTitle}>
          <ul className="mt-3 grid gap-1.5 text-sm sm:grid-cols-2">
            {FEATURES.map((f) => { const on = t.features.includes(f); return (
              <li key={f} className={`flex items-center justify-between ${on ? '' : 'text-muted'}`}>
                <span><span aria-hidden className="mr-2">{on ? '✓' : '—'}</span>{p.features[f]}</span><span className="sr-only">{on ? p.yes : p.no}</span>
              </li>); })}
          </ul>
        </section>
        {pays && (
          <section className="mt-4" aria-label={p.pay.history}>
            <h3 className="text-sm font-medium">{p.pay.history}</h3>
            {pays.data.length === 0 ? <p className="mt-1 text-xs text-muted">{p.pay.none}</p> : (
              <ul className="mt-1 divide-y divide-line text-sm">
                {pays.data.map((x) => <li key={x.id} className="flex flex-wrap justify-between gap-2 py-1.5"><span>{dateTime(x.created_at)} · {x.plan_code}</span><span className="tabular-nums">৳{x.amount_bdt} · <span className="text-muted">{p.pay.statuses[x.status] ?? x.status}</span></span></li>)}
              </ul>
            )}
          </section>
        )}
        <p className="mt-3 text-xs text-muted">{p.change} {p.ownerOnly}</p>
        <PlanAlerts text={text} />
      </details>
    </Card>
  );
}

interface RoleRow { id: string; key: string; name: string; is_system: boolean }
/** The owner decides which roles are emailed about the plan (ending soon, ended, a limit almost full). The owner always is. */
function PlanAlerts({ text }: { text: C }) {
  const p = text.plan;
  const [roles, setRoles] = useState<RoleRow[]>([]); const [picked, setPicked] = useState<string[]>(['owner']);
  const [version, setVersion] = useState<number | undefined>(undefined);
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  useEffect(() => {
    Promise.all([apiFetch<{ data: RoleRow[] }>('/auth/roles'), apiFetch<{ value: { roles?: string[] }; version: number }>('/settings/notifications.plan_alerts')])
      .then(([r, s]) => { setRoles(r.data.filter((x) => x.key !== 'owner')); setPicked(s.value?.roles ?? ['owner']); setVersion(s.version); }).catch(() => undefined);
  }, []);
  if (roles.length === 0) return null;
  const idOf = (r: RoleRow) => (r.is_system ? r.key : r.id);
  async function save() {
    setBusy(true); setMsg(null);
    try {
      const r = await apiFetch<{ version: number }>('/settings/notifications.plan_alerts', { method: 'PUT', body: { value: { roles: [...new Set(['owner', ...picked])] }, version: version } });
      setVersion(r.version); setMsg({ ok: true, t: p.alertsSaved });
    } catch (e) { setMsg({ ok: false, t: errorText(text.errors, e) }); } finally { setBusy(false); }
  }
  return (
    <section className="mt-4 border-t border-line pt-4" aria-label={p.alertsTitle}>
      <h3 className="text-sm font-medium">{p.alertsTitle}</h3>
      <p className="text-xs text-muted">{p.alertsHint}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {roles.map((r) => (
          <label key={r.id} className="inline-flex items-center gap-2 rounded-full border border-line px-3 py-1.5 text-sm">
            <input type="checkbox" checked={picked.includes(idOf(r))} onChange={(e) => setPicked((x) => (e.target.checked ? [...x, idOf(r)] : x.filter((y) => y !== idOf(r))))} />{r.name}
          </label>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-3">
        <Button type="button" variant="secondary" className="h-9" disabled={busy} onClick={() => void save()}>{p.alertsSave}</Button>
        {msg && <span role={msg.ok ? 'status' : 'alert'} className={`text-sm ${msg.ok ? 'text-success' : 'text-danger'}`}>{msg.t}</span>}
      </div>
    </section>
  );
}
