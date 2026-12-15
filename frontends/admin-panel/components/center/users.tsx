'use client';
import { confirmAction } from '@/components/ui/dialog';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Avatar, Card } from '@/components/ui/card';
import { RowMenu } from '@/components/ui/row-menu';
import { Field } from '@/components/ui/field';
import { StatusBadge } from '@/components/platform/status-badge';
import { can, errorText, input, type Paged } from './common';
import type { Role } from './roles';
import { IconChip } from '@/components/ui/icon';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
interface User { id: string; display_name: string; phone: string | null; email: string | null; user_type: string; status: string; locale: string; roles: string[] }
interface Branch { id: string; name: string; code: string }
interface Assignment { role_id: string; scope_type: 'tenant' | 'branch'; branch_id?: string }
const LIMIT = 15;

/** Tick-list of roles + an optional "limit to one branch" choice. Produces the API's assignment list. */
function RolePicker({ roles, branches, picked, setPicked, branchId, setBranchId, text }: {
  roles: Role[]; branches: Branch[]; picked: Set<string>; setPicked: (s: Set<string>) => void; branchId: string; setBranchId: (v: string) => void; text: C;
}) {
  const u = text.users;
  return (
    <fieldset className="grid gap-2 text-sm">
      <legend className="mb-1 text-muted">{u.form.roles}</legend>
      <div className="flex flex-wrap gap-2">
        {roles.map((r) => {
          const on = picked.has(r.id);
          return (
            <label key={r.id} className={`flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 ${on ? 'border-accent bg-accent-soft text-accent' : 'border-line text-muted'}`}>
              <input type="checkbox" className="sr-only" checked={on} onChange={() => { const n = new Set(picked); if (on) n.delete(r.id); else n.add(r.id); setPicked(n); }} />
              <span aria-hidden>{on ? '✓' : '+'}</span>{r.name}
            </label>
          );
        })}
      </div>
      {branches.length > 1 && (
        <label className="mt-1 grid gap-1 text-xs text-muted">{u.form.branchOnly}
          <select value={branchId} onChange={(e) => setBranchId(e.target.value)} className={`${input} max-w-xs`}>
            <option value="">{u.form.wholeCenter}</option>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
      )}
    </fieldset>
  );
}
const toAssignments = (picked: Set<string>, branchId: string): Assignment[] =>
  [...picked].map((role_id) => (branchId ? { role_id, scope_type: 'branch', branch_id: branchId } : { role_id, scope_type: 'tenant' }));

