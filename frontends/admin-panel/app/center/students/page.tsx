import { getT } from '@/lib/i18n';
import { StudentsPage } from '@/components/center/people';

export default async function Students() {
  const { t } = await getT();
  return <StudentsPage text={t.c} />;
}
