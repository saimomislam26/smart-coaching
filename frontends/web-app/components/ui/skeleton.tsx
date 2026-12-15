// Skeleton placeholders: used instead of a plain "Loading…" text. The label is read by screen readers only.
const sr = (label: string) => <span className="sr-only" aria-live="polite">{label}</span>;

export function Skel({ className = 'h-4 w-full' }: { className?: string }) {
  return <div className={`skeleton ${className}`} aria-hidden />;
}

/** A card with a few text-like lines. */
export function SkeletonBlock({ label, rows = 3, className = '' }: { label: string; rows?: number; className?: string }) {
  const w = ['w-1/3', 'w-full', 'w-5/6', 'w-2/3', 'w-4/5'];
  return (
    <div className={`rounded-2xl border border-line bg-surface p-5 ${className}`} role="status">
      {sr(label)}
      <div className="grid gap-3">{Array.from({ length: rows }, (_, i) => <Skel key={i} className={`h-4 ${w[i % w.length]}`} />)}</div>
    </div>
  );
}

/** A portal page while the session / first data loads: greeting bar, tiles, a list card. */
export function SkeletonPage({ label }: { label: string }) {
  return (
    <div className="py-6" role="status">
      {sr(label)}
      <div className="mb-6 grid gap-2"><Skel className="h-7 w-48" /><Skel className="h-4 w-72 max-w-full" /></div>
      <div className="mb-6 grid gap-3 sm:grid-cols-3">{[0, 1, 2].map((i) => <Skel key={i} className="h-24 rounded-2xl" />)}</div>
      <div className="grid gap-3 rounded-2xl border border-line bg-surface p-5">{[0, 1, 2, 3].map((i) => <Skel key={i} className="h-9" />)}</div>
    </div>
  );
}

/** Three plan-card placeholders for the landing page pricing section. */
export function SkeletonPlans({ label }: { label: string }) {
  return (
    <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3" role="status">
      {sr(label)}
      {[0, 1, 2].map((i) => <Skel key={i} className="h-72 rounded-2xl" />)}
    </div>
  );
}
