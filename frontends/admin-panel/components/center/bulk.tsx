'use client';
import { confirmAction } from '@/components/ui/dialog';
import { useEffect, useRef, useState } from 'react';
import { apiBlob, apiFetch } from '@/lib/auth-client';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { sheetToCsv, SheetError } from '@/lib/spreadsheet';
import { errorText, input, type Paged } from './common';
import { PickSelect } from './pick-select';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
export type Kind = 'student' | 'teacher';
interface Job { id: string; status: 'queued' | 'running' | 'done' | 'failed'; total_rows: number; processed_rows: number; created_count: number; error_count: number; failure: string | null; errors?: { row: number; field: string | null; message: string }[] }

/** Saves a file the API produced (template, export, error report). */
export async function saveFile(path: string): Promise<void> {
  const { blob, filename } = await apiBlob(path);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Template download → choose a CSV → the center's background job runs → progress, then a row-by-row report. */
export function ImportPanel({ text, kind, onClose, onFinished }: { text: C; kind: Kind; onClose: () => void; onFinished: () => void }) {
  const b = text.pe.bulk; const base = kind === 'student' ? '/students' : '/teachers';
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!job || job.status === 'done' || job.status === 'failed') return;
    const x = setInterval(() => { apiFetch<Job>(`/import-jobs/${job.id}`).then((j) => { setJob(j); if (j.status === 'done') onFinished(); }).catch(() => undefined); }, 1500);
    return () => clearInterval(x);
  }, [job, onFinished]);

  async function upload(e: React.FormEvent) {
    e.preventDefault(); setError('');
    const f = file.current?.files?.[0];
    if (!f) { setError(b.pick); return; }
    if (f.size > 8_000_000) { setError(b.tooBig); return; }
    setBusy(true);
    try {
      const content = await sheetToCsv(f);
      const j = await apiFetch<Job>(`${base}/import`, { method: 'POST', body: { content, file_name: f.name } }); setJob(j);
    } catch (err) {
      if (err instanceof SheetError) setError(err.code === 'SHEET_TYPE' ? b.csvOnly : err.code === 'SHEET_EMPTY' ? b.sheetEmpty : b.sheetUnreadable);
      else setError(errorText(text.errors, err));
    } finally { setBusy(false); }
  }
  const run = (fn: () => Promise<unknown>) => fn().catch((err) => setError(errorText(text.errors, err)));
  const pct = job && job.total_rows ? Math.round((job.processed_rows / job.total_rows) * 100) : 0;
  const finished = job && (job.status === 'done' || job.status === 'failed');

  return (
    <Card className="mt-4" aria-label={b.importTitle}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h2 className="text-lg font-semibold">{kind === 'student' ? b.importStudents : b.importTeachers}</h2><p className="mt-1 text-sm text-muted">{b.importHelp}</p></div>
        <Button type="button" variant="ghost" className="h-9" onClick={onClose}>{b.close}</Button>
      </div>
      {error && <div className="mt-3"><Alert>{error}</Alert></div>}
      <p className="mt-3 text-xs text-muted">{b.columns}: <span className="font-mono">{(kind === 'student' ? b.studentColumns : b.teacherColumns)}</span></p>
      {!job && (
        <form className="mt-4 flex flex-wrap items-center gap-2" onSubmit={upload} noValidate>
          <Button type="button" variant="secondary" className="h-10" onClick={() => void run(() => saveFile(`${base}/import/template`))}>{b.template}</Button>
          <input ref={file} type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" aria-label={b.chooseFile} className={`${input} max-w-xs`} />
          <Button type="submit" className="h-10" disabled={busy}>{busy ? b.uploading : b.upload}</Button>
        </form>
      )}
      {job && (
        <div className="mt-4" aria-live="polite">
          <div className="h-2 overflow-hidden rounded-full bg-surface-2"><div className="h-full bg-accent transition-all" style={{ width: `${job.status === 'done' ? 100 : pct}%` }} /></div>
          <p className="mt-2 text-sm">{job.status === 'done' ? b.done : job.status === 'failed' ? (job.failure ?? b.failed) : b.running}{' '}
            <span className="text-muted">{job.processed_rows}/{job.total_rows}</span></p>
          <p className="mt-1 text-sm"><span className="font-medium text-success">{job.created_count}</span> {b.created} · <span className={`font-medium ${job.error_count ? 'text-danger' : ''}`}>{job.error_count}</span> {b.errors}</p>
          {finished && job.error_count > 0 && (
            <div className="mt-3">
              <ul className="max-h-48 overflow-auto rounded-lg border border-line text-sm divide-y divide-line">
                {(job.errors ?? []).map((er, i) => <li key={i} className="px-3 py-1.5"><span className="font-mono text-xs text-muted">{b.row} {er.row}</span> · {er.message}</li>)}
              </ul>
              <Button type="button" variant="secondary" className="mt-3 h-9" onClick={() => void run(() => saveFile(`/import-jobs/${job.id}/errors.csv`))}>{b.errorReport}</Button>
              <p className="mt-1 text-xs text-muted">{b.fixAndRetry}</p>
            </div>
          )}
          {finished && <Button type="button" variant="ghost" className="mt-3 h-9" onClick={() => { setJob(null); setError(''); }}>{b.another}</Button>}
        </div>
      )}
    </Card>
  );
}

