'use client';
import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { input, type Paged } from './common';
import { PickSelect } from './pick-select';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
type Act = (fn: () => Promise<string>) => Promise<boolean>;
interface Opt { id: string; name: string; code?: string; student_code?: string }
const KINDS = ['exam', 'material', 'admission', 'registration', 'custom'] as const;
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

/** A charge that is not part of a fee plan: an exam, a book, an admission fee... for a whole batch or chosen students. */
export function OneOffFee({ text, act, busy }: { text: C; act: Act; busy: boolean }) {
  const o = text.bill.oneoff;
  const [students, setStudents] = useState<Opt[]>([]);
  const [f, setF] = useState({ kind: 'exam', description: '', amount: '', due_date: inDays(7), who: 'batch' as 'batch' | 'students', batch_id: '' });
  const [picked, setPicked] = useState<string[]>([]); const [q, setQ] = useState('');
  useEffect(() => {
  }, []);
  // the student list is searched on the server (10 at a time), never loaded whole
  useEffect(() => {
    const h = setTimeout(() => { apiFetch<Paged<Opt>>(`/students?status=active&limit=10${q.trim().length >= 2 ? `&q=${encodeURIComponent(q.trim())}` : ''}`).then((r) => setStudents(r.data)).catch(() => {}); }, 250);
    return () => clearTimeout(h);
  }, [q]);
  const shown = students;
  const ready = f.description.trim().length >= 2 && f.amount && (f.who === 'batch' ? f.batch_id : picked.length > 0);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    await act(async () => {
      const r = await apiFetch<{ created: number; already_there: number }>('/billing/invoices/one-off', {
        method: 'POST', body: { kind: f.kind, description: f.description.trim(), amount: f.amount, due_date: f.due_date, ...(f.who === 'batch' ? { batch_id: f.batch_id } : { student_ids: picked }) },
      });
      setPicked([]); setF((x) => ({ ...x, description: '', amount: '' }));
      return o.done.replace('{n}', String(r.created)).replace('{m}', String(r.already_there));
    });
  }

  return (
    <Card className="mt-4">
      <p className="text-sm text-muted">{o.hint}</p>
      <form onSubmit={submit} className="mt-3 grid gap-3 sm:grid-cols-2">
        <label htmlFor="of-kind" className="grid gap-1.5 text-sm"><span className="text-muted">{o.kind}</span>
          <select id="of-kind" className={`${input} h-11`} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{KINDS.map((k) => <option key={k} value={k}>{o.kinds[k]}</option>)}</select></label>
        <Field id="of-desc" label={o.description} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} required minLength={2} maxLength={120} placeholder={o.example} />
        <Field id="of-amount" label={o.amount} inputMode="decimal" pattern="\d{1,8}(\.\d{1,2})?" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required />
        <Field id="of-due" label={o.due} type="date" min={inDays(0)} value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} required />
        <fieldset className="grid gap-2 text-sm sm:col-span-2">
          <legend className="text-muted">{o.who}</legend>
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2"><input type="radio" name="of-who" checked={f.who === 'batch'} onChange={() => setF({ ...f, who: 'batch' })} />{o.wholeBatch}</label>
            <label className="flex items-center gap-2"><input type="radio" name="of-who" checked={f.who === 'students'} onChange={() => setF({ ...f, who: 'students' })} />{o.chosen}</label>
          </div>
          {f.who === 'batch' ? (
            <PickSelect id="of-batch" label={o.wholeBatch} path="/batches?status=open,running" className={`${input} h-11`} value={f.batch_id} onChange={(id) => setF({ ...f, batch_id: id })} empty={o.pickBatch} searchLabel={text.common.pg.pick} />
          ) : (
            <div className="grid gap-2">
              <input id="of-search" aria-label={o.search} placeholder={o.search} className={`${input} h-11`} value={q} onChange={(e) => setQ(e.target.value)} />
              <ul className="max-h-56 overflow-y-auto rounded-xl border border-line p-1">
                {shown.map((s) => (
                  <li key={s.id}><label className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-surface-2"><input type="checkbox" checked={picked.includes(s.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, s.id] : p.filter((x) => x !== s.id)))} />{s.name}{s.student_code && <span className="font-mono text-xs text-muted">{s.student_code}</span>}</label></li>
                ))}
                {shown.length === 0 && <li className="empty-note">{text.common.none}</li>}
              </ul>
              <p className="text-xs text-muted">{o.count.replace('{n}', String(picked.length))}</p>
            </div>
          )}
        </fieldset>
        <div className="sm:col-span-2"><Button type="submit" disabled={busy || !ready}>{o.create}</Button></div>
      </form>
    </Card>
  );
}
