'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/auth-client';
import { Card } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { can } from './common';

type L = typeof import('@/lib/i18n').dictionaries.en.center.live;
interface Dues { student_id: string; student_name: string; student_code: string; balance: string; days_overdue: number }
interface Todo { key: string; label: string; n: number; href: string }
const total = (r: { meta?: { total: number }; data?: unknown[] }) => r.meta?.total ?? r.data?.length ?? 0;

/**
 * "Needs your attention": only what this person may act on, with the kind of work their role does first.
 * Accounts people see money items first, academic people see attendance and admission items first; the owner sees all.
 */
export function Attention({ text }: { text: L }) {
  const [items, setItems] = useState<Todo[] | null>(null);
  const [dues, setDues] = useState<Dues[]>([]);
  useEffect(() => {
    let live = true;
    void (async () => {
      const me = await apiFetch<{ perms: string[] }>('/auth/me').catch(() => ({ perms: [] as string[] }));
      const p = me.perms; const money: Todo[] = []; const school: Todo[] = [];
      const jobs: Promise<void>[] = [];
      if (can(p, 'fees.payment.approve')) {
        jobs.push(apiFetch<{ meta: { total: number } }>('/billing/payments?status=pending_verification&limit=1').then((r) => { money.push({ key: 'pay', label: text.todoPay, n: total(r), href: '/center/billing' }); }).catch(() => {}));
        jobs.push(apiFetch<{ data: unknown[] }>('/billing/waiver-requests').then((r) => { money.push({ key: 'waive', label: text.todoWaive, n: total(r), href: '/center/billing' }); }).catch(() => {}));
      }
      if (can(p, 'fees.invoice.read')) jobs.push(apiFetch<{ totals: { overdue_count?: number; open_count: number }; top_dues: Dues[] }>('/billing/reports/overview').then((r) => { if (live) setDues(r.top_dues.filter((d) => d.days_overdue > 0).slice(0, 5)); }).catch(() => {}));
      if (can(p, 'schedule.session.update')) jobs.push(apiFetch<{ meta?: { total: number }; data?: unknown[] }>('/attendance/corrections?status=pending').then((r) => { school.push({ key: 'fix', label: text.todoFix, n: total(r), href: '/center/attendance' }); }).catch(() => {}));
      if (can(p, 'students.enrollment.approve')) jobs.push(apiFetch<{ meta: { total: number } }>('/enrollments?status=pending&limit=1').then((r) => { school.push({ key: 'enr', label: text.todoEnroll, n: total(r), href: '/center/enrollments' }); }).catch(() => {}));
      await Promise.all(jobs);
      const accountsFirst = can(p, 'fees.payment.approve') && !can(p, 'schedule.session.update');
      const order = (a: Todo[]) => a.sort((x, y) => x.key.localeCompare(y.key));
      if (live) setItems(accountsFirst ? [...order(money), ...order(school)] : [...order(school), ...order(money)]);
    })();
    return () => { live = false; };
  }, [text]);
  if (!items || (items.length === 0 && dues.length === 0)) return null;
  return (
    <div id="attention"><Card>
      <h2 className="inline-flex items-center gap-2 font-semibold"><Icon name="bell" className="h-4 w-4 text-accent" />{text.attention}</h2>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {items.map((i) => (
          <li key={i.key}><Link href={i.href} className="flex items-center justify-between gap-3 rounded-xl border border-line px-3 py-2.5 text-sm hover:border-accent/50">
            <span>{i.label}</span><span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums ${i.n > 0 ? 'bg-warn/15 text-warn' : 'bg-surface-2 text-muted'}`}>{i.n}</span></Link></li>
        ))}
      </ul>
      {dues.length > 0 && (
        <div className="mt-4">
          <p className="text-xs font-medium uppercase tracking-wide text-muted">{text.todoDues}</p>
          <ul className="mt-1 divide-y divide-line text-sm">
            {dues.map((d) => <li key={d.student_id} className="flex justify-between gap-3 py-1.5"><span>{d.student_name} <span className="text-xs text-muted">· {d.days_overdue} {text.days}</span></span><span className="tabular-nums text-danger">৳{Number(d.balance).toLocaleString('en-US')}</span></li>)}
          </ul>
        </div>
      )}
    </Card></div>
  );
}
