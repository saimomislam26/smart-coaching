import { getT } from '@/lib/i18n';
import { SiteFooter, SiteHeader } from '@/components/site-header';
import { Card } from '@/components/ui/card';
import { ForgotForm } from '@/components/forgot-form';

export default async function Forgot() {
  const { t } = await getT();
  return (
    <>
      <SiteHeader />
      <main className="mx-auto grid min-h-[70vh] max-w-md place-items-center px-5 py-16">
        <Card className="w-full">
          <h1 className="text-2xl font-semibold tracking-tight">{t.forgot.title}</h1>
          <p className="mt-1 text-sm text-muted">{t.forgot.sub}</p>
          <ForgotForm text={{ ...t.forgot, idLabel: t.login.phone }} />
        </Card>
      </main>
      <SiteFooter />
    </>
  );
}
