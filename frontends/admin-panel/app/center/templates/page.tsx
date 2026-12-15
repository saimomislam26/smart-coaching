import { getT } from '@/lib/i18n';
import { TemplatesPage } from '@/components/center/templates';

export default async function Templates() {
  const { t, locale } = await getT();
  return <TemplatesPage text={t.c} locale={locale === 'bn' ? 'bn' : 'en'} />;
}
