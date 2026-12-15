'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { confirmAction } from '@/components/ui/dialog';
import { Avatar, Card, Pill, type Tone } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { Pager, ShowMore } from '@/components/ui/pager';
import { errorText, input } from './common';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));
const todayStr = () => { const x = new Date(); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
const shiftDay = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const longDay = (d: string, bn: boolean) => new Date(`${d}T00:00:00Z`).toLocaleDateString(bn ? 'bn-BD' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const shortDay = (d: string, bn: boolean) => new Date(`${d}T00:00:00Z`).toLocaleDateString(bn ? 'bn-BD' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

interface TDay { teacher_id: string; name: string; teacher_code: string | null; status: string | null; check_in: string | null; check_out: string | null; classes: number }
interface Month { month: string; present: number; late: number; absent: number; leave: number; hours: number; days: { date: string; status: string; hours: number }[] }
interface Leave { id: string; teacher_name: string; from_date: string; to_date: string; days: number; reason: string | null; status: string; created_at: string; decided_at: string | null }
interface LeaveList { data: Leave[]; counts: Record<string, number>; meta: { page: number; limit: number; total: number; has_more: boolean } }
const TONE: Record<string, Tone> = { present: 'success', late: 'warn', absent: 'danger', leave: 'accent' };
const LEAVE_TONE: Record<string, Tone> = { pending: 'warn', approved: 'success', rejected: 'danger' };
const LEAVE_PAGE = 8;
type Part = 'day' | 'leave' | 'month';

export function TeacherAttendance({ text }: { text: C }) {
  const a = text.att; const bn = text.common.pg.prev === 'আগের';
  const [part, setPart] = useState<Part>('day'); const [error, setError] = useState(''); const [ok, setOk] = useState('');
  const [date, setDate] = useState(todayStr()); const [rows, setRows] = useState<TDay[]>([]); const [loaded, setLoaded] = useState(false);
  const [find, setFind] = useState(''); const [nDay, setNDay] = useState(12); const seq = useRef(0);
  const [pending, setPending] = useState(0);

  const loadDay = useCallback(async () => {
    const n = ++seq.current;                                   // a slow answer for an old date must not overwrite the newer one
    try { const d = await apiFetch<{ data: TDay[] }>(`/teacher-attendance?date=${date}`); if (n === seq.current) { setRows(d.data); setLoaded(true); } } catch (e) { setError(errorText(text.errors, e)); }
  }, [date, text]);
  useEffect(() => { void loadDay(); }, [loadDay]);
  useEffect(() => { setNDay(12); }, [date, find]);

  const time = (v: string | null) => (v ? new Date(v).toLocaleTimeString(bn ? 'bn-BD' : [], { hour: '2-digit', minute: '2-digit' }) : '—');
  async function setDay(t: TDay, status: string) { setError(''); setOk(''); try { await apiFetch(`/teachers/${t.teacher_id}/attendance`, { method: 'PUT', body: { date, status } }); setOk(a.saved); await loadDay(); } catch (e) { setError(errorText(text.errors, e)); } }

  const shown = rows.filter((t) => !find.trim() || t.name.toLowerCase().includes(find.trim().toLowerCase()) || (t.teacher_code ?? '').toLowerCase().includes(find.trim().toLowerCase()));
  const count = (s: string | null) => rows.filter((t) => t.status === s).length;
  const tiles: [string, number, string][] = [['present', count('present'), 'text-success'], ['late', count('late'), 'text-warn'], ['absent', count('absent'), 'text-danger'], ['leave', count('leave'), 'text-accent'], ['none', count(null), 'text-muted']];
  const tileName: Record<string, string> = { present: a.present, late: a.late, absent: a.absent, leave: a.onLeave, none: a.notMarked };

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" className="inline-flex rounded-full border border-line bg-surface p-1">
          {([['day', a.partDay], ['leave', a.partLeave], ['month', a.partMonth]] as [Part, string][]).map(([k, label]) => (
            <button key={k} role="tab" type="button" id={`tt-${k}`} aria-selected={part === k} onClick={() => setPart(k)} className={`inline-flex h-9 items-center gap-2 rounded-full px-4 text-sm font-medium ${part === k ? 'bg-accent text-white' : 'text-muted hover:text-fg'}`}>
              {label}{k === 'leave' && pending > 0 && <span className={`grid min-w-5 place-items-center rounded-full px-1.5 text-[11px] leading-5 ${part === k ? 'bg-white/25' : 'bg-warn/15 text-warn'}`}>{pending}</span>}
            </button>
          ))}
        </div>
      </div>
      {error && <Alert>{error}</Alert>}{ok && <Alert kind="success">{ok}</Alert>}

      {part === 'day' && (
        <>
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button type="button" aria-label={a.prevDay} onClick={() => setDate(shiftDay(date, -1))} className="grid h-10 w-10 place-items-center rounded-full border border-line text-muted hover:text-fg"><Icon name="chevronLeft" className="h-4 w-4" /></button>
                <div className="min-w-0 text-center"><p className="font-semibold">{longDay(date, bn)}</p><p className="text-xs text-muted">{date === todayStr() ? a.today : ' '}</p></div>
                <button type="button" aria-label={a.nextDay} onClick={() => setDate(shiftDay(date, 1))} className="grid h-10 w-10 place-items-center rounded-full border border-line text-muted hover:text-fg"><Icon name="chevron" className="h-4 w-4" /></button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {date !== todayStr() && <Button type="button" variant="secondary" className="h-10" onClick={() => setDate(todayStr())}>{a.today}</Button>}
                <input type="date" aria-label={a.date} className={input} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
              </div>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5" id="teacher-summary">
              {tiles.map(([k, n, tone]) => <div key={k} className="rounded-xl border border-line px-3 py-2.5 text-center"><div className={`text-2xl font-semibold tabular-nums ${tone}`}>{n}</div><div className="text-xs text-muted">{tileName[k]}</div></div>)}
            </div>
          </Card>
          <Card className="!p-0">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line p-4">
              <h2 className="text-lg font-semibold">{a.teacherTitle}</h2>
              <label className="relative"><span className="sr-only">{a.searchTeacher}</span><Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" /><input className={`${input} w-full pl-9 sm:w-64`} placeholder={a.searchTeacher} value={find} onChange={(e) => setFind(e.target.value)} /></label>
            </div>
            {loaded && shown.length === 0 ? <p className="p-6 text-center text-sm text-muted">{a.noTeachers}</p> : (
              <ul className="divide-y divide-line" id="teacher-day">
                {shown.slice(0, nDay).map((t) => (
                  <li key={t.teacher_id} className="grid gap-3 px-4 py-3 lg:grid-cols-[minmax(0,1.2fr)_auto_auto] lg:items-center" data-teacher={t.name}>
                    <div className="flex min-w-0 items-center gap-3"><Avatar name={t.name} /><div className="min-w-0"><p className="truncate font-medium">{t.name}</p><p className="truncate text-xs text-muted">{[t.teacher_code, fill(t.classes === 1 ? a.classToday : a.classesToday, { n: t.classes })].filter(Boolean).join(' · ')}</p></div></div>
                    <div className="flex items-center gap-4 text-sm tabular-nums"><span><span className="block text-[11px] uppercase tracking-wide text-muted">{a.checkIn}</span>{time(t.check_in)}</span><span><span className="block text-[11px] uppercase tracking-wide text-muted">{a.checkOut}</span>{time(t.check_out)}</span></div>
                    <div role="group" aria-label={`${a.status}: ${t.name}`} className="flex flex-wrap gap-1">
                      {Object.entries(a.dayStatus).map(([k, v]) => (
                        <button key={k} type="button" aria-pressed={t.status === k} onClick={() => t.status !== k && void setDay(t, k)} className={`h-9 rounded-full border px-3 text-xs font-medium transition ${t.status === k ? 'border-transparent bg-accent text-white' : 'border-line text-muted hover:border-accent hover:text-fg'}`}>{v}</button>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div className="px-4 pb-4"><ShowMore shown={nDay} total={shown.length} onMore={setNDay} label={text.common.pg.showMore} /></div>
          </Card>
        </>
      )}

      {part === 'leave' && <LeaveRequests text={text} teachers={rows} bn={bn} onPending={setPending} onError={setError} onOk={setOk} reload={loadDay} />}
      {part === 'month' && <MonthSummary text={text} teachers={rows} onError={setError} />}
    </div>
  );
}

// ---------------------------------------------------------------- leave requests: the filters, then the list, then the form
function LeaveRequests({ text, teachers, bn, onPending, onError, onOk, reload }: { text: C; teachers: TDay[]; bn: boolean; onPending: (n: number) => void; onError: (m: string) => void; onOk: (m: string) => void; reload: () => Promise<void> }) {
  const a = text.att;
  const [status, setStatus] = useState<'' | 'pending' | 'approved' | 'rejected'>('pending'); const [q, setQ] = useState(''); const [dq, setDq] = useState('');
  const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [page, setPage] = useState(1);
  const [list, setList] = useState<LeaveList | null>(null); const [busy, setBusy] = useState(false); const [open, setOpen] = useState(false);
  const [ltid, setLtid] = useState(''); const [lfrom, setLfrom] = useState(todayStr()); const [lto, setLto] = useState(todayStr()); const [lreason, setLreason] = useState('');
  const seq = useRef(0);

  useEffect(() => { const t = setTimeout(() => { setDq(q.trim()); setPage(1); }, 300); return () => clearTimeout(t); }, [q]);
  const load = useCallback(async () => {
    const n = ++seq.current; setBusy(true);
    const p = new URLSearchParams({ limit: String(LEAVE_PAGE), page: String(page) });
    if (status) p.set('status', status); if (dq) p.set('q', dq); if (from) p.set('from', from); if (to) p.set('to', to);
    try { const r = await apiFetch<LeaveList>(`/teacher-leaves?${p}`); if (n === seq.current) { setList(r); onPending(r.counts.pending ?? 0); } } catch (e) { onError(errorText(text.errors, e)); }
    if (n === seq.current) setBusy(false);
  }, [status, dq, from, to, page, text, onPending, onError]);
  useEffect(() => { void load(); }, [load]);

  async function decide(l: Leave, yes: boolean) {
    onError(''); onOk('');
    if (!yes && !(await confirmAction(fill(a.rejectAsk, { name: l.teacher_name }), { confirm: a.reject, danger: true }))) return;
    try { await apiFetch(`/teacher-leaves/${l.id}/${yes ? 'approve' : 'reject'}`, { method: 'POST', body: {} }); onOk(yes ? a.leaveApproved : a.leaveRejected); await load(); await reload(); } catch (e) { onError(errorText(text.errors, e)); }
  }
  async function fileLeave(e: React.FormEvent) {
    e.preventDefault(); onError(''); onOk('');
    try { await apiFetch('/teacher-leaves', { method: 'POST', body: { teacher_id: ltid, from_date: lfrom, to_date: lto, reason: lreason || undefined } }); onOk(a.leaveSaved); setLreason(''); setStatus('pending'); setPage(1); setOpen(false); await load(); } catch (e2) { onError(errorText(text.errors, e2)); }
  }
  const counts = list?.counts ?? {}; const all = (counts.pending ?? 0) + (counts.approved ?? 0) + (counts.rejected ?? 0);
  const total = list?.meta.total ?? 0; const first = total ? (page - 1) * LEAVE_PAGE + 1 : 0; const last = Math.min(page * LEAVE_PAGE, total);
  const filtered = !!(dq || from || to);

  return (
    <>
      {/* 1. filters — their own card, apart from the list */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="group" aria-label={a.leaveTitle} className="flex flex-wrap gap-1.5">
            {([['', a.all, all], ['pending', a.leaveStatus.pending, counts.pending ?? 0], ['approved', a.leaveStatus.approved, counts.approved ?? 0], ['rejected', a.leaveStatus.rejected, counts.rejected ?? 0]] as ['' | 'pending' | 'approved' | 'rejected', string, number][]).map(([k, label, n]) => (
              <button key={k || 'all'} type="button" id={`leave-${k || 'all'}`} aria-pressed={status === k} onClick={() => { setStatus(k); setPage(1); }} className={`inline-flex h-9 items-center gap-2 rounded-full border px-3.5 text-sm font-medium ${status === k ? 'border-accent bg-accent text-white' : 'border-line text-muted hover:border-accent hover:text-fg'}`}>{label}<span className={`tabular-nums text-xs ${status === k ? 'text-white/80' : 'text-muted'}`}>{n}</span></button>
            ))}
          </div>
          <Button type="button" className="gap-2" onClick={() => setOpen((o) => !o)} aria-expanded={open}><Icon name="plus" className="h-4 w-4" />{a.newLeave}</Button>
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto_auto] sm:items-end">
          <label className="relative"><span className="sr-only">{a.searchTeacher}</span><Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" /><input className={`${input} w-full pl-9`} placeholder={a.searchTeacher} value={q} onChange={(e) => setQ(e.target.value)} /></label>
          <label className="grid gap-1 text-xs text-muted">{a.leaveFrom}<input type="date" className={input} value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} /></label>
          <label className="grid gap-1 text-xs text-muted">{a.leaveTo}<input type="date" className={input} value={to} min={from || undefined} onChange={(e) => { setTo(e.target.value); setPage(1); }} /></label>
          <Button type="button" variant="ghost" className="h-10" disabled={!filtered} onClick={() => { setQ(''); setDq(''); setFrom(''); setTo(''); setPage(1); }}>{a.clear}</Button>
        </div>
        {open && (
          <form className="mt-4 grid gap-3 border-t border-line pt-4 sm:grid-cols-2" onSubmit={(e) => void fileLeave(e)} id="leave-form">
            <h3 className="text-sm font-semibold sm:col-span-2">{a.fileLeave}</h3>
            <select aria-label={a.teacherCol} className={input} value={ltid} onChange={(e) => setLtid(e.target.value)} required><option value="" disabled>{a.pickTeacher}</option>{teachers.map((t) => <option key={t.teacher_id} value={t.teacher_id}>{t.name}</option>)}</select>
            <input aria-label={a.leaveReason} placeholder={a.leaveReason} maxLength={300} className={input} value={lreason} onChange={(e) => setLreason(e.target.value)} />
            <label className="grid gap-1 text-xs text-muted">{a.leaveFrom}<input type="date" className={input} value={lfrom} onChange={(e) => setLfrom(e.target.value)} required /></label>
            <label className="grid gap-1 text-xs text-muted">{a.leaveTo}<input type="date" className={input} value={lto} min={lfrom} onChange={(e) => setLto(e.target.value)} required /></label>
            <div className="flex gap-2 sm:col-span-2"><Button type="submit">{a.leaveSend}</Button><Button type="button" variant="ghost" onClick={() => setOpen(false)}>{a.close}</Button></div>
          </form>
        )}
      </Card>

      {/* 2. the list — cards, a page at a time */}
      <Card className="!p-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <h2 className="text-lg font-semibold">{a.leaveTitle}</h2>
          <span className="text-xs text-muted tabular-nums" aria-live="polite">{total ? fill(a.leaveShowing, { a: first, b: last, n: total }) : ''}</span>
        </div>
        {list && list.data.length === 0 ? (
          <div className="grid justify-items-center gap-1 px-4 py-12 text-center"><span className="grid h-12 w-12 place-items-center rounded-full bg-accent-soft text-accent"><Icon name="calendar" className="h-6 w-6" /></span><p className="mt-2 font-medium">{a.leaveNone}</p><p className="text-sm text-muted">{filtered || status ? a.leaveNoneHint : ''}</p></div>
        ) : (
          <ul className="divide-y divide-line" id="leave-list" aria-busy={busy}>
            {(list?.data ?? []).map((l) => (
              <li key={l.id} className="grid gap-3 px-4 py-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-center" data-leave={l.teacher_name}>
                <div className="flex min-w-0 items-start gap-3">
                  <Avatar name={l.teacher_name} size={40} />
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className="font-semibold">{l.teacher_name}</span><Pill tone={LEAVE_TONE[l.status] ?? 'muted'}>{a.leaveStatus[l.status] ?? l.status}</Pill></p>
                    <p className="mt-1 flex flex-wrap items-center gap-x-2 text-sm"><Icon name="calendar" className="h-4 w-4 text-muted" /><span className="tabular-nums">{l.from_date === l.to_date ? shortDay(l.from_date, bn) : `${shortDay(l.from_date, bn)} → ${shortDay(l.to_date, bn)}`}</span><span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs text-muted">{fill(l.days === 1 ? a.leaveDay : a.leaveDays, { n: l.days })}</span></p>
                    {l.reason && <p className="mt-1 break-words text-sm text-muted">{l.reason}</p>}
                    <p className="mt-1 text-xs text-muted">{fill(a.requestedOn, { d: shortDay(l.created_at.slice(0, 10), bn) })}{l.decided_at ? ` · ${fill(a.decidedOn, { d: shortDay(l.decided_at.slice(0, 10), bn) })}` : ''}</p>
                  </div>
                </div>
                {l.status === 'pending' && <div className="flex gap-2 md:justify-end"><Button type="button" className="h-9" onClick={() => void decide(l, true)}>{a.approve}</Button><Button type="button" variant="ghost" className="h-9 !text-danger" onClick={() => void decide(l, false)}>{a.reject}</Button></div>}
              </li>
            ))}
          </ul>
        )}
        <div className="px-4 pb-4"><Pager page={page} hasMore={!!list?.meta.has_more} total={total} size={LEAVE_PAGE} onPage={setPage} text={text.common.pg} busy={busy} /></div>
      </Card>
    </>
  );
}

// ---------------------------------------------------------------- monthly summary of one teacher
function MonthSummary({ text, teachers, onError }: { text: C; teachers: TDay[]; onError: (m: string) => void }) {
  const a = text.att; const [mtid, setMtid] = useState(''); const [month, setMonth] = useState(todayStr().slice(0, 7)); const [m, setM] = useState<Month | null>(null);
  useEffect(() => { if (!mtid) { setM(null); return; } apiFetch<Month>(`/teachers/${mtid}/attendance/monthly?month=${month}`).then(setM).catch((e) => onError(errorText(text.errors, e))); }, [mtid, month, text, onError]);
  return (
    <Card>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 className="text-lg font-semibold">{a.monthTitle}</h2>
        <div className="flex flex-wrap gap-2">
          <select aria-label={a.teacherCol} id="month-teacher" className={input} value={mtid} onChange={(e) => setMtid(e.target.value)}><option value="">{a.pickTeacher}</option>{teachers.map((t) => <option key={t.teacher_id} value={t.teacher_id}>{t.name}</option>)}</select>
          <input type="month" aria-label={a.month} className={input} value={month} onChange={(e) => setMonth(e.target.value)} />
        </div>
      </div>
      {!m ? <p className="mt-4 rounded-xl border border-dashed border-line px-3 py-8 text-center text-sm text-muted">{a.pickTeacher}</p> : (
        <div id="month-summary" className="mt-4">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">{([['present', m.present, 'text-success'], ['late', m.late, 'text-warn'], ['absent', m.absent, 'text-danger'], ['onLeave', m.leave, 'text-accent'], ['totalHours', m.hours, 'text-fg']] as [string, number, string][]).map(([k, v, tone]) => <div key={k} className="rounded-xl border border-line px-3 py-2.5 text-center"><div className={`text-2xl font-semibold tabular-nums ${tone}`}>{v}</div><div className="text-xs text-muted">{(a as Record<string, unknown>)[k] as string}</div></div>)}</div>
          {m.days.length > 0 && <ul className="mt-3 divide-y divide-line text-sm">{m.days.map((d) => <li key={d.date} className="flex items-center justify-between py-2"><span className="tabular-nums">{d.date}</span><span className="flex items-center gap-2 text-muted">{d.hours ? `${d.hours} h` : ''}<Pill tone={TONE[d.status] ?? 'muted'}>{a.dayStatus[d.status] ?? d.status}</Pill></span></li>)}</ul>}
        </div>
      )}
    </Card>
  );
}
