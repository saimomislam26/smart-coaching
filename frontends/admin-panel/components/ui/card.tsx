import type { ReactNode } from 'react';

export function Card({ children, className = '', lift = false }: { children: ReactNode; className?: string; lift?: boolean }) {
  return <div className={`rounded-[var(--radius-card)] border border-line bg-surface p-4 shadow-[var(--shadow-card)] sm:p-6 ${lift ? 'card-lift' : ''} ${className}`}>{children}</div>;
}

export function Badge({ children }: { children: ReactNode }) {
  return <span className="inline-flex items-center rounded-full border border-line bg-surface px-3 py-1 text-xs text-muted">{children}</span>;
}

const PILL = {
  success: 'bg-success/10 text-success ring-success/25', warn: 'bg-warn/10 text-warn ring-warn/30', danger: 'bg-danger/10 text-danger ring-danger/25',
  muted: 'bg-surface-2 text-muted ring-line', accent: 'bg-accent-soft text-accent ring-accent/25',
} as const;
export type Tone = keyof typeof PILL;

/** Coloured status pill with a dot — use instead of coloured plain text. */
export function Pill({ tone = 'muted', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${PILL[tone]}`}><span className="size-1.5 rounded-full bg-current" aria-hidden />{children}</span>;
}

const HUES = ['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#14b8a6', '#ef4444'];
/** Round initials badge; the colour is stable per name. */
export function Avatar({ name, size = 36 }: { name: string; size?: number }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '?';
  let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) % HUES.length;
  return <span aria-hidden className="inline-grid shrink-0 place-items-center rounded-full font-semibold text-white" style={{ width: size, height: size, background: HUES[h], fontSize: size * 0.38 }}>{initials}</span>;
}
