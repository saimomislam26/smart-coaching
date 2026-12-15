import type { ReactNode } from 'react';

const TONE = {
  error: 'border-danger/30 bg-danger/10 text-danger',
  success: 'border-success/30 bg-success/10 text-success',
  info: 'border-line bg-surface-2 text-muted',
} as const;

export function Alert({ kind = 'error', children }: { kind?: keyof typeof TONE; children: ReactNode }) {
  return <p role={kind === 'error' ? 'alert' : 'status'} className={`mt-4 rounded-lg border px-3 py-2 text-sm ${TONE[kind]}`}>{children}</p>;
}
