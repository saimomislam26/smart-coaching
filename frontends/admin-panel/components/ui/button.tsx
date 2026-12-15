import Link from 'next/link';
import type { ComponentProps, ReactNode } from 'react';

type Variant = 'primary' | 'secondary' | 'ghost';
const base =
  'inline-flex items-center justify-center gap-2 rounded-full text-sm font-medium whitespace-nowrap transition-colors disabled:opacity-50';
const variants: Record<Variant, string> = {
  primary: 'bg-accent text-accent-fg shadow-sm hover:opacity-90',
  secondary: 'border border-line bg-surface text-fg hover:bg-surface-2',
  ghost: 'text-muted hover:bg-surface-2 hover:text-fg',
};

/** Default size is h-11/px-5; passing your own h-* or px-* in className replaces it (Tailwind would otherwise keep the larger one). */
const size = (c: string) => `${/(^|\s)h-/.test(c) ? '' : 'h-11'} ${/(^|\s)px-/.test(c) ? '' : 'px-5'}`;

export function ButtonLink({ href, variant = 'primary', children, className = '' }: { href: string; variant?: Variant; children: ReactNode; className?: string }) {
  return <Link href={href} className={`${base} ${size(className)} ${variants[variant]} ${className}`}>{children}</Link>;
}

export function Button({ variant = 'primary', className = '', ...p }: ComponentProps<'button'> & { variant?: Variant }) {
  return <button {...p} className={`${base} ${size(className)} ${variants[variant]} ${className}`} />;
}
