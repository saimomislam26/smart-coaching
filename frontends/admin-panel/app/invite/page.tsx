import { getT } from '@/lib/i18n';
import { Card } from '@/components/ui/card';
import { Logo } from '@/components/ui/logo';
import { InviteForm } from '@/components/invite-form';

/** Opened from the link in the invitation email: `/invite?id=<phone or email>&center=<center code>` (the code itself is typed in). */
export default async function Invite({ searchParams }: { searchParams: Promise<{ id?: string; center?: string }> }) {
  const { t } = await getT();
  const q = await searchParams;
  return (
    <main className="grid min-h-screen place-items-center px-5">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex justify-center"><Logo name={t.brand} /></div>
        <Card>
          <h1 className="text-xl font-semibold tracking-tight">{t.invite.title}</h1>
          <p className="mt-1 text-sm text-muted">{t.invite.sub}</p>
          <InviteForm text={t.invite} id={typeof q.id === 'string' ? q.id.slice(0, 120) : ''} center={typeof q.center === 'string' ? q.center.slice(0, 60) : ''} />
        </Card>
      </div>
    </main>
  );
}
