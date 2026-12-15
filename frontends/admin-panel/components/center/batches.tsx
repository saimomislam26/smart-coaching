'use client';
import { confirmAction } from '@/components/ui/dialog';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Avatar, Card, Pill, type Tone } from '@/components/ui/card';
import { RowMenu } from '@/components/ui/row-menu';
import { errorText, input, type Paged } from './common';
import { PickSelect } from './pick-select';
import { ShowMore } from '@/components/ui/pager';
import { BatchPeople } from './enrollments';
import { BatchSchedule } from './schedule';
import { IconChip } from '@/components/ui/icon';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
interface Row { id: string; name: string; code: string; status: string; mode: string; class_format: string; capacity: number | null; enrolled: number; class_name: string | null; branch_name: string | null; subject_count: number }
interface Detail extends Row { class_id: string | null; group_id: string | null; branch_id: string | null; session_id: string | null; start_date: string | null; end_date: string | null; online_link: string | null; subjects: { subject_id: string }[] }
interface Opt { id: string; name: string }

/** Where each status can go (same table as the server's, only used to decide which buttons to show). */
const NEXT: Record<string, [status: string, label: 'open' | 'start' | 'complete' | 'cancel' | 'reopen'][]> = {
  draft: [['open', 'open'], ['cancelled', 'cancel']],
  open: [['running', 'start'], ['draft', 'reopen'], ['cancelled', 'cancel']],
  running: [['completed', 'complete'], ['cancelled', 'cancel']],
  completed: [], cancelled: [['draft', 'reopen']],
};
const TONE: Record<string, Tone> = { draft: 'muted', open: 'accent', running: 'success', completed: 'muted', cancelled: 'danger' };
const CODE = /^[A-Za-z0-9][A-Za-z0-9_-]{1,29}$/;

interface Form { name: string; code: string; class_id: string; group_id: string; branch_id: string; session_id: string; subject_ids: string[]; mode: string; class_format: string; capacity: string; start_date: string; end_date: string; online_link: string }
const blank: Form = { name: '', code: '', class_id: '', group_id: '', branch_id: '', session_id: '', subject_ids: [], mode: 'offline', class_format: 'group', capacity: '', start_date: '', end_date: '', online_link: '' };

