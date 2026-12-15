'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { Icon } from '@/components/ui/icon';

interface Item { id: string; kind: string; title: string; body: string; link: string | null; created_at: string; read: boolean }
interface Page { data: Item[]; unread: number; next_before: string | null }
export interface BellLabels { title: string; empty: string; markAll: string; open: string; more: string; error: string }

const ago = (iso: string, bn: boolean) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  const f = (n: number, en: string, b: string) => (bn ? `${n.toLocaleString('bn-BD')} ${b} আগে` : `${n}${en} ago`);
  return m < 1 ? (bn ? 'এইমাত্র' : 'just now') : m < 60 ? f(m, 'm', 'মিনিট') : m < 1440 ? f(Math.round(m / 60), 'h', 'ঘণ্টা') : f(Math.round(m / 1440), 'd', 'দিন');
};

/** The bell: unread count (checked every 30 s while the tab is visible) and a dropdown inbox. Used by the admin panel; the website has the same one. */
export function Bell({ labels, bn }: { labels: BellLabels; bn: boolean }) {
  const [unread, setUnread] = useState(0); const [open, setOpen] = useState(false); const [items, setItems] = useState<Item[]>([]); const [next, setNext] = useState<string | null>(null); const [err, setErr] = useState(false); const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const poll = useCallback(async () => { if (document.hidden) return; try { setUnread((await apiFetch<{ unread: number }>('/notify/notifications/unread-count')).unread); } catch { /* the bell stays quiet if the service is away */ } }, []);
  useEffect(() => { void poll(); const t = setInterval(() => void poll(), 30000); return () => clearInterval(t); }, [poll]);
  const load = useCallback(async (before?: string) => {
    setBusy(true); setErr(false);
    try { const r = await apiFetch<Page>(`/notify/notifications?limit=15${before ? `&before=${encodeURIComponent(before)}` : ''}`); setItems((x) => (before ? [...x, ...r.data] : r.data)); setNext(r.next_before); setUnread(r.unread); }
    catch { setErr(true); } finally { setBusy(false); }
  }, []);
  useEffect(() => { if (open) void load(); }, [open, load]);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  async function readOne(i: Item) {
    if (!i.read) { setItems((x) => x.map((y) => (y.id === i.id ? { ...y, read: true } : y))); setUnread((n) => Math.max(0, n - 1)); try { await apiFetch(`/notify/notifications/${i.id}/read`, { method: 'POST', body: {} }); } catch { /* shown again next time */ } }
    if (i.link) window.location.href = i.link;
  }
  async function readAll() { setItems((x) => x.map((y) => ({ ...y, read: true }))); setUnread(0); try { await apiFetch('/notify/notifications/read-all', { method: 'POST', body: {} }); } catch { void load(); } }
  return (
    <div className="relative" ref={box}>
      <button type="button" id="bell" aria-label={`${labels.open}${unread ? ` (${unread})` : ''}`} aria-expanded={open} onClick={() => setOpen((o) => !o)} className="relative inline-flex h-9 w-9 items-center justify-center rounded-full border border-line text-muted transition hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-accent">
        <Icon name="bell" className="h-4 w-4" />
        {unread > 0 && <span id="bell-count" className="absolute -right-1 -top-1 min-w-[18px] rounded-full bg-danger px-1 text-center text-[10px] font-semibold leading-[18px] text-white">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div id="bell-panel" role="dialog" aria-label={labels.title} className="fixed inset-x-3 top-16 z-30 max-h-[70vh] overflow-hidden rounded-2xl border border-line bg-surface shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-11 sm:w-96">
          <div className="flex items-center justify-between border-b border-line px-4 py-3"><h2 className="text-sm font-semibold">{labels.title}</h2>{unread > 0 && <button type="button" id="bell-readall" onClick={() => void readAll()} className="text-xs font-medium text-accent hover:underline">{labels.markAll}</button>}</div>
          <ul className="max-h-[58vh] divide-y divide-line overflow-y-auto">
            {items.length === 0 && !busy && !err && <li className="px-4 py-8 text-center text-sm text-muted">{labels.empty}</li>}
            {err && <li className="px-4 py-6 text-center text-sm text-danger">{labels.error}</li>}
            {items.map((i) => (
              <li key={i.id}><button type="button" onClick={() => void readOne(i)} className={`flex w-full gap-3 px-4 py-3 text-left transition hover:bg-surface-2 ${i.read ? '' : 'bg-accent/5'}`}>
                <span aria-hidden className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${i.read ? 'bg-transparent' : 'bg-accent'}`} />
                <span className="min-w-0"><span className={`block text-sm ${i.read ? '' : 'font-semibold'}`}>{i.title}</span>{i.body && <span className="mt-0.5 line-clamp-2 block text-xs text-muted">{i.body}</span>}<span className="mt-1 block text-[11px] text-muted">{ago(i.created_at, bn)}</span></span>
              </button></li>
            ))}
          </ul>
          {next && <button type="button" disabled={busy} onClick={() => void load(next)} className="w-full border-t border-line py-2.5 text-xs font-medium text-accent hover:bg-surface-2">{labels.more}</button>}
        </div>
      )}
    </div>
  );
}
