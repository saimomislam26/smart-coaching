import 'reflect-metadata';
import { Controller, Get, HttpException, Module, Type, ValidationPipe, LoggerService, DynamicModule } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { loadEnv } from '../config';
import { createLogger, AppLogger } from '../logging';
import { requestContextMiddleware } from './request-context.middleware';
import { ProblemFilter } from './problem.filter';
import { Public } from '../auth/nest';

export interface BootstrapOptions {
  serviceName: string;
  defaultPort: number;
  module: Type<any> | DynamicModule;
  /** called after listen, before 'app.ready' (e.g. run migrations, start relays) */
  onReady?: (logger: AppLogger) => Promise<void> | void;
  onShutdown?: () => Promise<void> | void;
}

/** Adapts the pino logger to Nest's LoggerService so framework logs land in the same files. */
class NestPino implements LoggerService {
  constructor(private l: AppLogger) {}
  log(m: any, ctx?: string) { this.l.info({ ctx }, String(m)); }
  error(m: any, trace?: string, ctx?: string) { this.l.error({ ctx, trace }, String(m)); }
  warn(m: any, ctx?: string) { this.l.warn({ ctx }, String(m)); }
  debug(m: any, ctx?: string) { this.l.debug({ ctx }, String(m)); }
  verbose(m: any, ctx?: string) { this.l.trace({ ctx }, String(m)); }
}

export type ReadyCheck = { name: string; check: () => Promise<unknown> };

export function healthModule(serviceName: string, checks: ReadyCheck[] = []): Type<any> {
  @Public()
  @Controller()
  class HealthController {
    @Get('health') health() { return { status: 'ok', service: serviceName, time: new Date().toISOString() }; }
    @Get('ready') async ready() {
      const results: Record<string, string> = {};
      let ok = true;
      for (const c of checks) {
        try { await c.check(); results[c.name] = 'up'; } catch { results[c.name] = 'down'; ok = false; }
      }
      if (!ok) throw new HttpException({ status: 'not_ready', service: serviceName, checks: results }, 503);
      return { status: 'ready', service: serviceName, checks: results };
    }
  }
  @Module({ controllers: [HealthController] })
  class HealthModule {}
  return HealthModule;
}

/** Standard service startup: env, logger, request-id middleware, problem+json errors, validation, graceful shutdown. */
export async function bootstrapService(opts: BootstrapOptions): Promise<void> {
  loadEnv();
  const logger = createLogger({ service: opts.serviceName });
  logger.info({ event: 'app.starting' }, `${opts.serviceName} starting`);

  process.on('uncaughtException', (e) => { logger.fatal({ event: 'uncaughtException', error: { message: e.message, stack: e.stack } }, 'uncaught exception'); });
  process.on('unhandledRejection', (e) => { logger.error({ event: 'unhandledRejection', error: { message: String(e) } }, 'unhandled rejection'); });

  const app = await NestFactory.create(opts.module, { logger: new NestPino(logger), bufferLogs: false, rawBody: true });
  // bulk imports send the CSV text in the JSON body (up to ~10 000 rows)
  (app as unknown as { useBodyParser(t: string, o: object): void }).useBodyParser('json', { limit: process.env.JSON_BODY_LIMIT ?? '10mb' });
  app.use(requestContextMiddleware(logger));
  app.useGlobalFilters(new ProblemFilter(logger));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.enableShutdownHooks();

  const port = Number(process.env[`${opts.serviceName.toUpperCase()}_PORT`] ?? process.env.PORT ?? opts.defaultPort);
  await app.listen(port);
  logger.info({ event: 'app.listening', port }, `${opts.serviceName} listening on :${port}`);

  await opts.onReady?.(logger);
  logger.info({ event: 'app.ready' }, `${opts.serviceName} ready`);

  const shutdown = async (sig: string) => {
    logger.info({ event: 'app.shutdown.started', signal: sig }, 'shutting down');
    try { await app.close(); await opts.onShutdown?.(); } finally {
      logger.info({ event: 'app.shutdown.completed' }, 'shutdown complete');
      await logger.closeSinks();
      process.exit(0);
    }
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}
