'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ApiError, login } from '@/lib/auth-client';
import { Button } from './ui/button';
import { Field } from './ui/field';

export interface LoginText {
  id: string; pw: string; center: string; centerHint: string; submit: string; submitting: string; errors: Record<string, string>; forgotLink: string; inviteLink: string;
}

// where each account type lands after signing in (students/teachers/guardians use the web app instead)
const HOME: Record<string, string> = { platform: '/platform', staff: '/center' };

export function LoginForm({ text }: { text: LoginText }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [needCenter, setNeedCenter] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setError('');
    try {
      const { user } = await login(String(f.get('id')), String(f.get('pw')), String(f.get('center') ?? '') || undefined);
      const dest = HOME[user.user_type];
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

  return (
    <form onSubmit={onSubmit} className="mt-6 grid gap-4" noValidate>
      <Field id="id" name="id" label={text.id} autoComplete="username" required />
      <Field id="pw" name="pw" type="password" label={text.pw} autoComplete="current-password" required />
      {needCenter && <Field id="center" name="center" label={text.center} placeholder={text.centerHint} required />}
      {error && <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
      <Button type="submit" disabled={busy} className="mt-1 w-full">{busy ? text.submitting : text.submit}</Button>
      <Link href="/forgot" className="py-2 text-center text-sm text-muted hover:text-fg">{text.forgotLink}</Link>
      <Link href="/invite" className="-mt-1 py-2 text-center text-sm text-muted hover:text-fg">{text.inviteLink}</Link>
    </form>
  );
}
