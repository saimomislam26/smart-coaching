// Skeleton placeholders: used everywhere instead of a plain "Loading…" text. The label is read by screen readers only.
import type { ReactNode } from 'react';

const sr = (label: string) => <span className="sr-only" aria-live="polite">{label}</span>;

/** One shimmering bar. */
export function Skel({ className = 'h-4 w-full' }: { className?: string }) {
  return <div className={`skeleton ${className}`} aria-hidden />;
}

/** A few text-like lines (for a card / paragraph that is still loading). */
export function SkeletonBlock({ label, rows = 3, className = '' }: { label: string; rows?: number; className?: string }) {
  const w = ['w-1/3', 'w-full', 'w-5/6', 'w-2/3', 'w-4/5'];
  return (
    <div className={`rounded-2xl border border-line bg-surface p-5 ${className}`} role="status">
      {sr(label)}
      <div className="grid gap-3">{Array.from({ length: rows }, (_, i) => <Skel key={i} className={`h-4 ${w[i % w.length]}`} />)}</div>
    </div>
  );
}

/** Placeholder list rows (for <ul>/<ol> lists). */
export function SkeletonItem({ label, rows = 3 }: { label: string; rows?: number }) {
  return <>{Array.from({ length: rows }, (_, i) => <li key={i} className="py-3" role={i === 0 ? 'status' : undefined}>{i === 0 && sr(label)}<Skel className="h-9" /></li>)}</>;
}

/** Placeholder table rows (put inside <tbody>). */
export function SkeletonRows({ label, rows = 3, cols = 12 }: { label: string; rows?: number; cols?: number }) {
  return <>{Array.from({ length: rows }, (_, i) => <tr key={i}><td colSpan={cols} className="px-5 py-4">{i === 0 && sr(label)}<Skel className="h-9" /></td></tr>)}</>;
}

/** A whole page: heading bar, a row of tiles and a table-like card. Used while a screen or the session is loading. */
export function SkeletonPage({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <div className="p-4 sm:p-6" role="status">
      {sr(label)}
      <div className="mb-6 grid gap-2"><Skel className="h-7 w-48" /><Skel className="h-4 w-72 max-w-full" /></div>
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skel key={i} className="h-24 rounded-2xl" />)}</div>
      <div className="grid gap-3 rounded-2xl border border-line bg-surface p-5">{[0, 1, 2, 3, 4].map((i) => <Skel key={i} className="h-9" />)}</div>
      {children}
    </div>
  );
}
