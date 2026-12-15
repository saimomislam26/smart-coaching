import type { MetadataRoute } from 'next';

/** Makes the admin panel installable ("Add to home screen") on a phone. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Smart Coaching',
    short_name: 'Coaching',
    description: 'Run a coaching center: students, classes, attendance and fees.',
    start_url: '/center',
    scope: '/',
    display: 'standalone',
    background_color: '#f8fafc',
    theme_color: '#4f46e5',
    icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }, { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'maskable' }],
  };
}
