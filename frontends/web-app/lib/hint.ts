import { cookies } from 'next/headers';

export type HintType = 'student' | 'teacher' | 'guardian' | 'staff' | 'platform';
const TYPES: HintType[] = ['student', 'teacher', 'guardian', 'staff', 'platform'];
const ADMIN_URL = process.env.NEXT_PUBLIC_ADMIN_URL ?? 'http://localhost:3100';

/** What kind of account was last signed in on this browser (a display hint only — the real session is the httpOnly cookie). */
export async function getHint(): Promise<HintType | null> {
  const v = (await cookies()).get('sc_hint')?.value as HintType | undefined;
  return v && TYPES.includes(v) ? v : null;
}

/** Where "my portal" is for each account type. Staff and the platform team live in the admin panel (another app). */
export function portalFor(t: HintType): { href: string; external: boolean } {
  if (t === 'staff') return { href: `${ADMIN_URL}/center`, external: true };
  if (t === 'platform') return { href: `${ADMIN_URL}/platform`, external: true };
  return { href: `/${t}`, external: false };
}
