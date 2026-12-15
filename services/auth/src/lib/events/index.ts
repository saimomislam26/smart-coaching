import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { getContext, runWithContext } from '../context';
import type { AppLogger } from '../logging';
import { signRequest } from '../internal/signing';

/**
 * Events between services travel as SIGNED HTTP calls to the subscriber's internal endpoint
 * (POST <url>), fed from this service's own outbox table. No shared broker.
 * Guarantees: at-least-once delivery, retries with backoff, dead-letter status after maxAttempts,
 * subscriber de-duplicates by event_id.
 */
export interface EventEnvelope<T = unknown> {
  event_id: string;
  type: string;
  version: number;
  tenant_id: string | null;
  occurred_at: string;
  actor: { id: string | null } | null;
  request_id: string | null;
  payload: T;
}

export interface Subscription {
  /** event type pattern: "enrollment.approved", "enrollment.*" or "*" */
  pattern: string;
  /** subscriber internal endpoint, e.g. http://localhost:4103/internal/events */
  url: string;
  /** secret the subscriber registered for THIS service (subscriber's INTERNAL_KEYS[<this service>]) */
  secret: string;
}

export const matchesPattern = (pattern: string, type: string): boolean =>
  pattern === '*' || pattern === type || (pattern.endsWith('.*') && type.startsWith(pattern.slice(0, -1)));

/** SERVICE_SUBSCRIPTIONS env: [{"pattern":"enrollment.*","url":"http://localhost:4103/internal/events","secret":"..."}] */
export function parseSubscriptions(raw = process.env.EVENT_SUBSCRIPTIONS): Subscription[] {
  try { return raw ? JSON.parse(raw) : []; } catch { return []; }
}

/** Write an event to the outbox INSIDE the caller's DB transaction (no business change => no event; no event lost). */
export async function enqueueEvent(
  db: PoolClient,
  evt: { type: string; tenantId?: string | null; actorId?: string | null; payload: unknown; version?: number },
  schema = 'public',
): Promise<string> {
  const ctx = getContext();
  const r = await db.query(
    `INSERT INTO ${schema}.outbox (tenant_id, event_type, event_version, payload, actor_id, request_id)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [evt.tenantId ?? ctx?.tenantId ?? null, evt.type, evt.version ?? 1, JSON.stringify(evt.payload), evt.actorId ?? ctx?.userId ?? null, ctx?.requestId ?? null],
  );
  return r.rows[0].id;
}

export interface RelayOptions {
  serviceName: string;
  subscriptions: Subscription[];
  schema?: string;
  intervalMs?: number;
  batch?: number;
  maxAttempts?: number;
  timeoutMs?: number;
  /** backoff in ms for attempt n (1-based) */
  backoff?: (attempt: number) => number;
}

export class OutboxRelay {
  private timer?: NodeJS.Timeout;
  private busy = false;
  private schema: string;
  constructor(private pool: Pool, private o: RelayOptions, private logger?: AppLogger) { this.schema = o.schema ?? 'public'; }

  start() {
    this.timer = setInterval(() => void this.tick().catch((e) => this.logger?.error({ event: 'outbox.relay.failed', error: { message: String(e) } }, 'outbox relay error')), this.o.intervalMs ?? 500);
  }
  stop() { if (this.timer) clearInterval(this.timer); }

  /** One pass: fan new outbox rows out to subscribers, then deliver due deliveries. */
  async tick(): Promise<{ fannedOut: number; delivered: number }> {
    if (this.busy) return { fannedOut: 0, delivered: 0 };
    this.busy = true;
    try {
      const fannedOut = await this.fanOut();
      const delivered = await this.deliverDue();
      return { fannedOut, delivered };
    } finally { this.busy = false; }
  }

  private async fanOut(): Promise<number> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const { rows } = await c.query(`SELECT id, event_type FROM ${this.schema}.outbox WHERE fanned_out_at IS NULL ORDER BY occurred_at, id LIMIT $1 FOR UPDATE SKIP LOCKED`, [this.o.batch ?? 100]);
      for (const r of rows) {
        for (const s of this.o.subscriptions.filter((s) => matchesPattern(s.pattern, r.event_type))) {
          await c.query(`INSERT INTO ${this.schema}.outbox_deliveries (outbox_id, target_url) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [r.id, s.url]);
        }
        await c.query(`UPDATE ${this.schema}.outbox SET fanned_out_at = now() WHERE id = $1`, [r.id]);
      }
      await c.query('COMMIT');
      return rows.length;
    } catch (e) { await c.query('ROLLBACK').catch(() => undefined); throw e; } finally { c.release(); }
  }

  private async deliverDue(): Promise<number> {
    const c = await this.pool.connect();
    let ok = 0;
    try {
      await c.query('BEGIN');
      const { rows } = await c.query(
        `SELECT d.id, d.target_url, d.attempts, o.id AS oid, o.tenant_id, o.event_type, o.event_version, o.payload, o.actor_id, o.request_id, o.occurred_at
           FROM ${this.schema}.outbox_deliveries d JOIN ${this.schema}.outbox o ON o.id = d.outbox_id
          WHERE d.status = 'pending' AND d.next_attempt_at <= now()
          ORDER BY d.next_attempt_at LIMIT $1 FOR UPDATE OF d SKIP LOCKED`, [this.o.batch ?? 100]);
      for (const r of rows) {
        const env: EventEnvelope = {
          event_id: r.oid, type: r.event_type, version: r.event_version, tenant_id: r.tenant_id,
          occurred_at: new Date(r.occurred_at).toISOString(), actor: r.actor_id ? { id: r.actor_id } : null, request_id: r.request_id, payload: r.payload,
        };
        const sub = this.o.subscriptions.find((s) => s.url === r.target_url && matchesPattern(s.pattern, r.event_type));
        try {
          if (!sub) throw new Error('subscription no longer configured');
          await this.post(sub, env);
          await c.query(`UPDATE ${this.schema}.outbox_deliveries SET status='delivered', delivered_at=now(), attempts=attempts+1, last_error=NULL WHERE id=$1`, [r.id]);
          ok++;
          this.logger?.info({ event: 'event.published', type: env.type, event_id: env.event_id, target: r.target_url, request_id: env.request_id }, `delivered ${env.type}`);
        } catch (e) {
          const attempts = r.attempts + 1;
          const dead = attempts >= (this.o.maxAttempts ?? 8);
          const delay = (this.o.backoff ?? ((n) => Math.min(60_000, 1000 * 2 ** n)))(attempts);
          await c.query(`UPDATE ${this.schema}.outbox_deliveries SET attempts=$2, last_error=$3, status=$4, next_attempt_at = now() + ($5 || ' milliseconds')::interval WHERE id=$1`,
            [r.id, attempts, String(e).slice(0, 500), dead ? 'dead' : 'pending', String(delay)]);
          this.logger?.[dead ? 'error' : 'warn']({ event: dead ? 'event.dead_lettered' : 'event.failed', type: env.type, event_id: env.event_id, target: r.target_url, attempts, error: { message: String(e) } }, dead ? 'event dead-lettered' : 'event delivery failed, will retry');
        }
      }
      await c.query('COMMIT');
      return ok;
    } catch (e) { await c.query('ROLLBACK').catch(() => undefined); throw e; } finally { c.release(); }
  }

  private async post(sub: Subscription, env: EventEnvelope): Promise<void> {
    const body = JSON.stringify(env);
    const path = new URL(sub.url).pathname;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), this.o.timeoutMs ?? 5000);
    try {
      const res = await fetch(sub.url, {
        method: 'POST', body, signal: ctrl.signal,
        headers: { 'content-type': 'application/json', 'x-request-id': env.request_id ?? '', ...signRequest(sub.secret, this.o.serviceName, 'POST', path, body) },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } finally { clearTimeout(t); }
  }
}

