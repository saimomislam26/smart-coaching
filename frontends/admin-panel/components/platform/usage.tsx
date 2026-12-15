'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { StatusBadge } from './status-badge';
import { Tile, compact } from './charts';
import { AnalyticsPage, type P } from './analytics-page';
import { LBL } from './labels';
import { ErrorLine, ListCard, PagedFooter, Skeleton, field, usePaged, usePlans } from './list-kit';

interface Row { id: string; name: string; slug: string; status: string; plan_code: string; plan_name: string; max_students: number | null; students: number; teachers: number; batches: number; classes_30d: number; attendance_rate: number | null }

function UsageTable({ text, bn }: { text: P; bn: boolean }) {
  const L = bn ? LBL.bn : LBL.en; const u = L.us;
  const plans = usePlans();
  const [q, setQ] = useState(''); const [plan, setPlan] = useState(''); const [status, setStatus] = useState('');
  const { res, page, setPage, error, busy } = usePaged<Row>('/platform/usage', { q, plan, status }, 10, text.errors);
  const cols = [u.cols.center, u.cols.plan, u.cols.students, u.cols.teachers, u.cols.batches, u.cols.classes, u.cols.attendance, u.cols.status];
  return (
    <>
      <div className="filters mt-4">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={L.search} aria-label={L.search} className={field} />
        <select value={plan} onChange={(e) => setPlan(e.target.value)} aria-label={L.allPlans} className={field}><option value="">{L.allPlans}</option>{plans.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}</select>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label={L.allStatus} className={field}><option value="">{L.allStatus}</option>{['active', 'suspended', 'closed'].map((s) => <option key={s} value={s}>{text.statuses[s] ?? s}</option>)}</select>
        {(q || plan || status) && <Button type="button" variant="secondary" className="h-10" onClick={() => { setQ(''); setPlan(''); setStatus(''); }}>{L.clear}</Button>}
      </div>
      <ErrorLine msg={error} />
      <ListCard>
        <table className="rtable w-full min-w-[820px] text-left text-sm">
          <thead className="border-b border-line text-xs text-muted"><tr>{cols.map((h) => <th key={h} className="px-5 py-3 font-medium">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">
            {res?.data.map((x) => (
              <tr key={x.id} className="hover:bg-surface-2/60">
                <td className="px-5 py-3"><Link href={`/platform/centers/${x.id}`} className="block font-medium hover:text-accent">{x.name}</Link><span className="block text-xs text-muted">{x.slug}</span></td>
                <td data-label={cols[1]} className="px-5 py-3 text-muted">{x.plan_name}</td>
                <td data-label={cols[2]} className="px-5 py-3 tabular-nums">{x.students}{x.max_students ? <span className="text-xs text-muted"> {u.of.replace('{n}', String(x.max_students))}</span> : null}</td>
                <td data-label={cols[3]} className="px-5 py-3 tabular-nums">{x.teachers}</td>
                <td data-label={cols[4]} className="px-5 py-3 tabular-nums">{x.batches}</td>
                <td data-label={cols[5]} className="px-5 py-3 tabular-nums">{x.classes_30d}</td>
                <td data-label={cols[6]} className="px-5 py-3 tabular-nums">{x.attendance_rate === null ? '—' : `${x.attendance_rate}%`}</td>
                <td data-label={cols[7]} className="px-5 py-3"><StatusBadge status={x.status} label={text.statuses[x.status] ?? x.status} /></td>
              </tr>
            ))}
            {res && res.data.length === 0 && <tr><td colSpan={8} className="px-5 py-10 text-center text-muted">{L.none}</td></tr>}
            {!res && !error && <Skeleton cols={8} label={L.loading} />}
          </tbody>
        </table>
      </ListCard>
      <PagedFooter bn={bn} page={page} setPage={setPage} meta={res?.meta} busy={busy} />
    </>
  );
}

export function PlatformUsage({ text, bn }: { text: P; bn: boolean }) {
  const u = (bn ? LBL.bn : LBL.en).us;
  return (
    <AnalyticsPage text={text} title={u.title} icon="users" showMonths={false}>
      {({ a, n, k, fill }) => (
        <>
          <p className="mt-1 text-sm text-muted">{u.sub}</p>
          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Tile label={a.kpi.students} value={compact(n('students'))} sub={fill(a.kpi.studentsSub, n('avg_students'))} />
            <Tile label={a.kpi.teachers} value={compact(n('teachers'))} />
            <Tile label={a.kpi.batches} value={compact(n('batches'))} />
            <Tile label={a.kpi.classes} value={compact(n('classes_30d'))} />
            <Tile label={a.kpi.attendance} value={k.attendance_rate_30d === null || k.attendance_rate_30d === undefined ? '—' : `${k.attendance_rate_30d}%`} sub={fill(a.kpi.attendanceSub, compact(n('attendance_marked_30d')))} />
          </div>
          <UsageTable text={text} bn={bn} />
        </>
      )}
    </AnalyticsPage>
  );
}
