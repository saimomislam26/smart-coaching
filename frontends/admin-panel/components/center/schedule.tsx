'use client';
import { confirmAction } from '@/components/ui/dialog';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, Pill } from '@/components/ui/card';
import { errorText, input, type Paged } from './common';
import { PickSelect } from './pick-select';
import { AttendanceSheet } from './attendance';
import { Icon, IconChip } from '@/components/ui/icon';
import { SkeletonBlock } from '../ui/skeleton';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
interface Opt { id: string; name: string; code?: string }
export interface Sess {
  id: string; batch_id: string; batch_name: string; batch_code: string; subject_id: string | null; subject_name: string | null; teacher_id: string | null; teacher_name: string | null; substitute_name: string | null;
  effective_teacher_name: string | null; classroom_id: string | null; classroom_name: string | null; mode: string; online_link: string | null; status: 'scheduled' | 'completed' | 'cancelled' | 'rescheduled';
  date: string; start_time: string; end_time: string; starts_at: string; cancel_reason: string | null; topic_covered: string | null; teacher_remarks: string | null; announcement: string | null; substitute_reason: string | null; students: number;
}
interface Cal { view: string; from: string; to: string; sessions: Sess[]; holidays: { date: string; title: string }[]; closed_weekdays: number[] }
const WEEK_ORDER = [6, 0, 1, 2, 3, 4, 5];            // Saturday first, as in Bangladesh

