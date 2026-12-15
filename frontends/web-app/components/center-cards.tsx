'use client';
import type { CenterCard } from '@/lib/auth-client';
import { Icon } from './ui/icon';

export interface CenterCardsText { roles: Record<string, string>; current: string; children: string; open: string }

/** The centers a person belongs to, as cards: logo (or the first letter), name, what they are there, and — for a guardian — how many children. */
export function CenterCards({ cards, text, onPick, busyId }: { cards: CenterCard[]; text: CenterCardsText; onPick: (c: CenterCard) => void; busyId?: string | null }) {
  return (
    <ul className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
      {cards.map((c) => (
        <li key={c.tenant_id} className="min-w-0">
          <button
            type="button" onClick={() => onPick(c)} disabled={!!busyId}
            aria-label={`${text.open}: ${c.name}`}
            className="flex w-full items-center gap-4 rounded-2xl border border-line bg-surface p-4 text-left transition hover:border-accent hover:shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60"
          >
            {c.logo_url
              // eslint-disable-next-line @next/next/no-img-element -- short-lived signed/CDN URL; next/image optimisation does not apply
              ? <img src={c.logo_url} alt="" className="h-14 w-14 shrink-0 rounded-xl border border-line object-contain" />
              : <span aria-hidden className="grid h-14 w-14 shrink-0 place-items-center rounded-xl bg-accent-soft text-xl font-semibold text-accent">{c.name.trim().slice(0, 1)}</span>}
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{c.name}</span>
              <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                <span className="inline-flex items-center gap-1"><Icon name={c.user_type === 'guardian' ? 'users' : c.user_type === 'teacher' ? 'teacher' : 'graduation'} className="h-3.5 w-3.5" />{text.roles[c.user_type] ?? c.user_type}</span>
                {typeof c.children_count === 'number' && <span>{c.children_count} {text.children}</span>}
                {c.current && <span className="rounded-full bg-success/10 px-2 py-0.5 text-success">{text.current}</span>}
              </span>
            </span>
            <Icon name="chevron" className="h-5 w-5 text-muted" />
          </button>
        </li>
      ))}
    </ul>
  );
}
