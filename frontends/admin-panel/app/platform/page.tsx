import { getT } from '@/lib/i18n';
import { PlatformOverview } from '@/components/platform/overview';

export default async function PlatformHome() {
  const { t, locale } = await getT();
  return <PlatformOverview text={t.p} bn={locale === 'bn'} />;
}
