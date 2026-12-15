'use client';
import { confirmAction } from '@/components/ui/dialog';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, apiFetch } from '@/lib/auth-client';
import { Button } from '@/components/ui/button';
import { Avatar, Card } from '@/components/ui/card';
import { StatusBadge } from './status-badge';
import { date, dateTime, daysLeft, toLocalInput, type CenterDetailData } from './types';
import { SkeletonBlock } from '../ui/skeleton';

type P = typeof import('@/lib/i18n').dictionaries.en.p;
type Action = 'approve' | 'suspend' | 'reactivate';

export function CenterDetail({ id, text }: { id: string; text: P }) {
  const d = text.detail;
  const [c, setC] = useState<CenterDetailData | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [plan, setPlan] = useState('trial');
  const [plans, setPlans] = useState<{ code: string; name: string; is_active: boolean }[]>([]);
  useEffect(() => { apiFetch<{ data: { code: string; name: string; is_active: boolean }[] }>('/platform/plans').then((r) => setPlans(r.data)).catch(() => undefined); }, []);
  const [expires, setExpires] = useState('');

  const fail = useCallback((e: unknown) => setError(text.errors[e instanceof ApiError ? e.code : 'UNKNOWN'] ?? text.errors.UNKNOWN), [text]);

  const load = useCallback(async () => {
    try {
      const r = await apiFetch<CenterDetailData>(`/platform/tenants/${id}`);
      setC(r); setPlan(r.plan_code); setExpires(toLocalInput(r.plan_expires_at));
    } catch (e) { fail(e); }
  }, [id, fail]);
  useEffect(() => { void load(); }, [load]);

  async function run(action: Action, confirmText: string) {
    if (!(await confirmAction(confirmText))) return;
    setBusy(true); setError(''); setNotice('');
    try { setC(await apiFetch<CenterDetailData>(`/platform/tenants/${id}/${action}`, { method: 'POST' })); setNotice(d.done); }
    catch (e) { fail(e); await load(); }   // e.g. someone else changed it: show the fresh state
    finally { setBusy(false); }
  }

  async function savePlan(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(''); setNotice('');
    try {
      const r = await apiFetch<CenterDetailData>(`/platform/tenants/${id}/plan`, { method: 'PUT', body: { plan_code: plan, plan_expires_at: expires ? new Date(expires).toISOString() : null } });
      setC(r); setPlan(r.plan_code); setExpires(toLocalInput(r.plan_expires_at)); setNotice(r.status === 'active' && c?.status === 'suspended' ? d.reactivatedByPlan : d.planSaved);
    } catch (err) { fail(err); } finally { setBusy(false); }
  }

  if (!c) {
    return (<><Link href="/platform/centers" className="text-sm text-accent hover:underline">← {d.back}</Link>
      {error ? <p role="alert" className="mt-4 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p> : <SkeletonBlock label={text.loading} rows={6} className="mt-4" />}</>);
  }

  const left = daysLeft(c.plan_expires_at);
  const endsText = !c.plan_expires_at ? d.noEnd : `${dateTime(c.plan_expires_at)}${left !== null ? (left > 0 ? ` · ${left} ${d.daysLeft}` : ` · ${d.ended}`) : ''}`;
  const rows: [string, string][] = [
    [d.code, c.slug], [d.type, text.types[c.tenant_type] ?? c.tenant_type], [d.phone, c.phone ?? '—'], [d.email, c.email ?? '—'],
    [d.registered, date(c.created_at)], [d.branches, String(c.usage.branches)],
    [d.planEnds, endsText],
    ...(c.status === 'suspended' && c.suspended_reason ? [[d.suspendedBy, d.reasons[c.suspended_reason] ?? c.suspended_reason] as [string, string]] : []),
  ];
  const flags = Object.entries(c.usage.feature_flags).filter(([, v]) => v).map(([k]) => k.replace(/_/g, ' '));

  return (
    <>
      <Link href="/platform/centers" className="text-sm text-accent hover:underline">← {d.back}</Link>
      <div className="page-head mt-3">
        <div className="flex flex-wrap items-center gap-3">
          <Avatar name={c.name} size={44} /><h1 className="text-2xl font-semibold tracking-tight">{c.name}</h1>
          <StatusBadge status={c.status} label={text.statuses[c.status] ?? c.status} />
        </div>
        <div className="flex flex-wrap gap-2">
          {c.status === 'pending' && <Button disabled={busy} onClick={() => run('approve', d.confirmApprove)}>{busy ? d.working : d.approve}</Button>}
          {c.status === 'active' && <Button variant="secondary" disabled={busy} onClick={() => run('suspend', d.confirmSuspend)} className="!border-danger/40 !text-danger">{busy ? d.working : d.suspend}</Button>}
          {c.status === 'suspended' && <Button disabled={busy} onClick={() => run('reactivate', d.confirmReactivate)}>{busy ? d.working : d.reactivate}</Button>}
        </div>
      </div>

      {error && <p role="alert" className="mt-4 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
      {notice && <p role="status" className="mt-4 rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-sm text-success">{notice}</p>}

      <div className="mt-6 grid gap-4 md:grid-cols-2">
        <Card>
          <h2 className="font-medium">{d.info}</h2>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
            {rows.map(([k, v]) => (<div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="break-words">{v}</dd></div>))}
          </dl>
          {flags.length > 0 && <p className="mt-4 text-xs text-muted">{d.features}: {flags.join(' · ')}</p>}
        </Card>

        <Card>
          <h2 className="font-medium">{d.plan}</h2>
          <form onSubmit={savePlan} className="mt-3 grid gap-3">
            <select value={plan} onChange={(e) => setPlan(e.target.value)} aria-label={d.plan} className="h-10 rounded-xl border border-line bg-surface px-3 text-sm">
              {(plans.length ? plans : [{ code: plan, name: plan, is_active: true }]).map((p) => <option key={p.code} value={p.code}>{p.name} ({p.code}){p.is_active ? '' : ' — hidden'}</option>)}
            </select>
            <label className="grid gap-1.5 text-sm"><span className="text-muted">{d.planExpires}</span>
              <input type="datetime-local" value={expires} onChange={(e) => setExpires(e.target.value)} className="h-10 rounded-xl border border-line bg-surface px-3 text-sm" />
            </label>
            <p className="text-xs text-muted">{d.planHint}</p>
            {c.status === 'suspended' && c.suspended_reason === 'plan_expired' && <p className="rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-xs text-warn">{d.extendNote}</p>}
            <Button type="submit" variant="secondary" disabled={busy} className="justify-self-start">{d.savePlan}</Button>
          </form>
        </Card>
      </div>
    </>
  );
}
