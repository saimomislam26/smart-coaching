'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ApiError, myCenters, switchCenter, type CenterCard } from '@/lib/auth-client';
import { CenterCards, type CenterCardsText } from './center-cards';

const HOME: Record<string, string> = { student: '/student', teacher: '/teacher', guardian: '/guardian' };

/** "My centers": every center this login belongs to; picking one opens that center's own view. */
export function CentersList({ text, errors }: { text: CenterCardsText & { empty: string }; errors: Record<string, string> }) {
  const router = useRouter();
  const [cards, setCards] = useState<CenterCard[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => { myCenters().then(setCards).catch((e) => setError(errors[e instanceof ApiError ? e.code : 'UNKNOWN'] ?? errors.UNKNOWN)); }, [errors]);

  async function pick(c: CenterCard) {
    setError('');
    try {
      if (c.current) { const me = cards?.find((x) => x.current); router.push(HOME[me?.user_type ?? c.user_type] ?? '/'); return; }
      setBusy(c.tenant_id);
      const { user } = await switchCenter(c.tenant_id);
      router.push(HOME[user.user_type] ?? '/');
    } catch (e) { setError(errors[e instanceof ApiError ? e.code : 'UNKNOWN'] ?? errors.UNKNOWN); setBusy(null); }
  }

  if (!cards && !error) return <p className="text-sm text-muted" aria-live="polite">…</p>;
  return (
    <div>
      {error && <p role="alert" className="mb-3 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
      {cards && cards.length === 0 && <p className="text-sm text-muted">{text.empty}</p>}
      {cards && <CenterCards cards={cards} text={text} onPick={(c) => void pick(c)} busyId={busy} />}
    </div>
  );
}
