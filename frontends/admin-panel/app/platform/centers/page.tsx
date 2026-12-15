import { getT } from '@/lib/i18n';
import { CentersList } from '@/components/platform/centers-list';

export default async function Centers() {
  const { t } = await getT();
  return <CentersList text={t.p} />;
}
