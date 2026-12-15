import type { ReactNode } from 'react';
import { AdminShell } from '@/components/shell';
import { OfflineStrip } from '@/components/center/attendance';
import { getT } from '@/lib/i18n';

export default async function CenterLayout({ children }: { children: ReactNode }) {
  const { t } = await getT();
  return <AdminShell area="center"><div className="mb-3 empty:hidden"><OfflineStrip text={t.c} /></div>{children}</AdminShell>;
}
