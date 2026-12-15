import { getT } from '@/lib/i18n';
import { TeachersPage } from '@/components/center/people';

export default async function Teachers() {
  const { t } = await getT();
  return <TeachersPage text={t.c} />;
}
