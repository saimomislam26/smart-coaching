import { getT } from '@/lib/i18n';
import { RolesPage } from '@/components/center/roles';

export default async function Roles() {
  const { t } = await getT();
  return <RolesPage text={t.c} />;
}
