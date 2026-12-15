import { hash, verify } from '@node-rs/argon2';

// argon2id (algorithm 2) with OWASP-style parameters.
const OPTS = { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export const hashPassword = (plain: string) => hash(plain, OPTS);

export async function verifyPassword(stored: string | null, plain: string): Promise<boolean> {
  if (!stored) { await verify(await dummy(), plain).catch(() => false); return false; } // keep timing similar
  return verify(stored, plain).catch(() => false);
}

// Hash of a random value, used to equalise timing when the user does not exist.
let dummyHash: Promise<string> | undefined;
const dummy = () => (dummyHash ??= hash(`x-${Math.random()}`, OPTS));

/** Min 8 chars, must mix letters and digits. */
export function passwordProblem(p: string): string | null {
  if (p.length < 8) return 'Password must be at least 8 characters';
  if (!/[A-Za-z]/.test(p) || !/\d/.test(p)) return 'Password must contain letters and digits';
  return null;
}
