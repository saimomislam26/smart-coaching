import { randomUUID } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { runWithContext } from '../context';
import type { AppLogger } from '../logging';

/** Assigns/propagates x-request-id, opens the async context, logs request lifecycle. */
export function requestContextMiddleware(logger: AppLogger) {
  return (req: Request, res: Response, next: NextFunction) => {
    const requestId = (req.headers['x-request-id'] as string) || randomUUID();
    res.setHeader('x-request-id', requestId);
    const started = process.hrtime.bigint();
    runWithContext({ requestId }, () => {
      logger.debug({ event: 'http.request.received', http: { method: req.method, path: req.path } }, `${req.method} ${req.path}`);
      res.on('finish', () => {
        const ms = Number(process.hrtime.bigint() - started) / 1e6;
        const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
        logger[level](
          { event: 'http.request.completed', http: { method: req.method, path: req.path, status: res.statusCode, duration_ms: Math.round(ms) } },
          `${req.method} ${req.path} ${res.statusCode}`,
        );
      });
      next();
    });
  };
}
