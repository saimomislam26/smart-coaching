'use client';
import { useState } from 'react';
import { Icon, type IconName } from '@/components/ui/icon';
import type { Landing } from '@/lib/landing';

const ICON: Record<string, IconName> = { owner: 'building', teacher: 'teacher', student: 'graduation', guardian: 'users' };

/** Who gets what: one tab per role. */
export function RoleTabs({ roles }: { roles: Landing['roles'] }) {
  const [k, setK] = useState(roles.tabs[0].key);
  const tab = roles.tabs.find((x) => x.key === k) ?? roles.tabs[0];
  return (
    <div className="mt-10">
      <div role="tablist" aria-label={roles.title} className="flex flex-wrap gap-2">
        {roles.tabs.map((x) => (
          <button key={x.key} role="tab" id={`role-${x.key}`} aria-selected={k === x.key} aria-controls="role-panel" onClick={() => setK(x.key)}
            className={`inline-flex h-10 items-center gap-2 rounded-full border px-4 text-sm transition-colors ${k === x.key ? 'border-accent bg-accent text-accent-fg' : 'border-line bg-surface text-muted hover:text-fg'}`}>
            <Icon name={ICON[x.key] ?? 'user'} className="h-4 w-4" />{x.name}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="role-panel" aria-labelledby={`role-${tab.key}`} className="mt-6 grid gap-8 rounded-3xl border border-line bg-surface p-6 sm:p-9 md:grid-cols-5">
        <div className="md:col-span-2">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-accent-soft text-accent"><Icon name={ICON[tab.key] ?? 'user'} className="h-6 w-6" /></span>
          <h3 className="mt-5 text-2xl font-semibold tracking-tight">{tab.headline}</h3>
          <a href={tab.href} className="mt-6 inline-flex h-11 items-center gap-2 rounded-full bg-accent px-5 text-sm font-medium text-accent-fg hover:opacity-90">{tab.cta}<Icon name="arrow" className="h-4 w-4" /></a>
        </div>
        <ul className="grid gap-3 md:col-span-3">
          {tab.points.map((p) => (
            <li key={p} className="flex items-start gap-3 rounded-xl border border-line bg-bg px-4 py-3 text-sm"><Icon name="checkCircle" className="mt-0.5 h-4 w-4 shrink-0 text-success" /><span>{p}</span></li>
          ))}
        </ul>
      </div>
    </div>
  );
}
