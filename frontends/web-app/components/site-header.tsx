import Link from 'next/link';
import { getT } from '@/lib/i18n';
import { ButtonLink } from './ui/button';
import { Logo } from './ui/logo';
import { LocaleToggle, ThemeToggle } from './toggles';
import { getHint, portalFor } from '@/lib/hint';
import { LANDING } from '@/lib/landing';
const ADMIN_URL = process.env.NEXT_PUBLIC_ADMIN_URL ?? 'http://localhost:3100';

/** `kind`: set inside a portal (/student …) → slim app header: logo to the portal home, language + theme, no marketing links or portal button. */
export async function SiteHeader({ kind }: { kind?: 'student' | 'teacher' | 'guardian' } = {}) {
  const { locale, t } = await getT();
  const staffLabel = LANDING[locale === 'bn' ? 'bn' : 'en'].staffLogin.link;
  const hint = kind ? null : await getHint();
  const portal = hint ? portalFor(hint) : null;
  return (
    <header className="sticky top-0 z-20 border-b border-line/70 bg-bg/80 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-4 sm:px-5">
        <Link href={kind ? `/${kind}` : "/"} aria-label={t.brand} className="inline-flex min-h-10 items-center"><Logo name={t.brand} /></Link>
        {!kind && <nav className="hidden items-center gap-7 text-sm text-muted md:flex">
          <a href="/#features" className="hover:text-fg">{t.nav.features}</a>
          <a href="/#how" className="hover:text-fg">{t.nav.how}</a>
          <a href="/#portals" className="hover:text-fg">{t.nav.portals}</a>
          <a href="/#pricing" className="hover:text-fg">{t.nav.pricing}</a>
          <a href="/#faq" className="hover:text-fg">{t.nav.faq}</a>
        </nav>}
        <div className="flex items-center gap-2">
          <LocaleToggle locale={locale} label={t.a11y.lang} />
          <ThemeToggle label={t.a11y.theme} />
          {kind ? null : portal
            ? (portal.external
                ? <a href={portal.href} className="inline-flex h-9 items-center justify-center rounded-full bg-accent px-3 text-sm font-medium text-accent-fg hover:opacity-90 sm:px-5">{t.nav.admin}</a>
                : <ButtonLink href={portal.href} className="h-9 px-3 sm:px-5">{t.nav.portal}</ButtonLink>)
            : <><a href={`${ADMIN_URL}/login`} className="hidden h-9 items-center justify-center whitespace-nowrap rounded-full border border-line px-4 text-sm font-medium text-fg transition-colors hover:border-accent hover:text-accent sm:inline-flex">{staffLabel}</a><ButtonLink href="/login" className="h-9 whitespace-nowrap px-4 sm:px-5">{t.nav.signin}</ButtonLink></>}
        </div>
      </div>
    </header>
  );
}

export async function SiteFooter() {
  const { t } = await getT();
  return (
    <footer className="border-t border-line">
      <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-3 px-5 py-8 text-sm text-muted sm:flex-row sm:items-center">
        <Logo name={t.brand} />
        <p>{t.footer.rights}</p>
        <p>{t.footer.tag}</p>
      </div>
    </footer>
  );
}
