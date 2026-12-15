'use client';
import { confirmAction } from '@/components/ui/dialog';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { errorText, input, type Paged } from './common';
import { Icon, IconChip } from '@/components/ui/icon';
import { SkeletonItem } from '../ui/skeleton';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
interface Named { id: string; name: string; code?: string | null }
interface Cls { id: string; name: string; code: string | null; level_id: string | null; level_name: string | null; medium: string | null; subject_count: number }
interface ClsDetail extends Cls { subjects: { subject_id: string; subject_name: string; group_id: string | null }[] }
interface Branch { id: string; name: string }
interface Room { id: string; name: string; capacity: number | null; is_online: boolean }

/** Shared "do one thing, say what happened, reload" behaviour for every section on this page. */
function useAct(text: C, reload: () => Promise<void>) {
  const [error, setError] = useState(''); const [ok, setOk] = useState(''); const [busy, setBusy] = useState(false);
  async function act(fn: () => Promise<unknown>, done: string) {
    setBusy(true); setError(''); setOk('');
    try { await fn(); setOk(done); await reload(); return true; }
    catch (e) { setError(errorText(text.errors, e)); await reload(); return false; }
    finally { setBusy(false); }
  }
  return { error, setError, ok, busy, act };
}

/** Levels, groups and subjects: a name (and for subjects an optional code) with rename and delete. */
function NamedList({ text, path, title, hint, nameLabel, withCode }: { text: C; path: string; title: string; hint: string; nameLabel: string; withCode?: boolean }) {
  const a = text.ac;
  const [rows, setRows] = useState<Named[] | null>(null);
  const [nw, setNw] = useState({ name: '', code: '' });
  const [edit, setEdit] = useState<{ id: string; name: string; code: string } | null>(null);
  const load = useCallback(async () => { try { setRows((await apiFetch<Paged<Named>>(`/${path}?limit=200`)).data); } catch { setRows([]); } }, [path]);
  useEffect(() => { void load(); }, [load]);
  const { error, ok, busy, act } = useAct(text, load);
  const body = (v: { name: string; code: string }) => ({ name: v.name.trim(), ...(withCode ? { code: v.code.trim() || undefined } : {}) });

  return (
    <Card className="mt-6">
      <h2 className="flex items-center gap-2 font-medium">{title}{rows && <span className="rounded-full bg-accent-soft px-2 py-0.5 text-xs font-semibold tabular-nums text-accent">{rows.length}</span>}</h2>
      <p className="text-xs text-muted">{hint}</p>
      {error && <Alert>{error}</Alert>}
      {ok && <Alert kind="success">{ok}</Alert>}
      <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={async (e) => { e.preventDefault(); if (await act(() => apiFetch(`/${path}`, { method: 'POST', body: body(nw) }), a.created)) setNw({ name: '', code: '' }); }}>
        <input aria-label={nameLabel} placeholder={nameLabel} className={`${input} min-w-48 flex-1`} value={nw.name} onChange={(e) => setNw({ ...nw, name: e.target.value })} required maxLength={120} />
        {withCode && <input aria-label={a.subjects.code} placeholder={a.subjects.code} className={`${input} w-40`} value={nw.code} onChange={(e) => setNw({ ...nw, code: e.target.value })} maxLength={30} />}
        <Button type="submit" disabled={busy} className="h-10">{text.common.add}</Button>
      </form>
      <ul className="mt-4 flex flex-wrap gap-2 text-sm">
        {rows?.map((r) => (
          edit?.id === r.id ? (
            <li key={r.id} className="w-full">
              <form className="flex flex-wrap items-center gap-2 rounded-xl border border-accent/40 bg-accent-soft p-2" onSubmit={async (e) => { e.preventDefault(); if (await act(() => apiFetch(`/${path}/${r.id}`, { method: 'PATCH', body: body(edit) }), a.updated)) setEdit(null); }}>
                <input aria-label={nameLabel} className={`${input} min-w-40 flex-1`} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} required maxLength={120} autoFocus />
                {withCode && <input aria-label={a.subjects.code} className={`${input} w-32`} value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value })} maxLength={30} />}
                <Button type="submit" disabled={busy} className="h-9">{text.common.save}</Button>
                <Button type="button" variant="ghost" className="h-9" onClick={() => setEdit(null)}>{text.common.cancel}</Button>
              </form>
            </li>
          ) : (
            <li key={r.id} className="group inline-flex items-center gap-1 rounded-full border border-line bg-surface-2/60 py-1 pl-3.5 pr-1 transition-colors hover:border-accent/50">
              <span>{r.name}{r.code && <span className="ml-1.5 font-mono text-xs text-muted">{r.code}</span>}</span>
              <button type="button" disabled={busy} aria-label={`${a.rename}: ${r.name}`} title={a.rename} className="grid h-7 w-7 place-items-center rounded-full text-muted hover:bg-accent-soft hover:text-accent" onClick={() => setEdit({ id: r.id, name: r.name, code: r.code ?? '' })}><Icon name="pencil" className="h-3.5 w-3.5" /></button>
              <button type="button" disabled={busy} aria-label={`${text.common.delete}: ${r.name}`} title={text.common.delete} className="grid h-7 w-7 place-items-center rounded-full text-muted hover:bg-danger/10 hover:text-danger" onClick={async () => (await confirmAction(a.confirmDelete, { confirm: text.common.delete, danger: true })) && act(() => apiFetch(`/${path}/${r.id}`, { method: 'DELETE' }), a.deleted)}><Icon name="plus" className="h-4 w-4 rotate-45" /></button>
            </li>
          )
        ))}
        {rows && rows.length === 0 && <li className="empty-note w-full">{text.common.none}</li>}
        {!rows && <SkeletonItem label={text.common.loading} />}
      </ul>
    </Card>
  );
}

