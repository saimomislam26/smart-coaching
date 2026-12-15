import { getT } from '@/lib/i18n';
import { BillingPage } from '@/components/center/billing';

export default async function Billing() {
  const { t, locale } = await getT();
  return <BillingPage text={t.c} locale={locale} />;
}
