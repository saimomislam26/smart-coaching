'use client';
import { useEffect, useRef, type ReactNode } from 'react';

/** "⋯" overflow menu for row actions. Items are plain buttons; it closes on outside click, Escape or after choosing one. */
export function RowMenu({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: Event) => { const d = ref.current; if (d?.open && !(e.target instanceof Node && d.contains(e.target))) d.open = false; };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && ref.current) ref.current.open = false; };
    document.addEventListener('click', close); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('click', close); document.removeEventListener('keydown', esc); };
  }, []);
  return (
    <details ref={ref} className="row-menu relative inline-block text-left">
      <summary aria-label={label} title={label} className="grid h-8 w-9 cursor-pointer list-none place-items-center rounded-full border border-line text-muted transition-colors hover:bg-surface-2 hover:text-fg [&::-webkit-details-marker]:hidden">
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
      </summary>
      <div onClick={() => { if (ref.current) ref.current.open = false; }} className="absolute right-0 z-20 mt-1 grid min-w-44 gap-0.5 rounded-xl border border-line bg-surface p-1.5 shadow-[var(--shadow-lift)] [&>button]:h-9 [&>button]:w-full [&>button]:justify-start [&>button]:rounded-lg [&>button]:px-3 [&>button]:text-left">
        {children}
      </div>
    </details>
  );
}
