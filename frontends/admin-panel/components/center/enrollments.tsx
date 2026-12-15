'use client';
import { StudentSearch, type FoundStudent } from './student-search';
import { PickSelect } from './pick-select';
import { Pager } from '@/components/ui/pager';
import { ask } from '@/components/ui/dialog';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Avatar, Card, Pill, type Tone } from '@/components/ui/card';
import { errorText, input, type Paged } from './common';
import { IconChip } from '@/components/ui/icon';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
interface Opt { id: string; name: string; code?: string; student_code?: string }
interface Enr { id: string; student_id: string; batch_id: string; kind: string; status: string; student_name: string; student_code: string; batch_name: string; batch_code: string; note: string | null }

const TONE: Record<string, Tone> = { requested: 'warn', approved: 'success', rejected: 'danger', cancelled: 'muted', withdrawn: 'muted', transferred: 'accent' };

export function EnrollmentsPage({ text }: { text: C }) {
  const t = text.pe.enrollments; const d = text.pe.detail;
  const [rows, setRows] = useState<Enr[] | null>(null);
  const [total, setTotal] = useState(0); const [page, setPage] = useState(1);
  const [status, setStatus] = useState('requested'); const [batchId, setBatchId] = useState('');
  const [reqStudent, setReqStudent] = useState<FoundStudent | null>(null);
  const [show, setShow] = useState(false);
  const [req, setReq] = useState({ student_id: '', batch_id: '', kind: 'regular', end_date: '', note: '' });
  const [move, setMove] = useState<{ id: string; to: string } | null>(null);
  const [error, setError] = useState(''); const [ok, setOk] = useState(''); const [busy, setBusy] = useState(false);
  const limit = 20;

  const load = useCallback(async () => {
    const qs = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (status) qs.set('status', status); if (batchId) qs.set('batch_id', batchId);
    try { const r = await apiFetch<Paged<Enr>>(`/enrollments?${qs}`); setRows(r.data); setTotal(r.meta.total); }
    catch (e) { setRows([]); setError(errorText(text.errors, e)); }
  }, [page, status, batchId, text]);
  useEffect(() => { void load(); }, [load]);

  async function act(fn: () => Promise<unknown>, done: string) {
    setBusy(true); setError(''); setOk('');
    try { await fn(); setOk(done); await load(); return true; } catch (e) { setError(errorText(text.errors, e)); await load(); return false; } finally { setBusy(false); }
  }
  const decide = async (id: string, action: 'approve' | 'reject' | 'cancel' | 'withdraw') => {
    let note: string | undefined;
    if (action === 'reject' || action === 'withdraw') {
      const a = await ask({ message: action === 'withdraw' ? t.confirmWithdraw : undefined, fields: [{ name: 'note', label: t.ask, optional: true, maxLength: 300 }], confirm: t.actions[action], danger: true });
      if (!a) return;
      note = a.note || undefined;
    }
    void act(() => apiFetch(`/enrollments/${id}/${action}`, { method: 'POST', body: note ? { note } : {} }), t.done[action]);
  };
  const pages = Math.max(1, Math.ceil(total / limit));

  return (
    <>
      <div className="page-head">
        <div><h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight"><IconChip name="clipboard" />{t.title}</h1><p className="mt-1 text-sm text-muted">{t.sub}</p></div>
        {!show && <Button type="button" onClick={() => { setOk(''); setError(''); setShow(true); }}>{t.newReq}</Button>}
      </div>
      {error && <Alert>{error}</Alert>}
      {ok && <Alert kind="success">{ok}</Alert>}

      {show && (
        <Card className="mt-6">
          <h2 className="font-medium">{t.newReq}</h2>
          <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={async (e) => {
            e.preventDefault();
            const body: Record<string, unknown> = { student_id: req.student_id, batch_id: req.batch_id, kind: req.kind };
            if (req.kind !== 'regular' && req.end_date) body.end_date = req.end_date;
            if (req.note.trim()) body.note = req.note.trim();
            if (await act(() => apiFetch('/enrollments', { method: 'POST', body }), t.done.requested)) { setShow(false); setReqStudent(null); setReq({ student_id: '', batch_id: '', kind: 'regular', end_date: '', note: '' }); }
          }}>
            <StudentSearch id="e-stu" label={t.student} placeholder={text.common.pg.find} chooseLabel={text.common.pg.change} noneLabel={text.common.pg.noMatch} value={reqStudent} onPick={(x) => { setReqStudent(x); setReq((r) => ({ ...r, student_id: x?.id ?? '' })); }} />
            <label htmlFor="e-bat" className="grid gap-1.5 text-sm"><span className="text-muted">{t.batch}</span>
              <PickSelect id="e-bat" label={t.batch} path="/batches?status=open,running" className={`${input} h-11`} value={req.batch_id} onChange={(id) => setReq({ ...req, batch_id: id })} empty={t.choose} searchLabel={text.common.pg.pick} /></label>
            <label htmlFor="e-kind" className="grid gap-1.5 text-sm"><span className="text-muted">{t.kind}</span>
              <select id="e-kind" className={`${input} h-11`} value={req.kind} onChange={(e) => setReq({ ...req, kind: e.target.value })}>{Object.entries(d.kinds).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            {req.kind !== 'regular' && <label htmlFor="e-end" className="grid gap-1.5 text-sm"><span className="text-muted">{t.until}</span><input id="e-end" type="date" required className={`${input} h-11`} value={req.end_date} onChange={(e) => setReq({ ...req, end_date: e.target.value })} /></label>}
            <label htmlFor="e-note" className="grid gap-1.5 text-sm sm:col-span-2"><span className="text-muted">{t.note}</span><input id="e-note" className={`${input} h-11`} maxLength={500} value={req.note} onChange={(e) => setReq({ ...req, note: e.target.value })} /></label>
            <div className="flex gap-2 sm:col-span-2"><Button type="submit" disabled={busy || !req.student_id}>{t.send}</Button><Button type="button" variant="ghost" onClick={() => setShow(false)}>{text.common.cancel}</Button></div>
          </form>
        </Card>
      )}

      <div className="filters mt-6">
        <select aria-label={t.status} className={input} value={status} onChange={(e) => { setPage(1); setStatus(e.target.value); }}><option value="">{t.status}: {text.common.all}</option>{Object.entries(t.statuses).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <PickSelect id="enr-batch" label={t.batch} path="/batches" value={batchId} onChange={(id) => { setPage(1); setBatchId(id); }} empty={`${t.batch}: ${text.common.all}`} searchLabel={text.common.pg.pick} />
      </div>

      <Card className="rcard mt-3 overflow-x-auto p-0 sm:p-0">
        <table className="rtable w-full min-w-[720px] text-left text-sm">
          <thead className="border-b border-line text-xs text-muted"><tr>{[t.cols.student, t.cols.batch, t.cols.kind, t.cols.status, ''].map((h, i) => <th key={i} className="px-5 py-3 font-medium">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">
            {rows?.map((r) => (
              <tr key={r.id}>
                <td className="px-5 py-3"><span className="flex items-center gap-3"><Avatar name={r.student_name} /><span className="min-w-0"><span className="block"><span className="font-medium">{r.student_name}</span> <span className="font-mono text-xs text-muted">{r.student_code}</span></span>{r.note && <span className="block text-xs text-muted">{r.note}</span>}</span></span></td>
                <td data-label={t.cols.batch} className="px-5 py-3 text-muted">{r.batch_name} <span className="font-mono text-xs">{r.batch_code}</span></td>
                <td data-label={t.cols.kind} className="px-5 py-3 text-muted">{d.kinds[r.kind]}</td>
                <td data-label={t.cols.status} className="px-5 py-3"><Pill tone={TONE[r.status] ?? 'muted'}>{t.statuses[r.status]}</Pill></td>
                <td className="actions px-5 py-3 text-right"><span className="inline-flex flex-wrap justify-end gap-1">
                  {r.status === 'requested' && <><Button type="button" variant="ghost" disabled={busy} className="h-8 px-3" onClick={() => decide(r.id, 'approve')}>{t.actions.approve}</Button><Button type="button" variant="ghost" disabled={busy} className="h-8 px-3 !text-danger" onClick={() => decide(r.id, 'reject')}>{t.actions.reject}</Button><Button type="button" variant="ghost" disabled={busy} className="h-8 px-3" onClick={() => decide(r.id, 'cancel')}>{t.actions.cancel}</Button></>}
                  {r.status === 'approved' && <><Button type="button" variant="ghost" disabled={busy} className="h-8 px-3" onClick={() => setMove({ id: r.id, to: '' })}>{t.actions.transfer}</Button><Button type="button" variant="ghost" disabled={busy} className="h-8 px-3 !text-danger" onClick={() => decide(r.id, 'withdraw')}>{t.actions.withdraw}</Button></>}
                  {['rejected', 'cancelled', 'withdrawn'].includes(r.status) && <Button type="button" variant="ghost" disabled={busy} className="h-8 px-3" onClick={() => void act(() => apiFetch(`/enrollments/${r.id}/re-enroll`, { method: 'POST', body: {} }), t.done.reEnroll)}>{t.actions.reEnroll}</Button>}
                </span></td>
              </tr>
            ))}
            {rows && rows.length === 0 && <tr><td colSpan={5} className="px-5 py-10 text-center text-muted">{status || batchId ? t.none : t.empty}</td></tr>}
            {!rows && [0, 1, 2].map((i) => <tr key={i}><td colSpan={5} className="px-5 py-4"><div className="skeleton h-9" aria-label={text.common.loading} /></td></tr>)}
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

      {move && (
        <Card className="mt-6">
          <h2 className="font-medium">{t.transferTo}</h2>
          <form className="mt-3 flex flex-wrap gap-2" onSubmit={async (e) => { e.preventDefault(); if (await act(() => apiFetch(`/enrollments/${move.id}/transfer`, { method: 'POST', body: { to_batch_id: move.to } }), t.done.transfer)) setMove(null); }}>
            <PickSelect id="enr-move" label={t.transferTo} path="/batches?status=open,running" className={`${input} h-11`} value={move.to} onChange={(id) => setMove({ ...move, to: id })} empty={t.choose} searchLabel={text.common.pg.pick} />
            <Button type="submit" disabled={busy || !move.to}>{t.actions.transfer}</Button><Button type="button" variant="ghost" onClick={() => setMove(null)}>{text.common.cancel}</Button>
          </form>
        </Card>
      )}
    </>
  );
}

// ======================================================= batch people (teachers, students, waiting list)
interface BT { teacher_id: string; teacher_name: string; role: string }
interface Wait { id: string; student_id: string; student_name: string; student_code: string; position: number }
interface Rost { id: string; name: string; student_code: string }
const ROSTER = 10; const WAITING = 5;

/** A short search box over a list the server pages (reset to page 1 on every change). */
function Find({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return <input type="search" aria-label={label} placeholder={label} className={`${input} h-9 w-full`} value={value} onChange={(e) => onChange(e.target.value)} />;
}

export function BatchPeople({ text, batchId, batchName, onClose, onChanged }: { text: C; batchId: string; batchName: string; onClose: () => void; onChanged: () => void }) {
  const p = text.pe.people; const pg = text.common.pg;
  const [chosen, setChosen] = useState<Record<string, { role: 'primary' | 'assistant'; name: string }>>({});
  const [stu, setStu] = useState<Paged<Rost> | null>(null); const [stuPage, setStuPage] = useState(1); const [stuQ, setStuQ] = useState('');
  const [wait, setWait] = useState<Paged<Wait> | null>(null); const [waitPage, setWaitPage] = useState(1); const [waitQ, setWaitQ] = useState('');
  const [pick, setPick] = useState<FoundStudent | null>(null);
  const [error, setError] = useState(''); const [ok, setOk] = useState(''); const [busy, setBusy] = useState(false);

  // teachers of this batch (a handful); the teacher to add is found by typing, never from a long list
  const loadTeachers = useCallback(async () => {
    try { const bt = await apiFetch<BT[]>(`/batches/${batchId}/teachers`); setChosen(Object.fromEntries(bt.map((x) => [x.teacher_id, { role: x.role as 'primary' | 'assistant', name: x.teacher_name }]))); }
    catch (e) { setError(errorText(text.errors, e)); }
  }, [batchId, text]);
  const loadStudents = useCallback(async () => {
    try { setStu(await apiFetch<Paged<Rost>>(`/batches/${batchId}/students?limit=${ROSTER}&page=${stuPage}${stuQ.trim() ? `&q=${encodeURIComponent(stuQ.trim())}` : ''}`)); } catch (e) { setError(errorText(text.errors, e)); }
  }, [batchId, text, stuPage, stuQ]);
  const loadWaiting = useCallback(async () => {
    try { setWait(await apiFetch<Paged<Wait>>(`/batches/${batchId}/waiting-list?limit=${WAITING}&page=${waitPage}${waitQ.trim() ? `&q=${encodeURIComponent(waitQ.trim())}` : ''}`)); } catch (e) { setError(errorText(text.errors, e)); }
  }, [batchId, text, waitPage, waitQ]);
  useEffect(() => { void loadTeachers(); }, [loadTeachers]);
  useEffect(() => { const h = setTimeout(() => void loadStudents(), stuQ ? 250 : 0); return () => clearTimeout(h); }, [loadStudents, stuQ]);
  useEffect(() => { const h = setTimeout(() => void loadWaiting(), waitQ ? 250 : 0); return () => clearTimeout(h); }, [loadWaiting, waitQ]);

  async function act(fn: () => Promise<unknown>, done: string) {
    setBusy(true); setError(''); setOk('');
    try { await fn(); setOk(done); await Promise.all([loadTeachers(), loadStudents(), loadWaiting()]); onChanged(); return true; } catch (e) { setError(errorText(text.errors, e)); return false; } finally { setBusy(false); }
  }
  const ids = Object.keys(chosen);

  const initial = (n: string) => (n.trim()[0] ?? '?').toUpperCase();
  const Avatar = ({ n }: { n: string }) => <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent/10 text-xs font-semibold text-accent">{initial(n)}</span>;
  const Count = ({ n, capped }: { n: number; capped?: boolean }) => <span className="rounded-full bg-line/60 px-2 py-0.5 text-xs font-medium tabular-nums text-muted">{n}{capped ? '+' : ''}</span>;
  const panel = 'flex min-w-0 flex-col gap-3 rounded-2xl border border-line bg-surface/40 p-4';

  return (
    <Card className="mt-6">
      <div className="flex items-start justify-between gap-2"><h2 className="text-lg font-semibold">{p.title}: {batchName}</h2><Button type="button" variant="ghost" className="h-9" onClick={onClose}>{p.close}</Button></div>
      {error && <div className="mt-3"><Alert>{error}</Alert></div>}
      {ok && <div className="mt-3"><Alert kind="success">{ok}</Alert></div>}
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <section aria-label={p.teachers} className={panel}>
          <div><div className="flex items-center justify-between gap-2"><h3 className="font-medium">{p.teachers}</h3><Count n={ids.length} /></div><p className="mt-0.5 text-xs text-muted">{p.teacherHint}</p></div>
          <ul className="grid gap-2 text-sm">
            {ids.map((id) => (
              <li key={id} className="flex items-center gap-2 rounded-xl border border-line bg-surface px-2.5 py-2">
                <Avatar n={chosen[id].name} />
                <span className="min-w-0 flex-1 truncate font-medium">{chosen[id].name}</span>
                <select aria-label={p.primary} className={`${input} h-8 w-auto min-w-[7.5rem] px-2 text-xs`} value={chosen[id].role} onChange={(e) => setChosen((c) => ({ ...c, [id]: { ...c[id], role: e.target.value as 'primary' | 'assistant' } }))}><option value="primary">{p.primary}</option><option value="assistant">{p.assistant}</option></select>
                <Button type="button" variant="ghost" className="h-8 px-2.5 !text-danger" onClick={() => setChosen((c) => { const n = { ...c }; delete n[id]; return n; })}>{p.remove}</Button>
              </li>
            ))}
            {ids.length === 0 && <li className="rounded-xl border border-dashed border-line px-3 py-4 text-center text-muted">{p.noTeachers}</li>}
          </ul>
          <PickSelect id="bp-teacher" label={p.addTeacher} path="/teachers?status=active" value="" onChange={(id, it) => { if (id && it) setChosen((c) => ({ ...c, [id]: { role: 'primary', name: it.name } })); }} empty={p.addTeacher} searchLabel={pg.pick} />
          <Button type="button" variant="secondary" className="mt-auto h-10 self-start" disabled={busy} onClick={() => act(() => apiFetch(`/batches/${batchId}/teachers`, { method: 'PUT', body: { teachers: ids.map((teacher_id) => ({ teacher_id, role: chosen[teacher_id].role })) } }), p.saved)}>{p.save}</Button>
        </section>

        <section aria-label={p.students} className={panel}>
          <div className="flex items-center justify-between gap-2"><h3 className="font-medium">{p.students}</h3>{stu && <Count n={stu.meta.total} capped={stu.meta.total_capped} />}</div>
          <Find label={pg.find} value={stuQ} onChange={(v) => { setStuPage(1); setStuQ(v); }} />
          <ul className="grid gap-2 text-sm" id="bp-students">
            {(stu?.data ?? []).map((s) => <li key={s.id} className="flex items-center gap-2 rounded-xl border border-line bg-surface px-2.5 py-2"><Avatar n={s.name} /><span className="min-w-0 flex-1 truncate font-medium">{s.name}</span><span className="font-mono text-xs text-muted">{s.student_code}</span></li>)}
            {stu && stu.data.length === 0 && <li className="rounded-xl border border-dashed border-line px-3 py-4 text-center text-muted">{stuQ ? pg.noMatch : p.noStudents}</li>}
          </ul>
          {stu && <Pager page={stuPage} hasMore={!!stu.meta.has_more} total={stu.meta.total} size={ROSTER} capped={stu.meta.total_capped} onPage={setStuPage} text={pg} />}
        </section>

        <section aria-label={p.waiting} className={panel}>
          <div className="flex items-center justify-between gap-2"><h3 className="font-medium">{p.waiting}</h3>{wait && <Count n={wait.meta.total} capped={wait.meta.total_capped} />}</div>
          <Find label={pg.find} value={waitQ} onChange={(v) => { setWaitPage(1); setWaitQ(v); }} />
          <ul className="grid gap-2 text-sm" id="bp-waiting">
            {(wait?.data ?? []).map((w) => (
              <li key={w.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface px-2.5 py-2">
                <span className="grid h-8 min-w-8 shrink-0 place-items-center rounded-full bg-line/60 px-1 text-xs font-semibold tabular-nums text-muted" title={p.position}>{w.position}</span>
                <span className="min-w-0 flex-1 truncate font-medium">{w.student_name}</span>
                <span className="inline-flex gap-1">
                  <Button type="button" variant="ghost" className="h-8 px-2.5" disabled={busy} onClick={() => act(() => apiFetch(`/waiting-list/${w.id}/promote`, { method: 'POST', body: {} }), p.promoted)}>{p.promote}</Button>
                  <Button type="button" variant="ghost" className="h-8 px-2.5 !text-danger" disabled={busy} onClick={() => act(() => apiFetch(`/waiting-list/${w.id}`, { method: 'DELETE' }), p.removed)}>{p.remove}</Button>
                </span>
              </li>
            ))}
            {wait && wait.data.length === 0 && <li className="rounded-xl border border-dashed border-line px-3 py-4 text-center text-muted">{waitQ ? pg.noMatch : p.noWaiting}</li>}
          </ul>
          {wait && <Pager page={waitPage} hasMore={!!wait.meta.has_more} total={wait.meta.total} size={WAITING} capped={wait.meta.total_capped} onPage={setWaitPage} text={pg} />}
          <form className="mt-auto grid gap-2 border-t border-line pt-3" onSubmit={async (e) => { e.preventDefault(); if (pick && await act(() => apiFetch(`/batches/${batchId}/waiting-list`, { method: 'POST', body: { student_id: pick.id } }), p.added)) setPick(null); }}>
            <div className="min-w-0"><StudentSearch label={p.chooseStudent} placeholder={pg.find} chooseLabel={pg.change} noneLabel={pg.noMatch} value={pick} onPick={setPick} /></div>
            <Button type="submit" variant="secondary" className="h-10 self-start" disabled={busy || !pick}>{p.add}</Button>
          </form>
        </section>
      </div>
    </Card>
  );
}
