'use client';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { errorText, input, type Paged } from './common';
import { SkeletonBlock } from '../ui/skeleton';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
interface Day { is_open: boolean; open_time: string; close_time: string }
const WEEK_ORDER = [6, 0, 1, 2, 3, 4, 5];                 // Saturday first, as in Bangladesh
const DEFAULT: Day = { is_open: true, open_time: '08:00', close_time: '21:00' };

/** Which weekdays the center (or one branch) is open, and when. Closed days get no generated classes. */
export function OperatingDays({ text }: { text: C }) {
  const t = text.settings.od; const names = text.sch.days;
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);
  const [branch, setBranch] = useState('');
  const [days, setDays] = useState<Day[] | null>(null);
  const [inherited, setInherited] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null); const [busy, setBusy] = useState(false);

  useEffect(() => { apiFetch<Paged<{ id: string; name: string }>>('/branches').then((r) => setBranches(r.data)).catch(() => undefined); }, []);
  const load = useCallback(async () => {
    try {
      const r = await apiFetch<{ inherited?: boolean; data: { weekday: number; is_open: boolean; open_time: string | null; close_time: string | null }[] }>(`/operating-days${branch ? `?branch_id=${branch}` : ''}`);
      const next = Array.from({ length: 7 }, () => ({ ...DEFAULT }));
      for (const d of r.data) next[d.weekday] = { is_open: d.is_open, open_time: d.open_time?.slice(0, 5) ?? DEFAULT.open_time, close_time: d.close_time?.slice(0, 5) ?? DEFAULT.close_time };
      setDays(next); setInherited(!!r.inherited);
    } catch (e) { setMsg({ kind: 'error', text: errorText(text.errors, e) }); }
  }, [branch, text]);
  useEffect(() => { setDays(null); setMsg(null); void load(); }, [load]);

  const set = (d: number, patch: Partial<Day>) => setDays((x) => x && x.map((v, i) => (i === d ? { ...v, ...patch } : v)));
  async function save(e: React.FormEvent) {
    e.preventDefault(); if (!days) return;
    if (days.some((d) => d.is_open && d.close_time <= d.open_time)) { setMsg({ kind: 'error', text: t.bad }); return; }
    setBusy(true); setMsg(null);
    try {
      await apiFetch('/operating-days', { method: 'PUT', body: { ...(branch ? { branch_id: branch } : {}), days: days.map((d, weekday) => (d.is_open ? { weekday, is_open: true, open_time: d.open_time, close_time: d.close_time } : { weekday, is_open: false })) } });
      setMsg({ kind: 'success', text: t.saved }); await load();
    } catch (err) { setMsg({ kind: 'error', text: errorText(text.errors, err) }); } finally { setBusy(false); }
  }

  return (
    <Card>
      <form onSubmit={save} className="grid gap-4" id="operating-days">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><h2 className="font-medium">{t.title}</h2><p className="text-sm text-muted">{t.hint}</p></div>
          {branches.length > 1 && (
            <label className="grid gap-1 text-xs text-muted">{t.branch}
              <select aria-label={t.branch} className={input} value={branch} onChange={(e) => setBranch(e.target.value)}>
                <option value="">{t.all}</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </label>
          )}
        </div>
        {branch && inherited && <p className="text-sm text-muted">{t.inherited}</p>}
        {!days ? <SkeletonBlock label={text.common.loading} rows={4} /> : (
          <ul className="grid gap-2">
            {WEEK_ORDER.map((d) => (
              <li key={d} className="grid grid-cols-[minmax(0,7rem)_auto_1fr] items-center gap-3 rounded-xl border border-line px-3 py-2 text-sm sm:grid-cols-[8rem_auto_1fr]">
                <span className="font-medium">{names[d]}</span>
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input type="checkbox" checked={days[d].is_open} onChange={(e) => set(d, { is_open: e.target.checked })} aria-label={`${names[d]}: ${t.open}`} />
                  <span className={days[d].is_open ? 'text-success' : 'text-muted'}>{days[d].is_open ? t.open : t.closed}</span>
                </label>
                {days[d].is_open ? (
                  <span className="flex flex-wrap items-center gap-2 justify-self-end">
                    <input type="time" aria-label={`${names[d]}: ${t.from}`} className={input} value={days[d].open_time} onChange={(e) => set(d, { open_time: e.target.value })} />
                    <span className="text-muted">–</span>
                    <input type="time" aria-label={`${names[d]}: ${t.to}`} className={input} value={days[d].close_time} onChange={(e) => set(d, { close_time: e.target.value })} />
                  </span>
                ) : <span />}
              </li>
            ))}
          </ul>
        )}
        {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
        <Button type="submit" disabled={busy || !days} className="justify-self-start">{busy ? text.common.saving : t.save}</Button>
      </form>
    </Card>
  );
}
