'use client';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ApiError, apiFetch, myCenters, type CenterCard } from '@/lib/auth-client';
import { Icon, type IconName } from '../ui/icon';
import { AuthGate } from '../auth-gate';

export type Kind = 'student' | 'teacher' | 'guardian';
type Dict = typeof import('@/lib/i18n').dictionaries.en;
export interface Texts { me: Dict['me']; att: Dict['attp']; fees: Dict['feesp']; pn: Dict['pn']; portal: Dict['portal'] }
export interface MeData { id: string; display_name: string; phone: string | null; email: string | null; locale: string; roles: string[]; linked_student_ids: string[] }
export interface Center { name: string; slug: string; phone: string | null; email: string | null; address: { district?: string; line1?: string } | null; logo_url: string | null }
export interface Child { id: string; name: string; student_code: string; status: string; class_name: string | null; relation: string; batches: { id: string; name: string; code: string }[] }
export interface Mine { id: string; name: string; student_code: string; status: string; class_name: string | null; enrollments: { id: string; status: string; batch_name: string; batch_code: string }[] }
export interface PortalCtx { kind: Kind; locale: string; t: Texts; me: MeData | null; center: Center | null; children: Child[]; mine: Mine | null; centers: CenterCard[]; error: string }

const Ctx = createContext<PortalCtx | null>(null);
export const usePortal = () => { const c = useContext(Ctx); if (!c) throw new Error('usePortal outside the portal'); return c; };
export const msg = (t: Record<string, string>, e: unknown) => t[e instanceof ApiError ? e.code : 'UNKNOWN'] ?? t.UNKNOWN;

/** The sections of each portal. Each one is its own page, so a person sees one thing at a time instead of one long page. */
export const SECTIONS: Record<Kind, { key: string; icon: IconName; label: keyof Texts['pn'] }[]> = {
  student: [
    { key: '', icon: 'home', label: 'overview' }, { key: 'classes', icon: 'calendar', label: 'classes' }, { key: 'attendance', icon: 'checkCircle', label: 'attendance' },
    { key: 'fees', icon: 'wallet', label: 'fees' }, { key: 'account', icon: 'user', label: 'account' },
  ],
  guardian: [
    { key: '', icon: 'home', label: 'overview' }, { key: 'children', icon: 'users', label: 'children' }, { key: 'classes', icon: 'calendar', label: 'classes' },
    { key: 'attendance', icon: 'checkCircle', label: 'attendance' }, { key: 'fees', icon: 'wallet', label: 'fees' }, { key: 'account', icon: 'user', label: 'account' },
  ],
  teacher: [
    { key: '', icon: 'home', label: 'overview' }, { key: 'classes', icon: 'calendar', label: 'classes' }, { key: 'take', icon: 'checkCircle', label: 'take' },
    { key: 'leave', icon: 'clipboard', label: 'leave' }, { key: 'account', icon: 'user', label: 'account' },
  ],
};

export function PortalShell({ kind, locale, t, children }: { kind: Kind; locale: string; t: Texts; children: ReactNode }) {
  return (
    <AuthGate allow={[kind]} signOutLabel={t.portal.signOut} loadingLabel={t.portal.loading}>
      <Inner kind={kind} locale={locale} t={t}>{children}</Inner>
    </AuthGate>
  );
}

function Inner({ kind, locale, t, children }: { kind: Kind; locale: string; t: Texts; children: ReactNode }) {
  const path = usePathname();
  const [me, setMe] = useState<MeData | null>(null);
  const [center, setCenter] = useState<Center | null>(null);
  const [kids, setKids] = useState<Child[]>([]);
  const [mine, setMine] = useState<Mine | null>(null);
  const [centers, setCenters] = useState<CenterCard[]>([]);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      const [m, c] = await Promise.all([apiFetch<MeData>('/auth/me'), apiFetch<Center>('/me/center')]);
      setMe(m); setCenter(c); setError('');
      if (kind === 'guardian' || kind === 'student') setCenters(await myCenters().catch(() => []));
      if (kind === 'student') setMine(await apiFetch<Mine>('/student/me').catch(() => null));
      if (kind === 'guardian') setKids((await apiFetch<{ data: Child[] }>('/guardian/children').catch(() => ({ data: [] as Child[] }))).data);
    } catch (e) { setError(msg(t.me.errors, e)); }
  }, [kind, t]);
  useEffect(() => { void load(); }, [load]);

  const base = `/${kind}`; const here = path.replace(/\/$/, '');
  const items = SECTIONS[kind];
  const active = (k: string) => (k === '' ? here === base : here === `${base}/${k}`);
  return (
    <Ctx.Provider value={{ kind, locale, t, me, center, children: kids, mine, centers, error }}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[13.5rem_minmax(0,1fr)] lg:gap-8">
        {/* sidebar on a computer, a scrolling tab strip on a phone */}
        <nav aria-label={t.pn.menu} className="lg:sticky lg:top-24 lg:self-start">
          <ul className="-mx-4 flex gap-1 overflow-x-auto px-4 pb-1 lg:mx-0 lg:grid lg:gap-1 lg:overflow-visible lg:px-0 lg:pb-0">
            {items.map((s) => (
              <li key={s.key} className="shrink-0">
                <Link href={s.key ? `${base}/${s.key}` : base} aria-current={active(s.key) ? 'page' : undefined}
                  className={`flex min-h-11 items-center gap-2.5 whitespace-nowrap rounded-xl px-3.5 text-sm font-medium transition ${active(s.key) ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-surface-2 hover:text-fg'}`}>
                  <Icon name={s.icon} className="h-[18px] w-[18px]" />{t.pn[s.label] as string}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="min-w-0">
          {error && <p role="alert" className="mb-4 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
          {children}
        </div>
      </div>
    </Ctx.Provider>
  );
}
