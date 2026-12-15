'use client';
import { useEffect, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { SkeletonPlans } from '@/components/ui/skeleton';
import { API } from '@/lib/auth-client';
import type { Landing } from '@/lib/landing';

interface Plan { code: string; name: string; name_bn?: string | null; description?: string | null; description_bn?: string | null; price_bdt: number; period_days: number; limits: Record<string, number | null>; features: string[] }

/** Plans straight from the platform's catalog, so the page always shows what is really on offer. */
export function Pricing({ t, bn }: { t: Landing['pricing']; bn: boolean }) {
  const [plans, setPlans] = useState<Plan[] | null>(null); const [failed, setFailed] = useState(false);
  useEffect(() => { fetch(`${API}/api/v1/plans`).then((r) => r.json()).then((r: { data: Plan[] }) => setPlans(r.data)).catch(() => setFailed(true)); }, []);
  const lim = (v: number | null | undefined) => (v == null ? t.unlimited : String(v));
  if (failed) return <p className="mt-8 text-sm text-muted">{t.failed}</p>;
  if (!plans) return <SkeletonPlans label={t.loading} />;
  const star = plans.find((p) => p.code === 'standard')?.code;
  return (
    <>
      <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {plans.map((p) => (
          <div key={p.code} className={`relative flex flex-col rounded-3xl border bg-surface p-6 ${p.code === star ? 'border-accent shadow-[0_20px_50px_-25px_rgba(79,70,229,.5)]' : 'border-line'}`}>
            {p.code === star && <span className="absolute -top-3 left-6 rounded-full bg-accent px-3 py-0.5 text-xs font-medium text-accent-fg">{t.popular}</span>}
            <h3 className="font-medium">{(bn && p.name_bn) || p.name}</h3>
            <p className="mt-3 flex items-baseline gap-1"><span className="text-4xl font-semibold tracking-tight">{p.price_bdt === 0 ? t.free : `৳${p.price_bdt.toLocaleString('en-US')}`}</span>{p.price_bdt > 0 && <span className="text-sm text-muted">{t.per.replace('{d}', String(p.period_days))}</span>}</p>
            {(bn ? p.description_bn : p.description) && <p className="mt-2 text-sm text-muted">{bn ? p.description_bn : p.description}</p>}
            <ul className="mt-5 grid gap-2 text-sm">
              {([['max_active_students', t.students], ['max_teachers', t.teachers], ['max_active_batches', t.batches], ['max_branches', t.branches]] as const).map(([k, l]) => (
                <li key={k} className="flex justify-between gap-3 border-b border-line/60 pb-2"><span className="text-muted">{l}</span><span className="font-medium tabular-nums">{lim(p.limits[k])}</span></li>
              ))}
              {p.features.map((f) => <li key={f} className="flex items-start gap-2"><Icon name="check" className="mt-0.5 h-4 w-4 shrink-0 text-success" />{t.features[f] ?? f}</li>)}
            </ul>
            <a href={`/register?plan=${encodeURIComponent(p.code)}`} className={`mt-6 inline-flex h-11 items-center justify-center rounded-full px-5 text-sm font-medium ${p.code === star ? 'bg-accent text-accent-fg hover:opacity-90' : 'border border-line hover:border-accent/60'} mt-auto`}>{p.price_bdt === 0 ? t.ctaFree : t.cta}</a>
          </div>
        ))}
      </div>
      <p className="mt-6 text-center text-xs text-muted">{t.note}</p>
    </>
  );
}
