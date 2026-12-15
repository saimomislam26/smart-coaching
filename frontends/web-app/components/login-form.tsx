'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { ApiError, login, type CenterCard } from '@/lib/auth-client';
import { CenterCards, type CenterCardsText } from './center-cards';
import { Button } from './ui/button';
import { Field } from './ui/field';

export interface LoginText {
  phone: string; password: string; center: string; centerHint: string; submit: string; submitting: string;
  forgot: string; errors: Record<string, string>; forgotLink: string; inviteLink: string;
  chooseTitle: string; chooseSub: string; cards: CenterCardsText;
}

// where each account type lands after signing in
const HOME: Record<string, string> = { student: '/student', teacher: '/teacher', guardian: '/guardian' };

export function LoginForm({ text }: { text: LoginText }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [needCenter, setNeedCenter] = useState(false);
  const [centers, setCenters] = useState<CenterCard[] | null>(null);       // set when one login belongs to several centers
  const creds = useRef({ id: '', pw: '' });

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setError('');
    try {
      creds.current = { id: String(f.get('id')), pw: String(f.get('pw')) };
      const r = await login(creds.current.id, creds.current.pw, String(f.get('center') ?? '') || undefined);
      if ('choose_center' in r) { setCenters(r.centers); return; }
      const dest = HOME[r.user.user_type];
      if (!dest) { setError(text.errors.WRONG_PORTAL); return; }
      router.push(dest);
    } catch (err) {
      const code = err instanceof ApiError ? err.code : 'UNKNOWN';
      if (code === 'TENANT_REQUIRED') setNeedCenter(true);
      setError(text.errors[code] ?? text.errors.UNKNOWN);
    } finally {
      setBusy(false);
    }
  }

  async function pick(c: CenterCard) {
    setBusy(true); setError('');
    try {
      const r = await login(creds.current.id, creds.current.pw, undefined, c.tenant_id);
      if ('choose_center' in r) return;
      router.push(HOME[r.user.user_type] ?? '/');
    } catch (err) { setError(text.errors[err instanceof ApiError ? err.code : 'UNKNOWN'] ?? text.errors.UNKNOWN); setBusy(false); }
  }

  if (centers) {
    return (
      <div className="mt-6 grid gap-4">
        <div><h2 className="text-lg font-semibold">{text.chooseTitle}</h2><p className="mt-1 text-sm text-muted">{text.chooseSub}</p></div>
        {error && <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
        <CenterCards cards={centers} text={text.cards} onPick={(c) => void pick(c)} busyId={busy ? 'x' : null} />
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="mt-6 grid gap-4" noValidate>
      <Field id="id" name="id" label={text.phone} autoComplete="username" required />
      <Field id="pw" name="pw" type="password" label={text.password} autoComplete="current-password" required />
      {needCenter && <Field id="center" name="center" label={text.center} placeholder={text.centerHint} required />}
      {error && <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
      <Button type="submit" disabled={busy} className="mt-1 w-full">{busy ? text.submitting : text.submit}</Button>
      <Link href="/forgot" className="py-2 text-center text-sm text-muted hover:text-fg">{text.forgotLink}</Link>
      <Link href="/invite" className="-mt-1 py-2 text-center text-sm text-muted hover:text-fg">{text.inviteLink}</Link>
    </form>
  );
}
