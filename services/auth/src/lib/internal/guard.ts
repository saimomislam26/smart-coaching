import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { AppError } from '../errors';
import { parseInternalKeys, verifyRequest } from './signing';

/** Protects /internal/* routes: only known services with a valid signature may call. Use with @Public() (skips user JWT). */
@Injectable()
export class InternalAuthGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest();
    const raw: Buffer | undefined = req.rawBody;
    const res = verifyRequest(parseInternalKeys(), req.headers, req.method, req.originalUrl.split('?')[0], raw);
    if (!res.ok) throw new AppError('INTERNAL_AUTH_FAILED', 401, 'Internal authentication failed');
    req.internalCaller = res.caller;
    return true;
  }
}
