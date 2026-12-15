import { getT } from '@/lib/i18n';
import { SettingsPage } from '@/components/center/settings';

export default async function Settings() {
  const { t } = await getT();
  return <SettingsPage text={t.c} />;
}