// ---- dates as plain YYYY-MM-DD strings (no time zone surprises)
const add = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const wd = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
const today = () => { const x = new Date(); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
const range = (from: string, to: string) => { const out: string[] = []; for (let d = from; d <= to; d = add(d, 1)) out.push(d); return out; };
const tone = (s: string) => (s === 'cancelled' ? 'border-danger/40 bg-danger/5 line-through opacity-70' : s === 'completed' ? 'border-success/40 bg-success/5' : s === 'rescheduled' ? 'border-line opacity-60' : 'border-line bg-surface');

function SessionCard({ s, onOpen, text }: { s: Sess; onOpen: () => void; text: C }) {
  const t = text.sch;
  return (
    <button type="button" onClick={onOpen} className={`block w-full rounded-lg border px-2 py-1.5 text-left text-xs hover:border-accent ${tone(s.status)}`}>
      <span className="flex items-center gap-1 font-medium tabular-nums"><Icon name="clock" className="h-3 w-3 text-accent" />{s.start_time}–{s.end_time}</span>
      <span className="block truncate">{s.batch_name}{s.subject_name ? ` · ${s.subject_name}` : ''}</span>
      <span className="flex items-center gap-1 truncate text-muted"><Icon name="user" className="h-3 w-3" /><span className="truncate">{s.effective_teacher_name ?? '—'}{s.substitute_name ? ` (${t.substitute})` : ''}{s.classroom_name ? ` · ${s.classroom_name}` : ''}</span></span>
      {s.status !== 'scheduled' && <span className="block text-[11px] text-muted">{t.statuses[s.status]}</span>}
    </button>
  );
}

// ======================================================= calendar page
export function SchedulePage({ text }: { text: C }) {
  const t = text.sch;
  const [view, setView] = useState<'day' | 'week' | 'month'>('week');
  const [anchor, setAnchor] = useState(today());
  const [batch, setBatch] = useState(''); const [teacher, setTeacher] = useState('');
  const [cal, setCal] = useState<Cal | null>(null);
  const [open, setOpen] = useState<string | null>(null); const [adding, setAdding] = useState(false);
  const [error, setError] = useState(''); const [ok, setOk] = useState('');

  const load = useCallback(async () => {
    const qs = new URLSearchParams({ view, date: anchor }); if (batch) qs.set('batch_id', batch); if (teacher) qs.set('teacher_id', teacher);
    try { setCal(await apiFetch<Cal>(`/calendar?${qs}`)); setError(''); } catch (e) { setCal(null); setError(errorText(text.errors, e)); }
  }, [view, anchor, batch, teacher, text]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
  }, []);

  const step = (n: number) => setAnchor((a) => (view === 'day' ? add(a, n) : view === 'week' ? add(a, 7 * n) : (() => { const d = new Date(`${a.slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); })()));
  const days = cal ? (view === 'week' ? WEEK_ORDER.map((w) => range(cal.from, cal.to).find((d) => wd(d) === w)!) : range(cal.from, cal.to)) : [];
  const byDay = useMemo(() => { const m = new Map<string, Sess[]>(); for (const s of cal?.sessions ?? []) m.set(s.date, [...(m.get(s.date) ?? []), s]); return m; }, [cal]);
  const hol = useMemo(() => new Map((cal?.holidays ?? []).map((h) => [h.date, h.title])), [cal]);
  const title = cal ? (view === 'day' ? `${t.days[wd(cal.from)]} ${cal.from}` : view === 'week' ? `${cal.from} → ${cal.to}` : cal.from.slice(0, 7)) : '';

  return (
    <>
      <div className="page-head">
        <div><h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight"><IconChip name="calendar" />{t.title}</h1><p className="mt-1 text-sm text-muted">{t.sub}</p></div>
        <Button type="button" onClick={() => { setOk(''); setAdding((v) => !v); }}>{t.addClass}</Button>
      </div>
      {error && <Alert>{error}</Alert>}{ok && <Alert kind="success">{ok}</Alert>}
      {adding && <ClassForm text={text} onCancel={() => setAdding(false)} onDone={(m) => { setAdding(false); setOk(m); void load(); }} />}
      {open && <SessionPanel key={open} text={text} id={open} onClose={() => setOpen(null)} onSwitch={(nid) => setOpen(nid)} onChanged={(m) => { if (m) setOk(m); void load(); }} />}

      <div className="mt-6 flex flex-wrap items-center gap-2">
        <div role="group" aria-label={t.view} className="inline-flex overflow-hidden rounded-xl border border-line">
          {(['day', 'week', 'month'] as const).map((v) => <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={`h-10 px-4 text-sm ${view === v ? 'bg-accent text-white' : 'bg-surface'}`}>{t.views[v]}</button>)}
        </div>
        <Button type="button" variant="secondary" className="h-10" onClick={() => step(-1)} aria-label={t.prev}>‹</Button>
        <Button type="button" variant="secondary" className="h-10" onClick={() => setAnchor(today())}>{t.today}</Button>
        <Button type="button" variant="secondary" className="h-10" onClick={() => step(1)} aria-label={t.next}>›</Button>
        <span className="px-2 text-sm font-medium tabular-nums">{title}</span>
        <PickSelect id="cal-batch" label={t.batch} path="/batches" value={batch} onChange={(id) => setBatch(id)} empty={`${t.batch}: ${text.common.all}`} searchLabel={text.common.pg.pick} />
        <PickSelect id="cal-teacher" label={t.teacher} path="/teachers?status=active" value={teacher} onChange={(id) => setTeacher(id)} empty={`${t.teacher}: ${text.common.all}`} searchLabel={text.common.pg.pick} />
      </div>

      {!cal && !error && <SkeletonBlock label={text.common.loading} rows={5} className="mt-4" />}
      {cal && (
        <div className={`mt-4 grid gap-2 ${view === 'day' ? 'grid-cols-1' : view === 'week' ? 'sm:grid-cols-2 lg:grid-cols-7' : 'sm:grid-cols-4 lg:grid-cols-7'}`}>
          {days.map((d) => {
            const list = byDay.get(d) ?? []; const closed = cal.closed_weekdays.includes(wd(d)); const h = hol.get(d);
            return (
              <Card key={d} className={`min-h-24 p-2 ${closed || h ? 'bg-surface-2/60' : ''} ${d === today() ? 'ring-2 ring-accent/40' : ''}`} aria-label={d}>
                <button type="button" className="mb-1 flex w-full flex-wrap items-baseline justify-between gap-x-2 text-left text-xs font-medium hover:text-accent" onClick={() => { setAnchor(d); setView('day'); }}>
                  <span>{t.days[wd(d)]}</span><span className="tabular-nums text-muted">{d.slice(5)}</span>
                </button>
                {h && <p className="mb-1 rounded bg-warn/10 px-1.5 py-0.5 text-[11px] text-warn">{h}</p>}
                {closed && !h && list.length === 0 && <p className="text-[11px] text-muted">{t.closed}</p>}
                <div className="grid gap-1">
                  {(view === 'month' ? list.slice(0, 3) : list).map((s) => <SessionCard key={s.id} s={s} text={text} onOpen={() => setOpen(s.id)} />)}
                  {view === 'month' && list.length > 3 && <button type="button" className="text-left text-[11px] text-accent" onClick={() => { setAnchor(d); setView('day'); }}>+{list.length - 3} {t.more}</button>}
                </div>
              </Card>
            );
          })}
        </div>
      )}
      {cal && cal.sessions.length === 0 && <p className="mt-3 text-sm text-muted">{t.empty}</p>}
    </>
  );
}

// ======================================================= one-time class
function ClassForm({ text, onDone, onCancel }: { text: C; onDone: (m: string) => void; onCancel: () => void }) {
  const t = text.sch; const f = t.form;
  const [rooms, setRooms] = useState<Opt[]>([]);
  const [v, setV] = useState({ batch_id: '', date: today(), start_time: '16:00', end_time: '17:00', teacher_id: '', classroom_id: '' });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { apiFetch<Paged<{ id: string }>>('/branches').then(async (r) => { const all = await Promise.all(r.data.map((b) => apiFetch<Paged<Opt>>(`/branches/${b.id}/classrooms`).then((x) => x.data).catch(() => []))); setRooms(all.flat()); }).catch(() => undefined); }, []);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!v.batch_id) { setError(f.batchBad); return; }
    if (v.end_time <= v.start_time) { setError(f.timeBad); return; }
    setBusy(true); setError('');
    try { await apiFetch('/sessions', { method: 'POST', body: { ...v, teacher_id: v.teacher_id || undefined, classroom_id: v.classroom_id || undefined } }); onDone(t.created); }
    catch (err) { setError(errorText(text.errors, err)); setBusy(false); }
  }
  return (
    <Card className="mt-4">
      <h2 className="font-medium">{t.addClass}</h2><p className="text-xs text-muted">{t.addHint}</p>
      <form noValidate onSubmit={submit} className="mt-3 grid gap-3 sm:grid-cols-3">
        <label className="grid gap-1.5 text-sm"><span className="text-muted">{f.batch}</span><PickSelect id="c-batch" label={f.batch} path="/batches" className={`${input} h-11`} value={v.batch_id} onChange={(id) => setV({ ...v, batch_id: id })} empty="—" searchLabel={text.common.pg.pick} /></label>
        <label className="grid gap-1.5 text-sm"><span className="text-muted">{f.date}</span><input id="c-date" type="date" className={`${input} h-11`} value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} /></label>
        <span className="grid grid-cols-2 gap-2">
          <label className="grid gap-1.5 text-sm"><span className="text-muted">{f.from}</span><input id="c-from" type="time" className={`${input} h-11`} value={v.start_time} onChange={(e) => setV({ ...v, start_time: e.target.value })} /></label>
          <label className="grid gap-1.5 text-sm"><span className="text-muted">{f.to}</span><input id="c-to" type="time" className={`${input} h-11`} value={v.end_time} onChange={(e) => setV({ ...v, end_time: e.target.value })} /></label>
        </span>
        <label className="grid gap-1.5 text-sm"><span className="text-muted">{f.teacher}</span><PickSelect id="c-teacher" label={f.teacher} path="/teachers?status=active" className={`${input} h-11`} value={v.teacher_id} onChange={(id) => setV({ ...v, teacher_id: id })} empty="—" searchLabel={text.common.pg.pick} /></label>
        <label className="grid gap-1.5 text-sm"><span className="text-muted">{f.room}</span><select id="c-room" className={`${input} h-11`} value={v.classroom_id} onChange={(e) => setV({ ...v, classroom_id: e.target.value })}><option value="">—</option>{rooms.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
        <div className="flex items-end gap-2"><Button type="submit" disabled={busy}>{busy ? text.common.saving : text.common.save}</Button><Button type="button" variant="ghost" onClick={onCancel}>{text.common.cancel}</Button></div>
        {error && <div className="sm:col-span-3"><Alert>{error}</Alert></div>}
      </form>
    </Card>
  );
}

// ======================================================= one class: details and actions
interface Suggest { id: string; name: string; teaches_subject: boolean; available: boolean | null }
function SessionPanel({ text, id, onClose, onChanged, onSwitch }: { text: C; id: string; onClose: () => void; onChanged: (msg?: string) => void; onSwitch: (id: string) => void }) {
  const t = text.sch; const f = t.form;
  const [s, setS] = useState<Sess | null>(null);
  const [rooms, setRooms] = useState<Opt[]>([]);
  const [v, setV] = useState({ date: '', start_time: '', end_time: '', teacher_id: '', classroom_id: '' });
  const [reason, setReason] = useState(''); const [done, setDone] = useState({ topic_covered: '', teacher_remarks: '', announcement: '' });
  const [sugg, setSugg] = useState<Suggest[] | null>(null);
  const [error, setError] = useState(''); const [ok, setOk] = useState(''); const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { const r = await apiFetch<Sess>(`/sessions/${id}`); setS(r); setV({ date: r.date, start_time: r.start_time, end_time: r.end_time, teacher_id: r.teacher_id ?? '', classroom_id: r.classroom_id ?? '' }); }
    catch (e) { setError(errorText(text.errors, e)); }
  }, [id, text]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    apiFetch<Paged<{ id: string }>>('/branches').then(async (r) => { const all = await Promise.all(r.data.map((b) => apiFetch<Paged<Opt>>(`/branches/${b.id}/classrooms`).then((x) => x.data).catch(() => []))); setRooms(all.flat()); }).catch(() => undefined);
  }, []);

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) onClose(); };
    document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k);
  }, [onClose]);

  async function act(fn: () => Promise<unknown>, msg: string) {
    setBusy(true); setError(''); setOk('');
    try { await fn(); setOk(msg); setSugg(null); await load(); onChanged(msg); } catch (e) { setError(errorText(text.errors, e)); } finally { setBusy(false); }
  }
  const overlay = 'fixed inset-0 z-40 grid place-items-center overflow-y-auto bg-black/50 p-3 sm:p-6';
  if (!s) return <div className={overlay} role="dialog" aria-modal="true" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><div className="w-full max-w-md rounded-2xl border border-line bg-surface p-6 text-sm shadow-2xl">{error ? <Alert>{error}</Alert> : <SkeletonBlock label={text.common.loading} rows={4} />}</div></div>;
  const panel = 'rounded-2xl border border-line bg-surface-2/40 p-4';
  const tone = s.status === 'completed' ? 'success' : s.status === 'cancelled' ? 'danger' : s.status === 'rescheduled' ? 'warn' : 'accent';
  const live = s.status === 'scheduled';
  const started = new Date(s.starts_at).getTime() <= Date.now();
  const body = { date: v.date, start_time: v.start_time, end_time: v.end_time, teacher_id: v.teacher_id || undefined, classroom_id: v.classroom_id || undefined };
  return (
    <div className={overlay} role="dialog" aria-modal="true" aria-label={s.batch_name} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="relative w-full max-w-5xl rounded-2xl border border-line bg-surface shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold">{s.batch_name}</h2><Pill tone={tone}>{t.statuses[s.status]}</Pill>
            </div>
            <p className="mt-0.5 text-sm text-muted">{[s.subject_name, s.batch_code].filter(Boolean).join(' · ')}</p>
          </div>
          <Button type="button" variant="ghost" className="h-9 shrink-0" aria-label={t.close} onClick={onClose}>✕ {t.close}</Button>
        </div>
        <div className="grid grid-cols-2 gap-3 border-b border-line px-5 py-4 text-sm sm:px-6 lg:grid-cols-4">
          <div><p className="text-xs text-muted">{f.date}</p><p className="font-medium tabular-nums">{t.days[new Date(`${s.date}T00:00:00Z`).getUTCDay()]}, {s.date}</p></div>
          <div><p className="text-xs text-muted">{f.from} – {f.to}</p><p className="font-medium tabular-nums">{s.start_time} – {s.end_time}</p></div>
          <div className="min-w-0"><p className="text-xs text-muted">{f.teacher}</p><p className="truncate font-medium">{s.effective_teacher_name ?? t.noTeacher}</p>{s.substitute_name && <p className="truncate text-xs text-muted">{t.substituteFor} {s.teacher_name}{s.substitute_reason ? ` (${s.substitute_reason})` : ''}</p>}</div>
          <div className="min-w-0"><p className="text-xs text-muted">{f.room}</p><p className="truncate font-medium">{s.classroom_name ?? '—'} <span className="font-normal text-muted">· {s.students} {t.students}</span></p></div>
          {s.online_link && <p className="col-span-2 text-sm lg:col-span-4"><a href={s.online_link} className="text-accent underline" target="_blank" rel="noreferrer">{t.onlineLink}</a></p>}
          {s.cancel_reason && <p className="col-span-2 text-sm text-danger lg:col-span-4">{t.cancelReason}: {s.cancel_reason}</p>}
        </div>
        <div className="px-5 py-4 sm:px-6">
      {error && <div className="mb-3"><Alert>{error}</Alert></div>}{ok && <div className="mb-3"><Alert kind="success">{ok}</Alert></div>}
      {s.status === 'completed' && (
        <div className="mb-4 rounded-xl border border-line p-3 text-sm">
          <p><span className="text-muted">{f.topic}:</span> {s.topic_covered ?? '—'}</p>
          <p><span className="text-muted">{f.remarks}:</span> {s.teacher_remarks ?? '—'}</p>
          <p><span className="text-muted">{f.announcement}:</span> {s.announcement ?? '—'}</p>
        </div>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-2">
      <div className="min-w-0">{(live || s.status === 'completed') && <AttendanceSheet key={`${id}-${s.status}`} text={text} sessionId={id} />}</div>

      {live && (
        <div className="grid min-w-0 content-start gap-4">
          <section aria-label={t.moveTitle} className={panel}>
            <h3 className="text-sm font-semibold">{t.moveTitle}</h3>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <label className="col-span-2 grid gap-1 text-sm"><span className="text-muted">{f.date}</span><input id="s-date" type="date" className={input} value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} /></label>
              <span className="col-span-2 grid grid-cols-2 gap-3">
                <label className="grid gap-1 text-sm"><span className="text-muted">{f.from}</span><input id="s-from" type="time" className={input} value={v.start_time} onChange={(e) => setV({ ...v, start_time: e.target.value })} /></label>
                <label className="grid gap-1 text-sm"><span className="text-muted">{f.to}</span><input id="s-to" type="time" className={input} value={v.end_time} onChange={(e) => setV({ ...v, end_time: e.target.value })} /></label>
              </span>
              <label className="col-span-2 grid gap-1 text-sm"><span className="text-muted">{f.teacher}</span><PickSelect id="s-teacher" label={f.teacher} path="/teachers?status=active" value={v.teacher_id} onChange={(id) => setV({ ...v, teacher_id: id })} empty="—" searchLabel={text.common.pg.pick} /></label>
              <label className="col-span-2 grid gap-1 text-sm"><span className="text-muted">{f.room}</span><select id="s-room" className={input} value={v.classroom_id} onChange={(e) => setV({ ...v, classroom_id: e.target.value })}><option value="">—</option>{rooms.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button type="button" variant="secondary" className="h-9" disabled={busy} onClick={() => void act(() => apiFetch(`/sessions/${id}`, { method: 'PATCH', body }), t.saved)}>{t.saveChanges}</Button>
              <Button type="button" variant="secondary" className="h-9" disabled={busy} onClick={() => void act(async () => { const r = await apiFetch<{ id: string }>(`/sessions/${id}/reschedule`, { method: 'POST', body }); onSwitch(r.id); }, t.rescheduled)}>{t.reschedule}</Button>
            </div>
            <p className="mt-1 text-xs text-muted">{t.moveHint}</p>
          </section>

          <section aria-label={t.cancelTitle} className="contents">
            <div className={panel}>
              <h3 className="text-sm font-semibold">{t.cancelTitle}</h3>
              <div className="mt-2 flex gap-2"><input id="s-reason" aria-label={f.reason} placeholder={f.reason} className={`${input} flex-1`} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
                <Button type="button" variant="ghost" className="h-10 !text-danger" disabled={busy} onClick={async () => { if (await confirmAction(t.confirmCancel, { confirm: t.cancel, danger: true })) void act(() => apiFetch(`/sessions/${id}/cancel`, { method: 'POST', body: { reason: reason || undefined } }), t.cancelled); }}>{t.cancel}</Button></div>
            </div>
            <div className={panel}>
              <h3 className="text-sm font-semibold">{t.substituteTitle}</h3>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button type="button" variant="secondary" className="h-9" disabled={busy} onClick={() => void apiFetch<{ data: Suggest[] }>(`/sessions/${id}/substitute-suggestions`).then((r) => setSugg(r.data)).catch((e) => setError(errorText(text.errors, e)))}>{t.findSubstitute}</Button>
                {s.substitute_name && <Button type="button" variant="ghost" className="h-9" disabled={busy} onClick={() => void act(() => apiFetch(`/sessions/${id}/substitute`, { method: 'POST', body: { teacher_id: null } }), t.substituteRemoved)}>{t.removeSubstitute}</Button>}
              </div>
              {sugg && (
                <ul className="mt-2 divide-y divide-line rounded-lg border border-line text-sm" aria-label={t.suggestions}>
                  {sugg.length === 0 && <li className="px-3 py-2 text-muted">{t.noSuggestions}</li>}
                  {sugg.map((x) => (
                    <li key={x.id} className="flex items-center justify-between gap-2 px-3 py-2">
                      <span>{x.name}{x.teaches_subject && <span className="ml-2 rounded-full bg-accent-soft px-2 py-0.5 text-xs text-accent">{t.teachesSubject}</span>}{x.available === true && <span className="ml-1 rounded-full bg-success/10 px-2 py-0.5 text-xs text-success">{t.available}</span>}</span>
                      <Button type="button" variant="secondary" className="h-8 px-3" disabled={busy} onClick={() => void act(() => apiFetch(`/sessions/${id}/substitute`, { method: 'POST', body: { teacher_id: x.id } }), t.substituteSet)}>{t.assign}</Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {started && (
              <div className={panel}>
                <h3 className="text-sm font-semibold">{t.completeTitle}</h3>
                <div className="mt-2 grid gap-2">
                  <input id="s-topic" aria-label={f.topic} placeholder={f.topic} className={input} value={done.topic_covered} maxLength={500} onChange={(e) => setDone({ ...done, topic_covered: e.target.value })} />
                  <input id="s-remarks" aria-label={f.remarks} placeholder={f.remarks} className={input} value={done.teacher_remarks} maxLength={1000} onChange={(e) => setDone({ ...done, teacher_remarks: e.target.value })} />
                  <input id="s-announce" aria-label={f.announcement} placeholder={f.announcement} className={input} value={done.announcement} maxLength={1000} onChange={(e) => setDone({ ...done, announcement: e.target.value })} />
                  <Button type="button" className="h-9 justify-self-start" disabled={busy} onClick={() => void act(() => apiFetch(`/sessions/${id}/complete`, { method: 'POST', body: { topic_covered: done.topic_covered || undefined, teacher_remarks: done.teacher_remarks || undefined, announcement: done.announcement || undefined } }), t.completed)}>{t.complete}</Button>
                </div>
              </div>
            )}
          </section>
        </div>
      )}
      </div>
        </div>
      </div>
    </div>
  );
}

// ======================================================= weekly rules + generator of one batch
interface Rule { id: string; weekday: number; start_time: string; end_time: string; valid_from: string; valid_to: string | null; teacher_name: string | null; classroom_name: string | null; subject_name: string | null }
interface Gen { created: number; already_there: number; skipped_holidays: { date: string; title: string }[]; skipped_closed_days: string[]; conflicts: { date: string; message: string }[]; from: string; to: string }
export function BatchSchedule({ text, batchId, batchName, onClose }: { text: C; batchId: string; batchName: string; onClose: () => void }) {
  const t = text.sch; const f = t.form;
  const [rules, setRules] = useState<Rule[]>([]); const [rooms, setRooms] = useState<Opt[]>([]); const [subjects, setSubjects] = useState<Opt[]>([]);
  const [v, setV] = useState({ start_time: '16:00', end_time: '17:00', teacher_id: '', classroom_id: '', subject_id: '' });
  const [days, setDays] = useState<number[]>([]);                      // one weekly class is made for every ticked day (none ticked at first)
  const [gen, setGen] = useState({ from: today(), to: add(today(), 27) }); const [res, setRes] = useState<Gen | null>(null);
  const [error, setError] = useState(''); const [ok, setOk] = useState(''); const [busy, setBusy] = useState(false);

  const load = useCallback(async () => { try { setRules((await apiFetch<{ data: Rule[] }>(`/batches/${batchId}/schedule-rules`)).data); } catch (e) { setError(errorText(text.errors, e)); } }, [batchId, text]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    apiFetch<{ subjects?: { subject_id: string; subject_name: string }[] }>(`/batches/${batchId}`).then((b) => { const list = (b.subjects ?? []).map((x) => ({ id: x.subject_id, name: x.subject_name })); setSubjects(list); if (list.length === 1) setV((x) => ({ ...x, subject_id: list[0].id })); }).catch(() => undefined);
    apiFetch<Paged<{ id: string }>>('/branches').then(async (r) => { const all = await Promise.all(r.data.map((b) => apiFetch<Paged<Opt>>(`/branches/${b.id}/classrooms`).then((x) => x.data).catch(() => []))); setRooms(all.flat()); }).catch(() => undefined);
  }, [batchId]);

  // the same time / teacher / room on several days is one line with a chip per day
  const groups = useMemo(() => {
    const m = new Map<string, Rule[]>();
    for (const r of rules) { const k = [r.start_time, r.end_time, r.subject_name, r.teacher_name, r.classroom_name, r.valid_from, r.valid_to].join('|'); m.set(k, [...(m.get(k) ?? []), r]); }
    return [...m].map(([key, items]) => ({ key, items: items.sort((x, y) => WEEK_ORDER.indexOf(x.weekday) - WEEK_ORDER.indexOf(y.weekday)) }));
  }, [rules]);

  async function act(fn: () => Promise<unknown>, msg: string) {
    setBusy(true); setError(''); setOk('');
    try { await fn(); setOk(msg); await load(); } catch (e) { setError(errorText(text.errors, e)); } finally { setBusy(false); }
  }
  async function addRule(e: React.FormEvent) {
    e.preventDefault();
    if (v.end_time <= v.start_time) { setError(f.timeBad); return; }
    if (days.length === 0) { setError(f.weekday); return; }
    await act(async () => { try { for (const d of WEEK_ORDER.filter((x) => days.includes(x))) await apiFetch(`/batches/${batchId}/schedule-rules`, { method: 'POST', body: { weekday: d, start_time: v.start_time, end_time: v.end_time, teacher_id: v.teacher_id || undefined, classroom_id: v.classroom_id || undefined, subject_id: v.subject_id || undefined } }); } catch (e) { await load(); throw e; } try { setRes(await apiFetch<Gen>(`/batches/${batchId}/schedule/generate`, { method: 'POST', body: gen })); } catch { /* the Generate button below still works */ } }, t.ruleAdded);   // days made before a clash stay, and show

  }
  async function generate() {
    setBusy(true); setError(''); setOk(''); setRes(null);
    try { setRes(await apiFetch<Gen>(`/batches/${batchId}/schedule/generate`, { method: 'POST', body: gen })); } catch (e) { setError(errorText(text.errors, e)); } finally { setBusy(false); }
  }
  return (
    <Card className="mt-4" aria-label={t.rulesTitle}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h2 className="text-lg font-semibold">{t.rulesTitle}: {batchName}</h2><p className="text-sm text-muted">{t.rulesHint}</p></div>
        <Button type="button" variant="ghost" className="h-9" onClick={onClose}>{t.close}</Button>
      </div>
      {error && <div className="mt-3"><Alert>{error}</Alert></div>}{ok && <div className="mt-3"><Alert kind="success">{ok}</Alert></div>}
      <ul className="mt-3 divide-y divide-line text-sm">
        {groups.map((g) => (
          <li key={g.key} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="flex flex-wrap gap-1">{g.items.map((r) => <span key={r.id} className="rounded-full bg-accent/10 px-2.5 py-0.5 text-xs font-medium text-accent">{t.days[r.weekday]}</span>)}</span>
              <span className="tabular-nums font-medium">{g.items[0].start_time}–{g.items[0].end_time}</span>
              <span className="text-muted">{[g.items[0].subject_name, g.items[0].teacher_name ?? t.noTeacher, g.items[0].classroom_name].filter(Boolean).join(' · ')} · {t.from} {g.items[0].valid_from}{g.items[0].valid_to ? ` ${t.until} ${g.items[0].valid_to}` : ''}</span>
            </span>
            <Button type="button" variant="ghost" className="h-8 px-3 !text-danger" disabled={busy} onClick={async () => { if (await confirmAction(t.confirmRule, { confirm: text.common.delete, danger: true })) void act(async () => { for (const r of g.items) await apiFetch(`/schedule-rules/${r.id}?remove_future=true`, { method: 'DELETE' }); }, t.ruleRemoved); }}>{text.common.delete}</Button>
          </li>
        ))}
        {rules.length === 0 && <li className="py-2 text-muted">{t.noRules}</li>}
      </ul>
      <form noValidate onSubmit={addRule} className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <fieldset className="sm:col-span-2 lg:col-span-4">
          <legend className="mb-1 text-sm text-muted">{f.weekday}</legend>
          <div className="flex flex-wrap gap-2">
            {WEEK_ORDER.map((d) => (
              <label key={d} className={`inline-flex h-10 min-w-[3.5rem] cursor-pointer items-center justify-center rounded-xl border px-3 text-sm ${days.includes(d) ? 'border-accent bg-accent text-white' : 'border-line bg-surface'}`}>
                <input type="checkbox" className="sr-only" checked={days.includes(d)} onChange={() => setDays((x) => (x.includes(d) ? x.filter((y) => y !== d) : [...x, d]))} />{t.days[d]}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="grid gap-1 text-sm"><span className="text-muted">{f.from}</span><input aria-label={f.from} type="time" className={input} value={v.start_time} onChange={(e) => setV({ ...v, start_time: e.target.value })} /></label>
        <label className="grid gap-1 text-sm"><span className="text-muted">{f.to}</span><input aria-label={f.to} type="time" className={input} value={v.end_time} onChange={(e) => setV({ ...v, end_time: e.target.value })} /></label>
        <label className="grid gap-1 text-sm sm:col-span-2"><span className="text-muted">{f.subject}</span><select aria-label={f.subject} className={input} value={v.subject_id} onChange={(e) => setV({ ...v, subject_id: e.target.value })}><option value="">{f.subject}</option>{subjects.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
        <div className="grid gap-1 text-sm sm:col-span-2"><span className="text-muted">{f.teacher}</span><PickSelect id="r-teacher" label={f.teacher} path="/teachers?status=active" value={v.teacher_id} onChange={(id) => setV({ ...v, teacher_id: id })} empty={f.teacher} searchLabel={text.common.pg.pick} /></div>
        <label className="grid gap-1 text-sm"><span className="text-muted">{f.room}</span><select aria-label={f.room} className={input} value={v.classroom_id} onChange={(e) => setV({ ...v, classroom_id: e.target.value })}><option value="">{f.room}</option>{rooms.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
        <div className="flex items-end"><Button type="submit" variant="secondary" className="h-10" disabled={busy}>{t.addRule}</Button></div>
      </form>
      <div className="mt-5 border-t border-line pt-4">
        <h3 className="text-sm font-medium">{t.generateTitle}</h3><p className="text-xs text-muted">{t.generateHint}</p>
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-sm"><span className="text-muted">{f.from}</span><input aria-label={t.generateFrom} type="date" className={input} value={gen.from} onChange={(e) => setGen({ ...gen, from: e.target.value })} /></label>
          <label className="grid gap-1 text-sm"><span className="text-muted">{f.to}</span><input aria-label={t.generateTo} type="date" className={input} value={gen.to} onChange={(e) => setGen({ ...gen, to: e.target.value })} /></label>
          <Button type="button" className="h-10" disabled={busy || rules.length === 0} onClick={() => void generate()}>{t.generate}</Button>
        </div>
        {res && (
          <div className="mt-3 text-sm" role="status">
            <p><span className="font-medium text-success">{res.created}</span> {t.createdN} · {res.already_there} {t.alreadyN}{res.skipped_holidays.length ? ` · ${res.skipped_holidays.length} ${t.holidaysN}` : ''}{res.skipped_closed_days.length ? ` · ${res.skipped_closed_days.length} ${t.closedN}` : ''}</p>
            {res.conflicts.length > 0 && <ul className="mt-2 divide-y divide-line rounded-lg border border-danger/30 text-sm">{res.conflicts.map((c, i) => <li key={i} className="px-3 py-1.5"><span className="font-mono text-xs">{c.date}</span> — {c.message}</li>)}</ul>}
          </div>
        )}
      </div>
    </Card>
  );
}
