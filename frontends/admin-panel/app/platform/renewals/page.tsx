import { getT } from '@/lib/i18n';
import { PlatformRenewals } from '@/components/platform/renewals';

export default async function Page() {
  const { t, locale } = await getT();
  return <PlatformRenewals text={t.p} bn={locale === 'bn'} />;
}
