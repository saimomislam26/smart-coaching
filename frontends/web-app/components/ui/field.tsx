import type { ComponentProps } from 'react';

export function Field({ label, id, ...p }: ComponentProps<'input'> & { label: string; id: string }) {
  return (
    <label htmlFor={id} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5 text-sm">
      <span className="text-muted">{label}</span>
      <input id={id} {...p} className="h-11 w-full min-w-0 rounded-xl border border-line bg-surface px-3.5 text-fg placeholder:text-muted/60" />
    </label>
  );
}
