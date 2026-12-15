import { getT } from '@/lib/i18n';
import { DeliveriesPage } from '@/components/center/deliveries';

export default async function Deliveries() {
  const { t, locale } = await getT();
  return <DeliveriesPage text={t.c} bn={locale === 'bn'} />;
}
