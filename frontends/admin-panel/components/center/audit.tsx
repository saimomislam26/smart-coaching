'use client';
import { useEffect, useMemo, useState } from 'react';
import { apiBlob, apiFetch } from '@/lib/auth-client';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Avatar, Card, Pill } from '@/components/ui/card';
import { CursorPager } from '@/components/ui/pager';
import { PickSelect } from './pick-select';
import { IconChip } from '@/components/ui/icon';
import { errorText, input, type Paged } from './common';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
interface Line { id: string; actor_id: string | null; action: string; detail: Record<string, unknown>; created_at: string }
interface UserLite { id: string; display_name: string }
interface Cur { data: Line[]; meta: { limit: number; has_more: boolean; next_cursor: string | null } }
const LIMIT = 20;
const GROUPS = ['enrollment', 'settings', 'students', 'teachers', 'import', 'attendance', 'audit', 'users', 'auth'] as const;
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));
const tone = (a: string) => (/deleted|rejected|cancelled|withdrawn|suspended|login_failed/.test(a) ? 'danger' : /approved|finished/.test(a) ? 'success' : /export|bulk|import/.test(a) ? 'warn' : 'accent') as 'danger' | 'success' | 'warn' | 'accent';
const asObj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : null);

/** One plain sentence about what changed (the full before / after is under "Show details"). */
function summary(l: Line, a: C['audit']): string {
  const d = l.detail; const b = asObj(d.before); const af = asObj(d.after);
  if (l.action.startsWith('enrollment.') && b && af) return `${String(b.status)} → ${String(af.status)}${d.note ? ` · ${String(d.note)}` : ''}`;
  if (l.action === 'users.roles.assigned' && Array.isArray(d.before) && Array.isArray(d.after)) return `${String(d.name ?? '')}: ${(d.before as string[]).join(', ') || '—'} → ${(d.after as string[]).join(', ') || '—'}`;
  if (l.action.startsWith('users.')) return String(d.name ?? '');
  if (l.action === 'auth.login_failed') return String(d.reason ?? '');
  if (l.action === 'settings.updated') return `${String(d.key)} (v${String(d.version ?? '')})`;
  if (l.action.startsWith('attendance.correction')) return d.note ? String(d.note) : '';
  if (typeof d.rows === 'number') return fill(a.rows, { n: d.rows });
  if (typeof d.ok === 'number') return `${d.ok} ✓${d.failed ? ` · ${String(d.failed)} ✗` : ''}`;
  return '';
}

