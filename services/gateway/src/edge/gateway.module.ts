import { All, Body, Get, Logger, Controller, DynamicModule, HttpCode, Inject, MiddlewareConsumer, Module, NestModule, Post, Req, Res } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { AppError, JwtVerifier, getContext, setContext } from '../lib';
import { GatewayConfig, isPublicRoute, isStrictRoute, lapsedMayCall, resolveRoute } from './config';
import { RateLimiter } from './rate-limit';

const CONFIG = 'GATEWAY_CONFIG';
const VERIFIER = 'GATEWAY_VERIFIER';
const LIMITER = 'GATEWAY_LIMITER';

const HOP = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailers', 'transfer-encoding', 'upgrade', 'host', 'content-length']);
const SKIP_RESPONSE = new Set([...HOP, 'content-encoding']);

@Controller()
class EdgeController {
  constructor(
    @Inject(CONFIG) private cfg: GatewayConfig,
    @Inject(VERIFIER) private verifier: JwtVerifier,
  ) {}

  /** Browser errors are forwarded here and end up in the gateway's 10-minute log files. */
  @Post('api/v1/client-logs') @HttpCode(204)
  clientLogs(@Body() body: any) {
    const e = body && typeof body === 'object' ? body : {};
    new Logger('client-error').warn(JSON.stringify({ message: String(e.message ?? '').slice(0, 500), url: String(e.url ?? '').slice(0, 300), app: String(e.app ?? '').slice(0, 40) }));
  }

  /**
   * One call for the center home: counts from core, today's classes, and the money numbers from billing, fetched in parallel with a
   * short time limit each. A part that is slow or down comes back as null and is named in `partial`; a part the person may not read
   * (403) is null without being called a failure. The answer is never an error because one service is down.
   */
  @Get('api/v1/dashboard')
  async dashboard(@Req() req: Request) {
    const h = req.headers.authorization;
    if (!h?.startsWith('Bearer ')) throw new AppError('UNAUTHENTICATED', 401, 'Missing bearer token');
    const claims = await this.verifier.verify(h.slice(7));
    setContext({ tenantId: claims.tenant_id ?? undefined, userId: claims.sub });
    if (claims.lapsed) throw new AppError('PLAN_ENDED', 403, "This center's plan has ended. Renew it to continue.");
    const { core, billing } = this.cfg.upstreams;
    const ms = this.cfg.dashboardTimeoutMs;
    const headers = { authorization: h, 'x-request-id': getContext()?.requestId ?? '' };
    const partial: string[] = [];
    const part = async <T>(name: string, service: 'core' | 'billing', url: string, pick: (b: any) => T): Promise<T | null> => {
      try {
        const r = await fetch(url, { headers, signal: AbortSignal.timeout(ms) });
        if (r.status === 403) return null;
        if (!r.ok) throw new Error(String(r.status));
        return pick(await r.json());
      } catch (e) { new Logger('dashboard').warn(`${name} unavailable: ${(e as Error).message}`); void e; partial.push(name); return null; }
    };
    const total = (b: any) => (typeof b?.meta?.total === 'number' ? b.meta.total : null);
    const [students, teachers, batches, pending, today, money] = await Promise.all([
      part('students', 'core', `${core}/students?status=active&limit=1`, total),
      part('teachers', 'core', `${core}/teachers?status=active&limit=1`, total),
      part('batches', 'core', `${core}/batches?status=open&limit=1`, total),
      part('pending_enrollments', 'core', `${core}/enrollments?status=pending&limit=1`, total),
      part('today', 'core', `${core}/calendar?view=day`, (b) => (Array.isArray(b?.sessions) ? b.sessions : null)),
      part('money', 'billing', `${billing}/billing/reports/overview`, (b) => b?.totals ?? null),
    ]);
    return { students, teachers, batches, pending_enrollments: pending, today, money, partial: [...new Set(partial)], generated_at: new Date().toISOString() };
  }

