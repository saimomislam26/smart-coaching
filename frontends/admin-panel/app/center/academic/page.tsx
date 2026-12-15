import { getT } from '@/lib/i18n';
import { AcademicPage } from '@/components/center/academic';

export default async function Academic() {
  const { t } = await getT();
  return <AcademicPage text={t.c} />;
}
