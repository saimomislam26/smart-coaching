'use client';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, apiFetch } from '@/lib/auth-client';
import { Button } from './ui/button';
import { Card } from './ui/card';
import { Icon, IconChip } from './ui/icon';
import { Pager, ShowMore } from './ui/pager';

export type AttText = typeof import('@/lib/i18n').dictionaries.en.attp;
interface Cls { id: string; date: string; start_time: string; end_time: string; batch_name: string; subject_name: string | null; status: string }
interface Row { id: string; name: string; status: string | null; absence_reason: string | null }
interface Roster { window: { locked: boolean; not_open_yet: boolean }; counts: Record<string, number>; students: Row[] }
interface Mine { student: { id: string; name: string }; summary: { classes: number; attended: number; percent: number | null }; records: { session_id?: string; date: string; start_time: string; batch_name: string; status: string }[] }
const STATUSES = ['present', 'late', 'absent', 'excused', 'left_early'];
const msg = (t: Record<string, string>, e: unknown) => t[e instanceof ApiError ? e.code : 'UNKNOWN'] ?? t.UNKNOWN;
const sub = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));
const input = 'h-11 rounded-xl border border-line bg-surface px-3 text-sm';

const TONE = (p: number | null) => (p === null ? 'text-muted' : p >= 85 ? 'text-success' : p >= 70 ? 'text-warn' : 'text-danger');
const STATUS_STYLE: Record<string, string> = { present: 'bg-success/10 text-success', late: 'bg-warn/10 text-warn', absent: 'bg-danger/10 text-danger', excused: 'bg-accent-soft text-accent', left_early: 'bg-warn/10 text-warn' };
/** A round progress meter for a percentage. */
function Ring({ percent }: { percent: number | null }) {
  const r = 26; const c = 2 * Math.PI * r; const v = percent ?? 0;
  return (
    <span className={`relative grid h-16 w-16 shrink-0 place-items-center ${TONE(percent)}`} role="img" aria-label={percent === null ? '—' : `${percent}%`}>
      <svg viewBox="0 0 64 64" className="absolute inset-0 -rotate-90"><circle cx="32" cy="32" r={r} fill="none" strokeWidth="6" className="stroke-line" /><circle cx="32" cy="32" r={r} fill="none" strokeWidth="6" strokeLinecap="round" stroke="currentColor" strokeDasharray={c} strokeDashoffset={c * (1 - v / 100)} /></svg>
      <span className="text-sm font-semibold tabular-nums">{percent === null ? '—' : `${percent}%`}</span>
    </span>
  );
}