  @All('api/v1/*rest')
  async proxy(@Req() req: Request, @Res() res: Response) {
    const rest = (req.originalUrl.split('?')[0].slice('/api/v1/'.length)) + (req.originalUrl.includes('?') ? '?' + req.originalUrl.split('?').slice(1).join('?') : '');
    const method = req.method.toUpperCase();

    // Authenticate (defense in depth: every service verifies the token again).
    if (!isPublicRoute(method, rest)) {
      const h = req.headers.authorization;
      if (!h?.startsWith('Bearer ')) throw new AppError('UNAUTHENTICATED', 401, 'Missing bearer token');
      const claims = await this.verifier.verify(h.slice(7));
      setContext({ tenantId: claims.tenant_id ?? undefined, userId: claims.sub });
      if (claims.lapsed && !lapsedMayCall(method, rest)) throw new AppError('PLAN_ENDED', 403, "This center's plan has ended. Renew it to continue.");
    }

    const route = resolveRoute(rest, this.cfg.upstreams);
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) if (!HOP.has(k) && v !== undefined) headers[k] = Array.isArray(v) ? v.join(', ') : v;
    headers['x-request-id'] = getContext()?.requestId ?? headers['x-request-id'] ?? '';
    headers['x-forwarded-for'] = [req.headers['x-forwarded-for'], req.socket.remoteAddress].filter(Boolean).join(', ');

    const hasBody = !['GET', 'HEAD'].includes(method);
    const raw = (req as any).rawBody as Buffer | undefined;
    let upstream: globalThis.Response;
    try {
      upstream = await fetch(route.base + route.path, {
        method,
        headers,
        body: hasBody ? (raw ?? (req as any)) : undefined,
        ...(hasBody && !raw ? { duplex: 'half' } : {}),
        redirect: 'manual',
        signal: AbortSignal.timeout(this.cfg.upstreamTimeoutMs),
      } as any);
    } catch (e) {
      const timeout = (e as Error)?.name === 'TimeoutError';
      throw new AppError(timeout ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNAVAILABLE', timeout ? 504 : 502, `The ${route.service} service is not available`);
    }

    res.status(upstream.status);
    upstream.headers.forEach((v, k) => { if (!SKIP_RESPONSE.has(k) && k !== 'set-cookie') res.setHeader(k, v); });
    const cookies = upstream.headers.getSetCookie?.() ?? [];
    if (cookies.length) res.setHeader('set-cookie', cookies);
    res.send(Buffer.from(await upstream.arrayBuffer()));
  }
}

@Module({})
export class GatewayModule implements NestModule {
  static cfg: GatewayConfig;
  static limiter: RateLimiter;

  static register(cfg: GatewayConfig, verifier: JwtVerifier, limiter = new RateLimiter()): DynamicModule {
    GatewayModule.cfg = cfg;
    GatewayModule.limiter = limiter;
    return {
      module: GatewayModule,
      controllers: [EdgeController],
      providers: [{ provide: CONFIG, useValue: cfg }, { provide: VERIFIER, useValue: verifier }, { provide: LIMITER, useValue: limiter }],
    };
  }

  configure(consumer: MiddlewareConsumer) {
    const { corsOrigins, limits } = GatewayModule.cfg;
    const limiter = GatewayModule.limiter;

    const cors = (req: Request, res: Response, next: NextFunction) => {
      const origin = req.headers.origin;
      if (origin && corsOrigins.includes(origin)) {
        res.setHeader('access-control-allow-origin', origin);
        res.setHeader('access-control-allow-credentials', 'true');
        res.setHeader('vary', 'Origin');
        res.setHeader('access-control-expose-headers', 'x-request-id, retry-after, content-disposition');
        if (req.method === 'OPTIONS') {
          res.setHeader('access-control-allow-methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
          res.setHeader('access-control-allow-headers', String(req.headers['access-control-request-headers'] ?? 'authorization,content-type,idempotency-key'));
          res.setHeader('access-control-max-age', '600');
          return res.status(204).end();
        }
      } else if (req.method === 'OPTIONS') {
        return res.status(204).end();
      }
      next();
    };

    const rateLimit = (req: Request, res: Response, next: NextFunction) => {
      if (!req.originalUrl.startsWith('/api/v1/')) return next();
      const rest = req.originalUrl.slice('/api/v1/'.length);
      const strict = req.method === 'POST' && isStrictRoute(rest);
      const rule = strict ? limits.strict : limits.general;
      const ip = req.socket.remoteAddress ?? 'unknown';
      const wait = limiter.check(`${strict ? 's' : 'g'}:${ip}${strict ? ':' + rest.split('?')[0] : ''}`, rule);
      if (wait > 0) {
        res.setHeader('retry-after', String(wait));
        throw new AppError('RATE_LIMITED', 429, 'Too many requests. Please slow down.');
      }
      next();
    };

    consumer.apply(cors, rateLimit).forRoutes('*');
  }
}
