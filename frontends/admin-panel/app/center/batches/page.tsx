import { getT } from '@/lib/i18n';
import { BatchesPage } from '@/components/center/batches';

export default async function Batches() {
  const { t } = await getT();
  return <BatchesPage text={t.c} />;
}
