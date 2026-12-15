'use client';
import { Icon } from './ui/icon';
import { SkeletonPage } from './ui/skeleton';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { logout, restoreSession, type SessionUser } from '@/lib/auth-client';

/** Guards a portal: restores the session, redirects to /login if signed out or the wrong account type. */
export function AuthGate({ allow, signOutLabel, loadingLabel, children }: { allow: SessionUser['user_type'][]; signOutLabel: string; loadingLabel: string; children: ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const key = allow.join(',');

  useEffect(() => {
    let alive = true;
    restoreSession().then((s) => {
      if (!alive) return;
      if (!s || !allow.includes(s.user.user_type)) router.replace('/login');
      else setUser(s.user);
    });
    return () => { alive = false; };
  }, [router, key]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!user) return <SkeletonPage label={loadingLabel} />;
  return (
    <>
      <div className="mb-6 flex items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3 text-sm">
        <span className="inline-flex items-center gap-2.5 font-medium"><span aria-hidden className="grid h-8 w-8 place-items-center rounded-full bg-accent-soft text-sm font-semibold text-accent">{user.display_name.slice(0, 1)}</span>{user.display_name}</span>
        <button
          onClick={async () => { await logout(); router.replace('/login'); }}
          className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-muted hover:text-fg"
        ><Icon name="logout" className="h-3.5 w-3.5" />{signOutLabel}</button>
      </div>
      {children}
    </>
  );
}
