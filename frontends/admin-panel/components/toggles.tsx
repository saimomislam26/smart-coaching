'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

export function LocaleToggle({ locale, label }: { locale: 'en' | 'bn'; label: string }) {
  const router = useRouter();
  const next = locale === 'en' ? 'bn' : 'en';
  return (
    <button
      aria-label={label}
      onClick={() => {
        document.cookie = `locale=${next}; path=/; max-age=31536000; samesite=lax`;
        router.refresh();
      }}
      className="h-9 rounded-full border border-line px-3 text-xs font-medium text-muted hover:text-fg"
    >
      {locale === 'en' ? 'বাংলা' : 'EN'}
    </button>
  );
}

export function ThemeToggle({ label }: { label: string }) {
  const [dark, setDark] = useState(false);
  useEffect(() => setDark(document.documentElement.dataset.theme === 'dark'), []);
  return (
    <button
      aria-label={label}
      onClick={() => {
        const next = dark ? 'light' : 'dark';
        document.documentElement.dataset.theme = next;
        try { localStorage.setItem('theme', next); } catch {}
        setDark(!dark);
      }}
      className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-line text-muted hover:text-fg"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
        {dark ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></> : <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />}
      </svg>
    </button>
  );
}
