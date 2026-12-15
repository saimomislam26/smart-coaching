import { getT } from '@/lib/i18n';
import { EnrollmentsPage } from '@/components/center/enrollments';

export default async function Enrollments() {
  const { t } = await getT();
  return <EnrollmentsPage text={t.c} />;
}
