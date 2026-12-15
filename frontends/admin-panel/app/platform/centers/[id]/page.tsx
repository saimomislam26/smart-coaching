import { getT } from '@/lib/i18n';
import { CenterDetail } from '@/components/platform/center-detail';

export default async function CenterPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { t } = await getT();
  return <CenterDetail id={id} text={t.p} />;
}
