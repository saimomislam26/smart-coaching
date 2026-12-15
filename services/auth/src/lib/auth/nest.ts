import { CanActivate, ExecutionContext, Injectable, SetMetadata, createParamDecorator, DynamicModule, Module } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { AppError } from '../errors';
import { setContext } from '../context';
import type { JwtClaims } from './claims';
import { JwtVerifier } from './verifier';
import { hasAll } from './permissions';

export const IS_PUBLIC = 'sc:public';
export const PERMISSIONS = 'sc:permissions';
export const VERIFIER = 'SC_JWT_VERIFIER';

/** Skip authentication for this route (login, health, webhooks with their own verification). */
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** All listed permissions are required. */
export const RequirePermission = (...keys: string[]) => SetMetadata(PERMISSIONS, keys);
/** Inject the verified claims: `@CurrentUser() user: JwtClaims`. */
export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): JwtClaims => ctx.switchToHttp().getRequest().user);

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private reflector: Reflector, private verifier: JwtVerifier) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers?.authorization;
    if (!header?.startsWith('Bearer ')) throw new AppError('UNAUTHENTICATED', 401, 'Missing bearer token');

    const claims = await this.verifier.verify(header.slice(7));
    req.user = claims;
    // tenant comes ONLY from the verified token; make it available to logging + tenancy
    setContext({ tenantId: claims.tenant_id ?? undefined, userId: claims.sub });

    const required = this.reflector.getAllAndOverride<string[]>(PERMISSIONS, targets);
    if (required?.length && !hasAll(claims, required)) {
      throw new AppError('FORBIDDEN', 403, 'You do not have permission to perform this action');
    }
    return true;
  }
}

@Module({})
export class AuthModule {
  /** Registers the guard globally: every route needs a valid token unless marked @Public(). */
  static forRoot(verifier: JwtVerifier): DynamicModule {
    return {
      module: AuthModule,
      global: true,
      providers: [
        { provide: VERIFIER, useValue: verifier },
        { provide: APP_GUARD, useFactory: (r: Reflector, v: JwtVerifier) => new AuthGuard(r, v), inject: [Reflector, VERIFIER] },
      ],
      exports: [VERIFIER],
    };
  }
}
