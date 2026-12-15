import { getT } from '@/lib/i18n';
import { SiteFooter, SiteHeader } from '@/components/site-header';
import { Card } from '@/components/ui/card';
import { RegisterForm } from '@/components/register-form';

export default async function Register() {
  const { t, locale } = await getT();
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-lg px-5 py-12">
        <Card>
          <h1 className="text-2xl font-semibold tracking-tight">{t.register.title}</h1>
          <p className="mt-1 text-sm text-muted">{t.register.sub}</p>
          <RegisterForm text={t.register} locale={locale} />
        </Card>
      </main>
      <SiteFooter />
    </>
  );
}
