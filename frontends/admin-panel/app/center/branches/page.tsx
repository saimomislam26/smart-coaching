import { getT } from '@/lib/i18n';
import { BranchesPage } from '@/components/center/branches';

export default async function Branches() {
  const { t } = await getT();
  return <BranchesPage text={t.c} />;
}
