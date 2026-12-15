import { getT } from '@/lib/i18n';
import { AuditPage } from '@/components/center/audit';

export default async function Audit() {
  const { t, locale } = await getT();
  return <AuditPage text={t.c} bn={locale === 'bn'} />;
}
