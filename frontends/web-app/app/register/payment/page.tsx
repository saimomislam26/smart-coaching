import { getT } from '@/lib/i18n';
import { SiteFooter, SiteHeader } from '@/components/site-header';
import { Card } from '@/components/ui/card';
import { SignupPaymentResult } from '@/components/signup-payment';

export default async function SignupPayment({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { t } = await getT();
  const q = await searchParams;
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-lg px-5 py-12">
        <Card>
          <h1 className="text-2xl font-semibold tracking-tight">{t.register.pay.title}</h1>
          <SignupPaymentResult text={t.register.pay} tenant={String(q.tenant ?? '')} result={String(q.result ?? 'failed')} code={String(q.code ?? '')} reference={String(q.ref ?? '')} />
        </Card>
      </main>
      <SiteFooter />
    </>
  );
}
