import { getT } from '@/lib/i18n';
import { Card } from '@/components/ui/card';
import { Logo } from '@/components/ui/logo';
import { ForgotForm } from '@/components/forgot-form';

export default async function Forgot() {
  const { t } = await getT();
  return (
    <main className="grid min-h-screen place-items-center px-5">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex justify-center"><Logo name={t.brand} /></div>
        <Card>
          <h1 className="text-xl font-semibold tracking-tight">{t.forgot.title}</h1>
          <p className="mt-1 text-sm text-muted">{t.forgot.sub}</p>
          <ForgotForm text={{ ...t.forgot, idLabel: t.login.id }} />
        </Card>
      </div>
    </main>
  );
}