/** One child's attendance: the percentage for the period, and the classes 10 at a time (the server pages them). */
export function ChildAttendance({ studentId, name, t, pn, locale }: { studentId: string; name: string; t: AttText; pn: { prev: string; next: string; page: string }; locale: string }) {
  const [page, setPage] = useState(1); const [m, setM] = useState<(Mine & { meta?: { has_more: boolean; total: number } }) | null>(null); const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true; setBusy(true);
    apiFetch<{ data: (Mine & { meta?: { has_more: boolean; total: number } })[] }>(`/me/attendance?student_id=${studentId}&limit=10&page=${page}`).then((r) => { if (live) { setM(r.data[0] ?? null); setBusy(false); } }).catch(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [studentId, page]);
  const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(locale === 'bn' ? 'bn-BD' : 'en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return (
    <Card>
      <div className="flex items-center gap-3" data-child={name}>
        <Ring percent={m?.summary.percent ?? null} />
        <div className="min-w-0"><p className="truncate font-semibold">{name}</p><p className="text-xs text-muted">{m ? sub(t.classesOf, { a: m.summary.attended, n: m.summary.classes }) : '…'}</p></div>
      </div>
      <p className="mt-4 text-xs font-medium uppercase tracking-wide text-muted">{t.last}</p>
      {m && m.records.length === 0 ? <p className="mt-2 text-sm text-muted">{t.noHistory}</p> : (
        <ul className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-1.5 text-sm" aria-busy={busy}>
          {(m?.records ?? []).map((r) => <li key={r.session_id ?? `${r.date}${r.start_time}`} className="flex items-center justify-between gap-2 rounded-lg border border-line px-3 py-2"><span className="min-w-0 truncate"><span className="tabular-nums text-muted">{day(r.date)} · {r.start_time}</span> · {r.batch_name}</span><span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[r.status] ?? 'bg-surface-2 text-muted'}`}>{t.statuses[r.status] ?? r.status}</span></li>)}
        </ul>
      )}
      <Pager page={page} hasMore={!!m?.meta?.has_more} busy={busy} onPage={setPage} text={pn} />
    </Card>
  );
}

interface Today { date: string; status: string | null; check_in: string | null; check_out: string | null }
const hhmm = (v: string | null, locale: string) => (v ? new Date(v).toLocaleTimeString(locale === 'bn' ? 'bn-BD' : 'en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dhaka' }) : '—');
const DAY_TONE: Record<string, string> = { present: 'bg-success/10 text-success', late: 'bg-warn/10 text-warn', leave: 'bg-accent-soft text-accent', absent: 'bg-danger/10 text-danger' };

/** "My day": today's check-in state at a glance, with one big button that does the next sensible thing. */
function MyDay({ t, locale }: { t: AttText; locale: string }) {
  const [d, setD] = useState<Today | null>(null); const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null); const [busy, setBusy] = useState(false);
  const load = useCallback(() => apiFetch<Today>('/teacher-attendance/today').then(setD).catch(() => setD({ date: '', status: null, check_in: null, check_out: null })), []);
  useEffect(() => { void load(); }, [load]);
  async function ping(path: string, ok: (r: { status?: string }) => string) { setNote(null); setBusy(true); try { setNote({ ok: true, text: ok(await apiFetch<{ status?: string }>(path, { method: 'POST', body: {} })) }); await load(); } catch (e) { setNote({ ok: false, text: msg(t.errors, e) }); } setBusy(false); }
  const inDone = !!d?.check_in; const outDone = !!d?.check_out;
  const day = new Date().toLocaleDateString(locale === 'bn' ? 'bn-BD' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Dhaka' });
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0"><h3 className="flex items-center gap-2 font-semibold"><IconChip name="clock" tone="accent" className="h-8 w-8" />{t.myDay}</h3><p className="mt-1 text-xs text-muted">{day}</p></div>
        <span id="day-status" className={'rounded-full px-3 py-1 text-xs font-medium ' + (DAY_TONE[d?.status ?? ''] ?? 'bg-surface-2 text-muted')}>{d?.status ? (t.dayStatus[d.status] ?? d.status) : t.notYet}</span>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-3 text-center">
        <div className="rounded-xl border border-line px-3 py-3"><p className="text-xs text-muted">{t.timeIn}</p><p className="mt-1 text-xl font-semibold tabular-nums" id="day-in">{hhmm(d?.check_in ?? null, locale)}</p></div>
        <div className="rounded-xl border border-line px-3 py-3"><p className="text-xs text-muted">{t.timeOut}</p><p className="mt-1 text-xl font-semibold tabular-nums" id="day-out">{hhmm(d?.check_out ?? null, locale)}</p></div>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button type="button" className="min-w-36 flex-1 gap-2" disabled={busy || inDone} onClick={() => void ping('/teacher-attendance/check-in', (r) => sub(t.checkedIn, { s: t.statuses[r.status ?? 'present'] ?? '' }))}><Icon name="check" className="h-4 w-4" />{t.checkIn}</Button>
        <Button type="button" variant="secondary" className="min-w-36 flex-1 gap-2" disabled={busy || !inDone || outDone} onClick={() => void ping('/teacher-attendance/check-out', () => t.checkedOut)}><Icon name="logout" className="h-4 w-4" />{t.checkOut}</Button>
      </div>
      {note && <p role={note.ok ? 'status' : 'alert'} className={'mt-3 rounded-lg border px-3 py-2 text-sm ' + (note.ok ? 'border-success/30 bg-success/10 text-success' : 'border-danger/30 bg-danger/10 text-danger')}>{note.text}</p>}
    </Card>
  );
}

/** The teacher's attendance desk: today's check-in, then the classes that can still be marked. */
export function TakePanel({ classes, loaded, t, locale }: { classes: Cls[]; loaded: boolean; t: AttText; locale: string }) {
  const [open, setOpen] = useState<string | null>(null);
  const mine = classes.filter((c) => c.status === 'scheduled' || c.status === 'completed');
  const day = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString(locale === 'bn' ? 'bn-BD' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  return (
    <div className="grid gap-4">
      <MyDay t={t} locale={locale} />
      <Card>
        <h3 className="flex items-center gap-2 font-semibold"><IconChip name="checkCircle" tone="accent" className="h-8 w-8" />{t.takeTitle}</h3><p className="mt-1 text-xs text-muted">{t.takeHint}</p>
        {!loaded ? <p className="mt-3 text-sm text-muted">…</p> : mine.length === 0 ? <p className="mt-3 rounded-xl border border-dashed border-line px-3 py-6 text-center text-sm text-muted">{t.noneToday}</p> : (
          <ul className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-2 text-sm" id="take-list">
            {mine.map((c) => (
              <li key={c.id} className="rounded-xl border border-line px-3 py-3">
                <div className="flex items-center justify-between gap-3"><span className="min-w-0"><span className="block truncate font-medium">{c.batch_name}{c.subject_name ? ' · ' + c.subject_name : ''}</span><span className="block text-xs tabular-nums text-muted">{day(c.date)} · {c.start_time}–{c.end_time}</span></span>
                  <Button type="button" variant="secondary" className="h-9 shrink-0" onClick={() => setOpen(open === c.id ? null : c.id)}>{open === c.id ? t.closeSheet : t.open}</Button></div>
                {open === c.id && <Sheet id={c.id} t={t} />}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

interface Leave { id: string; from_date: string; to_date: string; days: number; reason: string | null; status: string; created_at: string }
const LEAVE_TONE: Record<string, string> = { pending: 'bg-warn/10 text-warn', approved: 'bg-success/10 text-success', rejected: 'bg-danger/10 text-danger' };
const LEAVE_PAGE = 5;

/** Ask for leave, and see every request you made with what the center decided. */
export function LeavePanel({ t, pn, locale }: { t: AttText; pn: { prev: string; next: string; page: string }; locale: string }) {
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null); const [leave, setLeave] = useState({ from: '', to: '', reason: '' });
  const [filter, setFilter] = useState(''); const [page, setPage] = useState(1); const [busy, setBusy] = useState(false);
  const [list, setList] = useState<{ data: Leave[]; counts: Record<string, number>; meta: { has_more: boolean; total: number } } | null>(null);
  const load = useCallback(() => { setBusy(true); return apiFetch<NonNullable<typeof list>>('/teacher-leaves?limit=' + LEAVE_PAGE + '&page=' + page + (filter ? '&status=' + filter : '')).then(setList).catch(() => setList({ data: [], counts: {}, meta: { has_more: false, total: 0 } })).finally(() => setBusy(false)); }, [page, filter]);
  useEffect(() => { void load(); }, [load]);
  async function sendLeave(e: React.FormEvent) {
    e.preventDefault(); setNote(null);
    try { await apiFetch('/teacher-leaves', { method: 'POST', body: { from_date: leave.from, to_date: leave.to || leave.from, reason: leave.reason || undefined } }); setNote({ ok: true, text: t.leaveSent }); setLeave({ from: '', to: '', reason: '' }); setFilter(''); setPage(1); await load(); }
    catch (err) { setNote({ ok: false, text: msg(t.errors, err) }); }
  }
  const day = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString(locale === 'bn' ? 'bn-BD' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const range = (l: Leave) => (l.from_date === l.to_date ? day(l.from_date) : day(l.from_date) + ' – ' + day(l.to_date));
  const total = Object.values(list?.counts ?? {}).reduce((a, b) => a + b, 0);
  return (
    <div className="grid gap-4">
      <Card>
        <form onSubmit={sendLeave} className="grid gap-3 sm:grid-cols-[auto_auto_1fr_auto] sm:items-end">
          <h4 className="flex items-center gap-2 text-sm font-medium sm:col-span-4"><IconChip name="calendar" tone="warn" className="h-7 w-7" />{t.leaveTitle}</h4>
          <label className="grid gap-1 text-xs text-muted">{t.leaveFrom}<input type="date" required className={input} value={leave.from} onChange={(e) => setLeave({ ...leave, from: e.target.value })} /></label>
          <label className="grid gap-1 text-xs text-muted">{t.leaveTo}<input type="date" className={input} value={leave.to} min={leave.from || undefined} onChange={(e) => setLeave({ ...leave, to: e.target.value })} /></label>
          <label className="grid gap-1 text-xs text-muted">{t.leaveReason}<input className={input} maxLength={300} value={leave.reason} onChange={(e) => setLeave({ ...leave, reason: e.target.value })} /></label>
          <Button type="submit" variant="secondary">{t.leaveSend}</Button>
        </form>
        {note && <p role={note.ok ? 'status' : 'alert'} className={'mt-3 rounded-lg border px-3 py-2 text-sm ' + (note.ok ? 'border-success/30 bg-success/10 text-success' : 'border-danger/30 bg-danger/10 text-danger')}>{note.text}</p>}
      </Card>
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-medium">{t.leaveHistory}</h4>
          <div className="flex flex-wrap gap-1" role="group" aria-label={t.leaveHistory}>
            {(['', 'pending', 'approved', 'rejected'] as const).map((k) => <button key={k || 'all'} type="button" aria-pressed={filter === k} onClick={() => { setFilter(k); setPage(1); }} className={'h-8 rounded-full border px-3 text-xs font-medium ' + (filter === k ? 'border-accent bg-accent text-white' : 'border-line text-muted hover:text-fg')}>{k ? t.leaveStatus[k] : t.all} {list ? '(' + (k ? list.counts[k] ?? 0 : total) + ')' : ''}</button>)}
          </div>
        </div>
        {list && list.data.length === 0 ? <p className="mt-3 rounded-xl border border-dashed border-line px-3 py-6 text-center text-sm text-muted">{t.leaveNone}</p> : (
          <ul className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-2" id="my-leaves" aria-busy={busy}>
            {(list?.data ?? []).map((l) => (
              <li key={l.id} className="flex items-start justify-between gap-3 rounded-xl border border-line px-3 py-3 text-sm">
                <span className="min-w-0"><span className="block font-medium">{range(l)}<span className="ml-2 text-xs font-normal text-muted">{sub(l.days === 1 ? t.leaveDay : t.leaveDays, { n: l.days })}</span></span>
                  {l.reason && <span className="mt-0.5 block break-words text-xs text-muted">{l.reason}</span>}</span>
                <span className={'shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ' + (LEAVE_TONE[l.status] ?? 'bg-surface-2 text-muted')}>{t.leaveStatus[l.status] ?? l.status}</span>
              </li>
            ))}
          </ul>
        )}
        <Pager page={page} hasMore={!!list?.meta.has_more} busy={busy} onPage={setPage} text={pn} />
      </Card>
    </div>
  );
}

function Sheet({ id, t }: { id: string; t: AttText }) {
  const [r, setR] = useState<Roster | null>(null); const [shown, setShown] = useState(10); const [edit, setEdit] = useState<Record<string, string>>({}); const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => { try { setR(await apiFetch<Roster>(`/sessions/${id}/attendance`)); setEdit({}); } catch (e) { setNote({ ok: false, text: msg(t.errors, e) }); } }, [id, t]);
  useEffect(() => { void load(); }, [load]);
  async function save(rest?: string) {
    setNote(null);
    try { setR(await apiFetch<Roster>(`/sessions/${id}/attendance`, { method: 'PUT', body: { marks: Object.entries(edit).map(([student_id, status]) => ({ student_id, status })), rest } })); setEdit({}); setNote({ ok: true, text: t.saved }); }
    catch (e) { setNote({ ok: false, text: msg(t.errors, e) }); }
  }
  if (!r) return <p className="mt-2 text-xs text-muted">…</p>;
  const editable = !r.window.locked && !r.window.not_open_yet;
  return (
    <div className="mt-3">
      {note && <p role={note.ok ? 'status' : 'alert'} className={`mb-2 rounded-lg border px-3 py-2 text-xs ${note.ok ? 'border-success/30 bg-success/10 text-success' : 'border-danger/30 bg-danger/10 text-danger'}`}>{note.text}</p>}
      <ul className="grid gap-2">
        {r.students.slice(0, shown).map((s) => (
          <li key={s.id} className="flex items-center justify-between gap-2" data-student={s.name}>
            <span>{s.name}</span>
            {editable ? (
              <select aria-label={s.name} className={input} value={edit[s.id] ?? s.status ?? ''} onChange={(e) => setEdit({ ...edit, [s.id]: e.target.value })}>
                <option value="" disabled>{t.notMarked}</option>{STATUSES.map((k) => <option key={k} value={k}>{t.statuses[k]}</option>)}
              </select>
            ) : <span className="text-muted">{s.status ? t.statuses[s.status] : t.notMarked}</span>}
          </li>
        ))}
      </ul>
      <ShowMore hasMore={r.students.length > shown} onMore={() => setShown(shown + 10)} label={sub(t.showMore, { n: r.students.length - shown })} />
      {editable && <div className="mt-3 flex flex-wrap gap-2"><Button type="button" disabled={!Object.keys(edit).length} onClick={() => void save()}>{t.save}</Button><Button type="button" variant="secondary" onClick={() => void save('present')}>{t.markRest}</Button></div>}
    </div>
  );
}