export function UsersPage({ text }: { text: C }) {
  const u = text.users;
  const [res, setRes] = useState<Paged<User> | null>(null);
  const [roles, setRoles] = useState<Role[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [me, setMe] = useState<{ id: string; perms: string[] }>({ id: '', perms: [] });
  const [q, setQ] = useState(''); const [type, setType] = useState(''); const [status, setStatus] = useState(''); const [page, setPage] = useState(1);
  const [error, setError] = useState(''); const [ok, setOk] = useState(''); const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState<{ kind: 'invite' } | { kind: 'edit' | 'roles'; user: User } | null>(null);
  const [tick, setTick] = useState(0);                       // bump to reload the list

  const fail = useCallback((e: unknown) => setError(errorText(text.errors, e)), [text]);

  useEffect(() => {
    (async () => {
      try {
        const [r, b, m] = await Promise.all([
          apiFetch<{ data: Role[] }>('/auth/roles').catch(() => ({ data: [] as Role[] })),
          apiFetch<{ data: Branch[] }>('/branches').catch(() => ({ data: [] as Branch[] })),
          apiFetch<{ id: string; perms: string[] }>('/auth/me'),
        ]);
        setRoles(r.data); setBranches(b.data); setMe(m);
      } catch (e) { fail(e); }
    })();
  }, [fail]);

  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {                      // small delay so typing does not fire one request per key
      const p = new URLSearchParams({ page: String(page), limit: String(LIMIT) });
      if (q.trim()) p.set('q', q.trim()); if (type) p.set('type', type); if (status) p.set('status', status);
      try { const r = await apiFetch<Paged<User>>(`/auth/users?${p}`); if (alive) { setRes(r); setError(''); } }
      catch (e) { if (alive) fail(e); }
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [q, type, status, page, tick, fail]);

  async function act(fn: () => Promise<unknown>, done: string) {
    setBusy(true); setError(''); setOk('');
    try { await fn(); setOk(done); setTick((n) => n + 1); return true; }
    catch (e) { fail(e); setTick((n) => n + 1); return false; }
    finally { setBusy(false); }
  }

  const pages = res ? Math.max(1, Math.ceil(res.meta.total / LIMIT)) : 1;
  const filt = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(1); };
  const canUpdate = can(me.perms, 'users.user.update');
  const canAssign = can(me.perms, 'users.role.assign');

  return (
    <>
      <div className="page-head">
        <h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight"><IconChip name="users" />{u.title}</h1>
        {can(me.perms, 'users.user.create') && <Button onClick={() => { setPanel({ kind: 'invite' }); setOk(''); }}>+ {u.invite}</Button>}
      </div>
      {error && <Alert>{error}</Alert>}
      {ok && <Alert kind="success">{ok}</Alert>}

      {panel?.kind === 'invite' && <InvitePanel roles={roles.filter((r) => !['student', 'guardian'].includes(r.key))} branches={branches} text={text} onCancel={() => setPanel(null)} onDone={() => { setPanel(null); setOk(u.form.invited); setTick((n) => n + 1); }} />}
      {panel?.kind === 'edit' && <EditPanel key={panel.user.id} user={panel.user} text={text} onCancel={() => setPanel(null)} onDone={() => { setPanel(null); setOk(u.updated); setTick((n) => n + 1); }} />}
      {panel?.kind === 'roles' && (
        <RolesPanel key={panel.user.id} user={panel.user} roles={roles} branches={branches} text={text} onCancel={() => setPanel(null)} onDone={() => { setPanel(null); setOk(u.rolesSaved); setTick((n) => n + 1); }} />
      )}

      <div className="filters mt-5">
        <input value={q} onChange={(e) => filt(setQ)(e.target.value)} placeholder={u.search} aria-label={u.search} className={input} />
        <select value={type} onChange={(e) => filt(setType)(e.target.value)} aria-label={u.type} className={input}>
          <option value="">{u.type}: {text.common.all}</option>{Object.entries(u.types).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={status} onChange={(e) => filt(setStatus)(e.target.value)} aria-label={u.status} className={input}>
          <option value="">{u.status}: {text.common.all}</option>{Object.entries(u.statuses).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>

      <Card className="rcard mt-4 overflow-x-auto p-0 sm:p-0">
        <table className="rtable w-full min-w-[720px] text-left text-sm">
          <thead className="border-b border-line text-xs text-muted"><tr>{[u.cols.name, u.cols.contact, u.cols.roles, u.cols.status, ''].map((h, i) => <th key={i} className="px-5 py-3 font-medium">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">
            {res?.data.map((r) => (
              <tr key={r.id}>
                <td className="px-5 py-3"><span className="flex items-center gap-3"><Avatar name={r.display_name} /><span className="min-w-0"><span className="block font-medium">{r.display_name}{r.id === me.id && <span className="ml-1 text-xs font-normal text-muted">({u.you})</span>}</span><span className="block text-xs text-muted">{u.types[r.user_type] ?? r.user_type}</span></span></span></td>
                <td data-label={u.cols.contact} className="wide whitespace-nowrap px-5 py-3 text-muted">{r.phone ?? ''}{r.phone && r.email ? <br /> : null}{r.email ?? ''}</td>
                <td data-label={u.cols.roles} className="wide px-5 py-3"><div className="flex flex-wrap gap-1">{r.roles.map((k) => <span key={k} className="rounded-md bg-surface-2 px-2 py-0.5 text-xs text-muted">{roles.find((x) => x.key === k)?.name ?? k}</span>)}</div></td>
                <td data-label={u.cols.status} className="px-5 py-3"><StatusBadge status={r.status === 'invited' ? 'pending' : r.status === 'active' ? 'active' : 'suspended'} label={u.statuses[r.status] ?? r.status} /></td>
                <td className="actions px-5 py-3 text-right">
                  <span className="inline-flex flex-wrap justify-end gap-1">
                    {canUpdate && <Button variant="ghost" className="h-8 px-3" onClick={() => { setPanel({ kind: 'edit', user: r }); setOk(''); }}>{text.common.edit}</Button>}
                    {canAssign && <Button variant="ghost" className="h-8 px-3" onClick={() => { setPanel({ kind: 'roles', user: r }); setOk(''); }}>{u.manageRoles}</Button>}
                    {canUpdate && r.id !== me.id && <RowMenu label={u.manageRoles}>
                      {canUpdate && r.status === 'active' && r.id !== me.id && <Button variant="ghost" disabled={busy} className="!text-danger" onClick={async () => (await confirmAction(u.confirmSuspend, { confirm: u.suspend, danger: true })) && act(() => apiFetch(`/auth/users/${r.id}/suspend`, { method: 'POST' }), u.suspended)}>{u.suspend}</Button>}
                    {canUpdate && r.status === 'suspended' && <Button variant="ghost" disabled={busy}  onClick={() => act(() => apiFetch(`/auth/users/${r.id}/activate`, { method: 'POST' }), u.activated)}>{u.activate}</Button>}
                    {canUpdate && r.id !== me.id && r.status !== 'suspended' && <Button variant="ghost" disabled={busy}  onClick={async () => (await confirmAction(u.confirmReset, { confirm: u.reset })) && act(() => apiFetch(`/auth/users/${r.id}/reset-password`, { method: 'POST' }), u.resetSent)}>{u.reset}</Button>}
                    </RowMenu>}
                    </span>
                </td>
              </tr>
            ))}
            {res && res.data.length === 0 && <tr><td colSpan={5} className="px-5 py-10 text-center text-muted">{u.none}</td></tr>}
            {!res && !error && [0, 1, 2].map((i) => <tr key={i}><td colSpan={5} className="px-5 py-4"><div className="skeleton h-9" aria-label={text.common.loading} /></td></tr>)}
          </tbody>
        </table>
      </Card>
      {res && (
        <div className="mt-3 flex items-center justify-between text-sm text-muted">
          <span>{res.meta.total} · {text.common.page} {page} {text.common.of} {pages}</span>
          <span className="flex gap-2">
            <button disabled={page <= 1} onClick={() => setPage(page - 1)} className="h-9 rounded-full border border-line px-4 disabled:opacity-40">{text.common.prev}</button>
            <button disabled={page >= pages} onClick={() => setPage(page + 1)} className="h-9 rounded-full border border-line px-4 disabled:opacity-40">{text.common.next}</button>
          </span>
        </div>
      )}
    </>
  );
}

function InvitePanel({ roles, branches, text, onDone, onCancel }: { roles: Role[]; branches: Branch[]; text: C; onDone: () => void; onCancel: () => void }) {
  const u = text.users;
  const [f, setF] = useState({ name: '', phone: '', email: '', type: 'staff' });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [branchId, setBranchId] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!f.phone.trim() && !f.email.trim()) { setError(u.form.contact); return; }
    setBusy(true); setError('');
    try {
      await apiFetch('/auth/users', { method: 'POST', body: { user_type: f.type, display_name: f.name.trim(), ...(f.phone.trim() ? { phone: f.phone.trim() } : {}), ...(f.email.trim() ? { email: f.email.trim() } : {}), roles: toAssignments(picked, branchId) } });
      onDone();
    } catch (err) { setError(errorText(text.errors, err)); } finally { setBusy(false); }
  }
  return (
    <Card className="mt-6">
      <form onSubmit={send} className="grid gap-4">
        <h2 className="font-medium">{u.invite}</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="un" label={u.form.name} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} maxLength={120} />
          <label className="grid gap-1.5 text-sm"><span className="text-muted">{u.form.type}</span>
            <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} className="h-11 rounded-xl border border-line bg-surface px-3.5 text-fg">
              <option value="staff">{u.types.staff}</option><option value="teacher">{u.types.teacher}</option>
            </select>
          </label>
          <Field id="up" label={u.form.phone} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} inputMode="tel" />
          <Field id="ue" type="email" label={u.form.email} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        </div>
        <RolePicker roles={roles} branches={branches} picked={picked} setPicked={setPicked} branchId={branchId} setBranchId={setBranchId} text={text} />
        {error && <Alert>{error}</Alert>}
        <div className="flex gap-2"><Button type="submit" disabled={busy}>{busy ? u.form.sending : u.form.send}</Button><Button type="button" variant="ghost" onClick={onCancel}>{text.common.cancel}</Button></div>
      </form>
    </Card>
  );
}

