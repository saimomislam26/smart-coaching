import { getT } from '@/lib/i18n';
import { PlatformGrowth } from '@/components/platform/growth';

export default async function Page() {
  const { t, locale } = await getT();
  return <PlatformGrowth text={t.p} bn={locale === 'bn'} />;
}
