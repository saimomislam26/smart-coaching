import { getT } from '@/lib/i18n';
import { SiteFooter, SiteHeader } from '@/components/site-header';
import { ButtonLink } from '@/components/ui/button';
import { Badge, Card } from '@/components/ui/card';
import { getHint, portalFor } from '@/lib/hint';
import { Icon, IconChip, type IconName } from '@/components/ui/icon';
import { LANDING } from '@/lib/landing';
const ADMIN_URL = process.env.NEXT_PUBLIC_ADMIN_URL ?? 'http://localhost:3100';
import { HeroPreview } from '@/components/landing/hero-preview';
import { RoleTabs } from '@/components/landing/role-tabs';
import { Pricing } from '@/components/landing/pricing';

export default async function Home() {
  const { t, locale } = await getT();
  const L = LANDING[locale === 'bn' ? 'bn' : 'en'];
  const hint = await getHint();
  const portal = hint ? portalFor(hint) : null;
  return (
    <>
      <SiteHeader />
      <main>
        {/* Hero */}
        <section className="relative overflow-hidden">
          <div className="bg-grid absolute inset-0 -z-10 opacity-60" aria-hidden />
          <div className="mx-auto max-w-4xl px-5 pb-24 pt-20 text-center sm:pt-28">
            <div className="rise"><Badge>{t.hero.badge}</Badge></div>
            <h1 className="rise mt-6 text-balance text-4xl font-semibold tracking-tight [animation-delay:60ms] sm:text-6xl">{t.hero.title}</h1>
            <p className="rise mx-auto mt-5 max-w-2xl text-pretty text-lg text-muted [animation-delay:120ms]">{t.hero.sub}</p>
            <div className="rise mt-9 flex flex-wrap items-center justify-center gap-3 [animation-delay:180ms]">
              {portal
                ? (portal.external
                    ? <a href={portal.href} className="inline-flex h-11 items-center justify-center rounded-full bg-accent px-5 text-sm font-medium text-accent-fg hover:opacity-90">{t.nav.admin}</a>
                    : <ButtonLink href={portal.href}>{t.nav.portal}</ButtonLink>)
                : <ButtonLink href="/register">{t.hero.cta}</ButtonLink>}
              <ButtonLink href="#how" variant="secondary">{t.hero.cta2}</ButtonLink>
            </div>
            <p className="rise mt-4 text-xs text-muted [animation-delay:240ms]">{t.hero.note}</p>
            <HeroPreview p={L.preview} />
          </div>
        </section>

        {/* Facts strip */}
        <section aria-label="Highlights" className="border-y border-line bg-surface">
          <dl className="mx-auto grid max-w-6xl grid-cols-2 gap-6 px-5 py-8 lg:grid-cols-4">
            {L.stats.map(([big, small]) => (
              <div key={big} className="text-center lg:text-left"><dt className="text-lg font-semibold tracking-tight sm:text-xl">{big}</dt><dd className="mt-1 text-sm text-muted">{small}</dd></div>
            ))}
          </dl>
        </section>

        {/* Features */}
        <section id="features" className="mx-auto max-w-6xl scroll-mt-20 px-5 py-20">
          <h2 className="max-w-xl text-balance text-3xl font-semibold tracking-tight">{t.features.title}</h2>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {t.features.items.map(([title, desc], i) => (
              <Card key={title} className="transition-colors hover:border-accent/50">
                <IconChip name={(['book', 'graduation', 'calendar', 'checkCircle', 'wallet', 'bell'] as IconName[])[i] ?? 'sparkles'} />
                <h3 className="mt-4 font-medium">{title}</h3>
                <p className="mt-1.5 text-sm text-muted">{desc}</p>
              </Card>
            ))}
          </div>
        </section>

        {/* Roles */}
        <section id="roles" className="mx-auto max-w-6xl scroll-mt-20 px-5 pb-20">
          <h2 className="max-w-2xl text-balance text-3xl font-semibold tracking-tight">{L.roles.title}</h2>
          <p className="mt-2 text-muted">{L.roles.sub}</p>
          <RoleTabs roles={L.roles} />
        </section>

        {/* How it works */}
        <section id="how" className="scroll-mt-20 border-y border-line bg-surface-2/60">
          <div className="mx-auto max-w-6xl px-5 py-20">
            <h2 className="text-3xl font-semibold tracking-tight">{t.how.title}</h2>
            <ol className="mt-10 grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
              {t.how.steps.map(([title, desc], i) => (
                <li key={title} className="border-t border-line pt-4">
                  <span className="grid h-7 w-7 place-items-center rounded-full bg-accent-soft text-xs font-medium text-accent">{i + 1}</span>
                  <h3 className="mt-3 font-medium">{title}</h3>
                  <p className="mt-1.5 text-sm text-muted">{desc}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* More details */}
        <section id="details" className="mx-auto max-w-6xl scroll-mt-20 px-5 py-20">
          <h2 className="max-w-2xl text-balance text-3xl font-semibold tracking-tight">{L.more.title}</h2>
          <p className="mt-2 text-muted">{L.more.sub}</p>
          <div className="mt-10 grid gap-x-8 gap-y-7 sm:grid-cols-2 lg:grid-cols-3">
            {L.more.items.map(([icon, title, desc]) => (
              <div key={title} className="flex gap-4"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent"><Icon name={icon as IconName} className="h-5 w-5" /></span>
                <div><h3 className="font-medium">{title}</h3><p className="mt-1 text-sm text-muted">{desc}</p></div></div>
            ))}
          </div>
        </section>

        {/* Portals */}
        <section id="portals" className="mx-auto max-w-6xl scroll-mt-20 px-5 py-20">
          <h2 className="text-3xl font-semibold tracking-tight">{t.portals.title}</h2>
          <div className="mt-10 grid gap-4 md:grid-cols-3">
            {t.portals.items.map(([href, title, desc]) => (
              <a key={href} href={href} className="group rounded-[var(--radius-card)] border border-line bg-surface p-6 transition-colors hover:border-accent/50">
                <IconChip name={href === '/student' ? 'graduation' : href === '/teacher' ? 'teacher' : href === '/guardian' ? 'users' : 'building'} />
                <h3 className="mt-4 font-medium">{title}</h3>
                <p className="mt-1.5 text-sm text-muted">{desc}</p>
                <span className="mt-6 inline-flex items-center gap-1 text-sm text-accent">{t.portals.open} <Icon name="arrow" className="h-4 w-4 transition-transform group-hover:translate-x-1" /></span>
              </a>
            ))}
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" className="scroll-mt-20 border-y border-line bg-surface-2/60">
          <div className="mx-auto max-w-6xl px-5 py-20">
            <h2 className="text-balance text-3xl font-semibold tracking-tight">{L.pricing.title}</h2>
            <p className="mt-2 text-muted">{L.pricing.sub}</p>
            <Pricing t={L.pricing} bn={locale === 'bn'} />
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="mx-auto max-w-3xl scroll-mt-20 px-5 py-20">
          <h2 className="text-3xl font-semibold tracking-tight">{L.faq.title}</h2>
          <div className="mt-8 divide-y divide-line rounded-2xl border border-line bg-surface">
            {L.faq.items.map(([q, a]) => (
              <details key={q} className="group px-5 py-4">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium">{q}<Icon name="chevron" className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-90" /></summary>
                <p className="mt-3 text-sm text-muted">{a}</p>
              </details>
            ))}
          </div>
        </section>

        {/* CTA */}
        <section className="mx-auto max-w-6xl px-5 pb-24">
          <div className="relative isolate overflow-hidden rounded-[2rem] bg-gradient-to-br from-indigo-600 via-indigo-600 to-violet-700 px-6 py-16 text-center text-white shadow-[0_30px_80px_-30px_rgba(79,70,229,.6)] sm:px-12 sm:py-20">
            <div aria-hidden className="absolute -left-24 -top-24 -z-10 h-72 w-72 rounded-full bg-white/15 blur-3xl" />
            <div aria-hidden className="absolute -bottom-28 -right-20 -z-10 h-80 w-80 rounded-full bg-violet-300/25 blur-3xl" />
            <h2 className="mx-auto max-w-2xl text-balance text-3xl font-semibold tracking-tight sm:text-4xl">{t.cta.title}</h2>
            <p className="mx-auto mt-3 max-w-xl text-pretty text-white/80">{t.cta.sub}</p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <a href="/register" className="inline-flex h-12 items-center gap-2 rounded-full bg-white px-7 text-sm font-semibold text-indigo-700 shadow-lg transition hover:bg-white/90">{t.cta.btn}<Icon name="arrow" className="h-4 w-4" /></a>
              <a href="#pricing" className="inline-flex h-12 items-center rounded-full border border-white/40 px-7 text-sm font-medium text-white transition hover:bg-white/10">{L.cta.pricing}</a>
            </div>
            <ul className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm text-white/85">
              {L.cta.points.map((p) => <li key={p} className="inline-flex items-center gap-1.5"><Icon name="checkCircle" className="h-4 w-4" />{p}</li>)}
            </ul>
            <p className="mt-6 flex flex-col items-center justify-center gap-1 text-sm text-white/75 sm:flex-row sm:gap-5">
              <a href={`${ADMIN_URL}/login`} className="underline underline-offset-4 hover:text-white">{L.cta.staff}</a>
              <a href="/login" className="underline underline-offset-4 hover:text-white">{L.cta.portal}</a>
            </p>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
