'use client';
import Link from 'next/link';
import { useState } from 'react';
import { ApiError, acceptInvite } from '@/lib/auth-client';
import { sixDigitCode, strongPassword } from '@/lib/validate';
import { Button } from './ui/button';
import { Field } from './ui/field';

export type InviteText = typeof import('@/lib/i18n').dictionaries.en.invite;

/** An invited person sets their first password with the invite code. `id` and `center` come prefilled from the link in the email. */
export function InviteForm({ text, id = '', center = '' }: { text: InviteText; id?: string; center?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const get = (k: string) => String(f.get(k) ?? '').trim();
    if (!sixDigitCode(get('otp'))) { setError(text.errors.INVALID_OTP); return; }
    if (!strongPassword(String(f.get('pw')))) { setError(text.errors.WEAK_PASSWORD); return; }
    setBusy(true); setError('');
    try { await acceptInvite(get('id'), get('otp'), String(f.get('pw')), get('center') || undefined); setDone(true); }
    catch (err) { setError(text.errors[err instanceof ApiError ? err.code : 'UNKNOWN'] ?? text.errors.UNKNOWN); }
    finally { setBusy(false); }
  }

  if (done) {
    return (
      <div className="mt-6 grid gap-4">
        <p role="status" className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-sm text-success">{text.done}</p>
        <Link href="/login" className="text-sm text-accent hover:underline">{text.signIn} →</Link>
      </div>
    );
  }
  return (
    <form onSubmit={onSubmit} className="mt-6 grid gap-4" noValidate>
      <Field id="id" name="id" label={text.id} defaultValue={id} autoComplete="username" required />
      <Field id="center" name="center" label={text.center} defaultValue={center} />
      <Field id="otp" name="otp" label={text.code} inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus={!!id} required />
      <Field id="pw" name="pw" type="password" label={text.password} placeholder={text.passwordHint} autoComplete="new-password" required />
      {error && <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
      <Button type="submit" disabled={busy} className="w-full">{busy ? text.submitting : text.submit}</Button>
      <Link href="/login" className="text-center text-sm text-muted hover:text-fg">{text.back}</Link>
    </form>
  );
}