function EditPanel({ user, text, onDone, onCancel }: { user: User; text: C; onDone: () => void; onCancel: () => void }) {
  const u = text.users;
  const [f, setF] = useState({ name: user.display_name, phone: user.phone ?? '', email: user.email ?? '', locale: user.locale });
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    try { await apiFetch(`/auth/users/${user.id}`, { method: 'PATCH', body: { display_name: f.name.trim(), ...(f.phone.trim() ? { phone: f.phone.trim() } : {}), ...(f.email.trim() ? { email: f.email.trim() } : {}), locale: f.locale } }); onDone(); }
    catch (err) { setError(errorText(text.errors, err)); } finally { setBusy(false); }
  }
  return (
    <Card className="mt-6">
      <form onSubmit={save} className="grid gap-4">
        <h2 className="font-medium">{u.edit}: {user.display_name}</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="en" label={u.form.name} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} maxLength={120} />
          <label className="grid gap-1.5 text-sm"><span className="text-muted">{u.locale}</span>
            <select value={f.locale} onChange={(e) => setF({ ...f, locale: e.target.value })} className="h-11 rounded-xl border border-line bg-surface px-3.5 text-fg">
              <option value="bn">বাংলা</option><option value="en">English</option>
            </select>
          </label>
          <Field id="ep" label={u.form.phone} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} inputMode="tel" />
          <Field id="ee" type="email" label={u.form.email} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        </div>
        {error && <Alert>{error}</Alert>}
        <div className="flex gap-2"><Button type="submit" disabled={busy}>{busy ? text.common.saving : text.common.save}</Button><Button type="button" variant="ghost" onClick={onCancel}>{text.common.cancel}</Button></div>
      </form>
    </Card>
  );
}

