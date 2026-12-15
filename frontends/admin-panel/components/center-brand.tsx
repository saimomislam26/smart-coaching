'use client';
import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/auth-client';
import { Icon } from './ui/icon';

const pretty = (r: string) => r.replace(/[_-]+/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** Top-bar identity of a center account: logo + center name, then the signed-in person's role. */
export function CenterBrand({ fallback }: { fallback: string }) {
  const [center, setCenter] = useState<{ name: string; logo_url: string | null } | null>(null);
  const [roles, setRoles] = useState<string[]>([]);
  useEffect(() => {
    apiFetch<{ name: string; logo_url: string | null }>('/me/center').then(setCenter).catch(() => undefined);
    apiFetch<{ roles?: string[] }>('/auth/me').then((m) => setRoles(m.roles ?? [])).catch(() => undefined);
  }, []);
  const role = roles[0] ? `${pretty(roles[0])}${roles.length > 1 ? ` +${roles.length - 1}` : ''}` : '';
  return (
    <span className="inline-flex min-w-0 items-center gap-2 whitespace-nowrap text-sm">
      {center?.logo_url
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={center.logo_url} alt="" className="h-7 w-7 flex-none rounded-md border border-line object-cover" />
        : <Icon name="building" className="h-4 w-4 flex-none text-accent" />}
      <span className="min-w-0 truncate font-semibold">{center?.name ?? fallback}</span>
      {role && <span className="flex-none rounded-full border border-line px-2 py-0.5 text-xs font-medium text-muted">{role}</span>}
    </span>
  );
}
