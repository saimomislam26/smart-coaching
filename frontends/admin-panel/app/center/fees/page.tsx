import { getT } from '@/lib/i18n';
import { FeesPage } from '@/components/center/fees';

export default async function Fees() {
  const { t } = await getT();
  return <FeesPage text={t.c} />;
}
