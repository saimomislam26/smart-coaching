'use client';
import { useEffect, useState } from 'react';
import { ApiError, apiFetch } from '@/lib/auth-client';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

const T = {
  en: { title: 'Grace period after a plan ends', sub: 'How many days a center keeps working after its plan end date, before it is suspended. During the grace days the owner sees a renew banner. 0 = suspend at the exact end moment. Applies to every center.', days: 'Grace days (0–60)', save: 'Save', saving: 'Saving…', saved: 'Saved — the next check uses this.', bad: 'Enter a whole number from 0 to 60.' },
  bn: { title: 'প্ল্যান শেষের পর গ্রেস পিরিয়ড', sub: 'প্ল্যান শেষ হওয়ার পর স্থগিত করার আগে সেন্টার কত দিন চালু থাকবে। গ্রেস দিনগুলোতে মালিক নবায়নের ব্যানার দেখেন। ০ = শেষ মুহূর্তেই স্থগিত। সব সেন্টারের জন্য প্রযোজ্য।', days: 'গ্রেস দিন (০–৬০)', save: 'সংরক্ষণ', saving: 'সংরক্ষণ হচ্ছে…', saved: 'সংরক্ষিত — পরের যাচাই থেকে কার্যকর।', bad: '০ থেকে ৬০ এর মধ্যে একটি পূর্ণ সংখ্যা দিন।' },
};

/** Platform owner decides the grace period (days a center keeps working after its plan ended). */
export function GraceCard({ bn }: { bn: boolean }) {
  const t = bn ? T.bn : T.en;
  const [v, setV] = useState(''); const [busy, setBusy] = useState(false); const [note, setNote] = useState<{ ok: boolean; t: string } | null>(null);
  useEffect(() => { apiFetch<{ plan_grace_days: number }>('/platform/settings').then((r) => setV(String(r.plan_grace_days))).catch(() => undefined); }, []);
  async function save() {
    const n = Number(v);
    if (!/^\d{1,2}$/.test(v.trim()) || n > 60) { setNote({ ok: false, t: t.bad }); return; }
    setBusy(true); setNote(null);
    try { await apiFetch('/platform/settings', { method: 'PUT', body: { plan_grace_days: n } }); setNote({ ok: true, t: t.saved }); }
    catch (e) { setNote({ ok: false, t: e instanceof ApiError ? e.message : 'Error' }); } finally { setBusy(false); }
  }
  return (
    <Card className="mb-6">
      <h2 className="font-medium">{t.title}</h2>
      <p className="mt-1 text-sm text-muted">{t.sub}</p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm"><span className="text-muted">{t.days}</span>
          <input inputMode="numeric" value={v} onChange={(e) => setV(e.target.value)} className="h-10 w-28 rounded-lg border border-line bg-surface px-3" /></label>
        <Button type="button" disabled={busy || v === ''} onClick={() => void save()}>{busy ? t.saving : t.save}</Button>
      </div>
      {note && <Alert kind={note.ok ? 'success' : 'error'}>{note.t}</Alert>}
    </Card>
  );
}
