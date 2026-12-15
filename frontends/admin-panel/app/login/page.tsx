import { getT } from '@/lib/i18n';
import { Card } from '@/components/ui/card';
import { Logo } from '@/components/ui/logo';
import { LoginForm } from '@/components/login-form';

export default async function Login() {
  const { t } = await getT();
  return (
    <main className="grid min-h-screen place-items-center px-5">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex justify-center"><Logo name={t.brand} /></div>
        <Card>
          <h1 className="text-xl font-semibold tracking-tight">{t.login.title}</h1>
          <p className="mt-1 text-sm text-muted">{t.login.sub}</p>
          <LoginForm text={{ ...t.login, forgotLink: t.forgot.link, inviteLink: t.invite.link }} />
        </Card>
      </div>
    </main>
  );
}