export function AuditPage({ text, bn }: { text: C; bn: boolean }) {
  const a = text.audit;
  const [group, setGroup] = useState(''); const [actor, setActor] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  // the trail is read newest → oldest "after this row": `marks[i]` is the cursor that opens page i + 1 (page 1 has none)
  const [marks, setMarks] = useState<string[]>(['']); const page = marks.length;
  const [res, setRes] = useState<Cur | null>(null); const [users, setUsers] = useState<UserLite[]>([]); const [error, setError] = useState(''); const [open, setOpen] = useState<string | null>(null); const [ok, setOk] = useState('');
  const names = useMemo(() => new Map(users.map((u) => [u.id, u.display_name])), [users]);
  const qs = (extra = '') => [group && `action=${group}.`, actor && `actor_id=${actor}`, from && `from=${from}`, to && `to=${to}`].filter(Boolean).join('&') + extra;

  useEffect(() => {
    let alive = true; setRes(null);
    const cur = marks[marks.length - 1];
    apiFetch<Cur>(`/audit-log?${qs(`&paging=cursor&limit=${LIMIT}${cur ? `&cursor=${encodeURIComponent(cur)}` : ''}`)}`).then((r) => { if (alive) { setRes(r); setError(''); } }).catch((e) => { if (alive) setError(errorText(text.errors, e)); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- qs() reads exactly these
  }, [group, actor, from, to, marks, text]);
  // names of the people on this page (asked for by id, so it works for any number of users)
  useEffect(() => {
    const need = [...new Set((res?.data ?? []).map((l) => l.actor_id).filter((x): x is string => !!x && !users.some((u) => u.id === x)))];
    if (need.length) apiFetch<Paged<UserLite>>(`/auth/users?ids=${need.join(',')}&limit=100`).then((r) => setUsers((u) => [...u, ...r.data])).catch(() => undefined);
  }, [res, users]);
  const filt = <T,>(set: (v: T) => void) => (v: T) => { set(v); setMarks(['']); };

  async function csv() {
    setError(''); setOk('');
    try { const { blob, filename } = await apiBlob(`/audit-log/export?${qs()}`); const url = URL.createObjectURL(blob); const l = document.createElement('a'); l.href = url; l.download = filename; document.body.appendChild(l); l.click(); l.remove(); URL.revokeObjectURL(url); setOk(a.exported); }
    catch (e) { setError(errorText(text.errors, e)); }
  }
  const who = (id: string | null) => (id === null ? a.system : names.get(id) ?? a.unknown);
  const when = (iso: string) => new Date(iso).toLocaleString(bn ? 'bn-BD' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Dhaka' });

  return (
    <>
      <div className="page-head">
        <div><h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight"><IconChip name="shield" />{a.title}</h1><p className="mt-1 text-sm text-muted">{a.sub}</p></div>
        <Button variant="secondary" id="audit-export" onClick={() => void csv()}>{a.export}</Button>
      </div>
      {error && <Alert>{error}</Alert>}{ok && <Alert kind="success">{ok}</Alert>}
      <div className="filters mt-5">
        <select aria-label={a.what} id="audit-group" className={input} value={group} onChange={(e) => filt(setGroup)(e.target.value)}><option value="">{a.allActions}</option>{GROUPS.map((g) => <option key={g} value={g}>{a.groups[g]}</option>)}</select>
        <PickSelect id="audit-actor" label={a.who} path="/auth/users" value={actor} onChange={(id, it) => { if (it) setUsers((u) => (u.some((x) => x.id === it.id) ? u : [...u, { id: it.id, display_name: it.name }])); filt(setActor)(id); }} empty={`${a.who}: ${a.anyone}`} searchLabel={text.common.pg.pick} />
        <label className="flex items-center gap-2 text-xs text-muted">{a.from}<input type="date" className={input} value={from} onChange={(e) => filt(setFrom)(e.target.value)} /></label>
        <label className="flex items-center gap-2 text-xs text-muted">{a.to}<input type="date" className={input} value={to} onChange={(e) => filt(setTo)(e.target.value)} /></label>
      </div>
      <Card className="mt-4 !p-0">
        {!res ? <div className="grid gap-2 p-4">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-12" />)}</div>
          : res.data.length === 0 ? <p className="p-8 text-center text-sm text-muted" id="audit-empty">{a.empty}</p>
          : (
            <ul className="divide-y divide-line" id="audit-list">
              {res.data.map((l) => {
                const sum = summary(l, a); const isOpen = open === l.id;
                return (
                  <li key={l.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:gap-4" data-action={l.action}>
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <Avatar name={who(l.actor_id)} />
                      <div className="min-w-0">
                        <p className="text-sm"><span className="font-medium">{who(l.actor_id)}</span> <span className="text-muted">·</span> {a.actions[l.action] ?? l.action}</p>
                        {sum && <p className="mt-0.5 break-words text-xs text-muted">{sum}</p>}
                        <button type="button" className="mt-1 text-xs font-medium text-accent hover:underline" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : l.id)}>{isOpen ? a.hideDetails : a.showDetails}</button>
                        {isOpen && <pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-surface-2 p-3 text-xs">{JSON.stringify(l.detail, null, 2)}</pre>}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 sm:flex-col sm:items-end"><Pill tone={tone(l.action)}>{l.action.split('.')[0]}</Pill><time className="text-xs text-muted" dateTime={l.created_at}>{when(l.created_at)}</time></div>
                  </li>
                );
              })}
            </ul>
          )}
        {res && <CursorPager page={page} hasOlder={res.meta.has_more} busy={false} text={{ newer: text.common.pg.newer, older: text.common.pg.older, page: text.common.pg.page }}
          onNewer={() => setMarks((m) => m.slice(0, -1))} onOlder={() => res.meta.next_cursor && setMarks((m) => [...m, res.meta.next_cursor as string])} />}
      </Card>
    </>
  );
}
