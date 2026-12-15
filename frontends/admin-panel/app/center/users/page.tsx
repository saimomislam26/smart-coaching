import { getT } from '@/lib/i18n';
import { UsersPage } from '@/components/center/users';

export default async function Users() {
  const { t } = await getT();
  return <UsersPage text={t.c} />;
}
