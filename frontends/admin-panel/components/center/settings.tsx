'use client';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, apiFetch } from '@/lib/auth-client';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { errorText, input } from './common';
import { IconChip } from '@/components/ui/icon';
import { OperatingDays } from './operating-days';
import { SkeletonBlock } from '../ui/skeleton';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
type Json = Record<string, unknown>;
interface Row { key: string; value: unknown; version: number }

/** What each setting contains. Mirrors the server's JSON schemas (the server still validates everything). */
type Field = { name: string; kind: 'bool' | 'int' | 'num' | 'text' | 'color'; min?: number; max?: number; maxLength?: number; fixed?: unknown; required?: boolean };
const SPEC: Record<string, Field[]> = {
  'enrollment.rules': [
    { name: 'approval_required', kind: 'bool', fixed: true, required: true },
    { name: 'allow_waitlist', kind: 'bool' },
    { name: 'max_batches_per_student', kind: 'int', min: 1, max: 20 },
  ],
  'fees.defaults': [
    { name: 'currency', kind: 'text', fixed: 'BDT', required: true },
    { name: 'due_day', kind: 'int', min: 1, max: 28, required: true },
    { name: 'late_fee_percent', kind: 'num', min: 0, max: 100 },
    { name: 'grace_days', kind: 'int', min: 0, max: 60 },
  ],
  'attendance.rules': [
    { name: 'late_after_minutes', kind: 'int', min: 0, max: 120 },
    { name: 'lock_after_hours', kind: 'int', min: 1, max: 720 },
    { name: 'notify_guardian_on_absence', kind: 'bool' },
  ],
  'notifications.preferences': ['email', 'in_app', 'class_changes', 'announcements', 'absence_alerts', 'sms', 'fee_reminders'].map((name) => ({ name, kind: 'bool' as const })),
  'features.flags': ['multi_branch', 'online_classes', 'guardian_portal', 'exams', 'batches', 'subject_based_fees'].map((name) => ({ name, kind: 'bool' as const })),
  'branding.theme': [{ name: 'primary_color', kind: 'color' }, { name: 'tagline', kind: 'text', maxLength: 120 }],
  'numbering.formats': [{ name: 'student_id', kind: 'text', maxLength: 40 }, { name: 'invoice', kind: 'text', maxLength: 40 }, { name: 'receipt', kind: 'text', maxLength: 40 }],
};
const ORDER = ['enrollment.rules', 'fees.defaults', 'attendance.rules', 'notifications.preferences', 'features.flags', 'branding.theme', 'numbering.formats', 'grading.scale'];
/** Shown for keys the center has never saved (the server only lists saved keys). */
const EMPTY: Record<string, unknown> = { 'branding.theme': { primary_color: '#4f46e5' }, 'grading.scale': [] };

interface Grade { grade: string; min_percent: string; point: string }
const toGrades = (v: unknown): Grade[] => (Array.isArray(v) ? v : []).map((g: any) => ({ grade: String(g.grade ?? ''), min_percent: String(g.min_percent ?? ''), point: g.point === undefined ? '' : String(g.point) }));

