import type { Landing } from '@/lib/landing';

/** A drawn, clearly-labelled "sample" of the center dashboard for the hero (no screenshots to keep in sync). */
export function HeroPreview({ p }: { p: Landing['preview'] }) {
  const bars = [62, 74, 70, 88, 92, 81, 95];
  return (
    <div className="rise relative mx-auto mt-14 max-w-4xl [animation-delay:300ms]" aria-hidden>
      <div className="absolute -inset-x-6 -top-6 bottom-0 -z-10 rounded-[2rem] bg-gradient-to-b from-accent-soft to-transparent opacity-80 blur-2xl" />
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-[0_30px_80px_-30px_rgba(79,70,229,.35)]">
        <div className="flex items-center gap-2 border-b border-line bg-surface-2 px-4 py-2.5">
          <span className="h-2.5 w-2.5 rounded-full bg-danger/60" /><span className="h-2.5 w-2.5 rounded-full bg-warn/60" /><span className="h-2.5 w-2.5 rounded-full bg-success/60" />
          <span className="ml-3 truncate text-xs text-muted">{p.label}</span>
          <span className="ml-auto rounded-full border border-line px-2 py-0.5 text-[10px] uppercase tracking-wide text-muted">{p.sample}</span>
        </div>
        <div className="grid gap-4 p-4 text-left sm:grid-cols-5 sm:p-5">
          <div className="sm:col-span-3">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {p.tiles.map(([k, v]) => (
                <div key={k} className="rounded-xl border border-line bg-bg p-3"><p className="text-[11px] text-muted">{k}</p><p className="mt-1 text-xl font-semibold tabular-nums">{v}</p></div>
              ))}
            </div>
            <div className="mt-3 rounded-xl border border-line bg-bg p-3">
              <p className="text-[11px] text-muted">{p.weekly}</p>
              <div className="mt-3 flex h-24 items-end gap-2">
                {bars.map((h, i) => <span key={i} className="flex-1 rounded-t-md bg-accent/80" style={{ height: `${h}%`, opacity: 0.45 + h / 180 }} />)}
              </div>
            </div>
          </div>
          <div className="rounded-xl border border-line bg-bg p-3 sm:col-span-2">
            <p className="text-[11px] text-muted">{p.today}</p>
            <ul className="mt-2 divide-y divide-line">
              {p.classes.map(([time, name, room], i) => (
                <li key={name} className="flex items-center justify-between gap-2 py-2.5 text-sm">
                  <span className="min-w-0"><span className="block truncate font-medium">{name}</span><span className="text-xs text-muted">{time} · {room}</span></span>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${i === 0 ? 'bg-success/15 text-success' : 'bg-accent-soft text-accent'}`}>{i === 0 ? p.paid : p.due}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
