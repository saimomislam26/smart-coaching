'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Icon, type IconName } from './ui/icon';

/** Sidebar link that highlights itself for the current page (exact match for the area root, prefix match otherwise). */
export function NavLink({ href, root, icon, children }: { href: string; root: string; icon: IconName; children: React.ReactNode }) {
  const path = usePathname();
  const active = href === root ? path === root : path === href || path.startsWith(href + '/');
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={`group flex items-center gap-2.5 whitespace-nowrap rounded-xl px-3 py-2 text-sm transition-colors ${active ? 'bg-accent-soft font-medium text-accent' : 'text-muted hover:bg-surface-2 hover:text-fg'}`}
    >
      <Icon name={icon} className={`h-[18px] w-[18px] ${active ? '' : 'opacity-70 group-hover:opacity-100'}`} />
      {children}
    </Link>
  );
}
