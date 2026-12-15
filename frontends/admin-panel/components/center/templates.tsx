'use client';
import { confirmAction } from '@/components/ui/dialog';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, Pill } from '@/components/ui/card';
import { IconChip } from '@/components/ui/icon';
import { errorText, input } from './common';

type C = typeof import('@/lib/i18n').dictionaries.en.c;
type Loc = 'en' | 'bn';
interface Text { subject: string; headline: string; message: string }
interface Tpl { key: string; variables: string[]; defaults: Record<Loc, Text>; overrides: Record<Loc, (Text & { updated_at: string }) | null> }
interface Res { samples: Record<Loc, Record<string, string>>; data: Tpl[] }
const MAX = { subject: 150, headline: 120, message: 2000 } as const;
const FIELDS = ['subject', 'headline', 'message'] as const;

export function TemplatesPage({ text, locale }: { text: C; locale: Loc }) {
  const t = text.tpl;
  const [res, setRes] = useState<Res | null>(null); const [key, setKey] = useState('class.cancelled'); const [loc, setLoc] = useState<Loc>(locale);
  const [draft, setDraft] = useState<Text>({ subject: '', headline: '', message: '' }); const [preview, setPreview] = useState<Text | null>(null);
  const [error, setError] = useState(''); const [ok, setOk] = useState(''); const [busy, setBusy] = useState(false);
  const last = useRef<(typeof FIELDS)[number]>('message'); const refs = useRef<Partial<Record<(typeof FIELDS)[number], HTMLInputElement | HTMLTextAreaElement | null>>>({});

  const load = useCallback(async () => { try { setRes(await apiFetch<Res>('/notify/templates')); } catch (e) { setError(errorText(text.errors, e)); } }, [text]);
  useEffect(() => { void load(); }, [load]);
  const cur = res?.data.find((x) => x.key === key);
  // switching template or language loads the saved wording, or the standard one to start from
  useEffect(() => { if (cur) { const o = cur.overrides[loc]; setDraft(o ? { subject: o.subject, headline: o.headline, message: o.message } : cur.defaults[loc]); } }, [cur?.key, loc, res]); // eslint-disable-line react-hooks/exhaustive-deps
  // messages belong to one template and language: a reload after saving must not wipe "Saved"
  useEffect(() => { setOk(''); setError(''); }, [key, loc]);
  // live preview with sample values (debounced)
  useEffect(() => {
    if (!cur || !draft.subject.trim() || !draft.headline.trim() || !draft.message.trim()) { setPreview(null); return; }
    const h = setTimeout(() => { apiFetch<Text>(`/notify/templates/${key}/${loc}/preview`, { method: 'POST', body: draft }).then(setPreview).catch(() => setPreview(null)); }, 300);
    return () => clearTimeout(h);
  }, [draft, key, loc, cur]);

  const saved = cur?.overrides[loc] ?? null;
  const same = (a: Text, b: Text) => a.subject === b.subject && a.headline === b.headline && a.message === b.message;
  const dirty = cur ? !same(draft, saved ?? cur.defaults[loc]) : false;
  function insert(v: string) {
    const f = last.current; const el = refs.current[f]; const tag = `{${v}}`;
    const start = el?.selectionStart ?? draft[f].length; const end = el?.selectionEnd ?? start;
    const next = draft[f].slice(0, start) + tag + draft[f].slice(end);
    setDraft({ ...draft, [f]: next });
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(start + tag.length, start + tag.length); });
  }
  async function save() {
    setBusy(true); setError(''); setOk('');
    try { await apiFetch(`/notify/templates/${key}/${loc}`, { method: 'PUT', body: draft }); setOk(t.saved); await load(); } catch (e) { setError(errorText(t.errors, e)); } finally { setBusy(false); }
  }
  async function reset() {
    if (!(await confirmAction(t.confirmReset, { danger: true }))) return;
    setBusy(true); setError(''); setOk('');
    try { await apiFetch(`/notify/templates/${key}/${loc}`, { method: 'DELETE' }); setOk(t.resetDone); await load(); } catch (e) { setError(errorText(text.errors, e)); } finally { setBusy(false); }
  }

  return (
    <>
      <div className="page-head"><div><h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight"><IconChip name="pencil" />{t.title}</h1><p className="mt-1 text-sm text-muted">{t.sub}</p></div></div>
      {error && <Alert>{error}</Alert>}{ok && <Alert kind="success">{ok}</Alert>}
      {!res ? <div className="skeleton mt-5 h-64" /> : (
        <div className="mt-5 grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
          <nav aria-label={t.title} className="grid content-start gap-2" id="tpl-list">
            {res.data.map((x) => (
              <button key={x.key} type="button" data-key={x.key} aria-current={x.key === key} onClick={() => setKey(x.key)} className={`rounded-2xl border p-3 text-left transition ${x.key === key ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:bg-surface-2'}`}>
                <span className="flex items-center justify-between gap-2"><span className="text-sm font-medium">{t.names[x.key] ?? x.key}</span><span className="flex gap-1">{(['en', 'bn'] as const).map((l) => x.overrides[l] && <Pill key={l} tone="accent">{l.toUpperCase()}</Pill>)}</span></span>
                <span className="mt-1 block text-xs text-muted">{t.about[x.key]}</span>
              </button>
            ))}
          </nav>
          {cur && (
            <Card>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg font-semibold">{t.names[cur.key] ?? cur.key} <span className="ml-1 align-middle"><Pill tone={saved ? 'accent' : 'muted'}>{saved ? t.custom : t.standard}</Pill></span></h2>
                <div className="flex items-center gap-2" role="tablist" aria-label={t.language}>{(['en', 'bn'] as const).map((l) => <button key={l} type="button" role="tab" id={`tpl-lang-${l}`} aria-selected={loc === l} onClick={() => setLoc(l)} className={`h-8 rounded-full border px-3 text-xs font-medium ${loc === l ? 'border-accent bg-accent text-white' : 'border-line text-muted'}`}>{l === 'en' ? 'English' : 'বাংলা'}{cur.overrides[l] ? ' ●' : ''}</button>)}</div>
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-1.5" aria-label={t.placeholders}>
                <span className="text-xs text-muted">{t.placeholders}:</span>
                {cur.variables.map((v) => <button key={v} type="button" data-var={v} title={t.vars[v]} onClick={() => insert(v)} className="rounded-full border border-line bg-surface-2 px-2.5 py-1 font-mono text-xs hover:border-accent hover:text-accent">{`{${v}}`}</button>)}
              </div>
              <div className="mt-4 grid gap-3">
                {FIELDS.map((f) => (
                  <label key={f} className="grid gap-1.5 text-sm"><span className="flex justify-between text-muted"><span>{t[f]}</span><span className="text-xs tabular-nums">{t.chars.replace('{n}', String(draft[f].length)).replace('{max}', String(MAX[f]))}</span></span>
                    {f === 'message'
                      ? <textarea id={`tpl-${f}`} ref={(el) => { refs.current[f] = el; }} className={`${input} h-auto min-h-36 py-2`} value={draft[f]} maxLength={MAX[f]} onFocus={() => { last.current = f; }} onChange={(e) => setDraft({ ...draft, [f]: e.target.value })} />
                      : <input id={`tpl-${f}`} ref={(el) => { refs.current[f] = el; }} className={`${input} h-11`} value={draft[f]} maxLength={MAX[f]} onFocus={() => { last.current = f; }} onChange={(e) => setDraft({ ...draft, [f]: e.target.value })} />}
                  </label>
                ))}
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button type="button" id="tpl-save" disabled={busy || !dirty || FIELDS.some((f) => !draft[f].trim())} onClick={() => void save()}>{t.save}</Button>
                {saved && <Button type="button" variant="secondary" id="tpl-reset" disabled={busy} onClick={() => void reset()}>{t.reset}</Button>}
                {!saved && dirty && <Button type="button" variant="ghost" disabled={busy} onClick={() => setDraft(cur.defaults[loc])}>{t.useStart}</Button>}
              </div>
              <div className="mt-5 rounded-2xl border border-line bg-surface-2 p-4" id="tpl-preview" aria-live="polite">
                <p className="text-xs font-medium uppercase tracking-wide text-muted">{t.preview}</p>
                {preview ? (<><p className="mt-2 text-sm"><span className="text-muted">{t.subject}:</span> <strong id="tpl-prev-subject">{preview.subject}</strong></p><p className="mt-3 text-base font-semibold">{preview.headline}</p><p className="mt-1 whitespace-pre-line text-sm">{preview.message}</p></>) : <p className="mt-2 text-sm text-muted">—</p>}
              </div>
              <p className="mt-3 text-xs text-muted">{t.note}</p>
            </Card>
          )}
        </div>
      )}
    </>
  );
}
