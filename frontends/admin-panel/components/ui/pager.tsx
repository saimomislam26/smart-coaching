'use client';
import { Icon } from './icon';

export interface PagerText { prev: string; next: string; page: string; of: string; showMore: string }
const sub = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));

/** Previous / Next under a list the server pages. `total` (when known) gives "Page 2 of 5"; a capped total (10,000+) just says "Page 2". */
export function Pager({ page, hasMore, total, size, capped = false, onPage, text, busy = false }: { page: number; hasMore: boolean; total?: number; size?: number; capped?: boolean; onPage: (p: number) => void; text: PagerText; busy?: boolean }) {
  if (page <= 1 && !hasMore) return null;
  const pages = total && size && !capped ? Math.max(1, Math.ceil(total / size)) : null;
  return (
    <nav aria-label={sub(text.page, { n: page })} className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm" data-pager>
      <button type="button" disabled={busy || page <= 1} onClick={() => onPage(page - 1)} className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line px-3.5 text-muted hover:text-fg disabled:opacity-40"><Icon name="chevronLeft" className="h-4 w-4" />{text.prev}</button>
      <span className="text-xs text-muted tabular-nums" aria-live="polite">{pages ? sub(text.of, { n: page, p: pages }) : sub(text.page, { n: page })}</span>
      <button type="button" disabled={busy || !hasMore} onClick={() => onPage(page + 1)} className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line px-3.5 text-muted hover:text-fg disabled:opacity-40">{text.next}<Icon name="chevron" className="h-4 w-4" /></button>
    </nav>
  );
}

/**
 * Newer / Older for long, ever-growing logs (audit trail, delivery log, payments). The server walks "after this row", so page 500 costs the same as page 1;
 * there is no total. `page` is only a counter for the person reading.
 */
export function CursorPager({ page, hasOlder, onNewer, onOlder, text, busy = false }: { page: number; hasOlder: boolean; onNewer: () => void; onOlder: () => void; text: { newer: string; older: string; page: string }; busy?: boolean }) {
  if (page <= 1 && !hasOlder) return null;
  return (
    <nav aria-label={sub(text.page, { n: page })} className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3 text-sm" data-pager>
      <button type="button" disabled={busy || page <= 1} onClick={onNewer} className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line px-3.5 text-muted hover:text-fg disabled:opacity-40"><Icon name="chevronLeft" className="h-4 w-4" />{text.newer}</button>
      <span className="text-xs text-muted tabular-nums" aria-live="polite">{sub(text.page, { n: page })}</span>
      <button type="button" disabled={busy || !hasOlder} onClick={onOlder} className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line px-3.5 text-muted hover:text-fg disabled:opacity-40">{text.older}<Icon name="chevron" className="h-4 w-4" /></button>
    </nav>
  );
}

/** For short setup lists the server returns whole (levels, classes, subjects, plans): show 10 at a time with "Show more". */
export function ShowMore({ shown, total, step = 10, onMore, label }: { shown: number; total: number; step?: number; onMore: (n: number) => void; label: string }) {
  if (total <= shown) return null;
  return <button type="button" onClick={() => onMore(shown + step)} className="mt-2 inline-flex h-9 w-full items-center justify-center rounded-full border border-line text-sm text-muted hover:text-fg">{label} ({total - shown})</button>;
}