function BatchWizard({ text, editId, onDone, onCancel }: { text: C; editId: string | null; onDone: (msg: string) => void; onCancel: () => void }) {
  const f = text.batches.form;
  const [step, setStep] = useState(0);
  const [v, setV] = useState<Form>(blank);
  const [orig, setOrig] = useState<string[]>([]);
  const [opts, setOpts] = useState<{ classes: Opt[]; groups: Opt[]; branches: Opt[]; sessions: Opt[]; subjects: Opt[] }>({ classes: [], groups: [], branches: [], sessions: [], subjects: [] });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const [subShown, setSubShown] = useState(12);
  const [ready, setReady] = useState(!editId);          // editing: wait for the batch to load, so saving can never send empty values
  const set = <K extends keyof Form>(k: K, val: Form[K]) => setV((p) => ({ ...p, [k]: val }));

  useEffect(() => {
    (async () => {
      try {
        const [c, g, b, s, sub] = await Promise.all([Promise.resolve({ data: [] as Opt[] }), Promise.resolve({ data: [] as Opt[] }), apiFetch<{ data: Opt[] }>('/branches'), apiFetch<{ data: Opt[] }>('/academic-sessions'), apiFetch<Paged<Opt>>('/subjects?limit=200')]);
        setOpts({ classes: c.data, groups: g.data, branches: b.data, sessions: s.data, subjects: sub.data });
        if (editId) {
          const d = await apiFetch<Detail>(`/batches/${editId}`);
          setOrig(d.subjects.map((x) => x.subject_id));
          setV({ name: d.name, code: d.code, class_id: d.class_id ?? '', group_id: d.group_id ?? '', branch_id: d.branch_id ?? '', session_id: d.session_id ?? '', subject_ids: d.subjects.map((x) => x.subject_id), mode: d.mode, class_format: d.class_format, capacity: d.capacity ? String(d.capacity) : '', start_date: d.start_date ?? '', end_date: d.end_date ?? '', online_link: d.online_link ?? '' });
        }
      } catch (e) { setError(errorText(text.errors, e)); }
      finally { setReady(true); }
    })();
  }, [editId, text]);

  const oneSeat = v.class_format === 'one_to_one';
  const stepProblem = (s: number): string => {
    if (s === 0 && v.name.trim().length < 1) return f.name;
    if (s === 0 && !CODE.test(v.code.trim())) return f.codeHint;
    if (s === 2 && v.start_date && v.end_date && v.end_date < v.start_date) return `${f.start} / ${f.end}`;
    return '';
  };
  const next = () => { const p = stepProblem(step); if (p) setError(p); else { setError(''); setStep(step + 1); } };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const p = stepProblem(0) || stepProblem(2);
    if (p) { setError(p); return; }
    setBusy(true); setError('');
    const shared = {
      name: v.name.trim(), code: v.code.trim(), mode: v.mode, class_format: v.class_format,
      capacity: oneSeat ? 1 : v.capacity ? Number(v.capacity) : null,
      start_date: v.start_date || null, end_date: v.end_date || null, online_link: v.mode === 'offline' ? null : v.online_link.trim() || null,
      class_id: v.class_id || null, group_id: v.group_id || null, branch_id: v.branch_id || null, session_id: v.session_id || null,
    };
    try {
      if (editId) {
        await apiFetch(`/batches/${editId}`, { method: 'PATCH', body: shared });
        if (JSON.stringify([...orig].sort()) !== JSON.stringify([...v.subject_ids].sort())) await apiFetch(`/batches/${editId}/subjects`, { method: 'PUT', body: { subject_ids: v.subject_ids } });
        onDone(text.batches.updated);
      } else {
        const clean = Object.fromEntries(Object.entries(shared).filter(([, x]) => x !== null));
        await apiFetch('/batches', { method: 'POST', body: { ...clean, subject_ids: v.subject_ids } });
        onDone(text.batches.created);
      }
    } catch (err) { setError(errorText(text.errors, err)); }
    finally { setBusy(false); }
  }

  const sel = (id: string, label: string, value: string, list: Opt[], none: string, on: (x: string) => void) => (
    <label htmlFor={id} className="grid gap-1.5 text-sm"><span className="text-muted">{label}</span>
      <select id={id} className={`${input} h-11`} value={value} onChange={(e) => on(e.target.value)}><option value="">{none}</option>{list.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
  );
  const txt = (id: string, label: string, value: string, on: (x: string) => void, extra: Record<string, unknown> = {}) => (
    <label htmlFor={id} className="grid gap-1.5 text-sm"><span className="text-muted">{label}</span>
      <input id={id} className={`${input} h-11`} value={value} onChange={(e) => on(e.target.value)} {...extra} /></label>
  );

  return (
    <Card className="mt-6">
      <h2 className="font-medium">{editId ? f.editTitle : f.newTitle}</h2>
      <ol className="mt-2 flex flex-wrap gap-2 text-xs" aria-label="steps">
        {f.steps.map((s, i) => <li key={s} aria-current={i === step ? 'step' : undefined} className={`rounded-full border px-3 py-1 ${i === step ? 'border-accent bg-accent-soft text-accent' : 'border-line text-muted'}`}>{i + 1}. {s}</li>)}
      </ol>
      {error && <Alert>{error}</Alert>}
      <form onSubmit={submit} noValidate className="mt-4 grid gap-3">
        <fieldset disabled={!ready} className="grid min-w-0 gap-3 border-0 p-0">
        {step === 0 && (
          <div className="grid gap-3 sm:grid-cols-2">
            {txt('b-name', f.name, v.name, (x) => set('name', x), { required: true, maxLength: 120 })}
            {txt('b-code', f.code, v.code, (x) => set('code', x), { required: true, maxLength: 30, placeholder: f.codeHint })}
            {sel('b-branch', f.branch, v.branch_id, opts.branches, f.noBranch, (x) => set('branch_id', x))}
            {sel('b-session', f.session, v.session_id, opts.sessions, f.noSession, (x) => set('session_id', x))}
          </div>
        )}
        {step === 1 && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <label htmlFor="b-class" className="grid gap-1.5 text-sm"><span className="text-muted">{f.class}</span><PickSelect id="b-class" label={f.class} path="/classes" className={`${input} h-11`} value={v.class_id} onChange={(x) => set('class_id', x)} empty={f.noClass} searchLabel={text.common.pg.pick} items={opts.classes.filter((o) => o.id === v.class_id)} /></label>
              <label htmlFor="b-group" className="grid gap-1.5 text-sm"><span className="text-muted">{f.group}</span><PickSelect id="b-group" label={f.group} path="/groups" className={`${input} h-11`} value={v.group_id} onChange={(x) => set('group_id', x)} empty={f.noGroup} searchLabel={text.common.pg.pick} items={opts.groups.filter((o) => o.id === v.group_id)} /></label>
            </div>
            <fieldset className="grid gap-1.5 text-sm"><legend className="text-muted">{f.subjects}</legend>
              <p className="text-xs text-muted">{f.subjectsHint}</p>
              <div className="grid gap-1 sm:grid-cols-3">
                {opts.subjects.slice(0, subShown).map((s) => (
                  <label key={s.id} className="flex items-center gap-2"><input type="checkbox" checked={v.subject_ids.includes(s.id)} onChange={(e) => set('subject_ids', e.target.checked ? [...v.subject_ids, s.id] : v.subject_ids.filter((x) => x !== s.id))} /> {s.name}</label>
                ))}
              </div>
              <ShowMore shown={subShown} total={opts.subjects.length} step={12} onMore={setSubShown} label={text.common.pg.showMore} />
            </fieldset>
          </>
        )}
        {step === 2 && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label htmlFor="b-mode" className="grid gap-1.5 text-sm"><span className="text-muted">{f.mode}</span>
              <select id="b-mode" className={`${input} h-11`} value={v.mode} onChange={(e) => set('mode', e.target.value)}>{Object.entries(text.batches.modes).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <label htmlFor="b-format" className="grid gap-1.5 text-sm"><span className="text-muted">{f.format}</span>
              <select id="b-format" className={`${input} h-11`} value={v.class_format} onChange={(e) => set('class_format', e.target.value)}>{Object.entries(text.batches.formats).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            {oneSeat
              ? <p className="text-sm text-muted sm:col-span-2">{f.oneSeat}</p>
              : txt('b-cap', f.capacity, v.capacity, (x) => set('capacity', x), { type: 'number', min: 1, max: 5000, placeholder: f.capacityHint })}
            {v.mode !== 'offline' && txt('b-link', f.link, v.online_link, (x) => set('online_link', x), { type: 'url', maxLength: 500, placeholder: 'https://' })}
            {txt('b-start', f.start, v.start_date, (x) => set('start_date', x), { type: 'date' })}
            {txt('b-end', f.end, v.end_date, (x) => set('end_date', x), { type: 'date', min: v.start_date || undefined })}
          </div>
        )}
        </fieldset>
        <div className="mt-2 flex flex-wrap gap-2">
          {step > 0 && <Button type="button" variant="secondary" onClick={() => { setError(''); setStep(step - 1); }}>{f.back}</Button>}
          {step < 2 && <Button type="button" disabled={!ready} onClick={next}>{f.next}</Button>}
          {(step === 2 || editId) && <Button type="submit" disabled={busy || !ready}>{busy ? f.saving : editId ? f.save : f.create}</Button>}
          <Button type="button" variant="ghost" onClick={onCancel}>{text.common.cancel}</Button>
        </div>
      </form>
    </Card>
  );
}

