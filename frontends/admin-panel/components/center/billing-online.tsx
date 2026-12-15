'use client';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { confirmAction } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { input } from './common';
import { SkeletonBlock } from '../ui/skeleton';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
type Act = (fn: () => Promise<string>) => Promise<boolean>;
interface Gateway { configured: boolean; enabled: boolean; mode: 'sandbox' | 'live'; store_id: string; tested_at: string | null; test_ok: boolean | null; ipn_url: string; connection?: { ok: boolean; message: string } }

/** The center's own SSLCommerz account. The password is write-only: it is never sent back to the screen. */
export function OnlinePayment({ text, act, busy, fail }: { text: C; act: Act; busy: boolean; fail: (e: unknown) => void }) {
  const b = text.bill.online;
  const [g, setG] = useState<Gateway | null>(null);
  const [form, setForm] = useState({ store_id: '', store_password: '', mode: 'sandbox', enabled: true });
  const [problem, setProblem] = useState('');
  const show = useCallback((r: Gateway) => { setG(r); setForm({ store_id: r.store_id, store_password: '', mode: r.mode, enabled: r.configured && r.test_ok !== false ? r.enabled : true }); }, []);   // a failed test must not untick the box
  useEffect(() => { void apiFetch<Gateway>('/billing/gateway').then(show).catch(fail); }, [show, fail]);
  if (!g) return <SkeletonBlock label={text.common.loading} className="mt-4" />;

  async function save(e: React.FormEvent) {
    e.preventDefault(); setProblem('');
    await act(async () => {
      const r = await apiFetch<Gateway>('/billing/gateway', { method: 'PUT', body: { store_id: form.store_id, mode: form.mode, enabled: form.enabled, ...(form.store_password ? { store_password: form.store_password } : {}) } });
      show(r);
      if (!r.connection?.ok) { setProblem(`${b.failed} ${r.connection?.message ?? ''}`); return ''; }
      return b.connected;
    });
  }

  return (
    <>
      <Card className="mt-4">
        <p className="text-sm text-muted">{b.hint}</p>
        <p className="mt-2 text-sm">{g.enabled ? <span className="text-success">{g.mode === 'sandbox' ? b.onTest : b.onLive}</span> : <span className="text-muted">{b.off}</span>}</p>
        {problem && <Alert>{problem}</Alert>}
        <form onSubmit={save} className="mt-3 grid gap-3 sm:grid-cols-3">
          <Field id="gw-store" label={b.storeId} value={form.store_id} onChange={(e) => setForm({ ...form, store_id: e.target.value })} required minLength={3} maxLength={30} autoComplete="off" />
          <Field id="gw-pass" label={b.password} type="password" value={form.store_password} onChange={(e) => setForm({ ...form, store_password: e.target.value })} required={!g.configured} placeholder={g.configured ? b.passwordKept : ''} maxLength={60} autoComplete="new-password" />
          <label htmlFor="gw-mode" className="grid gap-1.5 text-sm"><span className="text-muted">{b.mode}</span>
            <select id="gw-mode" className={`${input} h-11`} value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })}><option value="sandbox">{b.sandbox}</option><option value="live">{b.live}</option></select></label>
          {form.mode === 'sandbox' && <p className="text-sm text-warn sm:col-span-3">{b.sandboxWarning}</p>}
          <label className="flex items-center gap-2 text-sm sm:col-span-3"><input id="gw-on" type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />{b.allow}</label>
          <div className="flex flex-wrap gap-2 sm:col-span-3">
            <Button type="submit" disabled={busy}>{b.save}</Button>
            {g.configured && <Button type="button" variant="ghost" className="!text-danger" disabled={busy} onClick={async () => { if (await confirmAction(b.confirmRemove, { confirm: text.common.remove, danger: true })) await act(async () => { await apiFetch('/billing/gateway', { method: 'DELETE' }); show({ ...g, configured: false, enabled: false, store_id: '', mode: 'sandbox' }); return text.common.done; }); }}>{text.common.remove}</Button>}
          </div>
        </form>
      </Card>
      <Card className="mt-3 text-sm">
        <p className="text-muted">{b.ipnHint}</p>
        <p className="mt-1 break-all font-mono text-xs">{g.ipn_url}</p>
      </Card>
    </>
  );
}
