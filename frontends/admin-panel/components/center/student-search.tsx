'use client';
import { useEffect, useId, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { input, type Paged } from './common';

export interface FoundStudent { id: string; name: string; student_code: string }

/** Pick one student by typing a name, code or phone. The server searches (8 results at a time), so it stays fast with a million students
 *  and the screen never loads a long drop-down. */
export function StudentSearch({ id, label, placeholder, status = 'active', value, onPick, chooseLabel, noneLabel }: {
  id?: string; label: string; placeholder: string; status?: string; value: FoundStudent | null; onPick: (s: FoundStudent | null) => void; chooseLabel: string; noneLabel: string;
}) {
  const auto = useId(); const fid = id ?? auto;
  const [q, setQ] = useState(''); const [found, setFound] = useState<FoundStudent[] | null>(null);
  useEffect(() => {
    if (q.trim().length < 2) { setFound(null); return; }
    const h = setTimeout(() => { apiFetch<Paged<FoundStudent>>(`/students?status=${status}&limit=8&q=${encodeURIComponent(q.trim())}`).then((r) => setFound(r.data)).catch(() => setFound([])); }, 250);
    return () => clearTimeout(h);
  }, [q, status]);
  return (
    <div className="grid gap-1.5 text-sm">
      <label htmlFor={fid} className="text-muted">{label}</label>
      {value ? (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-2" id={`${fid}-picked`}>
          <span><span className="font-medium">{value.name}</span> <span className="font-mono text-xs text-muted">{value.student_code}</span></span>
          <button type="button" className="text-xs text-accent hover:underline" onClick={() => { onPick(null); setQ(''); }}>{chooseLabel}</button>
        </div>
      ) : (
        <div className="relative">
          <input id={fid} className={`${input} h-11 w-full`} placeholder={placeholder} autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} />
          {found && (
            <ul className="absolute z-10 mt-1 max-h-64 w-full overflow-auto rounded-xl border border-line bg-surface p-1 shadow-lg" role="listbox" aria-label={label}>
              {found.map((s) => <li key={s.id}><button type="button" role="option" aria-selected="false" className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left hover:bg-surface-2" onClick={() => { onPick(s); setFound(null); }}><span>{s.name}</span><span className="font-mono text-xs text-muted">{s.student_code}</span></button></li>)}
              {found.length === 0 && <li className="px-3 py-2 text-muted">{noneLabel}</li>}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
