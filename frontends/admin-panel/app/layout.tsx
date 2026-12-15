import './globals.css';
import type { ReactNode } from 'react';
import { Inter, Noto_Sans_Bengali } from 'next/font/google';
import { RegisterSw } from '@/components/register-sw';
import { DialogHost } from '@/components/ui/dialog';
import { dictionaries, getLocale } from '@/lib/i18n';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });
const bengali = Noto_Sans_Bengali({ subsets: ['bengali'], variable: '--font-bengali', display: 'swap' });

export const metadata = {
  title: 'Smart Coaching Admin',
  description: 'Admin panel for coaching centers and the platform team.',
  applicationName: 'Smart Coaching',
  appleWebApp: { capable: true, title: 'Smart Coaching', statusBarStyle: 'default' as const },
};
export const viewport = { themeColor: '#4f46e5' };

// Applies the saved theme before first paint (no flash).
const themeScript = `try{var t=localStorage.getItem('theme')||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');document.documentElement.dataset.theme=t}catch(e){}`;

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  const c = dictionaries[locale].c.common;
  return (
    <html lang={locale} className={`${inter.variable} ${bengali.variable}`} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body className="min-h-screen">{children}<RegisterSw /><DialogHost labels={{ title: c.sure, confirm: c.yes, close: c.close }} /></body>
    </html>
  );
}
