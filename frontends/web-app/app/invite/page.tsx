import { getT } from '@/lib/i18n';
import { SiteFooter, SiteHeader } from '@/components/site-header';
import { Card } from '@/components/ui/card';
import { InviteForm } from '@/components/invite-form';

/** Opened from the link in the invitation email: `/invite?id=<phone or email>&center=<center code>` (the code itself is typed in). */
export default async function Invite({ searchParams }: { searchParams: Promise<{ id?: string; center?: string }> }) {
  const { t } = await getT();
  const q = await searchParams;
  return (
    <>
      <SiteHeader />
      <main className="mx-auto grid min-h-[70vh] max-w-md place-items-center px-5 py-16">
        <Card className="w-full">
          <h1 className="text-2xl font-semibold tracking-tight">{t.invite.title}</h1>
          <p className="mt-1 text-sm text-muted">{t.invite.sub}</p>
          <InviteForm text={t.invite} id={typeof q.id === 'string' ? q.id.slice(0, 120) : ''} center={typeof q.center === 'string' ? q.center.slice(0, 60) : ''} />
        </Card>
      </main>
      <SiteFooter />
    </>
  );
}
