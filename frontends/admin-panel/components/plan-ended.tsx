'use client';
import { useEffect, useState } from 'react';
import { ApiError, apiFetch, restoreSession } from '@/lib/auth-client';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { dateTime } from '@/components/platform/types';
import { SignOutButton } from './auth-gate';

interface PlanView { plan_code: string; name: string; name_bn?: string | null; price_bdt: number; period_days: number; plan_expires_at: string | null }
interface Choice { code: string; name: string; name_bn?: string | null; description?: string | null; description_bn?: string | null; price_bdt: number; period_days: number; limits: Record<string, number | null>; features: string[] }
const LIM: Record<string, [string, string]> = { max_active_students: ['active students', 'সক্রিয় শিক্ষার্থী'], max_teachers: ['teachers', 'শিক্ষক'], max_active_batches: ['open batches', 'খোলা ব্যাচ'], max_branches: ['branches', 'শাখা'], max_import_rows: ['rows per import file', 'প্রতি ইমপোর্ট ফাইলে সারি'] };
const FEAT: Record<string, [string, string]> = { portal_logins: ['Parent, student & teacher logins', 'অভিভাবক, শিক্ষার্থী ও শিক্ষকের লগইন'], waiting_list: ['Waiting lists', 'অপেক্ষমাণ তালিকা'], bulk_actions: ['Bulk actions', 'বাল্ক অ্যাকশন'], export_csv: ['CSV export', 'CSV এক্সপোর্ট'], priority_support: ['Priority support', 'অগ্রাধিকার সাপোর্ট'] };
interface Pays { available: boolean; test_mode: boolean }

const T = {
  en: {
    title: 'Your plan has ended', sub: 'Your center is paused. Nothing is lost — your students, classes and payments are all kept and come back as soon as the plan is renewed.',
    plan: 'Plan', ended: 'Ended on', price: '{n} BDT for {d} days', renew: 'Renew now', pick: 'Choose a plan and pay', upTo: 'up to', noLimit: 'unlimited', current: 'current plan', pay: 'Pay {n} BDT', renewing: 'Opening payment…', test: 'test mode',
    noPay: 'Online payment is not available right now. Please contact the platform team to renew your plan.',
    checking: 'Checking your payment…', paid: 'Payment received — opening your center…', slow: 'Your payment is still being confirmed. This page will update — you can also refresh in a minute.',
    failed: 'The payment did not go through. You can try again.', cancelled: 'The payment was cancelled. You can try again.', signOut: 'Sign out',
    ownerNote: 'Only the center owner can renew. Other staff, teachers and families cannot sign in until the plan is renewed.',
  },
  bn: {
    title: 'আপনার প্ল্যান শেষ হয়েছে', sub: 'আপনার সেন্টার সাময়িক বন্ধ আছে। কিছুই হারায়নি — শিক্ষার্থী, ক্লাস ও পেমেন্টের সব তথ্য রাখা আছে, প্ল্যান নবায়ন করলেই সব ফিরে আসবে।',
    plan: 'প্ল্যান', ended: 'শেষ হয়েছে', price: '{d} দিনের জন্য {n} টাকা', renew: 'এখনই নবায়ন করুন', pick: 'প্ল্যান বেছে পেমেন্ট করুন', upTo: 'সর্বোচ্চ', noLimit: 'সীমাহীন', current: 'বর্তমান প্ল্যান', pay: '{n} টাকা পেমেন্ট করুন', renewing: 'পেমেন্ট খোলা হচ্ছে…', test: 'টেস্ট মোড',
    noPay: 'এই মুহূর্তে অনলাইন পেমেন্ট চালু নেই। নবায়নের জন্য প্ল্যাটফর্ম টিমের সঙ্গে যোগাযোগ করুন।',
    checking: 'আপনার পেমেন্ট যাচাই করা হচ্ছে…', paid: 'পেমেন্ট পাওয়া গেছে — সেন্টার খোলা হচ্ছে…', slow: 'পেমেন্ট এখনও নিশ্চিত হচ্ছে। এই পাতা নিজেই বদলে যাবে — চাইলে এক মিনিট পর রিফ্রেশ করুন।',
    failed: 'পেমেন্ট সম্পন্ন হয়নি। আবার চেষ্টা করতে পারেন।', cancelled: 'পেমেন্ট বাতিল হয়েছে। আবার চেষ্টা করতে পারেন।', signOut: 'সাইন আউট',
    ownerNote: 'শুধু সেন্টারের মালিক নবায়ন করতে পারেন। নবায়নের আগে অন্য স্টাফ, শিক্ষক ও অভিভাবকেরা সাইন ইন করতে পারবেন না।',
  },
};

