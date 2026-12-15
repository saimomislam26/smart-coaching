'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { input, type Paged } from './common';

export interface PickItem { id: string; name: string }

/**
 * A search-as-you-type picker for a list that can grow (teachers, batches, classes). Click or type in the box and the matches appear right below it;
 * it never loads the whole list: the first 20 come from the server and typing asks the server for the matches (`?q=`), so it stays quick with thousands of rows.
 * A visually hidden `<select>` keeps the given `id` in step with the choice, so forms and tests that address it keep working.
 */
export function PickSelect({ id, label, path, value, onChange, empty, searchLabel, className = input, items }: {
  id?: string; label: string; path: string; value: string; onChange: (id: string, item: PickItem | null) => void; empty: string; searchLabel: string; className?: string; items?: PickItem[];
}) {
  const [q, setQ] = useState(''); const [list, setList] = useState<PickItem[]>(items ?? []); const picked = useRef<PickItem | null>(null);
  const [open, setOpen] = useState(false); const [active, setActive] = useState(0); const [loading, setLoading] = useState(false);
  const listId = useId(); const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setLoading(true);
    const h = setTimeout(() => {
      const url = `${path}${path.includes('?') ? '&' : '?'}limit=20${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}`;
      apiFetch<Paged<PickItem & { display_name?: string; code?: string }>>(url)
        .then((r) => { setList(r.data.map((x) => ({ id: x.id, name: `${x.name ?? x.display_name ?? ''}${x.code ? ` (${x.code})` : ''}` }))); setActive(0); })
        .catch(() => setList([])).finally(() => setLoading(false));
    }, q ? 250 : 0);
    return () => clearTimeout(h);
  }, [q, path]);
  // the selected item may be outside the fetched 20: keep its name so the box can show it
  useEffect(() => { if (value) { const f = list.find((x) => x.id === value); if (f) picked.current = f; } else picked.current = null; }, [value, list]);
  useEffect(() => {                                                 // a click anywhere else closes the list
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) { setOpen(false); setQ(''); } };
    document.addEventListener('mousedown', away); return () => document.removeEventListener('mousedown', away);
  }, [open]);

  const shown = value && picked.current && !list.some((x) => x.id === value) ? [picked.current, ...list] : list;
  const current = value ? (picked.current?.name ?? shown.find((x) => x.id === value)?.name ?? '') : '';
  const bn = typeof document !== 'undefined' && document.documentElement.lang === 'bn';
  const choose = (it: PickItem | null) => { picked.current = it; onChange(it?.id ?? '', it); setOpen(false); setQ(''); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) setOpen(true); else setActive((a) => Math.min(a + 1, shown.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === 'Enter' && open) { e.preventDefault(); if (shown[active]) choose(shown[active]); }
    else if (e.key === 'Escape' || e.key === 'Tab') { setOpen(false); setQ(''); }
  };

  return (
    <div ref={box} className="relative min-w-0">
      <input
        type="text" role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list" aria-label={label} autoComplete="off"
        placeholder={current || empty || searchLabel} title={searchLabel}
        className={`${input} w-full ${className.includes('h-11') ? 'h-11' : ''} ${current && !open ? 'placeholder:text-fg' : ''}`}
        value={open ? q : current} onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onChange={(e) => { setOpen(true); setQ(e.target.value); }} onKeyDown={onKey}
      />
      {open && (
        <ul id={listId} role="listbox" aria-label={label} className="absolute left-0 right-0 z-30 mt-1 max-h-60 overflow-auto rounded-xl border border-line bg-surface py-1 text-sm shadow-lg">
          {value && <li role="option" aria-selected={false} onMouseDown={(e) => { e.preventDefault(); choose(null); }} className="cursor-pointer px-3 py-2 text-muted hover:bg-line/40">{empty}</li>}
          {shown.map((x, i) => (
            <li key={x.id} role="option" aria-selected={x.id === value} onMouseDown={(e) => { e.preventDefault(); choose(x); }} onMouseEnter={() => setActive(i)}
              className={`cursor-pointer px-3 py-2 ${i === active ? 'bg-accent/10' : ''} ${x.id === value ? 'font-medium text-accent' : ''}`}>{x.name}</li>
          ))}
          {!loading && shown.length === 0 && <li className="px-3 py-2 text-muted">{bn ? 'কোনো মিল নেই।' : 'No match.'}</li>}
          {loading && shown.length === 0 && <li className="px-3 py-2" aria-busy="true"><div className="skeleton h-5" /></li>}
        </ul>
      )}
      <select id={id} aria-label={label} tabIndex={-1} aria-hidden className="sr-only" value={value} onChange={(e) => { const it = shown.find((x) => x.id === e.target.value) ?? null; choose(it); }}>
        <option value="">{empty}</option>
        {shown.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
    </div>
  );
}
