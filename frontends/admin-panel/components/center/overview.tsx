'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/auth-client';
import { Card } from '@/components/ui/card';
import { Icon, IconChip, type IconName } from '@/components/ui/icon';
import { Attention } from './overview-todo';

type L = typeof import('@/lib/i18n').dictionaries.en.center.live;
interface Cls { id: string; start_time: string; end_time: string; batch_name: string; subject_name: string | null; effective_teacher_name: string | null; classroom_name: string | null; status: string }

/** The live overview of a center: numbers that matter today, today's classes and one-click shortcuts. Anything the signed-in person may not read shows "—". */
export function CenterOverview({ text }: { text: L }) {
  const [n, setN] = useState<{ students: number | null; teachers: number | null; batches: number | null; pending: number | null }>({ students: null, teachers: null, batches: null, pending: null });
  const [today, setToday] = useState<Cls[] | null>(null);
  const [money, setMoney] = useState<{ invoiced_this_month: string; collected_this_month: string; overdue: string } | null>(null);   // stays hidden for people who may not read fees
  const [partial, setPartial] = useState<string[]>([]);
  // one call for the whole home: a part that is down comes back empty and is named, the rest still shows
  useEffect(() => {
    apiFetch<{ students: number | null; teachers: number | null; batches: number | null; pending_enrollments: number | null; today: Cls[] | null; money: { invoiced_this_month: string; collected_this_month: string; overdue: string } | null; partial: string[] }>('/dashboard')
      .then((r) => {
        setN({ students: r.students, teachers: r.teachers, batches: r.batches, pending: r.pending_enrollments });
        setToday((r.today ?? []).filter((x) => x.status !== 'rescheduled').sort((x, y) => x.start_time.localeCompare(y.start_time)));
        setMoney(r.money); setPartial(r.partial);
      }).catch(() => { setToday([]); setPartial(['all']); });
  }, []);
  const tiles: [string, number | null, IconName, 'accent' | 'success' | 'warn' | 'muted', string][] = [
    [text.students, n.students, 'graduation', 'accent', '/center/students'], [text.teachers, n.teachers, 'teacher', 'success', '/center/teachers'],
    [text.batches, n.batches, 'layers', 'muted', '/center/batches'], [text.today, today ? today.length : null, 'calendar', 'accent', '/center/schedule'], [text.pending, n.pending, 'clipboard', 'warn', '/center/enrollments'],
  ];
  const actions: [string, IconName, string][] = [[text.actions[0], 'plus', '/center/students'], [text.actions[1], 'checkCircle', '/center/attendance'], [text.actions[2], 'calendar', '/center/schedule'], [text.actions[3], 'clipboard', '/center/enrollments']];
  return (
    <div className="grid gap-4">
      {partial.length > 0 && <p role="status" id="overview-partial" className="rounded-xl border border-warn/30 bg-warn/10 px-3 py-2 text-sm text-warn">{text.partial}</p>}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5" id="overview-tiles">
        {tiles.map(([label, value, icon, tone, href]) => (
          <Link key={label} href={href} className="group rounded-[var(--radius-card)] border border-line bg-surface p-4 transition hover:-translate-y-0.5 hover:border-accent/50 hover:shadow-sm">
            <div className="flex items-center justify-between"><IconChip name={icon} tone={tone} /><Icon name="arrow" className="h-4 w-4 text-muted opacity-0 transition group-hover:opacity-100" /></div>
            <p className="mt-3 text-2xl font-semibold tabular-nums">{value === null ? '—' : value}</p>
            <p className="text-xs text-muted">{label}</p>
          </Link>
        ))}
      </div>
      <Attention text={text} />
      {money && (
        <Link href="/center/billing" id="overview-money" className="rounded-[var(--radius-card)] border border-line bg-surface p-4 transition hover:border-accent/50">
          <div className="flex items-center justify-between"><h2 className="font-semibold">{text.money}</h2><span className="text-xs text-accent">{text.moneyMore}</span></div>
          <dl className="mt-3 grid grid-cols-3 gap-3 text-sm">
            {([[text.moneyBilled, money.invoiced_this_month, ''], [text.moneyReceived, money.collected_this_month, ''], [text.moneyOverdue, money.overdue, Number(money.overdue) > 0 ? 'text-danger' : '']] as const).map(([l, v, c]) => (
              <div key={l}><dt className="text-xs text-muted">{l}</dt><dd className={`text-lg font-semibold tabular-nums ${c}`}>৳{Number(v).toLocaleString('en-US')}</dd></div>
            ))}
          </dl>
        </Link>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <div className="flex items-center justify-between"><h2 className="inline-flex items-center gap-2 font-semibold"><Icon name="calendar" className="h-4 w-4 text-accent" />{text.todayTitle}</h2><Link href="/center/schedule" className="inline-block py-1.5 text-sm text-accent hover:underline">{text.more}</Link></div>
          {!today || today.length === 0 ? (
            <div className="mt-4 grid place-items-center rounded-xl border border-dashed border-line py-8 text-center text-sm text-muted"><Icon name="calendar" className="mb-2 h-6 w-6 opacity-50" />{today ? text.noToday : '…'}</div>
          ) : (
            <ul className="mt-3 grid gap-2" id="overview-today">
              {today.map((c) => (
                <li key={c.id} className={`flex items-center gap-3 rounded-xl border border-line px-3 py-2.5 ${c.status === 'cancelled' ? 'opacity-60' : ''}`}>
                  <span className="grid w-16 shrink-0 place-items-center rounded-lg bg-accent-soft py-1.5 text-xs font-semibold tabular-nums text-accent"><span>{c.start_time}</span><span className="font-normal opacity-70">{c.end_time}</span></span>
                  <span className="min-w-0 text-sm"><span className={`block truncate font-medium ${c.status === 'cancelled' ? 'line-through' : ''}`}>{c.batch_name}{c.subject_name ? ` · ${c.subject_name}` : ''}</span>
                    <span className="flex flex-wrap items-center gap-x-3 text-xs text-muted">{c.effective_teacher_name && <span className="inline-flex items-center gap-1"><Icon name="user" className="h-3 w-3" />{c.effective_teacher_name}</span>}{c.classroom_name && <span className="inline-flex items-center gap-1"><Icon name="door" className="h-3 w-3" />{c.classroom_name}</span>}</span></span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <h2 className="inline-flex items-center gap-2 font-semibold"><Icon name="rocket" className="h-4 w-4 text-accent" />{text.quick}</h2>
          <ul className="mt-3 grid gap-2">
            {actions.map(([label, icon, href]) => (
              <li key={label}><Link href={href} className="group flex items-center gap-3 rounded-xl border border-line px-3 py-2.5 text-sm transition hover:border-accent/50 hover:bg-accent-soft/40"><IconChip name={icon} className="h-8 w-8" /><span className="flex-1 font-medium">{label}</span><Icon name="chevron" className="h-4 w-4 text-muted transition group-hover:translate-x-0.5" /></Link></li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}