/** What the center owner sees once the plan has ended and the grace days are over: nothing but renewal (the session itself is renewal-only). */
export function PlanEnded({ bn }: { bn: boolean }) {
  const t = bn ? T.bn : T.en;
  const [plan, setPlan] = useState<PlanView | null>(null); const [pays, setPays] = useState<Pays | null>(null);
  const [plans, setPlans] = useState<Choice[]>([]); const [busy, setBusy] = useState(''); const [note, setNote] = useState<{ kind: 'error' | 'success' | 'info'; t: string } | null>(null);

  useEffect(() => { apiFetch<PlanView>('/plan').then(setPlan).catch(() => setPlan(null)); apiFetch<Pays>('/plan/payments').then(setPays).catch(() => setPays(null)); apiFetch<{ data: Choice[] }>('/plans').then((r) => setPlans(r.data.filter((x) => x.price_bdt > 0))).catch(() => setPlans([])); }, []);

  // Back from the payment page: the gateway confirms in the background, so ask for a fresh session until the lock is gone.
  useEffect(() => {
    const url = new URL(window.location.href); const r = url.searchParams.get('plan_payment');
    if (!r) return;
    url.searchParams.delete('plan_payment'); window.history.replaceState(null, '', url);
    if (r === 'failed') { setNote({ kind: 'error', t: t.failed }); return; }
    if (r === 'cancelled') { setNote({ kind: 'info', t: t.cancelled }); return; }
    setNote({ kind: 'info', t: t.checking });
    let alive = true;
    (async () => {
      for (let i = 0; i < 20 && alive; i++) {
        const s = await restoreSession();
        if (s && !s.lapsed) { setNote({ kind: 'success', t: t.paid }); window.location.reload(); return; }
        await new Promise((res) => setTimeout(res, 3000));
      }
      if (alive) setNote({ kind: 'info', t: t.slow });
    })();
    return () => { alive = false; };
  }, [t]);

  async function renew(code: string) {
    setBusy(code); setNote(null);
    try { const r = await apiFetch<{ redirect_url: string }>('/plan/payments/initiate', { method: 'POST', body: { plan_code: code } }); window.location.assign(r.redirect_url); }
    catch (e) { setNote({ kind: 'error', t: e instanceof ApiError ? e.message : 'Error' }); setBusy(''); }
  }

  return (
    <main className="mx-auto grid min-h-screen max-w-xl content-center gap-4 px-4 py-10">
      <div className="flex justify-end"><SignOutButton label={t.signOut} /></div>
      <Card>
        <div className="flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-full bg-warn/15 text-warn"><Icon name="clock" className="h-5 w-5" /></span>
          <h1 className="text-xl font-semibold">{t.title}</h1></div>
        <p className="mt-3 text-sm text-muted">{t.sub}</p>
        {plan && (
          <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
            <dt className="text-muted">{t.plan}</dt><dd className="font-medium">{(bn && plan.name_bn) || plan.name}{plan.price_bdt > 0 && <span className="ml-2 font-normal text-muted">{t.price.replace('{n}', String(plan.price_bdt)).replace('{d}', String(plan.period_days))}</span>}</dd>
            <dt className="text-muted">{t.ended}</dt><dd>{dateTime(plan.plan_expires_at)}</dd>
          </dl>
        )}
        {note && <Alert kind={note.kind}>{note.t}</Alert>}
        <div className="mt-5">
          {pays?.available && plans.length > 0 ? (
            <>
              <h2 className="text-sm font-medium">{t.pick}{pays.test_mode ? ` (${t.test})` : ''}</h2>
              <ul className="mt-2 grid gap-2">
                {plans.map((c) => {
                  const mine = plan?.plan_code === c.code;
                  return (
                    <li key={c.code} className={`flex flex-wrap items-start justify-between gap-3 rounded-lg border px-3 py-3 ${mine ? 'border-accent' : 'border-line'}`}>
                      <span className="min-w-0 flex-1 text-sm"><span className="font-medium">{(bn && c.name_bn) || c.name}</span>{mine && <span className="ml-2 text-xs text-accent">{t.current}</span>}
                        <span className="block text-xs text-muted">{t.price.replace('{n}', String(c.price_bdt)).replace('{d}', String(c.period_days))}</span>
                        <span className="mt-2 block text-xs text-muted">{Object.keys(LIM).map((k) => `${c.limits[k] == null ? t.noLimit : c.limits[k]} ${LIM[k][bn ? 1 : 0]}`).join(' · ')}</span>
                        {c.features.length > 0 && <span className="mt-1 flex flex-wrap gap-1">{c.features.map((x) => <span key={x} className="rounded-full bg-surface-2 px-2 py-0.5 text-xs">✓ {FEAT[x]?.[bn ? 1 : 0] ?? x}</span>)}</span>}</span>
                      <Button type="button" disabled={!!busy} onClick={() => void renew(c.code)}>{busy === c.code ? t.renewing : mine ? t.renew : t.pay.replace('{n}', String(c.price_bdt))}</Button>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : pays && <p className="text-sm text-muted">{t.noPay}</p>}
        </div>
        <p className="mt-4 text-xs text-muted">{t.ownerNote}</p>
      </Card>
    </main>
  );
}