function Classes({ text }: { text: C }) {
  const a = text.ac; const k = a.classes;
  const [rows, setRows] = useState<Cls[] | null>(null);
  const [levels, setLevels] = useState<Named[]>([]); const [subjects, setSubjects] = useState<Named[]>([]); const [groups, setGroups] = useState<Named[]>([]);
  const [q, setQ] = useState('');
  const [nw, setNw] = useState({ name: '', level_id: '', medium: '' });
  const [open, setOpen] = useState<ClsDetail | null>(null);
  const [pick, setPick] = useState<Record<string, string>>({});          // subject_id → group_id ('' = all groups); present = selected
  const load = useCallback(async () => {
    try {
      const [c, l, s, g] = await Promise.all([apiFetch<Paged<Cls>>(`/classes?limit=200${q ? `&q=${encodeURIComponent(q)}` : ''}`), apiFetch<Paged<Named>>('/education-levels?limit=200'), apiFetch<Paged<Named>>('/subjects?limit=200'), apiFetch<Paged<Named>>('/groups?limit=200')]);
      setRows(c.data); setLevels(l.data); setSubjects(s.data); setGroups(g.data);
    } catch { setRows([]); }
  }, [q]);
  useEffect(() => { void load(); }, [load]);
  const { error, ok, busy, act } = useAct(text, load);

  async function openSubjects(c: Cls) {
    const d = await apiFetch<ClsDetail>(`/classes/${c.id}`);
    setOpen(d); setPick(Object.fromEntries(d.subjects.map((s) => [s.subject_id, s.group_id ?? ''])));
  }

  return (
    <Card className="mt-6">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-medium">{k.title}</h2>
        <input aria-label={k.filter} placeholder={k.filter} className={`${input} w-52`} value={q} onChange={(e) => setQ(e.target.value)} /></div>
      {error && <Alert>{error}</Alert>}
      {ok && <Alert kind="success">{ok}</Alert>}
      <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={async (e) => {
        e.preventDefault();
        if (await act(() => apiFetch('/classes', { method: 'POST', body: { name: nw.name.trim(), ...(nw.level_id ? { level_id: nw.level_id } : {}), ...(nw.medium ? { medium: nw.medium } : {}) } }), a.created)) setNw({ name: '', level_id: '', medium: '' });
      }}>
        <input aria-label={k.name} placeholder={k.name} className={`${input} min-w-40 flex-1`} value={nw.name} onChange={(e) => setNw({ ...nw, name: e.target.value })} required maxLength={120} />
        <select aria-label={k.level} className={input} value={nw.level_id} onChange={(e) => setNw({ ...nw, level_id: e.target.value })}>
          <option value="">{k.noLevel}</option>{levels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <select aria-label={k.medium} className={input} value={nw.medium} onChange={(e) => setNw({ ...nw, medium: e.target.value })}>
          <option value="">{k.mediumNone}</option>{Object.entries(text.profile.mediumNames).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <Button type="submit" disabled={busy} className="h-10">{k.add}</Button>
      </form>
      <ul className="mt-3 divide-y divide-line text-sm">
          {rows?.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
              <span className="min-w-0 flex-1 basis-40"><span className="font-medium">{c.name}</span>{c.medium && <span className="ml-2 text-xs text-muted">{text.profile.mediumNames[c.medium] ?? c.medium}</span>}</span>
              <span className="text-muted">{c.level_name ?? '—'}</span>
              <span className="text-muted">{c.subject_count} {k.subjectCount}</span>
              <span className="inline-flex gap-1">
                <Button type="button" variant="ghost" disabled={busy} className="h-8 px-3" onClick={() => openSubjects(c)}>{k.assign}</Button>
                <Button type="button" variant="ghost" disabled={busy} className="h-8 px-3 !text-danger" onClick={async () => (await confirmAction(a.confirmDelete, { confirm: text.common.delete, danger: true })) && act(() => apiFetch(`/classes/${c.id}`, { method: 'DELETE' }), a.deleted)}>{text.common.delete}</Button>
              </span>
            </li>
          ))}
          {rows && rows.length === 0 && <li className="empty-note">{text.common.none}</li>}
          {!rows && <SkeletonItem label={text.common.loading} />}
        </ul>

      {open && (
        <div className="mt-4 rounded-xl border border-line bg-surface-2 p-4" role="group" aria-label={`${k.assignTitle} ${open.name}`}>
          <h3 className="text-sm font-medium">{k.assignTitle} {open.name}</h3>
          {subjects.length === 0 && <p className="mt-2 text-sm text-muted">{k.noSubjects}</p>}
          <ul className="mt-2 grid gap-1 sm:grid-cols-2">
            {subjects.map((s) => (
              <li key={s.id} className="flex items-center gap-2 text-sm">
                <label className="flex flex-1 items-center gap-2"><input type="checkbox" checked={s.id in pick} onChange={(e) => setPick((p) => { const n = { ...p }; if (e.target.checked) n[s.id] = ''; else delete n[s.id]; return n; })} /> {s.name}</label>
                {s.id in pick && groups.length > 0 && (
                  <select aria-label={`${k.group}: ${s.name}`} className={`${input} h-8 w-36 text-xs`} value={pick[s.id]} onChange={(e) => setPick((p) => ({ ...p, [s.id]: e.target.value }))}>
                    <option value="">{k.allGroups}</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                  </select>
                )}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex gap-2">
            <Button type="button" disabled={busy} className="h-9" onClick={async () => {
              if (await act(() => apiFetch(`/classes/${open.id}/subjects`, { method: 'PUT', body: { subjects: Object.entries(pick).map(([subject_id, group_id]) => ({ subject_id, ...(group_id ? { group_id } : {}) })) } }), a.updated)) setOpen(null);
            }}>{k.save}</Button>
            <Button type="button" variant="ghost" className="h-9" onClick={() => setOpen(null)}>{text.common.cancel}</Button>
          </div>
        </div>
      )}
    </Card>
  );
}

function Rooms({ text }: { text: C }) {
  const a = text.ac; const r = a.rooms;
  const [branches, setBranches] = useState<Branch[]>([]); const [branch, setBranch] = useState('');
  const [rows, setRows] = useState<Room[] | null>(null);
  const [nw, setNw] = useState({ name: '', capacity: '', is_online: false });
  useEffect(() => { apiFetch<{ data: Branch[] }>('/branches').then((b) => { setBranches(b.data); setBranch((cur) => cur || b.data[0]?.id || ''); }).catch(() => setRows([])); }, []);
  const load = useCallback(async () => { if (!branch) return; try { setRows((await apiFetch<{ data: Room[] }>(`/branches/${branch}/classrooms`)).data); } catch { setRows([]); } }, [branch]);
  useEffect(() => { void load(); }, [load]);
  const { error, ok, busy, act } = useAct(text, load);
  return (
    <Card className="mt-6">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-medium">{r.title}</h2>
        {branches.length > 1 && <select aria-label={r.branch} className={input} value={branch} onChange={(e) => { setRows(null); setBranch(e.target.value); }}>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}</div>
      {error && <Alert>{error}</Alert>}
      {ok && <Alert kind="success">{ok}</Alert>}
      <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={async (e) => {
        e.preventDefault();
        if (await act(() => apiFetch(`/branches/${branch}/classrooms`, { method: 'POST', body: { name: nw.name.trim(), is_online: nw.is_online, ...(nw.capacity ? { capacity: Number(nw.capacity) } : {}) } }), a.created)) setNw({ name: '', capacity: '', is_online: false });
      }}>
        <input aria-label={r.name} placeholder={r.name} className={`${input} min-w-40 flex-1`} value={nw.name} onChange={(e) => setNw({ ...nw, name: e.target.value })} required maxLength={120} />
        <input aria-label={r.capacity} placeholder={r.capacity} type="number" min={1} max={5000} className={`${input} w-28`} value={nw.capacity} onChange={(e) => setNw({ ...nw, capacity: e.target.value })} />
        <label className="flex h-10 items-center gap-2 text-sm text-muted"><input type="checkbox" checked={nw.is_online} onChange={(e) => setNw({ ...nw, is_online: e.target.checked })} /> {r.online}</label>
        <Button type="submit" disabled={busy || !branch} className="h-10">{r.add}</Button>
      </form>
      <ul className="mt-3 divide-y divide-line text-sm">
        {rows?.map((x) => (
          <li key={x.id} className="flex items-center justify-between gap-2 py-2">
            <span>{x.name}{x.capacity ? <span className="ml-2 text-xs text-muted">{x.capacity} {r.seats}</span> : null}{x.is_online && <span className="ml-2 rounded-full border border-line px-2 py-0.5 text-xs text-muted">{r.online}</span>}</span>
            <Button type="button" variant="ghost" disabled={busy} className="h-8 px-3 !text-danger" onClick={async () => (await confirmAction(a.confirmDelete, { confirm: text.common.delete, danger: true })) && act(() => apiFetch(`/classrooms/${x.id}`, { method: 'DELETE' }), a.deleted)}>{text.common.delete}</Button>
          </li>
        ))}
        {rows && rows.length === 0 && <li className="empty-note">{text.common.none}</li>}
        {!rows && <SkeletonItem label={text.common.loading} />}
      </ul>
    </Card>
  );
}

interface Imported { classes: { created: number }; subjects: { created: number }; groups: { created: number }; levels: { created: number } }

export function AcademicPage({ text }: { text: C }) {
  const a = text.ac; const t = a.template;
  const [version, setVersion] = useState(0);              // bumping it re-mounts every section so they all show the import
  const [empty, setEmpty] = useState<boolean | null>(null);
  const [msg, setMsg] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { apiFetch<Paged<Cls>>('/classes?limit=1').then((r) => setEmpty(r.meta.total === 0)).catch(() => setEmpty(false)); }, [version]);

  async function importTemplate() {
    setBusy(true); setError(''); setMsg('');
    try {
      const r = await apiFetch<Imported>('/academic/templates/apply', { method: 'POST', body: { template: 'nctb' } });
      const total = r.classes.created + r.subjects.created + r.groups.created + r.levels.created;
      setMsg(total === 0 ? t.nothing : t.done.replace('{classes}', String(r.classes.created)).replace('{subjects}', String(r.subjects.created)).replace('{groups}', String(r.groups.created)));
      setVersion((v) => v + 1);
    } catch (e) { setError(errorText(text.errors, e)); }
    finally { setBusy(false); }
  }

  return (
    <>
      <div className="page-head"><div><h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight"><IconChip name="book" />{a.title}</h1>
      <p className="mt-1 text-sm text-muted">{a.sub}</p></div></div>
      {error && <Alert>{error}</Alert>}
      {msg && <Alert kind="success">{msg}</Alert>}
      {empty && (
        <Card className="mt-6 border-accent/40 bg-accent-soft">
          <h2 className="font-medium">{t.title}</h2>
          <p className="mt-1 text-sm text-muted">{t.body}</p>
          <Button type="button" disabled={busy} onClick={importTemplate} className="mt-3">{busy ? t.importing : t.button}</Button>
        </Card>
      )}
      <div key={version}>
        <div className="grid items-start gap-x-6 lg:grid-cols-2">
          <NamedList text={text} path="education-levels" title={a.levels.title} hint={a.levels.hint} nameLabel={a.levels.name} />
          <NamedList text={text} path="groups" title={a.groups.title} hint={a.groups.hint} nameLabel={a.groups.name} />
        </div>
        <div className="grid items-start gap-x-6 lg:grid-cols-2">
          <NamedList text={text} path="subjects" title={a.subjects.title} hint={a.subjects.hint} nameLabel={a.subjects.name} withCode />
          <Rooms text={text} />
        </div>
        <Classes text={text} />
      </div>
    </>
  );
}
