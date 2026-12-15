import { jwtVerify, createLocalJWKSet, createRemoteJWKSet, importSPKI, generateKeyPair, exportSPKI, SignJWT, type JWTVerifyGetKey, type KeyLike } from 'jose';
import type { JwtClaims } from './claims';
import { AppError } from '../errors';

export class JwtVerifier {
  private constructor(private key: JWTVerifyGetKey | KeyLike, private issuer: string) {}

  /** Verify against a public key PEM (SPKI). */
  static async fromPublicKeyPem(pem: string, issuer = 'smart-coaching-auth') {
    return new JwtVerifier(await importSPKI(pem, 'RS256'), issuer);
  }
  /** Verify against the Auth service JWKS endpoint (keys cached + rotated by jose). */
  static fromJwksUrl(url: string, issuer = 'smart-coaching-auth') {
    return new JwtVerifier(createRemoteJWKSet(new URL(url)), issuer);
  }
  static fromJwks(jwks: Parameters<typeof createLocalJWKSet>[0], issuer = 'smart-coaching-auth') {
    return new JwtVerifier(createLocalJWKSet(jwks), issuer);
  }

  async verify(token: string): Promise<JwtClaims> {
    try {
      const { payload } = await jwtVerify(token, this.key as any, { issuer: this.issuer, algorithms: ['RS256'] });
      return payload as unknown as JwtClaims;
    } catch (e) {
      throw new AppError('INVALID_TOKEN', 401, 'Invalid or expired token');
    }
  }
}

/** Dev/test helper: create an RSA key pair and a signer producing tokens the verifier accepts. */
export async function createTestKeys(issuer = 'smart-coaching-auth') {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const publicPem = await exportSPKI(publicKey);
  const sign = (claims: Partial<JwtClaims> & { sub: string }, expiresIn = '15m') =>
    new SignJWT({ tenant_id: null, user_type: 'staff', roles: [], perms: [], ...claims } as any)
      .setProtectedHeader({ alg: 'RS256' }).setIssuer(issuer).setIssuedAt().setExpirationTime(expiresIn).sign(privateKey);
  return { publicPem, sign };
}
