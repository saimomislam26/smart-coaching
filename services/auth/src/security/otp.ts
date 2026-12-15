import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

export const OTP_TTL_MINUTES = 10;
export const INVITE_TTL_MINUTES = 48 * 60;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_MAX_PER_HOUR = 5;

const pepper = () => process.env.OTP_PEPPER ?? 'dev-only-otp-pepper';

/** 6-digit numeric code from a CSPRNG. */
export const newOtp = () => String(randomInt(0, 1_000_000)).padStart(6, '0');

/** Only this HMAC is stored — the code itself never touches the database as plain text. */
export const hashOtp = (code: string) => createHmac('sha256', pepper()).update(code).digest('hex');

export function otpMatches(code: string, storedHash: string): boolean {
  const a = Buffer.from(hashOtp(code), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