function RolesPanel({ user, roles, branches, text, onDone, onCancel }: { user: User; roles: Role[]; branches: Branch[]; text: C; onDone: () => void; onCancel: () => void }) {
  const u = text.users;
  const [picked, setPicked] = useState<Set<string>>(() => new Set(roles.filter((r) => user.roles.includes(r.key)).map((r) => r.id)));
  const [branchId, setBranchId] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    try { await apiFetch(`/auth/users/${user.id}/roles`, { method: 'PUT', body: { roles: toAssignments(picked, branchId) } }); onDone(); }
    catch (err) { setError(errorText(text.errors, err)); } finally { setBusy(false); }
  }
  return (
    <Card className="mt-6">
      <form onSubmit={save} className="grid gap-4">
        <h2 className="font-medium">{u.manageRoles}: {user.display_name}</h2>
        <p className="text-sm text-muted">{u.rolesNote}</p>
        <RolePicker roles={roles} branches={branches} picked={picked} setPicked={setPicked} branchId={branchId} setBranchId={setBranchId} text={text} />
        {error && <Alert>{error}</Alert>}
        <div className="flex gap-2"><Button type="submit" disabled={busy}>{busy ? text.common.saving : u.saveRoles}</Button><Button type="button" variant="ghost" onClick={onCancel}>{text.common.cancel}</Button></div>
      </form>
    </Card>
  );
}
