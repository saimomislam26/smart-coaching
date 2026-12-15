'use client';
import { confirmAction } from '@/components/ui/dialog';
import { useRef, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { MAX_BYTES, uploadImage, type Purpose } from '@/lib/files';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/alert';
import { errorText } from './common';

type C = typeof import('@/lib/i18n').dictionaries.en.c;

/** One image slot (logo or banner): preview, choose/replace, remove. Talks to /files/* (signed upload, see lib/files.ts). */
export function ImageUpload({ purpose, url, fileId, text, onChange }: {
  purpose: Purpose; url: string | null; fileId: string | null; text: C; onChange: (v: { url: string | null; fileId: string | null }) => void;
}) {
  const p = text.profile;
  const pick = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const title = purpose === 'logo' ? p.logo : p.banner;
  const hint = purpose === 'logo' ? p.logoHint : p.bannerHint;

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';                       // allow choosing the same file again
    if (!file) return;
    setBusy(true); setMsg(null);
    try {
      const r = await uploadImage(file, purpose);
      onChange({ url: r.url, fileId: r.id });
      setMsg({ kind: 'success', text: p.uploaded });
    } catch (err) {
      setMsg({ kind: 'error', text: errorText(text.errors, err) });
    } finally { setBusy(false); }
  }

  async function remove() {
    if (!fileId || !(await confirmAction(p.confirmRemove, { danger: true }))) return;
    setBusy(true); setMsg(null);
    try {
      await apiFetch(`/files/${fileId}`, { method: 'DELETE' });
      onChange({ url: null, fileId: null });
      setMsg({ kind: 'success', text: p.removed });
    } catch (err) { setMsg({ kind: 'error', text: errorText(text.errors, err) }); }
    finally { setBusy(false); }
  }

  return (
    <div className="grid gap-2">
      <p className="text-sm font-medium">{title}</p>
      <div className={`grid place-items-center overflow-hidden rounded-xl border border-dashed border-line bg-surface-2 ${purpose === 'logo' ? 'h-32 w-32' : 'h-32 w-full max-w-md'}`}>
        {url
          // eslint-disable-next-line @next/next/no-img-element -- signed, short-lived storage URL: next/image optimisation does not apply
          ? <img src={url} alt={title} className="h-full w-full object-contain" />
          : <span className="text-xs text-muted">{p.noImage}</span>}
      </div>
      <p className="text-xs text-muted">{hint}</p>
      <div className="flex flex-wrap gap-2">
        <input ref={pick} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label={title} onChange={onFile} data-max={MAX_BYTES[purpose]} />
        <Button type="button" variant="secondary" disabled={busy} onClick={() => pick.current?.click()} className="h-9">{busy ? p.uploading : url ? p.replace : p.choose}</Button>
        {url && <Button type="button" variant="ghost" disabled={busy} onClick={remove} className="h-9 !text-danger">{text.common.remove}</Button>}
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
    </div>
  );
}
