import { getT } from '@/lib/i18n';
import { IconChip } from '@/components/ui/icon';
import { CenterOverview } from '@/components/center/overview';
import { PlanCard } from '@/components/center/plan-card';

export default async function CenterHome() {
  const { t, locale } = await getT();
  const c = t.center;
  return (
    <>
      <div className="page-head"><h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight"><IconChip name="home" />{c.title}</h1></div>
      <div className="mt-6"><CenterOverview text={c.live} /></div>
      <div className="mt-6"><PlanCard text={t.c} locale={locale} /></div>
    </>
  );
}
