import { getT } from '@/lib/i18n';
import { PlatformUsage } from '@/components/platform/usage';

export default async function Page() {
  const { t, locale } = await getT();
  return <PlatformUsage text={t.p} bn={locale === 'bn'} />;
}
