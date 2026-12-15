import { getT } from '@/lib/i18n';
import { PlatformRevenue } from '@/components/platform/revenue';

export default async function Page() {
  const { t, locale } = await getT();
  return <PlatformRevenue text={t.p} bn={locale === 'bn'} />;
}
