import { getT } from '@/lib/i18n';
import { SchedulePage } from '@/components/center/schedule';

export default async function Schedule() {
  const { t } = await getT();
  return <SchedulePage text={t.c} />;
}
