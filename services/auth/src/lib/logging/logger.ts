import pino, { Logger, DestinationStream } from 'pino';
import pretty from 'pino-pretty';
import * as os from 'node:os';
import { getContext } from '../context';
import { redactDeep } from './redact';
import { TenMinuteFileStream } from './ten-minute-file-stream';
import { toDhakaIso } from './window';

export interface LoggerOptions {
  service: string;
  dir?: string;
  level?: string;
  windowMinutes?: number;
  version?: string;
  env?: string;
  /** write to stdout too (default true; pretty when LOG_PRETTY=1) */
  stdout?: boolean;
  /** inject for tests */
  fileStream?: TenMinuteFileStream;
}

export type AppLogger = Logger & { closeSinks: () => Promise<void> };

/**
 * JSON-lines logger. Every line carries ts (UTC), ts_local (Dhaka), level, service, instance,
 * and request_id / tenant_id / user_id from the active request context.
 * Lines go to logs/<service>/YYYY/MM/DD/<service>-YYYYMMDD-HHmm.log (new file every 10 min) and stdout.
 */
export function createLogger(opts: LoggerOptions): AppLogger {
  const dir = opts.dir ?? process.env.LOG_DIR ?? './logs';
  const windowMinutes = opts.windowMinutes ?? Number(process.env.LOG_WINDOW_MINUTES ?? 10);
  const file = opts.fileStream ?? new TenMinuteFileStream(dir, opts.service, windowMinutes);

  const level = opts.level ?? process.env.LOG_LEVEL ?? 'info';
  // multistream applies its own per-stream level (default 'info'), so set it explicitly or debug lines are dropped
  const streams: { stream: DestinationStream; level: string }[] = [{ stream: file as unknown as DestinationStream, level }];
  if (opts.stdout !== false) {
    streams.push({
      level,
      stream: process.env.LOG_PRETTY === '1' ? (pretty({ colorize: true, ignore: 'pid,hostname' }) as DestinationStream) : process.stdout,
    });
  }

  const logger = pino(
    {
      level,
      base: {
        service: opts.service,
        instance: `${opts.service}-${os.hostname()}-${process.pid}`,
        env: opts.env ?? process.env.NODE_ENV ?? 'local',
        version: opts.version ?? process.env.APP_VERSION ?? '0.1.0',
      },
      timestamp: () => {
        const d = new Date();
        return `,"ts":"${d.toISOString()}","ts_local":"${toDhakaIso(d)}"`;
      },
      formatters: {
        level: (label) => ({ level: label }),
        log: (obj) => redactDeep(obj) as Record<string, unknown>,
      },
      mixin: () => {
        const c = getContext();
        return c ? { request_id: c.requestId, tenant_id: c.tenantId, user_id: c.userId, trace_id: c.traceId } : {};
      },
      messageKey: 'msg',
    },
    pino.multistream(streams),
  ) as AppLogger;

  logger.closeSinks = () => file.close();
  return logger;
}
