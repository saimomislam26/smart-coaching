import type { ReactNode } from 'react';
import { getT } from '@/lib/i18n';
import { Logo } from './ui/logo';
import { LocaleToggle, ThemeToggle } from './toggles';
import { AuthGate, SignOutButton } from './auth-gate';
import { Sidebar, type NavGroup } from './sidebar';
import { Icon } from './ui/icon';
import { Bell } from './bell';
import { CenterBrand } from './center-brand';
import { PlanEnded } from './plan-ended';
import { GraceBanner } from './grace-banner';

/** Shared admin layout: sidebar (real links) + top bar. Pages render inside as `children`. */
export async function AdminShell({ area, children }: { area: 'center' | 'platform'; children: ReactNode }) {
  const { locale, t } = await getT();
  const root = `/${area}`;
  const bn = locale === 'bn';
  const G = bn ? { main: 'মূল', money: 'টাকা-পয়সা', learn: 'শেখানো', people: 'মানুষ', center: 'সেন্টার', platform: 'প্ল্যাটফর্ম', insights: 'বিশ্লেষণ', open: 'মেনু খুলুন', close: 'মেনু বন্ধ' } : { main: 'Main', money: 'Money', learn: 'Teaching', people: 'People', center: 'Center', platform: 'Platform', insights: 'Insights', open: 'Open menu', close: 'Close menu' };
  const groups: NavGroup[] = area === 'platform'
    ? [{ label: G.main, links: [[root, t.nav.overview, 'home']] }, { label: G.insights, links: [[`${root}/revenue`, t.nav.revenue, 'wallet'], [`${root}/growth`, t.nav.growth, 'chart'], [`${root}/usage`, t.nav.usage, 'users'], [`${root}/renewals`, t.nav.renewals, 'clock'], [`${root}/payments`, t.nav.payments, 'file']] }, { label: G.platform, links: [[`${root}/centers`, t.nav.centers, 'building'], [`${root}/plans`, t.nav.plans, 'tag']] }]
    : [
        { label: G.main, links: [[root, t.nav.overview, 'home']] },
        { label: G.learn, links: [[`${root}/batches`, t.c.nav.batches, 'layers'], [`${root}/schedule`, t.c.nav.schedule, 'calendar'], [`${root}/attendance`, t.c.nav.attendance, 'checkCircle'], [`${root}/academic`, t.c.nav.academic, 'book']] },
        { label: G.people, links: [[`${root}/students`, t.c.nav.students, 'graduation'], [`${root}/enrollments`, t.c.nav.enrollments, 'clipboard'], [`${root}/teachers`, t.c.nav.teachers, 'teacher'], [`${root}/users`, t.c.nav.users, 'users'], [`${root}/roles`, t.c.nav.roles, 'shield']] },
        { label: G.money, links: [[`${root}/billing`, t.c.nav.billing, 'file'], [`${root}/fees`, t.c.nav.fees, 'wallet']] },
        { label: G.center, links: [[`${root}/profile`, t.c.nav.profile, 'building'], [`${root}/branches`, t.c.nav.branches, 'branch'], [`${root}/settings`, t.c.nav.settings, 'settings'], [`${root}/audit`, t.c.nav.audit, 'shield'], [`${root}/templates`, t.c.nav.tpl, 'pencil'], [`${root}/deliveries`, t.c.nav.dlog, 'mail']] },
      ];
  return (
    <AuthGate allow={[area === 'platform' ? 'platform' : 'staff']} loadingLabel={t.common.loading} lapsedView={area === 'center' ? <PlanEnded bn={bn} /> : undefined}>
      <div className="min-h-screen md:grid md:grid-cols-[264px_minmax(0,1fr)]">
        <Sidebar groups={groups} root={root} brand={<Logo name={t.brand} />} openLabel={G.open} closeLabel={G.close} />
        <div className="min-w-0">
          <header className="sticky top-0 z-10 flex h-16 items-center justify-between gap-2 border-b border-line bg-bg/85 pl-16 pr-4 backdrop-blur sm:px-6 md:pl-6">
            {area === 'center' ? <CenterBrand fallback={t.center.title} /> : <span className="inline-flex min-w-0 items-center gap-2 whitespace-nowrap text-sm font-medium text-muted"><Icon name="globe" className="h-4 w-4 text-accent" />{t.platform.title}</span>}
            <div className="flex items-center gap-2">
              {area === 'center' && <Bell bn={bn} labels={bn ? { title: 'নোটিফিকেশন', empty: 'নতুন কিছু নেই।', markAll: 'সবগুলো পড়া হয়েছে', open: 'নোটিফিকেশন', more: 'আরও পুরোনো দেখুন', error: 'নোটিফিকেশন লোড করা যায়নি।' } : { title: 'Notifications', empty: 'Nothing new yet.', markAll: 'Mark all as read', open: 'Notifications', more: 'Show older', error: 'Could not load notifications.' }} />}
              <LocaleToggle locale={locale} label={t.a11y.lang} />
              <ThemeToggle label={t.a11y.theme} />
              <SignOutButton label={t.common.signOut} />
            </div>
          </header>
          {area === 'center' && <GraceBanner bn={bn} />}
          <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8 lg:px-8">{children}</main>
        </div>
      </div>
    </AuthGate>
  );
}
