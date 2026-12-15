'use client';
import { Icon } from './ui/icon';
import { SkeletonPage } from './ui/skeleton';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { logout, restoreSession, type SessionUser } from '@/lib/auth-client';

/** Guards an admin area: restores the session, redirects to /login if signed out or the wrong account type. */
export function AuthGate({ allow, loadingLabel, children, lapsedView }: { allow: SessionUser['user_type'][]; loadingLabel: string; children: ReactNode; lapsedView?: ReactNode }) {
  const router = useRouter();
  const [ok, setOk] = useState(false); const [lapsed, setLapsed] = useState(false);
  const key = allow.join(',');

  useEffect(() => {
    let alive = true;
    restoreSession().then((s) => {
      if (!alive) return;
      if (!s || !allow.includes(s.user.user_type)) router.replace('/login');
      else { setLapsed(!!s.lapsed); setOk(true); }
    });
    return () => { alive = false; };
  }, [router, key]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!ok) return <SkeletonPage label={loadingLabel} />;
  if (lapsed && lapsedView) return <>{lapsedView}</>;      // plan ended: the owner's session can only renew
  return <>{children}</>;
}

export function SignOutButton({ label }: { label: string }) {
  const router = useRouter();
  return (
    <button
      onClick={async () => { await logout(); router.replace('/login'); }}
      className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line px-3 text-xs font-medium text-muted hover:text-fg"
    ><Icon name="logout" className="h-3.5 w-3.5" /><span className="sr-only sm:not-sr-only">{label}</span></button>
  );
}
