'use client';
import { confirmAction } from '@/components/ui/dialog';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { bdPhone } from '@/lib/validate';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Avatar, Card, Pill, type Tone } from '@/components/ui/card';
import { errorText, input, type Paged } from './common';
import { PickSelect } from './pick-select';
import { BulkBar, ImportPanel, saveFile } from './bulk';
import { PhotoField } from './photo';
import { RowMenu } from '@/components/ui/row-menu';
import { Icon, IconChip, type IconName } from '@/components/ui/icon';
import { SkeletonBlock } from '../ui/skeleton';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
interface Opt { id: string; name: string }
interface Student { id: string; name: string; student_code: string; phone: string | null; email: string | null; gender: string | null; date_of_birth: string | null; address: string | null; school_name: string | null; class_id: string | null; class_name: string | null; status: string }
interface Guardian { id: string; name: string; phone: string | null; email?: string | null; relation: string; is_primary: boolean; has_account: boolean }
interface StudentDetail extends Student { photo_url?: string | null; user_id?: string | null; guardians: Guardian[]; enrollments: { id: string; status: string; kind: string; batch_id: string; batch_name: string; batch_code: string }[] }

const STATUS_TONE: Record<string, Tone> = { active: 'success', inactive: 'muted', suspended: 'danger', alumni: 'accent' };

/** Search box + previous/next, shared by both lists. */
function usePaging(limit = 20) {
  const [page, setPage] = useState(1); const [total, setTotal] = useState(0);
  return { page, setPage, total, setTotal, limit, pages: Math.max(1, Math.ceil(total / limit)) };
}
function Pager({ text, p }: { text: C; p: ReturnType<typeof usePaging> }) {
  if (p.pages <= 1) return null;
  return (
    <div className="mt-4 flex items-center justify-between gap-2 text-sm text-muted sm:justify-end">
      <Button type="button" variant="secondary" className="h-9" disabled={p.page <= 1} onClick={() => p.setPage(p.page - 1)}>{text.common.prev}</Button>
      <span>{text.common.page} {p.page} {text.common.of} {p.pages}</span>
      <Button type="button" variant="secondary" className="h-9" disabled={p.page >= p.pages} onClick={() => p.setPage(p.page + 1)}>{text.common.next}</Button>
    </div>
  );
}
const Lbl = ({ id, label, children }: { id: string; label: string; children: React.ReactNode }) => <label htmlFor={id} className="grid gap-1.5 text-sm"><span className="text-muted">{label}</span>{children}</label>;

// ======================================================= students
interface SForm { name: string; phone: string; email: string; gender: string; date_of_birth: string; class_id: string; school_name: string; address: string; gName: string; gPhone: string; gEmail: string; relation: string }
const sBlank: SForm = { name: '', phone: '', email: '', gender: '', date_of_birth: '', class_id: '', school_name: '', address: '', gName: '', gPhone: '', gEmail: '', relation: 'father' };

