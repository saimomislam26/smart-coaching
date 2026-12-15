'use client';
import { useState } from 'react';
import { ApiError, signupPayment } from '@/lib/auth-client';
import { Button } from '@/components/ui/button';

type P = typeof import('@/lib/i18n').dictionaries.en.register.pay;
const ADMIN_URL = process.env.NEXT_PUBLIC_ADMIN_URL ?? 'http://localhost:3100';

/** Where SSLCommerz sends a new center back to: what happened to the first payment, and "try again" when it did not go through. */
export function SignupPaymentResult({ text, tenant, result, code, reference }: { text: P; tenant: string; result: string; code: string; reference: string }) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const again = async () => {
    setBusy(true); setError('');
    try { window.location.href = (await signupPayment(tenant)).redirect_url; }
    catch (e) { setError(text.errors[e instanceof ApiError ? e.code : 'UNKNOWN'] ?? text.errors.UNKNOWN); setBusy(false); }
  };
  const ok = result === 'success'; const waiting = result === 'checking';
  return (
    <div className="mt-6 grid gap-4">
      <h2 className="text-lg font-semibold">{ok ? text.okTitle : waiting ? text.waitTitle : text.failTitle}</h2>
      <p role="status" className={`rounded-lg border px-3 py-2 text-sm ${ok || waiting ? 'border-success/30 bg-success/10 text-success' : 'border-danger/30 bg-danger/10 text-danger'}`}>{ok ? text.ok : waiting ? text.wait : result === 'cancelled' ? text.cancelled : text.failed}</p>
      {code && <p className="text-sm text-muted">{text.code}: <b className="text-fg">{code}</b></p>}
      {reference && <p className="text-sm text-muted">{text.ref}: <b className="font-mono text-fg">{reference}</b></p>}
      {error && <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
      {(result === 'failed' || result === 'cancelled') && <div><Button type="button" onClick={() => void again()} disabled={busy}>{busy ? text.opening : text.tryAgain}</Button></div>}
      {ok && <a href={`${ADMIN_URL}/login`} className="text-sm text-accent hover:underline">{text.signIn} →</a>}
    </div>
  );
}
