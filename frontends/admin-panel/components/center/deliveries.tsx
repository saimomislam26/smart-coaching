'use client';
import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { Alert } from '@/components/ui/alert';
import { CursorPager } from '@/components/ui/pager';
import { Card, Pill } from '@/components/ui/card';
import { IconChip } from '@/components/ui/icon';
import { errorText, input } from './common';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
interface Entry { id: string; kind: string; recipient: string; subject: string; status: 'sent' | 'failed' | 'skipped'; reason: string | null; created_at: string }
interface Res { data: Entry[]; counts?: Record<string, number>; meta: { limit: number; has_more: boolean; next_cursor: string | null } }
const LIMIT = 20;
const KINDS = ['class', 'attendance', 'announcement', 'plan'] as const;
const TONE = { sent: 'success', failed: 'danger', skipped: 'muted' } as const;

export function DeliveriesPage({ text, bn }: { text: C; bn: boolean }) {
  const d = text.dlog;
  const [status, setStatus] = useState(''); const [kind, setKind] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  // read newest → oldest "after this row": `marks[i]` opens page i + 1 (page 1 has none)
  const [marks, setMarks] = useState<string[]>(['']); const page = marks.length;
  const [res, setRes] = useState<Res | null>(null); const [counts, setCounts] = useState<Record<string, number> | null>(null); const [error, setError] = useState('');
  const qs = [status && `status=${status}`, kind && `kind=${kind}.`, from && `from=${from}`, to && `to=${to}`].filter(Boolean).join('&');
  useEffect(() => {
    let alive = true; setRes(null);
    const cur = marks[marks.length - 1];
    apiFetch<Res>(`/notify/delivery-log?${qs}${qs ? '&' : ''}paging=cursor&limit=${LIMIT}${cur ? `&cursor=${encodeURIComponent(cur)}` : ''}`).then((r) => { if (alive) { setRes(r); if (r.counts) setCounts(r.counts); setError(''); } }).catch((e) => { if (alive) setError(errorText(text.errors, e)); });
    return () => { alive = false; };
  }, [qs, marks, text]);
  const filt = <T,>(set: (v: T) => void) => (v: T) => { set(v); setMarks(['']); };
  const when = (iso: string) => new Date(iso).toLocaleString(bn ? 'bn-BD' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Dhaka' });
  const kindLabel = (k: string) => d.kinds[k.split('.')[0]] ?? k;

  return (
    <>
      <div className="page-head">
        <div><h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight"><IconChip name="mail" />{d.title}</h1><p className="mt-1 text-sm text-muted">{d.sub}</p></div>
      </div>
      {error && <Alert>{error}</Alert>}
      <div className="mt-4 grid grid-cols-3 gap-3" id="dlog-counts">
        {(['sent', 'failed', 'skipped'] as const).map((k) => (
          <button key={k} type="button" id={`dlog-tile-${k}`} aria-pressed={status === k} onClick={() => filt(setStatus)(status === k ? '' : k)} className={`rounded-2xl border p-3 text-left transition sm:p-4 ${status === k ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:bg-surface-2'}`}>
            <span className="block text-2xl font-semibold tabular-nums">{counts?.[k] ?? '—'}</span><span className="text-xs text-muted">{d.statuses[k]}</span>
          </button>
        ))}
      </div>
      <div className="filters mt-4">
        <select aria-label={d.kind} id="dlog-kind" className={input} value={kind} onChange={(e) => filt(setKind)(e.target.value)}><option value="">{d.kind}: {d.all}</option>{KINDS.map((k) => <option key={k} value={k}>{d.kinds[k]}</option>)}</select>
        <label className="flex items-center gap-2 text-xs text-muted">{d.from}<input type="date" className={input} value={from} onChange={(e) => filt(setFrom)(e.target.value)} /></label>
        <label className="flex items-center gap-2 text-xs text-muted">{d.to2}<input type="date" className={input} value={to} onChange={(e) => filt(setTo)(e.target.value)} /></label>
      </div>
      <Card className="mt-4 !p-0">
        {!res ? <div className="grid gap-2 p-4">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-12" />)}</div>
          : res.data.length === 0 ? <p className="p-8 text-center text-sm text-muted" id="dlog-empty">{d.empty}</p>
          : (
            <ul className="divide-y divide-line" id="dlog-list">
              {res.data.map((e) => (
                <li key={e.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:gap-4" data-status={e.status}>
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-sm font-medium">{e.subject || kindLabel(e.kind)}</p>
                    <p className="mt-0.5 text-xs text-muted">{kindLabel(e.kind)} · {d.to}: <span className="font-mono">{e.recipient}</span></p>
                    {e.reason && <p className={`mt-1 break-words text-xs ${e.status === 'failed' ? 'text-danger' : 'text-muted'}`}>{d.why}: {e.reason}</p>}
                  </div>
                  <div className="flex items-center gap-2 sm:flex-col sm:items-end"><Pill tone={TONE[e.status]}>{d.statuses[e.status]}</Pill><time className="text-xs text-muted" dateTime={e.created_at}>{when(e.created_at)}</time></div>
                </li>
              ))}
            </ul>
          )}
        {res && <CursorPager page={page} hasOlder={res.meta.has_more} text={{ newer: text.common.pg.newer, older: text.common.pg.older, page: text.common.pg.page }}
          onNewer={() => setMarks((m) => m.slice(0, -1))} onOlder={() => res.meta.next_cursor && setMarks((m) => [...m, res.meta.next_cursor as string])} />}
      </Card>
      <p className="mt-3 text-xs text-muted">{d.note}</p>
    </>
  );
}
