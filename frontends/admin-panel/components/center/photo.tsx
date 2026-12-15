'use client';
import { confirmAction } from '@/components/ui/dialog';
import { useRef, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { uploadPhoto } from '@/lib/files';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { errorText } from './common';

type C = typeof import('@/lib/i18n').dictionaries.en.c;

/** Round photo with "add / change / remove" for a student or teacher. The picture goes straight to storage (signed upload). */
export function PhotoField({ text, kind, id, name, url, onChanged }: { text: C; kind: 'students' | 'teachers'; id: string; name: string; url: string | null; onChanged?: (url: string | null) => void }) {
  const p = text.pe.photo;
  const [shown, setShown] = useState<string | null>(url);
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [ok, setOk] = useState('');
  const input = useRef<HTMLInputElement>(null);

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    setBusy(true); setError(''); setOk('');
    try { const u = await uploadPhoto(f, kind, id); setShown(u); onChanged?.(u); setOk(p.saved); }
    catch (err) { setError(errorText(text.errors, err)); } finally { setBusy(false); }
  }
  async function remove() {
    if (!(await confirmAction(p.confirmRemove, { danger: true }))) return;
    setBusy(true); setError(''); setOk('');
    try { await apiFetch(`/${kind}/${id}/photo`, { method: 'DELETE' }); setShown(null); onChanged?.(null); setOk(p.removed); }
    catch (err) { setError(errorText(text.errors, err)); } finally { setBusy(false); }
  }
  return (
    <div className="flex items-center gap-4">
      {shown
        // eslint-disable-next-line @next/next/no-img-element -- short-lived signed storage link; next/image optimisation does not apply
        ? <img src={shown} alt={name} className="h-16 w-16 rounded-full border border-line object-cover" />
        : <span aria-hidden className="grid h-16 w-16 place-items-center rounded-full bg-accent-soft text-xl font-semibold text-accent">{name.trim().slice(0, 1)}</span>}
      <div>
        <div className="flex flex-wrap gap-2">
          <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label={p.choose} onChange={pick} />
          <Button type="button" variant="secondary" className="h-9" disabled={busy} onClick={() => input.current?.click()}>{busy ? p.uploading : shown ? p.change : p.add}</Button>
          {shown && <Button type="button" variant="ghost" className="h-9 !text-danger" disabled={busy} onClick={() => void remove()}>{p.remove}</Button>}
        </div>
        <p className="mt-1 text-xs text-muted">{p.hint}</p>
        {error && <div className="mt-2"><Alert>{error}</Alert></div>}
        {ok && <p role="status" className="mt-1 text-xs text-success">{ok}</p>}
      </div>
    </div>
  );
}
