import { createHash, randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { SignJWT, exportJWK, calculateJwkThumbprint, generateKeyPair, importPKCS8, exportPKCS8, exportSPKI, type KeyLike, type JWK } from 'jose';
import type { JwtClaims } from '../lib';

export const ISSUER = 'smart-coaching-auth';
export const ACCESS_TTL_SECONDS = 15 * 60;

export class TokenService {
  private constructor(private privateKey: KeyLike, public readonly publicJwk: JWK) {}

  /** Key source: JWT_PRIVATE_KEY_PEM (PKCS8) → else a dev key file (created on first run, git-ignored). */
  static async create(env = process.env, keyDir = path.resolve(process.cwd(), '.keys')): Promise<TokenService> {
    let privPem = env.JWT_PRIVATE_KEY_PEM?.replace(/\\n/g, '\n');
    if (!privPem) {
      const f = path.join(keyDir, 'jwt-private.pem');
      const p = path.join(keyDir, 'jwt-public.pem');
      if (!fs.existsSync(f)) {
        const { publicKey, privateKey } = await generateKeyPair('RS256', { extractable: true });
        fs.mkdirSync(keyDir, { recursive: true });
        fs.writeFileSync(f, await exportPKCS8(privateKey), { mode: 0o600 });
        fs.writeFileSync(p, await exportSPKI(publicKey));
      }
      privPem = fs.readFileSync(f, 'utf8');
    }
    const privateKey = await importPKCS8(privPem, 'RS256', { extractable: true });
    // derive public JWK from the private key
    const full = await exportJWK(privateKey);
    const pub: JWK = { kty: full.kty, n: full.n, e: full.e };
    const kid = await calculateJwkThumbprint(pub);
    return new TokenService(privateKey, { ...pub, kid, alg: 'RS256', use: 'sig' });
  }

  get jwks() { return { keys: [this.publicJwk] }; }

  signAccess(claims: Omit<JwtClaims, 'exp' | 'iat' | 'iss'>): Promise<string> {
    return new SignJWT(claims as any)
      .setProtectedHeader({ alg: 'RS256', kid: this.publicJwk.kid })
      .setIssuer(ISSUER).setSubject(claims.sub).setIssuedAt().setExpirationTime(`${ACCESS_TTL_SECONDS}s`)
      .sign(this.privateKey);
  }
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** Opaque refresh token: `<sessionId>.<random>`; only the sha256 is stored. */
export function newRefreshToken(sessionId: string) {
  const token = `${sessionId}.${randomBytes(32).toString('base64url')}`;
  return { token, hash: sha256(token) };
}
export const sessionIdOf = (token: string) => token.split('.')[0] ?? '';