/** A message to everyone in one batch (students, guardians, teachers) with the list of what was sent before. */
function BatchAnnounce({ text, batchId, batchName, onClose }: { text: C; batchId: string; batchName: string; onClose: () => void }) {
  const a = text.batches.ann;
  const [title, setTitle] = useState(''); const [message, setMessage] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [ok, setOk] = useState('');
  const [past, setPast] = useState<{ id: string; title: string; message: string; recipient_count: number; created_at: string }[] | null>(null);
  const load = useCallback(() => apiFetch<{ data: NonNullable<typeof past> }>(`/batches/${batchId}/announcements`).then((r) => setPast(r.data)).catch(() => setPast([])), [batchId]);
  useEffect(() => { void load(); }, [load]);
  async function send(e: React.FormEvent) {
    e.preventDefault(); if (!(await confirmAction(a.confirm, { confirm: a.send }))) return;
    setBusy(true); setError(''); setOk('');
    try { const r = await apiFetch<{ recipient_count: number; delivered: boolean }>(`/batches/${batchId}/announcements`, { method: 'POST', body: { title: title.trim(), message: message.trim() } }); setOk(r.delivered ? a.sent.replace('{n}', String(r.recipient_count)) : a.savedOnly); setTitle(''); setMessage(''); await load(); }
    catch (x) { setError(errorText(text.errors, x)); } finally { setBusy(false); }
  }
  return (
    <Card className="mt-4">
      <div className="flex items-start justify-between gap-3"><div><h2 className="text-lg font-semibold">{a.title.replace('{name}', batchName)}</h2><p className="mt-1 text-sm text-muted">{a.sub}</p></div><Button type="button" variant="ghost" onClick={onClose}>{a.close}</Button></div>
      {error && <div className="mt-3"><Alert>{error}</Alert></div>}{ok && <div className="mt-3"><Alert kind="success">{ok}</Alert></div>}
      <form className="mt-4 grid gap-3" onSubmit={(e) => void send(e)}>
        <label className="grid gap-1.5 text-sm"><span className="text-muted">{a.fieldTitle}</span><input id="ann-title" className={`${input} h-11`} value={title} maxLength={120} minLength={2} required onChange={(e) => setTitle(e.target.value)} /></label>
        <label className="grid gap-1.5 text-sm"><span className="text-muted">{a.fieldMessage}</span><textarea id="ann-message" className={`${input} h-auto min-h-28 py-2`} value={message} maxLength={2000} minLength={2} required onChange={(e) => setMessage(e.target.value)} /></label>
        <div><Button type="submit" id="ann-send" disabled={busy || title.trim().length < 2 || message.trim().length < 2}>{busy ? a.sending : a.send}</Button></div>
      </form>
      <div className="mt-5 border-t border-line pt-4">
        <h3 className="text-sm font-semibold">{a.history}</h3>
        {past && past.length === 0 && <p className="mt-2 text-sm text-muted">{a.none}</p>}
        <ul className="mt-2 divide-y divide-line text-sm" id="ann-history">{past?.map((p) => <li key={p.id} className="py-2"><div className="flex flex-wrap items-baseline justify-between gap-2"><span className="font-medium">{p.title}</span><span className="text-xs text-muted">{a.people.replace('{n}', String(p.recipient_count))} · {new Date(p.created_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</span></div><p className="mt-0.5 whitespace-pre-line text-muted">{p.message}</p></li>)}</ul>
      </div>
    </Card>
  );
}

export function BatchesPage({ text }: { text: C }) {
  const b = text.batches;
  const [rows, setRows] = useState<Row[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState(''); const [status, setStatus] = useState(''); const [mode, setMode] = useState(''); const [classId, setClassId] = useState('');
  const [wizard, setWizard] = useState<{ id: string | null } | null>(null);
  const [people, setPeople] = useState<{ id: string; name: string } | null>(null);
  const [sched, setSched] = useState<{ id: string; name: string } | null>(null);
  const [ann, setAnn] = useState<{ id: string; name: string } | null>(null);
  const [dup, setDup] = useState<{ id: string; name: string; code: string; start_date: string; end_date: string } | null>(null);
  const [error, setError] = useState(''); const [ok, setOk] = useState(''); const [busy, setBusy] = useState(false);
  const limit = 20;

  const load = useCallback(async () => {
    const qs = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (q) qs.set('q', q); if (status) qs.set('status', status); if (mode) qs.set('mode', mode); if (classId) qs.set('class_id', classId);
    try { const r = await apiFetch<Paged<Row>>(`/batches?${qs}`); setRows(r.data); setTotal(r.meta.total); }
    catch (e) { setRows([]); setError(errorText(text.errors, e)); }
  }, [page, q, status, mode, classId, text]);
  useEffect(() => { const t = setTimeout(() => void load(), q ? 250 : 0); return () => clearTimeout(t); }, [load, q]);

  async function act(fn: () => Promise<unknown>, done: string) {
    setBusy(true); setError(''); setOk('');
    try { await fn(); setOk(done); await load(); return true; }
    catch (e) { setError(errorText(text.errors, e)); await load(); return false; }
    finally { setBusy(false); }
  }
  const pages = Math.max(1, Math.ceil(total / limit));

  return (
    <>
      <div className="page-head">
        <div><h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight"><IconChip name="layers" />{b.title}</h1><p className="mt-1 text-sm text-muted">{b.sub}</p></div>
        {!wizard && <Button type="button" onClick={() => { setOk(''); setError(''); setWizard({ id: null }); }}>{b.create}</Button>}
      </div>
      {error && <Alert>{error}</Alert>}
      {ok && <Alert kind="success">{ok}</Alert>}

      {ann && <BatchAnnounce key={ann.id} text={text} batchId={ann.id} batchName={ann.name} onClose={() => setAnn(null)} />}
      {sched && <BatchSchedule key={sched.id} text={text} batchId={sched.id} batchName={sched.name} onClose={() => setSched(null)} />}
      {people && <BatchPeople key={people.id} text={text} batchId={people.id} batchName={people.name} onClose={() => setPeople(null)} onChanged={() => void load()} />}
      {wizard && <BatchWizard text={text} editId={wizard.id} onCancel={() => setWizard(null)} onDone={(m) => { setWizard(null); setOk(m); void load(); }} />}

      <div className="filters mt-6">
        <input aria-label={b.search} placeholder={b.search} className={input} value={q} onChange={(e) => { setPage(1); setQ(e.target.value); }} />
        <select aria-label={b.status} className={input} value={status} onChange={(e) => { setPage(1); setStatus(e.target.value); }}><option value="">{b.status}: {text.common.all}</option>{Object.entries(b.statuses).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <select aria-label={b.mode} className={input} value={mode} onChange={(e) => { setPage(1); setMode(e.target.value); }}><option value="">{b.mode}: {text.common.all}</option>{Object.entries(b.modes).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <PickSelect id="bl-class" label={b.class} path="/classes" value={classId} onChange={(x) => { setPage(1); setClassId(x); }} empty={`${b.class}: ${text.common.all}`} searchLabel={text.common.pg.pick} />
      </div>

      <Card className="rcard mt-3 overflow-x-auto p-0 sm:p-0">
        <table className="rtable w-full min-w-[720px] text-left text-sm">
          <thead className="border-b border-line text-xs text-muted"><tr>{[b.cols.batch, b.cols.class, b.cols.mode, b.cols.seats, b.cols.status, ''].map((h, i) => <th key={i} className="px-5 py-3 font-medium">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">
            {rows?.map((r) => (
              <tr key={r.id}>
                <td className="px-5 py-3"><span className="flex items-center gap-3"><Avatar name={r.name} /><span className="min-w-0"><span className="block"><span className="font-medium">{r.name}</span> <span className="font-mono text-xs text-muted">{r.code}</span></span>
                  <span className="block text-xs text-muted">{b.formats[r.class_format]} · {r.subject_count} {text.ac.classes.subjectCount}{r.branch_name ? ` · ${r.branch_name}` : ''}</span></span></span></td>
                <td data-label={b.cols.class} className="px-5 py-3 text-muted">{r.class_name ?? b.noClass}</td>
                <td data-label={b.cols.mode} className="px-5 py-3 text-muted">{b.modes[r.mode]}</td>
                <td data-label={b.cols.seats} className="px-5 py-3 tabular-nums text-muted">{r.capacity ? <span className="inline-flex items-center gap-2">{r.enrolled}/{r.capacity}<span aria-hidden className="h-1.5 w-12 overflow-hidden rounded-full bg-surface-2"><span className={`block h-full ${r.enrolled >= r.capacity ? 'bg-warn' : 'bg-accent'}`} style={{ width: `${Math.min(100, (r.enrolled / r.capacity) * 100)}%` }} /></span></span> : b.unlimited}</td>
                <td data-label={b.cols.status} className="px-5 py-3"><Pill tone={TONE[r.status] ?? 'muted'}>{b.statuses[r.status]}</Pill></td>
                <td className="actions px-5 py-3 text-right"><span className="inline-flex flex-wrap items-center justify-end gap-1">
                  <Button type="button" variant="secondary" disabled={busy} className="h-8 px-3" onClick={() => setPeople({ id: r.id, name: r.name })}>{text.pe.people.open}</Button>
                  <Button type="button" variant="secondary" disabled={busy} className="h-8 px-3" onClick={() => { setPeople(null); setSched({ id: r.id, name: r.name }); }}>{text.sch.title}</Button>
                  <RowMenu label={text.common.edit}>
                    {NEXT[r.status].map(([to, label]) => (
                      <Button key={to} type="button" variant="ghost" disabled={busy} className={to === 'cancelled' ? '!text-danger' : ''}
                        onClick={async () => { if (to === 'cancelled' && !(await confirmAction(b.confirm.cancel, { confirm: b.actions[label], danger: true }))) return; if (to === 'completed' && !(await confirmAction(b.confirm.complete, { confirm: b.actions[label] }))) return; void act(() => apiFetch(`/batches/${r.id}/status`, { method: 'POST', body: { status: to } }), b.changed); }}>{b.actions[label]}</Button>
                    ))}
                    <Button type="button" variant="ghost" disabled={busy} onClick={() => { setOk(''); setError(''); setPeople(null); setSched(null); setAnn({ id: r.id, name: r.name }); }}>{b.ann.open}</Button>
                    {(r.status === 'draft' || r.status === 'open' || r.status === 'running') && <Button type="button" variant="ghost" disabled={busy} onClick={() => { setOk(''); setError(''); setWizard({ id: r.id }); }}>{b.actions.edit}</Button>}
                    <Button type="button" variant="ghost" disabled={busy} onClick={() => setDup({ id: r.id, name: '', code: '', start_date: '', end_date: '' })}>{b.actions.duplicate}</Button>
                    {r.status !== 'open' && r.status !== 'running' && <Button type="button" variant="ghost" disabled={busy} className="!text-danger" onClick={async () => (await confirmAction(b.confirm.delete, { confirm: b.actions.delete, danger: true })) && act(() => apiFetch(`/batches/${r.id}`, { method: 'DELETE' }), b.deleted)}>{b.actions.delete}</Button>}
                  </RowMenu>
                </span></td>
              </tr>
            ))}
            {rows && rows.length === 0 && <tr><td colSpan={6} className="px-5 py-10 text-center text-muted">{q || status || mode || classId ? b.none : b.empty}</td></tr>}
            {!rows && [0, 1, 2].map((i) => <tr key={i}><td colSpan={6} className="px-5 py-4"><div className="skeleton h-9" aria-label={text.common.loading} /></td></tr>)}
          </tbody>
        </table>
      </Card>

      {pages > 1 && (
        <div className="mt-3 flex items-center justify-end gap-2 text-sm text-muted">
          <Button type="button" variant="secondary" className="h-9" disabled={page <= 1} onClick={() => setPage(page - 1)}>{text.common.prev}</Button>
          <span>{text.common.page} {page} {text.common.of} {pages}</span>
          <Button type="button" variant="secondary" className="h-9" disabled={page >= pages} onClick={() => setPage(page + 1)}>{text.common.next}</Button>
        </div>
      )}

      {dup && (
        <Card className="mt-6" >
          <h2 className="font-medium">{b.dup.title}</h2>
          <p className="text-xs text-muted">{b.dup.body}</p>
          <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={async (e) => {
            e.preventDefault();
            const body = Object.fromEntries(Object.entries({ name: dup.name.trim(), code: dup.code.trim(), start_date: dup.start_date, end_date: dup.end_date }).filter(([, x]) => x));
            if (await act(() => apiFetch(`/batches/${dup.id}/duplicate`, { method: 'POST', body }), b.duplicated)) setDup(null);
          }}>
            <label htmlFor="d-name" className="grid gap-1.5 text-sm"><span className="text-muted">{b.dup.name}</span><input id="d-name" className={`${input} h-11`} value={dup.name} maxLength={120} onChange={(e) => setDup({ ...dup, name: e.target.value })} /></label>
            <label htmlFor="d-code" className="grid gap-1.5 text-sm"><span className="text-muted">{b.dup.code}</span><input id="d-code" className={`${input} h-11`} value={dup.code} maxLength={30} placeholder={b.dup.codeHint} onChange={(e) => setDup({ ...dup, code: e.target.value })} /></label>
            <label htmlFor="d-start" className="grid gap-1.5 text-sm"><span className="text-muted">{b.dup.start}</span><input id="d-start" type="date" className={`${input} h-11`} value={dup.start_date} onChange={(e) => setDup({ ...dup, start_date: e.target.value })} /></label>
            <label htmlFor="d-end" className="grid gap-1.5 text-sm"><span className="text-muted">{b.dup.end}</span><input id="d-end" type="date" className={`${input} h-11`} min={dup.start_date || undefined} value={dup.end_date} onChange={(e) => setDup({ ...dup, end_date: e.target.value })} /></label>
            <div className="flex gap-2 sm:col-span-2"><Button type="submit" disabled={busy}>{b.dup.make}</Button><Button type="button" variant="ghost" onClick={() => setDup(null)}>{text.common.cancel}</Button></div>
          </form>
        </Card>
      )}
    </>
  );
}
