import { getT } from '@/lib/i18n';
import { SiteFooter, SiteHeader } from '@/components/site-header';
import { Card } from '@/components/ui/card';
import { LoginForm } from '@/components/login-form';
import { LANDING } from '@/lib/landing';
const ADMIN_URL = process.env.NEXT_PUBLIC_ADMIN_URL ?? 'http://localhost:3100';

export default async function Login() {
  const { t, locale } = await getT();
  const L = LANDING[locale === 'bn' ? 'bn' : 'en'];
  return (
    <>
      <SiteHeader />
      <main className="mx-auto grid min-h-[70vh] max-w-md place-items-center px-5 py-16">
        <Card className="w-full">
          <h1 className="text-2xl font-semibold tracking-tight">{t.login.title}</h1>
          <p className="mt-1 text-sm text-muted">{t.login.sub}</p>
          <LoginForm text={{ ...t.login, forgotLink: t.forgot.link, inviteLink: t.invite.link, chooseTitle: t.centers.chooseTitle, chooseSub: t.centers.chooseSub, cards: { roles: t.me.roleNames, current: t.centers.current, children: t.centers.children, open: t.centers.open } }} />
        </Card>
        <p className="mt-5 text-center text-sm text-muted"><a href={`${ADMIN_URL}/login`} className="text-accent hover:underline">{L.staffLogin.hint}</a></p>
      </main>
      <SiteFooter />
    </>
  );
}