function StudentForm({ text, editId, classes, onDone, onCancel }: { text: C; editId: string | null; classes: Opt[]; onDone: (msg: string, id: string) => void; onCancel: () => void }) {
  const t = text.pe.students; const f = t.form;
  const [v, setV] = useState<SForm>(sBlank); const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [ready, setReady] = useState(!editId);
  const set = <K extends keyof SForm>(k: K, x: SForm[K]) => setV((p) => ({ ...p, [k]: x }));
  useEffect(() => {
    if (!editId) return;
    apiFetch<Student>(`/students/${editId}`).then((s) => setV({ ...sBlank, name: s.name, phone: s.phone ?? '', email: s.email ?? '', gender: s.gender ?? '', date_of_birth: s.date_of_birth ?? '', class_id: s.class_id ?? '', school_name: s.school_name ?? '', address: s.address ?? '' }))
      .catch((e) => setError(errorText(text.errors, e))).finally(() => setReady(true));
  }, [editId, text]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (v.name.trim().length < 2) { setError(f.nameBad); return; }
    if (v.phone.trim() && !bdPhone(v.phone.trim())) { setError(f.phoneBad); return; }
    if (!editId && v.gPhone.trim() && !bdPhone(v.gPhone.trim())) { setError(f.phoneBad); return; }
    if (!editId && v.gEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.gEmail.trim())) { setError(f.emailBad); return; }
    setBusy(true); setError('');
    const body: Record<string, unknown> = { name: v.name.trim(), phone: v.phone.trim() || null, email: v.email.trim() || null, gender: v.gender || null, date_of_birth: v.date_of_birth || null, class_id: v.class_id || null, school_name: v.school_name.trim() || null, address: v.address.trim() || null };
    try {
      if (editId) { await apiFetch(`/students/${editId}`, { method: 'PATCH', body }); onDone(t.updated, editId); }
      else {
        const clean = Object.fromEntries(Object.entries(body).filter(([, x]) => x !== null));
        if (v.gName.trim()) clean.guardian = { name: v.gName.trim(), phone: v.gPhone.trim() || undefined, email: v.gEmail.trim() || undefined, relation: v.relation };
        const s = await apiFetch<Student>('/students', { method: 'POST', body: clean }); onDone(t.created, s.id);
      }
    } catch (err) { setError(errorText(text.errors, err)); setBusy(false); }
  }

  return (
    <Card className="form-card mt-6">
      <h2 className="text-lg font-semibold">{editId ? text.common.edit : t.add}</h2>
      <form noValidate onSubmit={submit} className="mt-3">
        <fieldset disabled={!ready || busy} className="grid gap-3 sm:grid-cols-2">
          <Lbl id="s-name" label={f.name}><input id="s-name" className={`${input} h-11`} value={v.name} maxLength={120} onChange={(e) => set('name', e.target.value)} /></Lbl>
          <Lbl id="s-phone" label={f.phone}><input id="s-phone" inputMode="tel" className={`${input} h-11`} placeholder={f.phoneHint} value={v.phone} onChange={(e) => set('phone', e.target.value)} /></Lbl>
          <Lbl id="s-email" label={f.email}><input id="s-email" type="email" className={`${input} h-11`} value={v.email} onChange={(e) => set('email', e.target.value)} /></Lbl>
          <Lbl id="s-gender" label={f.gender}><select id="s-gender" className={`${input} h-11`} value={v.gender} onChange={(e) => set('gender', e.target.value)}><option value="">—</option>{Object.entries(f.genders).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Lbl>
          <Lbl id="s-dob" label={f.dob}><input id="s-dob" type="date" className={`${input} h-11`} value={v.date_of_birth} max={new Date().toISOString().slice(0, 10)} onChange={(e) => set('date_of_birth', e.target.value)} /></Lbl>
          <Lbl id="s-class" label={f.class}><select id="s-class" className={`${input} h-11`} value={v.class_id} onChange={(e) => set('class_id', e.target.value)}><option value="">{t.noClass}</option>{classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Lbl>
          <Lbl id="s-school" label={f.school}><input id="s-school" className={`${input} h-11`} value={v.school_name} maxLength={150} onChange={(e) => set('school_name', e.target.value)} /></Lbl>
          <Lbl id="s-addr" label={f.address}><input id="s-addr" className={`${input} h-11`} value={v.address} maxLength={300} onChange={(e) => set('address', e.target.value)} /></Lbl>
          {!editId && (
            <div className="grid gap-3 rounded-xl border border-line p-3 sm:col-span-2 sm:grid-cols-2">
              <p className="text-sm font-medium sm:col-span-2">{f.guardianTitle} <span className="font-normal text-muted">— {f.guardianEmailNote}</span></p>
              <Lbl id="g-name" label={f.gName}><input id="g-name" className={`${input} h-11`} value={v.gName} maxLength={120} onChange={(e) => set('gName', e.target.value)} /></Lbl>
              <Lbl id="g-phone" label={f.gPhone}><input id="g-phone" inputMode="tel" className={`${input} h-11`} value={v.gPhone} onChange={(e) => set('gPhone', e.target.value)} /></Lbl>
              <Lbl id="g-email" label={f.gEmail}><input id="g-email" type="email" className={`${input} h-11`} value={v.gEmail} onChange={(e) => set('gEmail', e.target.value)} /></Lbl>
              <Lbl id="g-rel" label={f.relation}><select id="g-rel" className={`${input} h-11`} value={v.relation} onChange={(e) => set('relation', e.target.value)}>{Object.entries(f.relations).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Lbl>
            </div>
          )}
        </fieldset>
        {error && <div className="mt-3"><Alert>{error}</Alert></div>}
        <div className="mt-4 flex gap-2"><Button type="submit" disabled={busy || !ready}>{busy ? text.common.saving : text.common.save}</Button><Button type="button" variant="ghost" onClick={onCancel}>{text.common.cancel}</Button></div>
      </form>
    </Card>
  );
}

function StudentPanel({ text, id, reload, onClose, onEdit }: { text: C; id: string; reload: () => void; onClose: () => void; onEdit: () => void }) {
  const d = text.pe.detail; const t = text.pe.students;
  const [s, setS] = useState<StudentDetail | null>(null);
  const [req, setReq] = useState({ batch_id: '', kind: 'regular', end_date: '' });
  const [g, setG] = useState({ name: '', phone: '', email: '', relation: 'father' });
  const [error, setError] = useState(''); const [ok, setOk] = useState(''); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { try { setS(await apiFetch<StudentDetail>(`/students/${id}`)); } catch (e) { setError(errorText(text.errors, e)); } }, [id, text]);
  useEffect(() => { void load(); }, [load]);
  async function act(fn: () => Promise<unknown>, done: string) {
    setBusy(true); setError(''); setOk('');
    try { await fn(); setOk(done); await load(); reload(); return true; } catch (e) { setError(errorText(text.errors, e)); return false; } finally { setBusy(false); }
  }
  if (!s) return error ? <Card className="mt-6"><Alert>{error}</Alert></Card> : <SkeletonBlock label={text.common.loading} rows={5} className="mt-6" />;
  const f = text.pe.students.form; const f0 = f;
  return (
    <Card className="form-card mt-6">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-3"><Avatar name={s.name} size={52} /><div className="min-w-0"><h2 className="text-xl font-semibold leading-tight">{s.name}</h2><p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">{d.code}: <span className="font-mono">{s.student_code}</span><Pill tone={STATUS_TONE[s.status] ?? 'muted'}>{t.statuses[s.status]}</Pill></p></div></div>
        <div className="flex flex-wrap gap-2">
          <select aria-label={t.status} className={input} value={s.status} disabled={busy} onChange={async (e) => { const status = e.target.value; if (status !== 'active' && !(await confirmAction(d.confirmStatus))) return; void act(() => apiFetch(`/students/${id}/status`, { method: 'POST', body: { status } }), d.statusChanged); }}>
            {Object.entries(t.statuses).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          {s.email && <Button type="button" variant="secondary" className="h-10" disabled={busy} onClick={() => act(() => apiFetch(`/students/${id}/invite`, { method: 'POST' }), d.invited)}>{s.user_id ? d.resendStudent : d.inviteStudent}</Button>}
          <Button type="button" variant="secondary" className="h-10" onClick={onEdit}>{text.common.edit}</Button>
          <Button type="button" variant="ghost" className="h-10" onClick={onClose}>{d.close}</Button>
        </div>
      </div>
      <div className="mt-5 grid gap-4 md:grid-cols-[minmax(0,15rem)_1fr]">
        <div className="rounded-xl border border-line bg-surface-2/50 p-4"><PhotoField text={text} kind="students" id={id} name={s.name} url={s.photo_url ?? null} /></div>
        <dl className="grid gap-3 rounded-xl border border-line bg-surface-2/50 p-4 sm:grid-cols-2">
          {([['phone', f0.phone, s.phone], ['mail', f0.email, s.email], ['graduation', f0.class, s.class_name], ['building', f0.school, s.school_name], ['calendar', f0.dob, s.date_of_birth], ['pin', f0.address, s.address]] as [IconName, string, string | null][]).map(([ic, label, val]) => (
            <div key={label} className="flex min-w-0 items-start gap-2.5"><span className="mt-0.5 text-accent"><Icon name={ic} className="h-4 w-4" /></span><div className="min-w-0"><dt className="text-xs text-muted">{label}</dt><dd className="truncate text-sm font-medium" title={val ?? ''}>{val || '—'}</dd></div></div>
          ))}
        </dl>
      </div>
      {error && <div className="mt-3"><Alert>{error}</Alert></div>}
      {ok && <div className="mt-3"><Alert kind="success">{ok}</Alert></div>}

      <div className="mt-5 grid gap-6 md:grid-cols-2">
        <section aria-label={d.guardians} className="rounded-xl border border-line p-4">
          <h3 className="flex items-center gap-2 font-semibold"><IconChip name="users" />{d.guardians}</h3>
          <ul className="mt-2 divide-y divide-line text-sm">
            {s.guardians.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="flex min-w-0 items-center gap-2.5"><Avatar name={x.name} size={32} /><span className="min-w-0"><span className="block font-medium">{x.name}</span><span className="block text-xs text-muted">{f.relations[x.relation]}{x.phone ? ` · ${x.phone}` : ''}{x.is_primary ? ` · ${d.primary}` : ''}{x.has_account ? ` · ${d.hasAccount}` : ''}</span></span></span>
                <span className="inline-flex shrink-0 gap-1">
                  {x.email ? <Button type="button" variant="ghost" className="h-8 px-3" disabled={busy} onClick={() => act(() => apiFetch(`/guardians/${x.id}/invite`, { method: 'POST' }), d.invited)}>{x.has_account ? d.resend : d.invite}</Button> : <span className="text-xs text-muted">{d.needEmail}</span>}
                  <Button type="button" variant="ghost" className="h-8 px-3 !text-danger" disabled={busy} onClick={() => act(() => apiFetch(`/students/${id}/guardians/${x.id}`, { method: 'DELETE' }), d.unlinked)}>{d.unlink}</Button>
                </span>
              </li>
            ))}
            {s.guardians.length === 0 && <li className="py-2 text-muted">{d.noGuardians}</li>}
          </ul>
          <details className="mt-3 rounded-lg border border-dashed border-line p-3 open:bg-surface-2/40"><summary className="cursor-pointer text-sm font-medium text-accent">+ {d.addGuardian}</summary>
          <form className="mt-3 grid gap-2 sm:grid-cols-3" noValidate onSubmit={async (e) => {
            e.preventDefault();
            if (g.name.trim().length < 2) { setError(f.nameBad); return; }
            if (g.phone.trim() && !bdPhone(g.phone.trim())) { setError(f.phoneBad); return; }
            const ok2 = await act(async () => {
              const created = await apiFetch<{ id: string }>('/guardians', { method: 'POST', body: { name: g.name.trim(), phone: g.phone.trim() || undefined, email: g.email.trim() || undefined } });
              await apiFetch(`/students/${id}/guardians`, { method: 'POST', body: { guardian_id: created.id, relation: g.relation } });
            }, d.linked);
            if (ok2) setG({ name: '', phone: '', email: '', relation: 'father' });
          }}>
            <input aria-label={f.gName} placeholder={f.gName} className={input} value={g.name} maxLength={120} onChange={(e) => setG({ ...g, name: e.target.value })} />
            <input aria-label={f.gPhone} placeholder={f.gPhone} inputMode="tel" className={input} value={g.phone} onChange={(e) => setG({ ...g, phone: e.target.value })} />
            <input aria-label={f.gEmail} placeholder={f.gEmail} type="email" className={input} value={g.email} onChange={(e) => setG({ ...g, email: e.target.value })} />
            <select aria-label={f.relation} className={input} value={g.relation} onChange={(e) => setG({ ...g, relation: e.target.value })}>{Object.entries(f.relations).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            <Button type="submit" variant="secondary" className="h-10 sm:col-span-3" disabled={busy}>{d.addGuardian}</Button>
          </form></details>
        </section>

        <section aria-label={d.enrollments} className="rounded-xl border border-line p-4">
          <h3 className="flex items-center gap-2 font-semibold"><IconChip name="layers" tone="success" />{d.enrollments}</h3>
          <ul className="mt-2 divide-y divide-line text-sm">
            {s.enrollments.map((x) => <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2"><span>{x.batch_name} <span className="font-mono text-xs text-muted">{x.batch_code}</span></span><span className="inline-flex items-center gap-2 text-xs text-muted">{d.kinds[x.kind]}<Pill tone={x.status === 'approved' ? 'success' : x.status === 'requested' ? 'warn' : 'muted'}>{text.pe.enrollments.statuses[x.status]}</Pill></span></li>)}
            {s.enrollments.length === 0 && <li className="py-2 text-muted">{d.noEnrollments}</li>}
          </ul>
          {s.status === 'active' && (
            <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={async (e) => {
              e.preventDefault();
              if (!req.batch_id) return;
              const body: Record<string, unknown> = { student_id: id, batch_id: req.batch_id, kind: req.kind };
              if (req.kind !== 'regular') body.end_date = req.end_date || undefined;
              if (await act(() => apiFetch('/enrollments', { method: 'POST', body }), d.requested)) setReq({ batch_id: '', kind: 'regular', end_date: '' });
            }}>
              <PickSelect id="pe-batch" label={d.chooseBatch} path="/batches?status=open,running" className={`${input} sm:col-span-2`} value={req.batch_id} onChange={(id) => setReq({ ...req, batch_id: id })} empty={d.chooseBatch} searchLabel={text.common.pg.pick} />
              <select aria-label={d.kind} className={input} value={req.kind} onChange={(e) => setReq({ ...req, kind: e.target.value })}>{Object.entries(d.kinds).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              {req.kind !== 'regular' && <input aria-label={d.until} type="date" required className={input} value={req.end_date} onChange={(e) => setReq({ ...req, end_date: e.target.value })} />}
              <Button type="submit" variant="secondary" className="h-10 sm:col-span-2" disabled={busy || !req.batch_id}>{d.send}</Button>
            </form>
          )}
        </section>
      </div>
    </Card>
  );
}

export function StudentsPage({ text }: { text: C }) {
  const t = text.pe.students;
  const [rows, setRows] = useState<Student[] | null>(null);
  const pg = usePaging();
  const [q, setQ] = useState(''); const [status, setStatus] = useState(''); const [classId, setClassId] = useState('');
  const [classes, setClasses] = useState<Opt[]>([]);
  const [form, setForm] = useState<{ id: string | null } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState(''); const [ok, setOk] = useState('');
  const [importing, setImporting] = useState(false); const [picked, setPicked] = useState<Set<string>>(new Set());
  const { page, limit, setTotal } = pg;
  const filters = () => { const f = new URLSearchParams(); if (q) f.set('q', q); if (status) f.set('status', status); if (classId) f.set('class_id', classId); return f; };

  async function exportCsv() {
    setError(''); setOk('');
    try { await saveFile(`/students/export?${filters()}`); setOk(text.pe.bulk.exported); } catch (e) { setError(errorText(text.errors, e)); }
  }

  const load = useCallback(async () => {
    const qs = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (q) qs.set('q', q); if (status) qs.set('status', status); if (classId) qs.set('class_id', classId);
    try { const r = await apiFetch<Paged<Student>>(`/students?${qs}`); setRows(r.data); setTotal(r.meta.total); }
    catch (e) { setRows([]); setError(errorText(text.errors, e)); }
  }, [page, limit, setTotal, q, status, classId, text]);
  useEffect(() => { const x = setTimeout(() => void load(), q ? 250 : 0); return () => clearTimeout(x); }, [load, q]);
  useEffect(() => { apiFetch<Paged<Opt>>('/classes?limit=200').then((r) => setClasses(r.data)).catch(() => {}); }, []);

  async function remove(s: Student) {
    if (!(await confirmAction(t.confirmDelete, { confirm: text.common.delete, danger: true }))) return;
    setError(''); setOk('');
    try { await apiFetch(`/students/${s.id}`, { method: 'DELETE' }); setOk(t.deleted); if (open === s.id) setOpen(null); await load(); }
    catch (e) { setError(errorText(text.errors, e)); }
  }

  return (
    <>
      <div className="page-head">
        <div><h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight"><IconChip name="graduation" />{t.title}</h1><p className="mt-1 text-sm text-muted">{t.sub}</p></div>
        {!form && <div className="btns">
          <Button type="button" variant="secondary" onClick={() => setImporting((v) => !v)}>{text.pe.bulk.importStudents}</Button>
          <Button type="button" variant="secondary" onClick={() => void exportCsv()}>{text.pe.bulk.export}</Button>
          <Button type="button" onClick={() => { setOk(''); setError(''); setForm({ id: null }); }}>{t.add}</Button>
        </div>}
      </div>
      {error && <Alert>{error}</Alert>}
      {ok && <Alert kind="success">{ok}</Alert>}
      {importing && <ImportPanel text={text} kind="student" onClose={() => setImporting(false)} onFinished={() => void load()} />}

      {form && <StudentForm text={text} editId={form.id} classes={classes} onCancel={() => setForm(null)} onDone={(m, id) => { setForm(null); setOk(m); setOpen(id); void load(); }} />}
      {open && !form && <StudentPanel key={open} text={text} id={open} reload={() => void load()} onClose={() => setOpen(null)} onEdit={() => setForm({ id: open })} />}

      <div className="filters mt-6">
        <input aria-label={t.search} placeholder={t.search} className={input} value={q} onChange={(e) => { pg.setPage(1); setQ(e.target.value); }} />
        <select aria-label={t.status} className={input} value={status} onChange={(e) => { pg.setPage(1); setStatus(e.target.value); }}><option value="">{t.status}: {text.common.all}</option>{Object.entries(t.statuses).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <select aria-label={t.class} className={input} value={classId} onChange={(e) => { pg.setPage(1); setClassId(e.target.value); }}><option value="">{t.class}: {text.common.all}</option>{classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      </div>

      {picked.size > 0 && <BulkBar text={text} ids={[...picked]} names={Object.fromEntries((rows ?? []).map((r) => [r.id, r.name]))} onDone={() => void load()} onClear={() => setPicked(new Set())} />}
      <Card className="rcard mt-3 overflow-x-auto p-0 sm:p-0">
        <table className="rtable w-full min-w-[640px] text-left text-sm">
          <thead className="border-b border-line text-xs text-muted"><tr>
            <th className="hidden w-10 px-5 py-3 md:table-cell"><input type="checkbox" aria-label={text.pe.bulk.selectAll} checked={!!rows?.length && rows.every((r) => picked.has(r.id))}
              onChange={(e) => setPicked((p) => { const n = new Set(p); (rows ?? []).forEach((r) => (e.target.checked ? n.add(r.id) : n.delete(r.id))); return n; })} /></th>
            {[t.cols.student, t.cols.class, t.cols.phone, t.cols.status, ''].map((h, i) => <th key={i} className="px-5 py-3 font-medium">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">
            {rows?.map((r) => (
              <tr key={r.id}>
                <td className="hidden px-5 py-3 md:table-cell"><input type="checkbox" aria-label={`${text.pe.bulk.selectRow} ${r.name}`} checked={picked.has(r.id)} onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(r.id); else n.delete(r.id); return n; })} /></td>
                <td className="px-5 py-3"><span className="flex items-center gap-3"><Avatar name={r.name} /><span className="min-w-0"><span className="block font-medium">{r.name}</span><span className="font-mono text-xs text-muted">{r.student_code}</span></span></span></td>
                <td data-label={t.cols.class} className="px-5 py-3 text-muted">{r.class_name ?? t.noClass}</td>
                <td data-label={t.cols.phone} className="px-5 py-3 text-muted">{r.phone ?? '—'}</td>
                <td data-label={t.cols.status} className="px-5 py-3"><Pill tone={STATUS_TONE[r.status] ?? 'muted'}>{t.statuses[r.status]}</Pill></td>
                <td className="actions px-5 py-3 text-right"><span className="inline-flex items-center gap-1.5">
                  <Button type="button" variant="secondary" className="h-8 px-3" onClick={() => { setForm(null); setOk(''); setOpen(r.id); }}>{t.view}</Button>
                  <RowMenu label={text.common.edit}><Button type="button" variant="ghost" className="!text-danger" onClick={() => void remove(r)}>{text.common.delete}</Button></RowMenu>
                </span></td>
              </tr>
            ))}
            {rows && rows.length === 0 && <tr><td colSpan={6} className="px-5 py-10 text-center text-muted">{q || status || classId ? t.none : t.empty}</td></tr>}
            {!rows && [0, 1, 2].map((i) => <tr key={i}><td colSpan={6} className="px-5 py-4"><div className="skeleton h-9" aria-label={text.common.loading} /></td></tr>)}
          </tbody>
        </table>
      </Card>
      <Pager text={text} p={pg} />
    </>
  );
}

// ======================================================= teachers
interface Teacher { id: string; name: string; teacher_code: string; phone: string | null; email: string | null; gender: string | null; qualification: string | null; employment_type: string; joining_date: string | null; status: string; subject_names?: string[]; batch_count?: number; subjects?: Opt[]; user_id?: string | null; photo_url?: string | null; availability?: Slot[] }
interface Slot { weekday: number; start_time: string; end_time: string }
interface TForm { name: string; phone: string; email: string; gender: string; qualification: string; employment_type: string; joining_date: string; subject_ids: string[]; status: string }
const tBlank: TForm = { name: '', phone: '', email: '', gender: '', qualification: '', employment_type: 'full_time', joining_date: '', subject_ids: [], status: 'active' };
interface Workload { batch_count: number; student_count: number; available_hours_per_week: number; batches: { id: string; name: string; code: string; status: string; enrolled: number; subject_name: string | null }[] }

function TeacherForm({ text, editId, subjects, onDone, onCancel }: { text: C; editId: string | null; subjects: Opt[]; onDone: (m: string) => void; onCancel: () => void }) {
  const t = text.pe.teachers; const f = t.form;
  const [v, setV] = useState<TForm>(tBlank); const [load, setLoad] = useState<Workload | null>(null); const [photo, setPhoto] = useState<string | null>(null); const [slots, setSlots] = useState<Slot[]>([]); const [slotsTouched, setSlotsTouched] = useState(false);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [ready, setReady] = useState(!editId);
  const set = <K extends keyof TForm>(k: K, x: TForm[K]) => setV((p) => ({ ...p, [k]: x }));
  useEffect(() => {
    if (!editId) return;
    Promise.all([apiFetch<Teacher>(`/teachers/${editId}`), apiFetch<Workload>(`/teachers/${editId}/workload`)]).then(([d, w]) => {
      setPhoto(d.photo_url ?? null); setSlots(d.availability ?? []);
      setV({ name: d.name, phone: d.phone ?? '', email: d.email ?? '', gender: d.gender ?? '', qualification: d.qualification ?? '', employment_type: d.employment_type, joining_date: d.joining_date ?? '', subject_ids: (d.subjects ?? []).map((x) => x.id), status: d.status });
      setLoad(w);
    }).catch((e) => setError(errorText(text.errors, e))).finally(() => setReady(true));
  }, [editId, text]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (v.name.trim().length < 2) { setError(f.nameBad); return; }
    if (v.phone.trim() && !bdPhone(v.phone.trim())) { setError(f.phoneBad); return; }
    if (slots.some((x) => !x.start_time || !x.end_time || x.end_time <= x.start_time)) { setError(f.slotBad); return; }
    setBusy(true); setError('');
    const body: Record<string, unknown> = { name: v.name.trim(), phone: v.phone.trim() || null, email: v.email.trim() || null, gender: v.gender || null, qualification: v.qualification.trim() || null, employment_type: v.employment_type, joining_date: v.joining_date || null, subject_ids: v.subject_ids };
    try {
      if (editId) { await apiFetch(`/teachers/${editId}`, { method: 'PATCH', body: { ...body, status: v.status, ...(slotsTouched ? { availability: slots } : {}) } }); onDone(t.updated); }
      else { await apiFetch('/teachers', { method: 'POST', body: { ...Object.fromEntries(Object.entries(body).filter(([, x]) => x !== null)), ...(slots.length ? { availability: slots } : {}) } }); onDone(t.created); }
    } catch (err) { setError(errorText(text.errors, err)); setBusy(false); }
  }

  return (
    <Card className="form-card mt-6">
      <h2 className="text-lg font-semibold">{editId ? text.common.edit : t.add}</h2>
      {editId && ready && <div className="mt-3"><PhotoField text={text} kind="teachers" id={editId} name={v.name} url={photo} /></div>}
      <form noValidate onSubmit={submit} className="mt-3">
        <fieldset disabled={!ready || busy} className="grid gap-3 sm:grid-cols-2">
          <Lbl id="t-name" label={f.name}><input id="t-name" className={`${input} h-11`} value={v.name} maxLength={120} onChange={(e) => set('name', e.target.value)} /></Lbl>
          <Lbl id="t-phone" label={f.phone}><input id="t-phone" inputMode="tel" className={`${input} h-11`} value={v.phone} onChange={(e) => set('phone', e.target.value)} /></Lbl>
          <Lbl id="t-email" label={f.email}><input id="t-email" type="email" className={`${input} h-11`} value={v.email} onChange={(e) => set('email', e.target.value)} /></Lbl>
          <Lbl id="t-gender" label={f.gender}><select id="t-gender" className={`${input} h-11`} value={v.gender} onChange={(e) => set('gender', e.target.value)}><option value="">—</option>{Object.entries(text.pe.students.form.genders).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Lbl>
          <Lbl id="t-qual" label={f.qualification}><input id="t-qual" className={`${input} h-11`} value={v.qualification} maxLength={300} onChange={(e) => set('qualification', e.target.value)} /></Lbl>
          <Lbl id="t-emp" label={f.employment}><select id="t-emp" className={`${input} h-11`} value={v.employment_type} onChange={(e) => set('employment_type', e.target.value)}>{Object.entries(t.employment).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Lbl>
          <Lbl id="t-join" label={f.joining}><input id="t-join" type="date" className={`${input} h-11`} value={v.joining_date} onChange={(e) => set('joining_date', e.target.value)} /></Lbl>
          {editId && <Lbl id="t-status" label={t.cols.status}><select id="t-status" className={`${input} h-11`} value={v.status} onChange={(e) => set('status', e.target.value)}>{Object.entries(t.statuses).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Lbl>}
          <div className="sm:col-span-2">
            <p className="text-sm text-muted">{f.subjects}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {subjects.length === 0 && <span className="text-sm text-muted">{f.noSubjects}</span>}
              {subjects.map((s) => (
                <label key={s.id} className="inline-flex items-center gap-2 rounded-full border border-line px-3 py-1.5 text-sm">
                  <input type="checkbox" checked={v.subject_ids.includes(s.id)} onChange={(e) => set('subject_ids', e.target.checked ? [...v.subject_ids, s.id] : v.subject_ids.filter((x) => x !== s.id))} />{s.name}
                </label>
              ))}
            </div>
          </div>
          <div className="sm:col-span-2">
            <p className="text-sm text-muted">{f.availability}</p>
            <p className="text-xs text-muted">{f.availabilityHint}</p>
            <div className="mt-2 grid gap-2">
              {[6, 0, 1, 2, 3, 4, 5].map((day) => {
                const mine = slots.map((x, i) => ({ x, i })).filter((r) => r.x.weekday === day);
                const edit = (i: number, patch: Partial<Slot>) => { setSlotsTouched(true); setSlots((p) => p.map((x, k) => (k === i ? { ...x, ...patch } : x))); };
                return (
                  <div key={day} className="flex flex-wrap items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm">
                    <span className="w-24 font-medium">{f.dayNames[day]}</span>
                    {mine.map(({ x, i }) => (
                      <span key={i} className="inline-flex items-center gap-1">
                        <input type="time" aria-label={`${f.dayNames[day]} ${f.slotFrom}`} className={`${input} h-9`} value={x.start_time} onChange={(e) => edit(i, { start_time: e.target.value })} />–
                        <input type="time" aria-label={`${f.dayNames[day]} ${f.slotTo}`} className={`${input} h-9`} value={x.end_time} onChange={(e) => edit(i, { end_time: e.target.value })} />
                        <button type="button" aria-label={`${f.removeSlot} ${f.dayNames[day]}`} className="px-1 text-danger" onClick={() => { setSlotsTouched(true); setSlots((p) => p.filter((_, k) => k !== i)); }}>×</button>
                      </span>
                    ))}
                    <Button type="button" variant="ghost" className="h-8 px-2" onClick={() => { setSlotsTouched(true); setSlots((p) => [...p, { weekday: day, start_time: '16:00', end_time: '18:00' }]); }}>+ {f.addSlot}</Button>
                  </div>
                );
              })}
            </div>
          </div>
        </fieldset>
        {load && (
          <div className="mt-4 rounded-xl border border-line p-3 text-sm">
            <p className="font-medium">{t.workload}: {load.batch_count} {t.batchesNow} · {load.student_count} {t.studentsNow} · {load.available_hours_per_week} {t.hoursFree}</p>
            {load.batches.length === 0 ? <p className="text-muted">{t.noBatches}</p> : <ul className="mt-1 text-muted">{load.batches.map((b) => <li key={b.id}>{b.name} <span className="font-mono text-xs">{b.code}</span>{b.subject_name ? ` · ${b.subject_name}` : ''} · {b.enrolled}</li>)}</ul>}
          </div>
        )}
        {error && <div className="mt-3"><Alert>{error}</Alert></div>}
        <div className="mt-4 flex gap-2"><Button type="submit" disabled={busy || !ready}>{busy ? text.common.saving : text.common.save}</Button><Button type="button" variant="ghost" onClick={onCancel}>{text.common.cancel}</Button></div>
      </form>
    </Card>
  );
}

export function TeachersPage({ text }: { text: C }) {
  const t = text.pe.teachers;
  const [rows, setRows] = useState<Teacher[] | null>(null);
  const pg = usePaging();
  const [q, setQ] = useState(''); const [emp, setEmp] = useState('');
  const [subjects, setSubjects] = useState<Opt[]>([]);
  const [form, setForm] = useState<{ id: string | null } | null>(null);
  const [error, setError] = useState(''); const [ok, setOk] = useState('');
  const { page, limit, setTotal } = pg;

  const load = useCallback(async () => {
    const qs = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (q) qs.set('q', q); if (emp) qs.set('employment_type', emp);
    try { const r = await apiFetch<Paged<Teacher>>(`/teachers?${qs}`); setRows(r.data); setTotal(r.meta.total); }
    catch (e) { setRows([]); setError(errorText(text.errors, e)); }
  }, [page, limit, setTotal, q, emp, text]);
  useEffect(() => { const x = setTimeout(() => void load(), q ? 250 : 0); return () => clearTimeout(x); }, [load, q]);
  useEffect(() => { apiFetch<Paged<Opt>>('/subjects?limit=200').then((r) => setSubjects(r.data)).catch(() => {}); }, []);

  async function remove(r: Teacher) {
    if (!(await confirmAction(t.confirmDelete, { confirm: text.common.delete, danger: true }))) return;
    setError(''); setOk('');
    try { await apiFetch(`/teachers/${r.id}`, { method: 'DELETE' }); setOk(t.deleted); await load(); }
    catch (e) { setError(errorText(text.errors, e)); }
  }

  const [importing, setImporting] = useState(false);
  async function exportCsv() {
    setError(''); setOk('');
    const f = new URLSearchParams(); if (q) f.set('q', q); if (emp) f.set('employment_type', emp);
    try { await saveFile(`/teachers/export?${f}`); setOk(text.pe.bulk.exported); } catch (e) { setError(errorText(text.errors, e)); }
  }
  async function invite(r: Teacher) {
    setError(''); setOk('');
    try { await apiFetch(`/teachers/${r.id}/invite`, { method: 'POST' }); setOk(t.invited); await load(); }
    catch (e) { setError(errorText(text.errors, e)); }
  }

  return (
    <>
      <div className="page-head">
        <div><h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight"><IconChip name="teacher" />{t.title}</h1><p className="mt-1 text-sm text-muted">{t.sub}</p></div>
        {!form && <div className="btns">
          <Button type="button" variant="secondary" onClick={() => setImporting((v) => !v)}>{text.pe.bulk.importTeachers}</Button>
          <Button type="button" variant="secondary" onClick={() => void exportCsv()}>{text.pe.bulk.export}</Button>
          <Button type="button" onClick={() => { setOk(''); setError(''); setForm({ id: null }); }}>{t.add}</Button>
        </div>}
      </div>
      {error && <Alert>{error}</Alert>}
      {ok && <Alert kind="success">{ok}</Alert>}
      {importing && <ImportPanel text={text} kind="teacher" onClose={() => setImporting(false)} onFinished={() => void load()} />}
      {form && <TeacherForm text={text} editId={form.id} subjects={subjects} onCancel={() => setForm(null)} onDone={(m) => { setForm(null); setOk(m); void load(); }} />}

      <div className="filters mt-6">
        <input aria-label={t.search} placeholder={t.search} className={input} value={q} onChange={(e) => { pg.setPage(1); setQ(e.target.value); }} />
        <select aria-label={t.employmentFilter} className={input} value={emp} onChange={(e) => { pg.setPage(1); setEmp(e.target.value); }}><option value="">{t.employmentFilter}: {text.common.all}</option>{Object.entries(t.employment).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      </div>
      <Card className="rcard mt-3 overflow-x-auto p-0 sm:p-0">
        <table className="rtable w-full min-w-[680px] text-left text-sm">
          <thead className="border-b border-line text-xs text-muted"><tr>{[t.cols.teacher, t.cols.subjects, t.cols.employment, t.cols.batches, t.cols.status, ''].map((h, i) => <th key={i} className="px-5 py-3 font-medium">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">
            {rows?.map((r) => (
              <tr key={r.id}>
                <td className="px-5 py-3"><span className="flex items-center gap-3"><Avatar name={r.name} /><span className="min-w-0"><span className="flex flex-wrap items-center gap-x-2 font-medium">{r.name}{r.user_id && <span className="whitespace-nowrap rounded-full bg-accent-soft px-2 py-0.5 text-xs font-normal text-accent">{t.hasLogin}</span>}</span><span className="font-mono text-xs text-muted">{r.teacher_code}{r.phone ? ` · ${r.phone}` : ''}</span></span></span></td>
                <td data-label={t.cols.subjects} className="px-5 py-3 text-muted">{(r.subject_names ?? []).join(', ') || '—'}</td>
                <td data-label={t.cols.employment} className="px-5 py-3 text-muted">{t.employment[r.employment_type]}</td>
                <td data-label={t.cols.batches} className="px-5 py-3 tabular-nums text-muted">{r.batch_count ?? 0}</td>
                <td data-label={t.cols.status} className="px-5 py-3"><Pill tone={r.status === 'active' ? 'success' : 'muted'}>{t.statuses[r.status]}</Pill></td>
                <td className="actions px-5 py-3 text-right"><span className="inline-flex items-center gap-1.5">
                  <Button type="button" variant="secondary" className="h-8 px-3" onClick={() => { setOk(''); setForm({ id: r.id }); }}>{text.common.edit}</Button>
                  <RowMenu label={text.common.edit}>
                    {r.email ? <Button type="button" variant="ghost" onClick={() => void invite(r)}>{r.user_id ? t.resend : t.invite}</Button> : <span className="px-2 py-1 text-xs text-muted" title={t.needEmail}>{t.needEmailShort}</span>}
                    <Button type="button" variant="ghost" className="!text-danger" onClick={() => void remove(r)}>{text.common.delete}</Button>
                  </RowMenu>
                </span></td>
              </tr>
            ))}
            {rows && rows.length === 0 && <tr><td colSpan={6} className="px-5 py-10 text-center text-muted">{q || emp ? t.none : t.empty}</td></tr>}
            {!rows && [0, 1, 2].map((i) => <tr key={i}><td colSpan={6} className="px-5 py-4"><div className="skeleton h-9" aria-label={text.common.loading} /></td></tr>)}
          </tbody>
        </table>
      </Card>
      <Pager text={text} p={pg} />
    </>
  );
}
