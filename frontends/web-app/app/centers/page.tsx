import Link from 'next/link';
import { getT } from '@/lib/i18n';
import { SiteFooter, SiteHeader } from '@/components/site-header';
import { AuthGate } from '@/components/auth-gate';
import { CentersList } from '@/components/centers-list';

export default async function Page() {
  const { t } = await getT();
  const text = { roles: t.me.roleNames, current: t.centers.current, children: t.centers.children, open: t.centers.open, empty: t.centers.empty };
  return (
    <>
      <SiteHeader />
      <main className="mx-auto min-h-[60vh] max-w-4xl px-5 py-10">
        <AuthGate allow={['student', 'guardian']} signOutLabel={t.portal.signOut} loadingLabel={t.portal.loading}>
          <>
            <h1 className="text-3xl font-semibold tracking-tight">{t.centers.title}</h1>
            <p className="mt-2 mb-6 text-muted">{t.centers.sub}</p>
            <CentersList text={text} errors={t.me.errors} />
            <Link href="/" className="mt-6 inline-block text-sm text-accent hover:underline">← {t.portal.back}</Link>
          </>
        </AuthGate>
      </main>
      <SiteFooter />
    </>
  );
}
