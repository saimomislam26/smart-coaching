'use client';
import { Icon } from './icon';

export interface PagerText { prev: string; next: string; page: string; showing?: string }
const sub = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));

/** Previous / Next for a list that the server pages (the server never counts or loads the whole list). Hidden when everything fits on one page. */
export function Pager({ page, hasMore, onPage, text, busy = false, shown }: { page: number; hasMore: boolean; onPage: (p: number) => void; text: PagerText; busy?: boolean; shown?: [number, number] }) {
  if (page <= 1 && !hasMore) return null;
  return (
    <nav aria-label={sub(text.page, { n: page })} className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm" data-pager>
      <button type="button" disabled={busy || page <= 1} onClick={() => onPage(page - 1)} className="inline-flex h-10 items-center gap-1.5 rounded-full border border-line px-4 text-muted hover:text-fg disabled:opacity-40"><Icon name="chevronLeft" className="h-4 w-4" />{text.prev}</button>
      <span className="text-xs text-muted tabular-nums" aria-live="polite">{shown && text.showing ? sub(text.showing, { a: shown[0], b: shown[1] }) : sub(text.page, { n: page })}</span>
      <button type="button" disabled={busy || !hasMore} onClick={() => onPage(page + 1)} className="inline-flex h-10 items-center gap-1.5 rounded-full border border-line px-4 text-muted hover:text-fg disabled:opacity-40">{text.next}<Icon name="chevron" className="h-4 w-4" /></button>
    </nav>
  );
}

/** "Show more" for a feed (notifications, an attendance sheet): the next block is appended, nothing else is reloaded. */
export function ShowMore({ hasMore, onMore, label, busy = false }: { hasMore: boolean; onMore: () => void; label: string; busy?: boolean }) {
  if (!hasMore) return null;
  return <button type="button" disabled={busy} onClick={onMore} className="mt-3 inline-flex h-10 w-full items-center justify-center rounded-full border border-line text-sm text-muted hover:text-fg disabled:opacity-50">{label}</button>;
}
