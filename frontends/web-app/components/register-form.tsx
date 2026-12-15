'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ApiError, getPlans, registerCenter, signupPayment, type PlanInfo, type RegisterResult } from '@/lib/auth-client';
import { Button } from './ui/button';
import { Field } from './ui/field';

export type RegisterText = typeof import('@/lib/i18n').dictionaries.en.register;
type Kind = 'coaching_center' | 'solo_tutor';

const ADMIN_URL = process.env.NEXT_PUBLIC_ADMIN_URL ?? 'http://localhost:3100';
const SLUG = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/g, '');
const digits = (s: string) => s.replace(/[^\d]/g, '');
const validPhone = (s: string) => /^(?:88)?01[3-9]\d{8}$/.test(digits(s));   // Bangladesh mobile, with or without +88
const strongPassword = (s: string) => s.length >= 8 && /[A-Za-z]/.test(s) && /\d/.test(s);

function Choice({ label, items, value, onChange }: { label: string; items: string[][]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <fieldset className="grid gap-2 text-sm">
      <legend className="mb-1 text-muted">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {items.map(([k, name]) => {
          const on = value.includes(k);
          return (
            <label key={k} className={`flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 ${on ? 'border-accent bg-accent-soft text-accent' : 'border-line text-muted'}`}>
              <input type="checkbox" className="sr-only" checked={on} onChange={() => onChange(on ? value.filter((x) => x !== k) : [...value, k])} />
              <span aria-hidden>{on ? '✓' : '+'}</span>{name}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Registration wizard: 4 short steps, each validated before moving on; one request at the end. */
export function RegisterForm({ text, locale = 'bn' }: { text: RegisterText; locale?: 'bn' | 'en' }) {
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<RegisterResult | null>(null);
  const [f, setF] = useState({
    type: 'coaching_center' as Kind, name: '', slug: '', phone: '', district: '', line1: '',
    models: [] as string[], mediums: [] as string[], curricula: [] as string[],
    owner: '', ownerPhone: '', email: '', pw: '', plan: (typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('plan')) || 'trial', starter: false,
  });
  const [plans, setPlans] = useState<PlanInfo[] | null>(null);
  const [plansError, setPlansError] = useState(false);
  const loadPlans = () => { setPlansError(false); getPlans().then(setPlans).catch(() => setPlansError(true)); };
  useEffect(() => { if (step === 3 && !plans) loadPlans(); }, [step]); // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = plans?.find((p) => p.code === f.plan);
  // names and descriptions are set by the platform team (any plan, any wording); the fixed texts are only a fallback
  const pname = (p: PlanInfo) => (locale === 'bn' ? p.name_bn || p.name : p.name) || text.planNames[p.code] || p.code;
  const pdesc = (p: PlanInfo) => (locale === 'bn' ? p.description_bn || p.description : p.description) || text.planBlurb[p.code] || '';
  const set = (patch: Partial<typeof f>) => { setF({ ...f, ...patch }); setError(''); };
  const solo = f.type === 'solo_tutor';
  const effectiveSlug = (f.slug.trim() || slugify(f.name)).toLowerCase();

  /** Returns the message for the first problem on a step, or '' when it can proceed. */
  function problem(s: number): string {
    if (s === 1) {
      if (f.name.trim().length < 2) return text.fixName;
      if (!SLUG.test(effectiveSlug)) return text.fixCode;
    }
    if (s === 3 && !plans) return plansError ? text.plansFailed : '…';          // cannot continue without knowing the plans
    if (s === 4) {
      if (f.owner.trim().length < 2) return text.fixOwner;
      if (!validPhone(f.ownerPhone)) return text.fixPhone;
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) return text.fixEmail;
      if (!strongPassword(f.pw)) return text.fixPassword;
    }
    return '';
  }
  const next = () => { const p = problem(step); if (p) setError(p); else { setError(''); setStep(step + 1); } };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (step < 4) return next();
    const p = problem(4); if (p) { setError(p); return; }
    setBusy(true); setError('');
    try {
      const result = await registerCenter({
        tenant_type: f.type, name: f.name.trim(), ...(f.slug.trim() ? { slug: f.slug.trim().toLowerCase() } : {}),
        ...(f.phone.trim() ? { phone: f.phone.trim() } : {}),
        ...(f.district.trim() || f.line1.trim() ? { address: { ...(f.district.trim() ? { district: f.district.trim() } : {}), ...(f.line1.trim() ? { line1: f.line1.trim() } : {}) } } : {}),
        business_models: f.models, mediums: f.mediums, curricula: f.curricula, plan_code: f.plan, default_locale: locale, ...(f.starter ? { starter_template: 'nctb' } : {}),
        owner: { display_name: f.owner.trim(), phone: f.ownerPhone.trim(), email: f.email.trim(), password: f.pw },
      });
      if (result.payment?.redirect_url) { window.location.href = result.payment.redirect_url; return; }   // on to SSLCommerz; it sends the person back to /register/payment
      setDone(result);
    } catch (err) {
      const code = err instanceof ApiError ? err.code : 'UNKNOWN';
      setError(text.errors[code] ?? text.errors.UNKNOWN);
      if (code === 'SLUG_TAKEN') setStep(1);              // take the person to the field they must change
    } finally { setBusy(false); }
  }

  if (done) {
    return (
      <div className="mt-6 grid gap-4">
        <h2 className="text-lg font-semibold">{text.doneTitle}</h2>
        {done.next !== 'await_payment' && <p role="status" className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-sm text-success">{done.next === 'login' ? text.doneActive : text.donePending}</p>}
        <p className="text-sm text-muted">{text.code}: <b className="text-fg">{done.tenant.slug}</b></p>
        <p className="text-sm text-muted">{text.planLine}: <b className="text-fg">{text.planNames[done.tenant.plan_code ?? ''] ?? done.tenant.plan_code}</b>{done.tenant.plan_expires_at && <> — {text.endsOn} <b className="text-fg">{new Date(done.tenant.plan_expires_at).toLocaleString(locale === 'bn' ? 'bn-BD' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</b></>}</p>
        {done.next === 'await_payment' && <div className="grid gap-2"><p className="text-sm">{text.pay.notStarted}</p><Button type="button" disabled={busy} onClick={() => { setBusy(true); void signupPayment(done.tenant.id).then((r) => { window.location.href = r.redirect_url; }).catch((e) => { setError(text.errors[e instanceof ApiError ? e.code : 'UNKNOWN'] ?? text.errors.UNKNOWN); setBusy(false); }); }}>{text.pay.tryAgain}</Button>{error && <p role="alert" className="text-sm text-danger">{error}</p>}</div>}
        {done.next === 'login' && <a href={`${ADMIN_URL}/login`} className="text-sm text-accent hover:underline">{text.adminLink} →</a>}
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="mt-6 grid gap-5" noValidate>
      <div aria-label={`${text.stepOf} ${step + 1} ${text.of} ${text.steps.length}`}>
        <ol className="flex gap-1.5" aria-hidden>
          {text.steps.map((s, i) => <li key={s} className={`h-1.5 flex-1 rounded-full ${i <= step ? 'bg-accent' : 'bg-line'}`} />)}
        </ol>
        <p className="mt-2 text-xs text-muted">{text.stepOf} {step + 1} {text.of} {text.steps.length} · {text.steps[step]}</p>
      </div>

      {step === 0 && (
        <fieldset className="grid gap-3">
          <legend className="mb-2 text-base font-medium">{text.typeTitle}</legend>
          {([['coaching_center', text.center, text.typeCenter], ['solo_tutor', text.solo, text.typeSolo]] as const).map(([v, label, hint]) => (
            <label key={v} className="cursor-pointer">
              <input type="radio" name="type" value={v} checked={f.type === v} onChange={() => set({ type: v, models: f.models.filter((m) => v === 'coaching_center' || m !== 'multi_branch') })} className="peer sr-only" />
              <span className="grid gap-0.5 rounded-xl border border-line p-4 peer-checked:border-accent peer-checked:bg-accent-soft peer-focus-visible:outline-2">
                <span className="font-medium">{label}</span><span className="text-sm text-muted">{hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
      )}

      {step === 1 && (
        <div className="grid gap-4">
          <h2 className="text-base font-medium">{solo ? text.soloTitle : text.centerTitle}</h2>
          <Field id="name" label={text.name} value={f.name} onChange={(e) => set({ name: e.target.value })} autoFocus required />
          <Field id="slug" label={text.slug} placeholder={text.slugHint} value={f.slug} onChange={(e) => set({ slug: e.target.value })} />
          <p className="-mt-2 text-xs text-muted">{text.reviewCode}: <b className="text-fg">{effectiveSlug || '—'}</b>{!f.slug.trim() && ` (${text.autoCode})`}</p>
          <Field id="cphone" label={text.centerPhone} value={f.phone} onChange={(e) => set({ phone: e.target.value })} inputMode="tel" />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="district" label={text.district} value={f.district} onChange={(e) => set({ district: e.target.value })} />
            <Field id="line1" label={text.address} value={f.line1} onChange={(e) => set({ line1: e.target.value })} />
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="grid gap-5">
          <h2 className="text-base font-medium">{text.teachTitle}</h2>
          <p className="-mt-3 text-sm text-muted">{text.pickAny}</p>
          <Choice label={text.models} items={text.modelItems.filter(([k]) => !solo || k !== 'multi_branch')} value={f.models} onChange={(v) => set({ models: v })} />
          <Choice label={text.mediums} items={text.mediumItems} value={f.mediums} onChange={(v) => set({ mediums: v })} />
          <Choice label={text.curricula} items={text.curriculumItems} value={f.curricula} onChange={(v) => set({ curricula: v })} />
          {(
            <label className="flex items-start gap-3 rounded-xl border border-line bg-surface-2 p-4 text-sm">
              <input type="checkbox" className="mt-1" checked={f.starter} onChange={(e) => set({ starter: e.target.checked })} />
              <span><b className="block text-fg">{text.starterTitle}</b><span className="text-muted">{text.starterBody}</span></span>
            </label>
          )}
        </div>
      )}

      {step === 3 && (
        <div className="grid gap-4">
          <h2 className="text-base font-medium">{text.planTitle}</h2>
          <p className="-mt-3 text-sm text-muted">{text.planSub}</p>
          {!plans && !plansError && <p className="text-sm text-muted" aria-live="polite">…</p>}
          {plansError && (
            <div className="grid gap-2"><p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{text.plansFailed}</p>
              <Button type="button" variant="secondary" onClick={loadPlans} className="justify-self-start">{text.retry}</Button></div>
          )}
          <fieldset className="grid gap-3">
            <legend className="sr-only">{text.planTitle}</legend>
            {plans?.map((p) => (
              <label key={p.code} className="cursor-pointer">
                <input type="radio" name="plan" value={p.code} checked={f.plan === p.code} onChange={() => set({ plan: p.code })} className="peer sr-only" />
                <span className="flex items-center justify-between gap-3 rounded-xl border border-line p-4 peer-checked:border-accent peer-checked:bg-accent-soft peer-focus-visible:outline-2">
                  <span className="min-w-0"><span className="block font-medium">{pname(p)}</span>
                    <span className="block text-sm text-muted">{text.forDays.replace('{n}', String(p.period_days))}{pdesc(p) ? ` · ${pdesc(p)}` : ''}</span>
                    {p.limits && (
                      <span className="mt-1 block text-xs text-muted">
                        {[['students', p.limits.max_active_students], ['teachers', p.limits.max_teachers], ['batches', p.limits.max_active_batches], ['branches', p.limits.max_branches]]
                          .map(([k, v]) => `${v === null ? text.unlimited : v} ${text.planLimits[k as string]}`).join(' · ')}
                      </span>
                    )}
                    {p.features && (
                      <span className="mt-1.5 flex flex-wrap gap-1">
                        {p.features.map((x) => <span key={x} className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] text-muted">{text.planFeatures[x] ?? x}</span>)}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-right text-lg font-semibold tabular-nums">{p.price_bdt === 0 ? text.free : `৳${p.price_bdt}`}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {chosen && chosen.price_bdt > 0 && <p className="rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-sm text-warn">{text.demoPay}</p>}
          <p className="text-xs text-muted">{text.endsAuto}</p>
        </div>
      )}

      {step === 4 && (
        <div className="grid gap-4">
          <h2 className="text-base font-medium">{text.accountTitle}</h2>
          <Field id="owner" label={text.ownerName} value={f.owner} onChange={(e) => set({ owner: e.target.value })} autoComplete="name" autoFocus required />
          <Field id="phone" label={text.phone} value={f.ownerPhone} onChange={(e) => set({ ownerPhone: e.target.value })} inputMode="tel" autoComplete="tel" required />
          <Field id="email" type="email" label={text.email} value={f.email} onChange={(e) => set({ email: e.target.value })} autoComplete="email" required />
          <Field id="pw" type="password" label={text.password} placeholder={text.passwordHint} value={f.pw} onChange={(e) => set({ pw: e.target.value })} autoComplete="new-password" required />
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-xl bg-surface-2 p-3 text-sm">
            <dt className="text-muted">{text.reviewType}</dt><dd>{solo ? text.solo : text.center}</dd>
            <dt className="text-muted">{text.reviewName}</dt><dd>{f.name.trim()}</dd>
            <dt className="text-muted">{text.reviewCode}</dt><dd className="font-mono">{effectiveSlug}</dd>
            <dt className="text-muted">{text.pickedPlan}</dt><dd>{chosen ? pname(chosen) : (text.planNames[f.plan] ?? f.plan)}{chosen ? ` · ${chosen.price_bdt === 0 ? text.free : `৳${chosen.price_bdt}`} ${text.forDays.replace('{n}', String(chosen.period_days))}` : ''}</dd>
          </dl>
          <p className="text-xs text-muted">{text.emailNote}</p>
        </div>
      )}

      {error && <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}

      <div className="flex gap-2">
        {step > 0 && <Button type="button" variant="secondary" onClick={() => { setError(''); setStep(step - 1); }} disabled={busy}>{text.back}</Button>}
        {step < 4
          ? <Button type="button" onClick={next} disabled={step === 3 && !plans} className="flex-1">{text.next}</Button>
          : <Button type="submit" disabled={busy} className="flex-1">{busy ? text.submitting : text.submit}</Button>}
      </div>
      <p className="text-center text-sm text-muted">{text.haveAccount} <Link href="/login" className="inline-block py-2 text-accent hover:underline">{text.signIn}</Link></p>
    </form>
  );
}
