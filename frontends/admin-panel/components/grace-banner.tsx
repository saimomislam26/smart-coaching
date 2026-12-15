'use client';
import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { Icon } from '@/components/ui/icon';
import { dateTime } from '@/components/platform/types';

interface PlanLite { price_bdt: number; grace?: { days: number; suspends_at: string | null; in_grace: boolean } }

/** Shown to the center owner during the grace days after the plan ended: everything still works, but it stops on the date shown. */
export function GraceBanner({ bn }: { bn: boolean }) {
  const [p, setP] = useState<PlanLite | null>(null);
  useEffect(() => { apiFetch<PlanLite>('/plan').then(setP).catch(() => setP(null)); }, []);   // not allowed for other staff: no banner for them
  if (!p?.grace?.in_grace) return null;
  const when = dateTime(p.grace.suspends_at);
  return (
    <div role="status" className="border-b border-warn/40 bg-warn/10 px-4 py-2 text-sm text-warn sm:px-6">
      <span className="inline-flex items-center gap-2"><Icon name="clock" className="h-4 w-4 shrink-0" />
        {bn ? `আপনার প্ল্যান শেষ হয়েছে। ${when} পর্যন্ত সব চালু আছে — এরপর সেন্টার সীমিত হবে। ` : `Your plan has ended. Everything works until ${when}, then the center is limited. `}
        <a className="font-medium underline" href="/center">{bn ? 'এখনই নবায়ন করুন' : 'Renew now'}</a></span>
    </div>
  );
}
