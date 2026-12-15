import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import type { Response } from 'express';
import { AppError } from '../errors';
import { getContext } from '../context';
import type { AppLogger } from '../logging';

/** Renders every error as RFC 7807 application/problem+json. */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  constructor(private readonly logger: AppLogger) {}

  catch(err: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    let status = 500, code = 'INTERNAL_ERROR', title = 'Internal Server Error', detail: string | undefined;
    let errors: unknown;

    if (err instanceof AppError) {
      status = err.status; code = err.code; title = err.message; errors = err.errors;
    } else if (err instanceof HttpException) {
      status = err.getStatus();
      const body = err.getResponse() as any;
      code = typeof body === 'object' && body?.error ? String(body.error).toUpperCase().replace(/\s+/g, '_') : `HTTP_${status}`;
      title = err.message;
      if (typeof body === 'object' && Array.isArray(body?.message)) errors = body.message.map((m: string) => ({ message: m }));
    }

    else if ((err as { type?: string })?.type === 'entity.too.large' || (err as { status?: number })?.status === 413) {
      status = 413; code = 'PAYLOAD_TOO_LARGE'; title = 'The request is too large';
    }

    if (status >= 500) {
      this.logger.error({ event: 'http.request.failed', error: { name: (err as Error)?.name, message: (err as Error)?.message, stack: (err as Error)?.stack } }, 'unhandled error');
      detail = undefined; // never leak internals
    } else {
      this.logger.warn({ event: 'http.request.rejected', code, status }, title);
    }

    res.status(status).type('application/problem+json').json({
      type: `https://smartcoaching.local/errors/${code.toLowerCase()}`,
      title, status, code, detail, errors, request_id: getContext()?.requestId,
    });
  }
}
