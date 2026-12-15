import { getT } from '@/lib/i18n';
import { PlatformPayments } from '@/components/platform/payments';

export default async function Page() {
  const { t, locale } = await getT();
  return <PlatformPayments text={t.p} bn={locale === 'bn'} />;
}