interface Outcome { ok_count: number; error_count: number; results: { id: string; ok: boolean; code?: string; message?: string }[] }

/** Shown when students are ticked: change their status, or request seats for all of them. */
export function BulkBar({ text, ids, names, onDone, onClear }: { text: C; ids: string[]; names: Record<string, string>; onDone: () => void; onClear: () => void }) {
  const b = text.pe.bulk;
  const [status, setStatus] = useState(''); const [batch, setBatch] = useState('');
  const [out, setOut] = useState<Outcome | null>(null); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);

  async function apply(body: Record<string, unknown>, confirm?: string) {
    if (confirm && !(await confirmAction(confirm))) return;
    setBusy(true); setError(''); setOut(null);
    try { setOut(await apiFetch<Outcome>('/students/bulk', { method: 'POST', body: { ids, ...body } })); onDone(); }
    catch (e) { setError(errorText(text.errors, e)); } finally { setBusy(false); }
  }
  const failed = out?.results.filter((r) => !r.ok) ?? [];
  return (
    <Card className="mt-3" aria-label={b.bulkTitle}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{ids.length} {b.selected}</span>
        <select aria-label={b.setStatus} className={input} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{b.setStatus}…</option>{Object.entries(text.pe.students.statuses).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <Button type="button" variant="secondary" className="h-10" disabled={busy || !status} onClick={() => void apply({ action: 'status', status }, status !== 'active' ? b.confirmStatus : undefined)}>{b.applyStatus}</Button>
        <PickSelect id="bulk-batch" label={b.enrollIn} path="/batches?status=open" value={batch} onChange={(id) => setBatch(id)} empty={`${b.enrollIn}…`} searchLabel={text.common.pg.pick} />
        <Button type="button" variant="secondary" className="h-10" disabled={busy || !batch} onClick={() => void apply({ action: 'enroll', batch_id: batch })}>{b.requestSeats}</Button>
        <Button type="button" variant="ghost" className="h-10" onClick={onClear}>{b.clear}</Button>
      </div>
      {error && <div className="mt-3"><Alert>{error}</Alert></div>}
      {out && (
        <div className="mt-3 text-sm" role="status">
          <p><span className="font-medium text-success">{out.ok_count}</span> {b.okLine} · <span className={`font-medium ${out.error_count ? 'text-danger' : ''}`}>{out.error_count}</span> {b.failedLine}</p>
          {failed.length > 0 && <ul className="mt-2 max-h-40 overflow-auto rounded-lg border border-line divide-y divide-line">
            {failed.map((f) => <li key={f.id} className="px-3 py-1.5"><span className="font-medium">{names[f.id] ?? f.id}</span> — {(f.code && text.errors[f.code]) || f.message}</li>)}
          </ul>}
        </div>
      )}
    </Card>
  );
}
