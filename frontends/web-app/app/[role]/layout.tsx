import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { getT } from '@/lib/i18n';
import { SiteHeader } from '@/components/site-header';
import { PortalShell, type Kind } from '@/components/portal/shell';

const KINDS: Kind[] = ['student', 'teacher', 'guardian'];

/** /student, /teacher, /guardian: one sidebar, one section at a time (overview, classes, attendance, fees, account…). */
export default async function PortalLayout({ children, params }: { children: ReactNode; params: Promise<{ role: string }> }) {
  const { role } = await params;
  if (!KINDS.includes(role as Kind)) notFound();
  const { t, locale } = await getT();
  const i = KINDS.indexOf(role as Kind); const [, title, desc] = t.portals.items[i];
  return (
    <>
      <SiteHeader kind={role as Kind} />
      <main className="mx-auto min-h-[60vh] max-w-6xl px-4 py-8 sm:px-5 sm:py-10">
        <h1 className="sr-only">{title}</h1>
        <p className="sr-only">{desc}</p>
        <PortalShell kind={role as Kind} locale={locale} t={{ me: t.me, att: t.attp, fees: t.feesp, pn: t.pn, portal: t.portal }}>{children}</PortalShell>
      </main>
    </>
  );
}
