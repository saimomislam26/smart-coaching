import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { AppError } from '../lib';

/**
 * Gateway passwords at rest: AES-256-GCM with a key from BILLING_SECRET_KEY. `context` (center + provider) is bound into the
 * result, so a stored value copied to another center's row cannot be opened.
 */
function key(): Buffer {
  const secret = process.env.BILLING_SECRET_KEY ?? '';
  if (secret.length < 16) throw new AppError('SECRET_KEY_MISSING', 503, 'Online payment is not set up on this server (BILLING_SECRET_KEY)');
  return createHash('sha256').update(secret).digest();
}

export function seal(plain: string, context: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  c.setAAD(Buffer.from(context));
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), body].map((b) => b.toString('base64')).join('.');
}

export function open(sealed: string, context: string): string {
  const [iv, tag, body] = sealed.split('.').map((s) => Buffer.from(s, 'base64'));
  const d = createDecipheriv('aes-256-gcm', key(), iv);
  d.setAAD(Buffer.from(context));
  d.setAuthTag(tag);
  return Buffer.concat([d.update(body), d.final()]).toString('utf8');
}
