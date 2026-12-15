'use client';
import Link from 'next/link';
import { useState } from 'react';
import { ApiError, forgotPassword, resetPassword } from '@/lib/auth-client';
import { sixDigitCode, strongPassword } from '@/lib/validate';
import { Button } from './ui/button';
import { Field } from './ui/field';

export interface ForgotText {
  send: string; sending: string; codeSent: string; code: string; newPassword: string; passwordHint: string;
  reset: string; resetting: string; done: string; back: string; errors: Record<string, string>;
  idLabel: string;
}

export function ForgotForm({ text }: { text: ForgotText }) {
  const [step, setStep] = useState<'ask' | 'reset' | 'done'>('ask');
  const [identifier, setIdentifier] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const fail = (e: unknown) => setError(text.errors[e instanceof ApiError ? e.code : 'UNKNOWN'] ?? text.errors.UNKNOWN);

  async function ask(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const id = String(new FormData(e.currentTarget).get('id')).trim();
    setBusy(true); setError('');
    try { await forgotPassword(id); setIdentifier(id); setStep('reset'); } catch (err) { fail(err); } finally { setBusy(false); }
  }

  async function doReset(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (!sixDigitCode(String(f.get('otp')).trim())) { setError(text.errors.INVALID_OTP); return; }
    if (!strongPassword(String(f.get('pw')))) { setError(text.errors.WEAK_PASSWORD); return; }
    setBusy(true); setError('');
    try { await resetPassword(identifier, String(f.get('otp')).trim(), String(f.get('pw'))); setStep('done'); } catch (err) { fail(err); } finally { setBusy(false); }
  }

  if (step === 'done') {
    return (
      <div className="mt-6 grid gap-4">
        <p role="status" className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-sm text-success">{text.done}</p>
        <Link href="/login" className="text-sm text-accent hover:underline">{text.back}</Link>
      </div>
    );
  }
  return (
    <form onSubmit={step === 'ask' ? ask : doReset} className="mt-6 grid gap-4" noValidate>
      {step === 'ask' ? (
        <Field id="id" name="id" label={text.idLabel} autoComplete="username" required />
      ) : (
        <>
          <p role="status" className="text-sm text-muted">{text.codeSent}</p>
          <Field id="otp" name="otp" label={text.code} inputMode="numeric" autoComplete="one-time-code" maxLength={6} required />
          <Field id="pw" name="pw" type="password" label={text.newPassword} placeholder={text.passwordHint} autoComplete="new-password" required />
        </>
      )}
      {error && <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
      <Button type="submit" disabled={busy} className="w-full">
        {step === 'ask' ? (busy ? text.sending : text.send) : (busy ? text.resetting : text.reset)}
      </Button>
      <Link href="/login" className="text-center text-sm text-muted hover:text-fg">{text.back}</Link>
    </form>
  );
}
