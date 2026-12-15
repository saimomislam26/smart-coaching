'use client';
import { confirmAction } from '@/components/ui/dialog';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Avatar, Card } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { errorText, input } from './common';
import { IconChip } from '@/components/ui/icon';
import { SkeletonRows } from '../ui/skeleton';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
interface Branch { id: string; name: string; code: string; phone: string | null; is_main: boolean; is_active: boolean }

export function BranchesPage({ text }: { text: C }) {
  const b = text.branches;
  const [rows, setRows] = useState<Branch[] | null>(null);
  const [showInactive, setShowInactive] = useState(true);
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);
  const [nw, setNw] = useState({ name: '', code: '', phone: '' });
  const [editing, setEditing] = useState<{ id: string; name: string; phone: string } | null>(null);

  const fail = useCallback((e: unknown) => setError(errorText(text.errors, e)), [text]);
  const load = useCallback(async () => {
    try { setRows((await apiFetch<{ data: Branch[] }>(`/branches?include_inactive=${showInactive}`)).data); }
    catch (e) { fail(e); }
  }, [showInactive, fail]);
  useEffect(() => { void load(); }, [load]);

  /** Runs one change, then reloads the list so the screen always shows the server's truth. */
  async function act(fn: () => Promise<unknown>, done: string) {
    setBusy(true); setError(''); setOk('');
    try { await fn(); setOk(done); await load(); return true; }
    catch (e) { fail(e); await load(); return false; }
    finally { setBusy(false); }
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const success = await act(() => apiFetch('/branches', { method: 'POST', body: { name: nw.name.trim(), code: nw.code.trim(), ...(nw.phone.trim() ? { phone: nw.phone.trim() } : {}) } }), b.created);
    if (success) setNw({ name: '', code: '', phone: '' });
  }
  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    const success = await act(() => apiFetch(`/branches/${editing.id}`, { method: 'PATCH', body: { name: editing.name.trim(), ...(editing.phone.trim() ? { phone: editing.phone.trim() } : {}) } }), b.updated);
    if (success) setEditing(null);
  }

  return (
    <>
      <div className="page-head"><h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight"><IconChip name="branch" />{b.title}</h1></div>
      {error && <Alert>{error}</Alert>}
      {ok && <Alert kind="success">{ok}</Alert>}

      <Card className="mt-6">
        <h2 className="font-medium">{b.add}</h2>
        <form onSubmit={add} className="mt-3 grid gap-3 sm:grid-cols-[2fr_1fr_1fr_auto] sm:items-end">
          <Field id="bn" label={b.name} value={nw.name} onChange={(e) => setNw({ ...nw, name: e.target.value })} required minLength={2} maxLength={80} />
          <Field id="bc" label={b.code} placeholder={b.codeHint} value={nw.code} onChange={(e) => setNw({ ...nw, code: e.target.value })} required pattern="[A-Za-z0-9_\-]{2,10}" title={b.codeHint} />
          <Field id="bp" label={b.phone} value={nw.phone} onChange={(e) => setNw({ ...nw, phone: e.target.value })} inputMode="tel" />
          <Button type="submit" disabled={busy}>{text.common.add}</Button>
        </form>
      </Card>

      <label className="mt-6 flex items-center gap-2 text-sm text-muted">
        <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> {b.showInactive}
      </label>

      <Card className="rcard mt-3 overflow-x-auto p-0 sm:p-0">
        <table className="rtable w-full min-w-[560px] text-left text-sm">
          <tbody className="divide-y divide-line">
            {rows?.map((r) => (
              <tr key={r.id} className={r.is_active ? '' : 'opacity-60'}>
                <td className="px-5 py-3">
                  {editing?.id === r.id ? (
                    <form onSubmit={saveEdit} className="flex flex-wrap items-center gap-2">
                      <input aria-label={b.name} className={`${input} min-w-40 flex-1`} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} required minLength={2} maxLength={80} />
                      <input aria-label={b.phone} className={`${input} w-40`} value={editing.phone} onChange={(e) => setEditing({ ...editing, phone: e.target.value })} inputMode="tel" placeholder={b.phone} />
                      <Button type="submit" disabled={busy} className="h-9">{text.common.save}</Button>
                      <Button type="button" variant="ghost" onClick={() => setEditing(null)} className="h-9">{text.common.cancel}</Button>
                    </form>
                  ) : (
                    <span className="flex items-center gap-3"><Avatar name={r.name} /><span className="min-w-0">
                      <span className="font-medium">{r.name}</span> <span className="font-mono text-xs text-muted">{r.code}</span>
                      {r.is_main && <span className="ml-2 rounded-full border border-accent/40 bg-accent-soft px-2 py-0.5 text-xs text-accent">{b.main}</span>}
                      {!r.is_active && <span className="ml-2 rounded-full border border-line px-2 py-0.5 text-xs text-muted">{b.inactive}</span>}
                      {r.phone && <div className="text-xs text-muted">{r.phone}</div>}
                    </span></span>
                  )}
                </td>
                <td className="actions px-5 py-3 text-right">
                  {editing?.id !== r.id && (
                    <span className="inline-flex flex-wrap justify-end gap-1">
                      <Button type="button" variant="ghost" disabled={busy} onClick={() => setEditing({ id: r.id, name: r.name, phone: r.phone ?? '' })} className="h-8 px-3">{text.common.edit}</Button>
                      {!r.is_main && (
                        <>
                          <Button type="button" variant="ghost" disabled={busy} onClick={() => act(() => apiFetch(`/branches/${r.id}`, { method: 'PATCH', body: { is_active: !r.is_active } }), b.updated)} className="h-8 px-3">{r.is_active ? b.deactivate : b.activate}</Button>
                          <Button type="button" variant="ghost" disabled={busy} onClick={async () => (await confirmAction(b.confirmDelete, { confirm: text.common.delete, danger: true })) && act(() => apiFetch(`/branches/${r.id}`, { method: 'DELETE' }), b.deleted)} className="h-8 px-3 !text-danger">{text.common.delete}</Button>
                        </>
                      )}
                    </span>
                  )}
                </td>
              </tr>
            ))}
            {rows && rows.length === 0 && <tr><td className="px-5 py-10 text-center text-muted">{text.common.none}</td></tr>}
            {!rows && !error && <SkeletonRows label={text.common.loading} />}
          </tbody>
        </table>
      </Card>
    </>
  );
}