function Section({ k, row, text, onSaved }: { k: string; row: Row; text: C; onSaved: () => Promise<void> }) {
  const s = text.settings;
  const isGrades = k === 'grading.scale';
  const [vals, setVals] = useState<Record<string, unknown>>(() => (isGrades ? {} : { ...(row.value as Json) }));
  const [grades, setGrades] = useState<Grade[]>(() => (isGrades ? toGrades(row.value) : []));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  // reload (e.g. after a version conflict) → show what the server now has
  useEffect(() => { if (isGrades) setGrades(toGrades(row.value)); else setVals({ ...(row.value as Json) }); }, [row, isGrades]);

  function build(): unknown {
    if (isGrades) return grades.map((g) => ({ grade: g.grade.trim(), min_percent: Number(g.min_percent), ...(g.point.trim() ? { point: Number(g.point) } : {}) }));
    const out: Json = {};
    for (const f of SPEC[k]) {
      const v = f.fixed !== undefined ? f.fixed : vals[f.name];
      if (f.kind === 'bool') out[f.name] = v === undefined ? false : Boolean(v);
      else if (f.kind === 'int' || f.kind === 'num') { if (v !== undefined && v !== '' && v !== null) out[f.name] = Number(v); }
      else if (v !== undefined && String(v) !== '') out[f.name] = String(v);
    }
    return out;
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      await apiFetch(`/settings/${k}`, { method: 'PUT', body: { value: build(), version: row.version } });
      await onSaved(); setMsg({ kind: 'success', text: text.common.saved });
    } catch (err) {
      setMsg({ kind: 'error', text: errorText(text.errors, err) });
      if (err instanceof ApiError && err.code === 'VERSION_CONFLICT') await onSaved();
    } finally { setBusy(false); }
  }

  const label = (n: string) => s.fields[n] ?? n;
  return (
    <Card>
      <form onSubmit={save} className="grid gap-4">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="font-medium">{s.sections[k]}</h2>
          <span className="text-xs text-muted">{s.version} {row.version}</span>
        </div>

        {isGrades ? (
          <div className="grid gap-2">
            {grades.length === 0 && <p className="text-sm text-muted">{s.gradeEmpty}</p>}
            {grades.map((g, i) => (
              <div key={i} className="grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-2">
                <label className="grid gap-1 text-xs text-muted">{i === 0 && s.gradeCols.grade}<input aria-label={s.gradeCols.grade} className={input} value={g.grade} maxLength={4} required onChange={(e) => setGrades(grades.map((x, j) => (j === i ? { ...x, grade: e.target.value } : x)))} /></label>
                <label className="grid gap-1 text-xs text-muted">{i === 0 && s.gradeCols.min_percent}<input aria-label={s.gradeCols.min_percent} className={input} type="number" min={0} max={100} step="any" value={g.min_percent} required onChange={(e) => setGrades(grades.map((x, j) => (j === i ? { ...x, min_percent: e.target.value } : x)))} /></label>
                <label className="grid gap-1 text-xs text-muted">{i === 0 && s.gradeCols.point}<input aria-label={s.gradeCols.point} className={input} type="number" min={0} max={5} step="any" value={g.point} onChange={(e) => setGrades(grades.map((x, j) => (j === i ? { ...x, point: e.target.value } : x)))} /></label>
                <Button type="button" variant="ghost" className="h-10 !text-danger" aria-label={text.common.remove} onClick={() => setGrades(grades.filter((_, j) => j !== i))}>✕</Button>
              </div>
            ))}
            {grades.length < 20 && <Button type="button" variant="secondary" className="h-9 justify-self-start" onClick={() => setGrades([...grades, { grade: '', min_percent: '', point: '' }])}>+ {s.addGrade}</Button>}
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {SPEC[k].map((f) => {
              const id = `${k}.${f.name}`;
              const locked = f.fixed !== undefined;
              if (f.kind === 'bool') {
                return (
                  <label key={f.name} htmlFor={id} className="flex items-center gap-2 text-sm sm:col-span-2">
                    <input id={id} type="checkbox" disabled={locked} checked={locked ? Boolean(f.fixed) : Boolean(vals[f.name])} onChange={(e) => setVals({ ...vals, [f.name]: e.target.checked })} />
                    {label(f.name)}{locked && <span className="text-xs text-muted">({s.locked})</span>}
                  </label>
                );
              }
              const v = locked ? String(f.fixed) : String(vals[f.name] ?? '');
              return (
                <label key={f.name} htmlFor={id} className="grid gap-1.5 text-sm">
                  <span className="text-muted">{label(f.name)}</span>
                  {f.kind === 'color'
                    ? <input id={id} type="color" value={/^#[0-9a-fA-F]{6}$/.test(v) ? v : '#4f46e5'} onChange={(e) => setVals({ ...vals, [f.name]: e.target.value })} className="h-10 w-20 rounded-xl border border-line bg-surface p-1" />
                    : <input id={id} className={input} disabled={locked} value={v} required={f.required}
                        {...(f.kind === 'text' ? { maxLength: f.maxLength, type: 'text' } : { type: 'number', min: f.min, max: f.max, step: f.kind === 'int' ? 1 : 'any' })}
                        onChange={(e) => setVals({ ...vals, [f.name]: e.target.value })} />}
                </label>
              );
            })}
            {k === 'numbering.formats' && <p className="text-xs text-muted sm:col-span-2">{s.numberingHint}</p>}
          </div>
        )}

        {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
        <Button type="submit" disabled={busy} className="justify-self-start">{busy ? text.common.saving : text.common.save}</Button>
      </form>
    </Card>
  );
}

export function SettingsPage({ text }: { text: C }) {
  const [rows, setRows] = useState<Record<string, Row> | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      const { data } = await apiFetch<{ data: Row[] }>('/settings');
      const m: Record<string, Row> = {};
      for (const k of ORDER) m[k] = { key: k, value: EMPTY[k] ?? {}, version: 0 };
      for (const r of data) m[r.key] = r;
      setRows(m); setError('');
    } catch (e) { setError(errorText(text.errors, e)); }
  }, [text]);
  useEffect(() => { void load(); }, [load]);

  return (
    <>
      <div className="page-head"><div><h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight"><IconChip name="settings" />{text.settings.title}</h1>
      <p className="mt-1 text-sm text-muted">{text.settings.intro}</p></div></div>
      {error && <Alert>{error}</Alert>}
      {!rows && !error && <SkeletonBlock label={text.common.loading} rows={5} className="mt-4" />}
      <nav aria-label={text.settings.title} className="sticky top-0 z-10 -mx-1 mt-4 flex gap-1.5 overflow-x-auto bg-bg/90 px-1 py-2 backdrop-blur" id="settings-nav">
        {[['od', text.settings.od.title], ...ORDER.map((k) => [k, text.settings.sections[k]])].map(([k, label]) => (
          <button key={k} type="button" onClick={() => document.getElementById('set-' + k)?.scrollIntoView({ behavior: 'smooth', block: 'start' })} className="h-8 shrink-0 rounded-full border border-line bg-surface px-3 text-xs font-medium text-muted hover:border-accent hover:text-fg">{label}</button>
        ))}
      </nav>
      <div className="mt-2 grid gap-4">
        <div id="set-od" className="scroll-mt-14"><OperatingDays text={text} /></div>
        {rows && ORDER.map((k) => <div key={k} id={'set-' + k} className="scroll-mt-14"><Section k={k} row={rows[k]} text={text} onSaved={load} /></div>)}
      </div>
    </>
  );
}
