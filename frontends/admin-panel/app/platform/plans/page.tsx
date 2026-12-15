import { getT } from '@/lib/i18n';
import { PlansPage } from '@/components/platform/plans';
import { GraceCard } from '@/components/platform/grace-card';

export default async function Plans() {
  const { t, locale } = await getT();
  return <><PlansPage text={t.p} /><div className="mt-8"><GraceCard bn={locale === 'bn'} /></div></>;
}
