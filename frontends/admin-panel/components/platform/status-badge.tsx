const TONE: Record<string, string> = {
  pending: 'border-warn/40 bg-warn/10 text-warn',
  active: 'border-success/40 bg-success/10 text-success',
  suspended: 'border-danger/40 bg-danger/10 text-danger',
  closed: 'border-line bg-surface-2 text-muted',
};

export function StatusBadge({ status, label }: { status: string; label: string }) {
  return <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-medium ${TONE[status] ?? TONE.closed}`}>{label}</span>;
}
