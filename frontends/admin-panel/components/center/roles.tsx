'use client';
import { confirmAction } from '@/components/ui/dialog';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { can, errorText } from './common';
import { IconChip } from '@/components/ui/icon';
import { SkeletonBlock } from '../ui/skeleton';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
export interface Role { id: string; key: string; name: string; description: string | null; is_system: boolean; permission_keys: string[]; user_count: number }
interface Group { module: string; permissions: { key: string; resource: string; action: string }[] }

function Editor({ role, groups, mine, text, onDone, onCancel }: { role: Role | null; groups: Group[]; mine: string[]; text: C; onDone: (msg: string) => void; onCancel: () => void }) {
  const r = text.roles;
  const [name, setName] = useState(role?.name ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  // checked = covered by the role's keys (exact or wildcard such as `fees.*`)
  const [checked, setChecked] = useState<Set<string>>(() => new Set(groups.flatMap((g) => g.permissions).filter((p) => role && can(role.permission_keys, p.key)).map((p) => p.key)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const toggle = (key: string) => setChecked((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const toggleModule = (g: Group) => setChecked((s) => {
    const own = g.permissions.filter((p) => can(mine, p.key)).map((p) => p.key);
    const n = new Set(s); const all = own.every((k) => n.has(k));
    own.forEach((k) => (all ? n.delete(k) : n.add(k)));
    return n;
  });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    const body = { name: name.trim(), description: description.trim() || undefined, permission_keys: [...checked] };
    try {
      if (role) await apiFetch(`/auth/roles/${role.id}`, { method: 'PATCH', body });
      else await apiFetch('/auth/roles', { method: 'POST', body });
      onDone(role ? r.updated : r.created);
    } catch (err) { setError(errorText(text.errors, err)); } finally { setBusy(false); }
  }

  return (
    <Card className="mt-6">
      <form onSubmit={save} className="grid gap-4">
        <h2 className="font-medium">{role ? r.editTitle : r.newTitle}</h2>
        <Field id="rn" label={r.name} value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={60} />
        <Field id="rd" label={`${r.description} (${text.common.optional})`} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} />
        <div className="grid gap-3">
          <p className="text-sm font-medium">{r.perms} <span className="font-normal text-muted">({checked.size})</span></p>
          {groups.map((g) => {
            const own = g.permissions.filter((p) => can(mine, p.key));
            const all = own.length > 0 && own.every((p) => checked.has(p.key));
            return (
              <fieldset key={g.module} className="rounded-xl border border-line p-3">
                <legend className="px-1 text-sm font-medium">{r.modules[g.module] ?? g.module}</legend>
                <label className="mb-2 flex items-center gap-2 text-xs text-muted">
                  <input type="checkbox" checked={all} disabled={own.length === 0} onChange={() => toggleModule(g)} /> {r.selectAll}
                </label>
                <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
                  {g.permissions.map((p) => {
                    const ok = can(mine, p.key);
                    return (
                      <label key={p.key} title={ok ? p.key : r.lockedPerm} className={`flex items-center gap-2 text-sm ${ok ? '' : 'opacity-50'}`}>
                        <input type="checkbox" checked={checked.has(p.key)} disabled={!ok && !checked.has(p.key)} onChange={() => toggle(p.key)} />
                        <span>{p.resource} · {p.action}{!ok && ' 🔒'}</span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            );
          })}
        </div>
        {error && <Alert>{error}</Alert>}
        <div className="flex gap-2">
          <Button type="submit" disabled={busy}>{busy ? text.common.saving : text.common.save}</Button>
          <Button type="button" variant="ghost" onClick={onCancel}>{text.common.cancel}</Button>
        </div>
      </form>
    </Card>
  );
}

export function RolesPage({ text }: { text: C }) {
  const r = text.roles;
  const [roles, setRoles] = useState<Role[] | null>(null);
  const [groups, setGroups] = useState<Group[]>([]);
  const [mine, setMine] = useState<string[]>([]);
  const [editing, setEditing] = useState<Role | 'new' | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');

  const load = useCallback(async () => {
    try {
      const [rs, cat, me] = await Promise.all([
        apiFetch<{ data: Role[] }>('/auth/roles'),
        apiFetch<{ data: Group[] }>('/auth/permissions'),
        apiFetch<{ perms: string[] }>('/auth/me'),
      ]);
      setRoles(rs.data); setGroups(cat.data); setMine(me.perms); setError('');
    } catch (e) { setError(errorText(text.errors, e)); }
  }, [text]);
  useEffect(() => { void load(); }, [load]);

  const canCreate = useMemo(() => can(mine, 'users.role.create'), [mine]);
  async function remove(role: Role) {
    if (!(await confirmAction(r.confirmDelete, { confirm: text.common.delete, danger: true }))) return;
    setError(''); setOk('');
    try { await apiFetch(`/auth/roles/${role.id}`, { method: 'DELETE' }); setOk(r.deleted); await load(); }
    catch (e) { setError(errorText(text.errors, e)); }
  }

  return (
    <>
      <div className="page-head">
        <h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight"><IconChip name="shield" />{r.title}</h1>
        {canCreate && !editing && <Button onClick={() => { setEditing('new'); setOk(''); }}>+ {r.create}</Button>}
      </div>
      <p className="mt-1 text-sm text-muted">{r.systemNote}</p>
      {error && <Alert>{error}</Alert>}
      {ok && <Alert kind="success">{ok}</Alert>}

      {editing && (
        <Editor key={editing === 'new' ? 'new' : editing.id} role={editing === 'new' ? null : editing} groups={groups} mine={mine} text={text}
          onCancel={() => setEditing(null)} onDone={async (m) => { setEditing(null); setOk(m); await load(); }} />
      )}

      <div className="mt-6 grid gap-3">
        {!roles && !error && <SkeletonBlock label={text.common.loading} rows={4} />}
        {roles?.map((role) => (
          <Card key={role.id} className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className="font-medium">{role.name}</span>
                <span className={`ml-2 rounded-full border px-2 py-0.5 text-xs ${role.is_system ? 'border-line text-muted' : 'border-accent/40 bg-accent-soft text-accent'}`}>{role.is_system ? r.system : r.custom}</span>
                <p className="mt-1 text-xs text-muted">{role.user_count} {r.people} · {role.permission_keys.length} {r.permsCount}{role.description ? ` · ${role.description}` : ''}</p>
              </div>
              <div className="flex gap-1">
                <Button variant="ghost" className="h-8 px-3" onClick={() => setOpen(open === role.id ? null : role.id)}>{r.view}</Button>
                {!role.is_system && <Button variant="ghost" className="h-8 px-3" onClick={() => { setEditing(role); setOk(''); }}>{text.common.edit}</Button>}
                {!role.is_system && <Button variant="ghost" className="h-8 px-3 !text-danger" onClick={() => remove(role)}>{text.common.delete}</Button>}
              </div>
            </div>
            {open === role.id && (
              <div className="mt-3 flex flex-wrap gap-1.5 border-t border-line pt-3">
                {role.permission_keys.map((k) => <span key={k} className="rounded-md bg-surface-2 px-2 py-0.5 font-mono text-xs text-muted">{k}</span>)}
                {role.permission_keys.length === 0 && <span className="text-xs text-muted">{text.common.none}</span>}
              </div>
            )}
          </Card>
        ))}
      </div>
    </>
  );
}
