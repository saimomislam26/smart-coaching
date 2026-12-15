import { getT } from '@/lib/i18n';
import { ProfilePage } from '@/components/center/profile';

export default async function Profile() {
  const { t } = await getT();
  return <ProfilePage text={t.c} />;
}