// ---------------------------------------------------------------- receiving side
export type EventHandler = (evt: EventEnvelope, db: PoolClient) => Promise<void>;
export interface HandlerRegistration { pattern: string; handler: EventHandler }

/**
 * Idempotent dispatch: records (event_id, consumer) and runs matching handlers in ONE transaction.
 * Returns 'duplicate' when this event was already processed.
 */
export async function dispatchEvent(pool: Pool, consumer: string, handlers: HandlerRegistration[], env: EventEnvelope, logger?: AppLogger, schema = 'public'): Promise<'processed' | 'duplicate' | 'ignored'> {
  const matching = handlers.filter((h) => matchesPattern(h.pattern, env.type));
  if (!matching.length) return 'ignored';
  return runWithContext({ requestId: env.request_id ?? env.event_id, tenantId: env.tenant_id ?? undefined }, async () => {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const ins = await c.query(`INSERT INTO ${schema}.processed_events(event_id, consumer) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [env.event_id, consumer]);
      if (ins.rowCount === 0) { await c.query('ROLLBACK'); logger?.info({ event: 'event.duplicate_skipped', type: env.type, event_id: env.event_id }, 'duplicate event skipped'); return 'duplicate' as const; }
      if (env.tenant_id) await c.query("SELECT set_config('app.tenant_id', $1, true)", [env.tenant_id]);
      for (const h of matching) await h.handler(env, c);
      await c.query('COMMIT');
      logger?.info({ event: 'event.consumed', type: env.type, event_id: env.event_id }, `consumed ${env.type}`);
      return 'processed' as const;
    } catch (e) { await c.query('ROLLBACK').catch(() => undefined); throw e; } finally { c.release(); }
  });
}

export const newEventId = () => randomUUID();
