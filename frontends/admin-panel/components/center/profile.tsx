'use client';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { StatusBadge } from '@/components/platform/status-badge';
import { ImageUpload } from './image-upload';
import { errorText } from './common';
import { IconChip } from '@/components/ui/icon';
import { SkeletonBlock } from '../ui/skeleton';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
interface Tenant {
  id: string; name: string; slug: string; tenant_type: string; status: string; phone: string | null; email: string | null;
  address: { district?: string; line1?: string } | null; default_locale: string; mediums: string[]; curricula: string[];
  logo_file_id: string | null; banner_file_id: string | null; logo_url: string | null; banner_url: string | null;
}
const MEDIUMS = ['bangla', 'english_version', 'english_medium'];
const CURRICULA = ['nctb', 'cambridge', 'edexcel'];

function Checks({ label, options, names, value, onChange }: { label: string; options: string[]; names: Record<string, string>; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <fieldset className="grid gap-2 text-sm">
      <legend className="mb-1 text-muted">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => {
          const on = value.includes(o);
          return (
            <label key={o} className={`flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 ${on ? 'border-accent bg-accent-soft text-accent' : 'border-line text-muted'}`}>
              <input type="checkbox" checked={on} onChange={() => onChange(on ? value.filter((x) => x !== o) : [...value, o])} className="sr-only" />
              <span aria-hidden>{on ? '✓' : '+'}</span>{names[o] ?? o}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

export function ProfilePage({ text }: { text: C }) {
  const p = text.profile;
  const [t, setT] = useState<Tenant | null>(null);
  const [f, setF] = useState({ name: '', phone: '', email: '', district: '', line1: '', locale: 'bn', mediums: [] as string[], curricula: [] as string[] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');

  const fill = useCallback((r: Tenant) => {
    setT(r);
    setF({ name: r.name, phone: r.phone ?? '', email: r.email ?? '', district: r.address?.district ?? '', line1: r.address?.line1 ?? '', locale: r.default_locale, mediums: r.mediums, curricula: r.curricula });
  }, []);
  const load = useCallback(async () => { try { fill(await apiFetch<Tenant>('/tenant')); } catch (e) { setError(errorText(text.errors, e)); } }, [fill, text]);
  useEffect(() => { void load(); }, [load]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(''); setOk('');
    try {
      const address = { ...(t?.address ?? {}), district: f.district.trim(), line1: f.line1.trim() };
      const r = await apiFetch<Tenant>('/tenant', { method: 'PATCH', body: { name: f.name.trim(), ...(f.phone.trim() ? { phone: f.phone.trim() } : {}), ...(f.email.trim() ? { email: f.email.trim() } : {}), address, default_locale: f.locale, mediums: f.mediums, curricula: f.curricula } });
      fill(r); setOk(text.common.saved);
    } catch (err) { setError(errorText(text.errors, err)); } finally { setBusy(false); }
  }

  if (!t) return (<><div className="page-head"><h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight"><IconChip name="building" />{p.title}</h1></div>{error ? <Alert>{error}</Alert> : <SkeletonBlock label={text.common.loading} rows={6} className="mt-4" />}</>);

  return (
    <>
      <div className="page-head"><div><div className="flex flex-wrap items-center gap-3">
        <h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight"><IconChip name="building" />{p.title}</h1>
        <StatusBadge status={t.status} label={t.status} />
      </div>
      <p className="mt-1 text-sm text-muted">{p.code}: <span className="font-mono">{t.slug}</span> · {p.type}: {p.types[t.tenant_type] ?? t.tenant_type}</p></div></div>
      {error && <Alert>{error}</Alert>}
      {ok && <Alert kind="success">{ok}</Alert>}

      <form onSubmit={save} className="mt-6 grid gap-4">
        <Card className="grid gap-4">
          <h2 className="font-medium">{p.info}</h2>
          <Field id="name" label={p.name} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} maxLength={120} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="phone" label={p.phone} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} inputMode="tel" autoComplete="off" />
            <Field id="email" type="email" label={p.email} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="off" />
            <Field id="district" label={p.district} value={f.district} onChange={(e) => setF({ ...f, district: e.target.value })} />
            <Field id="line1" label={p.line1} value={f.line1} onChange={(e) => setF({ ...f, line1: e.target.value })} />
          </div>
          <label className="grid gap-1.5 text-sm"><span className="text-muted">{p.locale}</span>
            <select value={f.locale} onChange={(e) => setF({ ...f, locale: e.target.value })} className="h-11 rounded-xl border border-line bg-surface px-3.5 text-fg">
              {Object.entries(p.localeNames).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <Checks label={p.mediums} options={MEDIUMS} names={p.mediumNames} value={f.mediums} onChange={(v) => setF({ ...f, mediums: v })} />
          <Checks label={p.curricula} options={CURRICULA} names={p.curriculumNames} value={f.curricula} onChange={(v) => setF({ ...f, curricula: v })} />
          <Button type="submit" disabled={busy} className="justify-self-start">{busy ? text.common.saving : text.common.save}</Button>
        </Card>
      </form>

      <Card className="mt-4 grid gap-6">
        <h2 className="font-medium">{p.brand}</h2>
        <ImageUpload purpose="logo" url={t.logo_url} fileId={t.logo_file_id} text={text} onChange={(v) => setT({ ...t, logo_url: v.url, logo_file_id: v.fileId })} />
        <ImageUpload purpose="banner" url={t.banner_url} fileId={t.banner_file_id} text={text} onChange={(v) => setT({ ...t, banner_url: v.url, banner_file_id: v.fileId })} />
      </Card>
    </>
  );
}
