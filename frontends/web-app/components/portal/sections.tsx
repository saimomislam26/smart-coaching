'use client';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/auth-client';
import { SkeletonPage } from '@/components/ui/skeleton';
import { strongPassword } from '@/lib/validate';
import { Button } from '../ui/button';
import { Card } from '../ui/card';
import { Field } from '../ui/field';
import { Icon, IconChip, type IconName } from '../ui/icon';
import { Pager } from '../ui/pager';
import { Bell } from '../bell';
import { FeesPanel } from '../fees-panel';
import { ChildAttendance, LeavePanel, TakePanel } from '../attendance-panel';
import { SECTIONS, msg, usePortal, type Kind } from './shell';

export interface Class { id: string; date: string; start_time: string; end_time: string; batch_name: string; subject_name: string | null; effective_teacher_name: string | null; substitute_name: string | null; classroom_name: string | null; status: string; online_link: string | null }
interface Sess { id: string; device_name: string | null; last_used_at: string | null; current: boolean }
interface Att { student: { id: string; name: string }; summary: { percent: number | null } }

const BELL_EN = { title: 'Notifications', empty: 'Nothing new yet.', markAll: 'Mark all as read', open: 'Notifications', more: 'Show older', error: 'Could not load notifications.' };
const BELL_BN = { title: 'নোটিফিকেশন', empty: 'নতুন কিছু নেই।', markAll: 'সবগুলো পড়া হয়েছে', open: 'নোটিফিকেশন', more: 'আরও পুরোনো দেখুন', error: 'নোটিফিকেশন লোড করা যায়নি।' };
export const dhakaDay = (offset = 0) => new Date(Date.now() + offset * 86400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
const when = (iso: string | null, locale: string) => (iso ? new Date(iso).toLocaleString(locale === 'bn' ? 'bn-BD' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const sub = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));
export const PAGE = 10;       // rows a page in a list; small side lists use 5

/** Title row of every section: what this page is, and the notification bell. */
function Frame({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  const { locale } = usePortal();
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="text-xl font-semibold tracking-tight">{title}</h2>{hint && <p className="mt-0.5 text-sm text-muted">{hint}</p>}</div>
        <Bell bn={locale === 'bn'} labels={locale === 'bn' ? BELL_BN : BELL_EN} />
      </div>
      {children}
    </div>
  );
}
function Tile({ icon, tone, label, value, hint, href }: { icon: IconName; tone: 'accent' | 'success' | 'warn' | 'muted'; label: string; value: string; hint: string; href?: string }) {
  const body = (
    <div className="h-full rounded-2xl border border-line bg-surface p-4 transition hover:border-accent/40">
      <div className="flex items-center gap-2.5"><IconChip name={icon} tone={tone} /><p className="text-xs font-medium text-muted">{label}</p></div>
      <p className="mt-3 text-2xl font-semibold tabular-nums">{value}</p>
      <p className="mt-0.5 truncate text-xs text-muted">{hint}</p>
    </div>
  );
  return href ? <Link href={href} className="block">{body}</Link> : body;
}

function ClassItem({ c }: { c: Class }) {
  const { t } = usePortal(); const v = t.me.pv;
  return (
    <li className={`rounded-xl border border-line p-3 text-sm ${c.status === 'cancelled' ? 'opacity-60' : 'bg-surface'}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <span className={`font-medium ${c.status === 'cancelled' ? 'line-through' : ''}`}>{c.batch_name}{c.subject_name ? ` · ${c.subject_name}` : ''}</span>
        <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-medium tabular-nums text-accent"><Icon name="clock" className="h-3 w-3" />{c.start_time}–{c.end_time}</span>
      </div>
      <p className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
        {c.effective_teacher_name && <span className="inline-flex items-center gap-1"><Icon name="user" className="h-3.5 w-3.5" />{c.effective_teacher_name}</span>}
        {c.classroom_name && <span className="inline-flex items-center gap-1"><Icon name="door" className="h-3.5 w-3.5" />{c.classroom_name}</span>}
        {c.substitute_name && <span className="inline-flex items-center gap-1 rounded-full bg-warn/10 px-2 py-0.5 text-warn"><Icon name="refresh" className="h-3 w-3" />{v.substitute}</span>}
        {c.status === 'cancelled' && <span className="inline-flex items-center gap-1 rounded-full bg-danger/10 px-2 py-0.5 text-danger"><Icon name="alert" className="h-3 w-3" />{v.cancelled}</span>}
        {c.online_link && c.status === 'scheduled' && <a href={c.online_link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-full bg-success/10 px-2 py-0.5 text-success hover:underline"><Icon name="video" className="h-3 w-3" />{v.online}</a>}
      </p>
    </li>
  );
}
/** Classes grouped under their day. */
function Days({ classes }: { classes: Class[] }) {
  const { t, locale } = usePortal(); const v = t.me.pv; const today = dhakaDay(0); const tomorrow = dhakaDay(1);
  const label = (d: string) => (d === today ? v.todayTag : d === tomorrow ? v.tomorrowTag : new Date(`${d}T00:00:00Z`).toLocaleDateString(locale === 'bn' ? 'bn-BD' : 'en-GB', { weekday: 'long', timeZone: 'UTC' }));
  const by = classes.reduce<Record<string, Class[]>>((m, c) => { (m[c.date] ??= []).push(c); return m; }, {});
  return (
    <div className="grid gap-4" id="upcoming">
      {Object.entries(by).map(([d, list]) => (
        <div key={d} className="grid grid-cols-[3.5rem_1fr] gap-3">
          <div className={`grid h-14 w-14 place-items-center rounded-2xl text-center leading-tight ${d === today ? 'bg-accent text-accent-fg' : 'bg-accent-soft text-accent'}`}><span><span className="block text-lg font-semibold tabular-nums">{d.slice(8)}</span><span className="block text-[10px] uppercase">{new Date(`${d}T00:00:00Z`).toLocaleDateString(locale === 'bn' ? 'bn-BD' : 'en-GB', { month: 'short', timeZone: 'UTC' })}</span></span></div>
          <div className="min-w-0"><p className="text-xs font-medium uppercase tracking-wide text-muted">{label(d)}</p><ul className="mt-1.5 grid gap-2">{list.map((c) => <ClassItem key={c.id} c={c} />)}</ul></div>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ overview */
export function Overview() {
  const { kind, t, me, center, locale, centers, children, mine } = usePortal(); const v = t.me.pv; const pn = t.pn;
  const [week, setWeek] = useState<Class[] | null>(null);
  const [avg, setAvg] = useState<number | null>(null);
  const [due, setDue] = useState<string | null>(null);
  useEffect(() => {
    apiFetch<{ data: Class[] }>(`/me/schedule?from=${dhakaDay(0)}&to=${dhakaDay(7)}&limit=100`).then((r) => setWeek(r.data.filter((c) => c.status !== 'rescheduled'))).catch(() => setWeek([]));
    if (kind !== 'teacher') {
      apiFetch<{ data: Att[] }>('/me/attendance?limit=1').then((r) => { const ps = r.data.map((m) => m.summary.percent).filter((p): p is number => p !== null); setAvg(ps.length ? Math.round(ps.reduce((a, b) => a + b, 0) / ps.length) : null); }).catch(() => undefined);
      apiFetch<{ total_due: string }>('/billing/me/fees?limit=1').then((r) => setDue(r.total_due)).catch(() => undefined);
    }
  }, [kind]);
  if (!me) return <SkeletonPage label={pn.loading} />;
  const live = (week ?? []).filter((c) => c.status !== 'cancelled'); const today = dhakaDay(0);
  const todays = live.filter((c) => c.date === today); const next = live[0] ?? null;
  const batchNames = kind === 'student' ? (mine?.enrollments.filter((e) => e.status === 'approved').map((e) => e.batch_name) ?? []) : [...new Set(live.map((c) => c.batch_name))];
  const base = `/${kind}`;
  return (
    <Frame title={pn.overview}>
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-accent to-violet-600 p-6 text-white shadow-sm sm:p-8">
        <span aria-hidden className="pointer-events-none absolute -right-10 -top-10 h-44 w-44 rounded-full bg-white/10" /><span aria-hidden className="pointer-events-none absolute -bottom-16 right-24 h-40 w-40 rounded-full bg-white/5" />
        <div className="relative flex flex-wrap items-center gap-4">
          {center?.logo_url
            // eslint-disable-next-line @next/next/no-img-element -- short-lived signed/CDN URL; next/image optimisation does not apply
            ? <img src={center.logo_url} alt={center.name} className="h-16 w-16 rounded-2xl border border-white/30 bg-white object-contain p-1" />
            : <span aria-hidden className="grid h-16 w-16 place-items-center rounded-2xl bg-white/20 text-2xl font-semibold">{(center?.name ?? me.display_name).slice(0, 1)}</span>}
          <div className="min-w-[12rem] flex-1">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-medium"><Icon name={kind === 'teacher' ? 'teacher' : kind === 'guardian' ? 'users' : 'graduation'} className="h-3.5 w-3.5" />{v.tag[kind]}</span>
            <h3 className="mt-2 break-words text-xl font-semibold tracking-tight sm:text-2xl">{t.me.welcome}, {me.display_name}</h3>
            {center && <p className="mt-0.5 inline-flex items-center gap-1.5 text-sm text-white/85"><Icon name="building" className="h-4 w-4" />{center.name}</p>}
          </div>
          {centers.length > 1 && <Link href="/centers" className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-full bg-white/15 px-4 text-sm font-medium hover:bg-white/25 sm:w-auto"><Icon name="swap" className="h-4 w-4" />{t.me.switchCenter} ({centers.length})</Link>}
        </div>
      </section>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" id="glance">
        <Tile icon="clock" tone="accent" label={v.tiles.next} value={next ? next.start_time : '—'} hint={next ? `${next.date === today ? v.todayTag : next.date.slice(5)} · ${next.batch_name}` : v.tiles.nextNone} href={`${base}/classes`} />
        <Tile icon="calendar" tone="success" label={sub(v.tiles.inRange, { n: 7 })} value={String(live.length)} hint={sub(v.tiles.todayN, { n: todays.length })} href={`${base}/classes`} />
        {kind === 'teacher'
          ? <Tile icon="layers" tone="warn" label={v.tiles.batches} value={String(batchNames.length)} hint={batchNames[0] ?? v.noBatchesTeacher} href={`${base}/classes`} />
          : <Tile icon="trend" tone="warn" label={v.tiles.attendance} value={avg === null ? '—' : `${avg}%`} hint={avg === null ? v.tiles.attendanceNone : v.attendanceTitle} href={`${base}/attendance`} />}
        {kind !== 'teacher'
          ? <Tile icon="wallet" tone={due !== null && Number(due) > 0 ? 'warn' : 'success'} label={v.tiles.due} value={due === null ? '—' : `৳${due}`} hint={due === null ? '' : Number(due) > 0 ? v.tiles.dueSome : v.tiles.dueNone} href={`${base}/fees`} />
          : <Tile icon="building" tone="muted" label={v.tiles.centers} value="1" hint={center?.name ?? ''} />}
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <div className="flex items-center justify-between gap-3"><h3 className="flex items-center gap-2 font-semibold"><Icon name="calendar" className="h-[18px] w-[18px] text-accent" />{pn.nextClasses}</h3><Link href={`${base}/classes`} className="text-sm text-accent hover:underline">{pn.seeAll}</Link></div>
          {week === null ? <p className="mt-3 text-sm text-muted">…</p> : live.length === 0 ? <p className="mt-3 text-sm text-muted">{sub(v.none, { n: 7 })}</p> : <div className="mt-4"><Days classes={live.slice(0, 5)} /></div>}
        </Card>
        <div className="grid content-start gap-5">
          {kind === 'guardian' && (
            <Card>
              <div className="flex items-center justify-between gap-3"><h3 className="flex items-center gap-2 font-semibold"><Icon name="users" className="h-[18px] w-[18px] text-accent" />{t.pn.children}</h3><Link href={`${base}/children`} className="text-sm text-accent hover:underline">{pn.seeAll}</Link></div>
              <ul className="mt-3 grid gap-2">{children.slice(0, 5).map((c) => <li key={c.id} className="flex items-center gap-3 text-sm"><span aria-hidden className="grid h-9 w-9 place-items-center rounded-full bg-accent-soft font-semibold text-accent">{c.name.slice(0, 1)}</span><span className="min-w-0"><span className="block truncate font-medium">{c.name}</span><span className="block truncate text-xs text-muted">{c.class_name ?? ''}</span></span></li>)}</ul>
              {children.length === 0 && <p className="mt-2 text-sm text-muted">{t.me.sections.guardian.noneLinked}</p>}
            </Card>
          )}
          {kind !== 'guardian' && (
            <Card>
              <h3 className="flex items-center gap-2 font-semibold"><Icon name="book" className="h-[18px] w-[18px] text-accent" />{v.learnTitle[kind]}</h3>
              <p className="mt-3 flex flex-wrap gap-2">{batchNames.length > 0 ? batchNames.slice(0, 5).map((b) => <span key={b} className="inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-3 py-1 text-sm text-accent"><Icon name="layers" className="h-3.5 w-3.5" />{b}</span>) : <span className="text-sm text-muted">{kind === 'student' ? v.noBatches : v.noBatchesTeacher}</span>}</p>
            </Card>
          )}
          <Card>
            <h3 className="flex items-center gap-2 font-semibold"><IconChip name="sun" tone="warn" className="h-7 w-7" />{v.todayTitle}</h3>
            {todays.length === 0 ? <p className="mt-2 text-sm text-muted">{v.noToday}</p> : <ul className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-1 text-sm">{todays.map((c) => <li key={c.id} className="flex justify-between gap-2"><span className="truncate">{c.batch_name}</span><span className="tabular-nums text-muted">{c.start_time}</span></li>)}</ul>}
          </Card>
          <Card>
            <h3 className="text-sm font-semibold">{pn.quick}</h3>
            <ul className="mt-2 grid gap-1">{SECTIONS[kind].filter((s) => s.key && s.key !== 'account').map((s) => <li key={s.key}><Link href={`${base}/${s.key}`} className="flex min-h-10 items-center justify-between rounded-lg px-2 text-sm hover:bg-surface-2"><span className="inline-flex items-center gap-2"><Icon name={s.icon} className="h-4 w-4 text-accent" />{pn[s.label] as string}</span><Icon name="chevron" className="h-4 w-4 text-muted" /></Link></li>)}</ul>
          </Card>
        </div>
      </div>
      <p className="sr-only">{locale}</p>
    </Frame>
  );
}

/* ------------------------------------------------------------------ classes (paged) */
export function Classes() {
  const { t, kind } = usePortal(); const v = t.me.pv; const pn = t.pn;
  const [days, setDays] = useState<7 | 15 | 30>(7); const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Class[] | null>(null); const [more, setMore] = useState(false); const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true; setBusy(true);
    apiFetch<{ data: Class[]; meta?: { has_more: boolean } }>(`/me/schedule?from=${dhakaDay(0)}&to=${dhakaDay(days)}&limit=${PAGE}&page=${page}`).catch(() => ({ data: [] as Class[], meta: { has_more: false } }))
      .then((r) => { if (live) { setRows(r.data.filter((c) => c.status !== 'rescheduled')); setMore(!!r.meta?.has_more); setBusy(false); } });
    return () => { live = false; };
  }, [days, page]);
  return (
    <Frame title={pn.classes} hint={kind === 'teacher' ? undefined : pn.allClasses}>
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="flex items-center gap-2 font-semibold"><Icon name="calendar" className="h-[18px] w-[18px] text-accent" />{v.upcomingTitle}</h3>
          <div role="group" aria-label={v.filterLabel} className="inline-flex rounded-full border border-line bg-surface-2 p-0.5" id="range-filter">
            {([7, 15, 30] as const).map((d) => <button key={d} type="button" aria-pressed={days === d} onClick={() => { setDays(d); setPage(1); }} className={`h-9 rounded-full px-4 text-xs font-medium transition ${days === d ? 'bg-accent text-accent-fg shadow-sm' : 'text-muted hover:text-fg'}`}>{v.range[d]}</button>)}
          </div>
        </div>
        {rows === null ? <p className="mt-4 text-sm text-muted">…</p> : rows.length === 0 ? (
          <div className="mt-4 grid place-items-center rounded-2xl border border-dashed border-line py-10 text-center text-sm text-muted"><Icon name="calendar" className="mb-2 h-7 w-7 opacity-50" />{sub(v.none, { n: days })}</div>
        ) : <div className="mt-4"><Days classes={rows} /></div>}
        <Pager page={page} hasMore={more} busy={busy} onPage={setPage} text={{ prev: pn.prev, next: pn.next, page: pn.page }} />
      </Card>
    </Frame>
  );
}

/* ------------------------------------------------------------------ guardian: children */
export function Children() {
  const { t, children } = usePortal(); const v = t.me.pv; const sec = t.me.sections.guardian;
  const [page, setPage] = useState(1); const shown = children.slice((page - 1) * 6, page * 6);
  return (
    <Frame title={t.pn.children}>
      {children.length === 0 ? <Card><p className="text-sm text-muted">{sec.noneLinked}</p></Card> : (
        <>
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2" aria-label={t.pn.children}>
            {shown.map((c) => (
              <li key={c.id} className="rounded-2xl border border-line bg-surface p-4 text-sm">
                <div className="flex items-center gap-3"><span aria-hidden className="grid h-11 w-11 place-items-center rounded-full bg-accent-soft text-lg font-semibold text-accent">{c.name.slice(0, 1)}</span>
                  <div className="min-w-0"><p className="truncate font-medium">{c.name}</p><p className="font-mono text-xs text-muted">{c.student_code}</p></div></div>
                <p className="mt-3 flex flex-wrap items-center gap-2 text-xs"><span className="inline-flex items-center gap-1 rounded-full bg-success/10 px-2 py-0.5 text-success"><Icon name="check" className="h-3 w-3" />{v.status[c.status] ?? c.status}</span>{c.class_name && <span className="inline-flex items-center gap-1 text-muted"><Icon name="graduation" className="h-3 w-3" />{c.class_name}</span>}</p>
                <p className="mt-2 flex flex-wrap gap-1.5">{c.batches.length > 0 ? c.batches.map((b) => <span key={b.id} className="rounded-full border border-line px-2 py-0.5 text-xs">{b.name}</span>) : <span className="text-xs text-muted">{v.noBatches}</span>}</p>
              </li>
            ))}
          </ul>
          <Pager page={page} hasMore={children.length > page * 6} onPage={setPage} text={{ prev: t.pn.prev, next: t.pn.next, page: t.pn.page }} />
        </>
      )}
    </Frame>
  );
}

/* ------------------------------------------------------------------ attendance */
export function AttendanceSection() {
  const { t, locale, kind } = usePortal();
  const [kids, setKids] = useState<Att[] | null>(null);
  useEffect(() => { apiFetch<{ data: Att[] }>('/me/attendance?limit=1').then((r) => setKids(r.data)).catch(() => setKids([])); }, []);
  return (
    <Frame title={t.pn.attendance}>
      {kids === null ? <p className="text-sm text-muted">…</p> : kids.length === 0 ? <Card><div className="grid place-items-center py-6 text-center text-sm text-muted"><Icon name="checkCircle" className="mb-2 h-7 w-7 opacity-50" />{t.att.noHistory}</div></Card>
        : <div className="grid grid-cols-[minmax(0,1fr)] gap-5" id="att-history">{kids.map((k) => <ChildAttendance key={k.student.id} studentId={k.student.id} name={k.student.name} t={t.att} pn={t.pn} locale={locale} />)}</div>}
    </Frame>
  );
}

/* ------------------------------------------------------------------ fees */
export function FeesSection() {
  const { t, locale, center } = usePortal();
  return <Frame title={t.pn.fees}><FeesPanel t={t.fees} pn={t.pn} locale={locale} centerName={center?.name ?? ''} /></Frame>;
}

/* ------------------------------------------------------------------ teacher */
export function TakeSection() {
  const { t, locale } = usePortal(); const pn = t.pn;
  const [page, setPage] = useState(1); const [rows, setRows] = useState<Class[] | null>(null); const [more, setMore] = useState(false);
  useEffect(() => {
    let live = true;
    // the classes a teacher can still mark: from two days ago to the end of today
    apiFetch<{ data: Class[]; meta?: { has_more: boolean } }>(`/me/schedule?from=${dhakaDay(-2)}&to=${dhakaDay(0)}&limit=5&page=${page}`).catch(() => ({ data: [] as Class[], meta: { has_more: false } }))
      .then((r) => { if (live) { setRows(r.data); setMore(!!r.meta?.has_more); } });
    return () => { live = false; };
  }, [page]);
  return (
    <Frame title={pn.take} hint={t.att.takeHint}>
      <TakePanel classes={rows ?? []} loaded={rows !== null} t={t.att} locale={locale} />
      <Pager page={page} hasMore={more} onPage={setPage} text={{ prev: pn.prev, next: pn.next, page: pn.page }} />
    </Frame>
  );
}
export function LeaveSection() {
  const { t, locale } = usePortal();
  return <Frame title={t.pn.leave} hint={t.pn.leaveHelp}><LeavePanel t={t.att} pn={{ prev: t.pn.prev, next: t.pn.next, page: t.pn.page }} locale={locale} /></Frame>;
}

/* ------------------------------------------------------------------ account */
export function Account() {
  const { t, me, center, locale } = usePortal(); const v = t.me.pv; const m = t.me;
  const [sessions, setSessions] = useState<Sess[]>([]); const [sp, setSp] = useState(1);
  const [pw, setPw] = useState({ cur: '', next: '' }); const [busy, setBusy] = useState(false); const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const loadSessions = useCallback(() => apiFetch<{ data: Sess[] }>('/auth/me/sessions').then((r) => setSessions(r.data)).catch(() => undefined), []);
  useEffect(() => { void loadSessions(); }, [loadSessions]);
  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    if (!strongPassword(pw.next)) { setNote({ ok: false, text: m.errors.WEAK_PASSWORD }); return; }
    setBusy(true); setNote(null);
    try { await apiFetch('/auth/password/change', { method: 'POST', body: { current_password: pw.cur, new_password: pw.next } }); setPw({ cur: '', next: '' }); setNote({ ok: true, text: m.changed }); await loadSessions(); }
    catch (err) { setNote({ ok: false, text: msg(m.errors, err) }); } finally { setBusy(false); }
  }
  async function signOutDevice(id: string) { try { await apiFetch(`/auth/me/sessions/${id}`, { method: 'DELETE' }); await loadSessions(); } catch (e) { setNote({ ok: false, text: msg(m.errors, e) }); } }
  if (!me) return <p className="text-sm text-muted">…</p>;
  const addr = [center?.address?.line1, center?.address?.district].filter(Boolean).join(', ');
  const shown = sessions.slice((sp - 1) * 5, sp * 5); const others = sessions.filter((s) => !s.current);
  return (
    <Frame title={t.pn.account}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-2">
        <Card>
          <h3 className="flex items-center gap-2 font-semibold"><Icon name="user" className="h-[18px] w-[18px] text-accent" />{v.accountTitle}</h3>
          <dl className="mt-3 grid gap-3 text-sm">
            <Row icon="phone" label={m.phone}>{me.phone ?? m.none}</Row>
            <Row icon="mail" label={m.email}><span className="break-all">{me.email ?? m.none}</span></Row>
            <Row icon="globe" label={m.language}>{m.langNames[me.locale] ?? me.locale}</Row>
          </dl>
        </Card>
        <Card>
          <h3 className="flex items-center gap-2 font-semibold"><Icon name="building" className="h-[18px] w-[18px] text-accent" />{v.centerTitle}</h3>
          <dl className="mt-3 grid gap-3 text-sm">
            <Row icon="tag" label={m.centerCode}><span className="font-mono">{center?.slug ?? m.none}</span></Row>
            <Row icon="phone" label={m.phone}>{center?.phone ?? m.none}</Row>
            <Row icon="mail" label={m.email}><span className="break-all">{center?.email ?? m.none}</span></Row>
            {addr && <Row icon="pin" label={v.address}>{addr}</Row>}
          </dl>
        </Card>
        <Card>
          <h3 className="flex items-center gap-2 font-semibold"><Icon name="monitor" className="h-[18px] w-[18px] text-accent" />{m.devices}</h3>
          <ul className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-2 text-sm">
            {shown.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 rounded-xl border border-line px-3 py-2">
                <span className="min-w-0"><span className="block truncate">{s.device_name ?? '—'}{s.current && <span className="ml-2 rounded-full bg-accent-soft px-2 py-0.5 text-xs text-accent">{m.thisDevice}</span>}</span>
                  <span className="block text-xs text-muted">{m.lastUsed}: {when(s.last_used_at, locale)}</span></span>
                {!s.current && <button onClick={() => signOutDevice(s.id)} className="inline-flex shrink-0 items-center gap-1 text-xs text-danger hover:underline"><Icon name="logout" className="h-3 w-3" />{m.signOutDevice}</button>}
              </li>
            ))}
          </ul>
          <Pager page={sp} hasMore={sessions.length > sp * 5} onPage={setSp} text={{ prev: t.pn.prev, next: t.pn.next, page: t.pn.page }} />
          {others.length === 0 && <p className="mt-2 text-xs text-muted">{m.noOthers}</p>}
        </Card>
        <Card>
          <h3 className="flex items-center gap-2 font-semibold"><Icon name="lock" className="h-[18px] w-[18px] text-accent" />{m.changePassword}</h3>
          <form onSubmit={changePassword} className="mt-3 grid gap-3" noValidate>
            <Field id="cur" type="password" label={m.current} value={pw.cur} onChange={(e) => setPw({ ...pw, cur: e.target.value })} autoComplete="current-password" required />
            <Field id="new" type="password" label={m.next} placeholder={m.hint} value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} autoComplete="new-password" required />
            {note && <p role={note.ok ? 'status' : 'alert'} className={`rounded-lg border px-3 py-2 text-sm ${note.ok ? 'border-success/30 bg-success/10 text-success' : 'border-danger/30 bg-danger/10 text-danger'}`}>{note.text}</p>}
            <Button type="submit" disabled={busy} variant="secondary" className="justify-self-start">{busy ? m.changing : m.change}</Button>
          </form>
        </Card>
      </div>
    </Frame>
  );
}
function Row({ icon, label, children }: { icon: IconName; label: string; children: ReactNode }) {
  return <div className="flex items-start gap-3"><span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-surface-2 text-muted"><Icon name={icon} className="h-3.5 w-3.5" /></span><div className="min-w-0"><dt className="text-xs text-muted">{label}</dt><dd>{children}</dd></div></div>;
}

export function Section({ kind, section }: { kind: Kind; section: string }) {
  switch (section) {
    case '': return <Overview />;
    case 'classes': return <Classes />;
    case 'children': return kind === 'guardian' ? <Children /> : null;
    case 'attendance': return kind !== 'teacher' ? <AttendanceSection /> : null;
    case 'fees': return kind !== 'teacher' ? <FeesSection /> : null;
    case 'take': return kind === 'teacher' ? <TakeSection /> : null;
    case 'leave': return kind === 'teacher' ? <LeaveSection /> : null;
    case 'account': return <Account />;
    default: return null;
  }
}
