'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { Icon, type IconName } from './ui/icon';

export interface NavGroup { label: string; links: [href: string, label: string, icon: IconName][] }

/** Sidebar (desktop) + slide-in drawer (phones). Links are grouped, the current page has an accent bar, and the drawer closes on navigation. */
export function Sidebar({ groups, root, brand, openLabel, closeLabel }: { groups: NavGroup[]; root: string; brand: ReactNode; openLabel: string; closeLabel: string }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : '';
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', k); return () => { window.removeEventListener('keydown', k); document.body.style.overflow = ''; };
  }, [open]);

  const nav = (
    <nav aria-label="Main" className="grid gap-4 px-3 pb-8">
      {groups.map((g) => (
        <div key={g.label}>
          <p className="mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-muted/80">{g.label}</p>
          <div className="grid gap-0.5">
            {g.links.map(([href, label, icon]) => {
              const active = href === root ? path === root : path === href || path.startsWith(href + '/');
              return (
                <Link key={href} href={href} aria-current={active ? 'page' : undefined}
                  className={`group relative flex items-center gap-3 rounded-xl px-3 py-2 text-sm transition-colors ${active ? 'bg-accent-soft font-semibold text-accent' : 'text-muted hover:bg-surface-2 hover:text-fg'}`}>
                  {active && <span aria-hidden className="absolute -left-3 top-2 bottom-2 w-1 rounded-r-full bg-accent" />}
                  <span className={`grid size-7 shrink-0 place-items-center rounded-lg transition-colors ${active ? 'bg-accent text-accent-fg' : 'text-muted group-hover:text-accent'}`}><Icon name={icon} className="h-[17px] w-[17px]" /></span>
                  <span className="truncate">{label}</span>
                </Link>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );

  return (
    <>
      {/* phones: menu button lives in the header via this fixed portal-less trigger */}
      <button type="button" aria-label={openLabel} aria-expanded={open} onClick={() => setOpen(true)}
        className="fixed left-3 top-3 z-20 grid size-10 place-items-center rounded-xl border border-line bg-surface shadow-[var(--shadow-card)] md:hidden">
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
      </button>
      {/* backdrop (phones only) */}
      <div onClick={() => setOpen(false)} aria-hidden className={`fixed inset-0 z-40 bg-black/40 backdrop-blur-[2px] transition-opacity md:hidden ${open ? 'opacity-100' : 'pointer-events-none opacity-0'}`} />
      {/* one sidebar: a slide-in drawer on phones, a sticky column from md up */}
      <aside className={`fixed inset-y-0 left-0 z-50 w-[17.5rem] max-w-[85vw] overflow-y-auto border-r border-line bg-surface transition-transform duration-200 md:static md:sticky md:top-0 md:z-auto md:h-screen md:w-auto md:max-w-none md:translate-x-0 ${open ? 'translate-x-0 shadow-2xl' : '-translate-x-full'}`}>
        <div className="flex h-16 items-center justify-between px-5">{brand}
          <button type="button" aria-label={closeLabel} onClick={() => setOpen(false)} className="grid size-9 place-items-center rounded-full border border-line text-muted md:hidden"><svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg></button>
        </div>{nav}
      </aside>
    </>
  );
}
