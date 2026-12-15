'use client';
import { useEffect } from 'react';

/** Registers the small service worker (installable app, offline page). Skipped in development. */
export function RegisterSw() {
  useEffect(() => { if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') void navigator.serviceWorker.register('/sw.js').catch(() => {}); }, []);
  return null;
}
