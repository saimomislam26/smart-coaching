import { Pool } from 'pg';
import * as fs from 'node:fs';
import * as path from 'node:path';

/** SQL every service database gets: transactional outbox, per-subscriber deliveries, idempotent-consumer ledger. */
export const baseMigrationSql = (schema: string) => `
CREATE TABLE IF NOT EXISTS ${schema}.outbox (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid,
  event_type    text NOT NULL,
  event_version int  NOT NULL DEFAULT 1,
  payload       jsonb NOT NULL,
  actor_id      uuid,
  request_id    text,
  occurred_at   timestamptz NOT NULL DEFAULT now(),
  fanned_out_at timestamptz
);
CREATE INDEX IF NOT EXISTS outbox_pending ON ${schema}.outbox (occurred_at) WHERE fanned_out_at IS NULL;
CREATE TABLE IF NOT EXISTS ${schema}.outbox_deliveries (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  outbox_id       uuid NOT NULL REFERENCES ${schema}.outbox(id) ON DELETE CASCADE,
  target_url      text NOT NULL,
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','delivered','dead')),
  attempts        int  NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error      text,
  delivered_at    timestamptz,
  UNIQUE (outbox_id, target_url)
);
CREATE INDEX IF NOT EXISTS outbox_deliveries_due ON ${schema}.outbox_deliveries (next_attempt_at) WHERE status = 'pending';
CREATE TABLE IF NOT EXISTS ${schema}.processed_events (
  event_id     uuid NOT NULL,
  consumer     text NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, consumer)
);
`;

/**
 * Minimal forward-only SQL migration runner. Files in `dir` named NNNN_name.sql run once, in order,
 * inside a transaction, guarded by an advisory lock so parallel starts are safe.
 * `{{schema}}` in a file is replaced with the service schema.
 */
export async function runMigrations(pool: Pool, schema: string, dir: string, log?: (m: string) => void): Promise<string[]> {
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    await client.query('SELECT pg_advisory_lock(hashtext($1))', [`migrate:${schema}`]);
    await client.query(`CREATE TABLE IF NOT EXISTS ${schema}.schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const done = new Set((await client.query(`SELECT name FROM ${schema}.schema_migrations`)).rows.map((r) => r.name));

    const files: { name: string; sql: string }[] = [{ name: '0000_base_outbox', sql: baseMigrationSql(schema) }];
    if (fs.existsSync(dir)) {
      for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
        files.push({ name: f.replace(/\.sql$/, ''), sql: fs.readFileSync(path.join(dir, f), 'utf8').replaceAll('{{schema}}', schema) });
      }
    }
    for (const m of files) {
      if (done.has(m.name)) continue;
      try {
        await client.query('BEGIN');
        await client.query(m.sql);
        await client.query(`INSERT INTO ${schema}.schema_migrations(name) VALUES ($1)`, [m.name]);
        await client.query('COMMIT');
        applied.push(m.name);
        log?.(`migration applied: ${m.name}`);
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      }
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock(hashtext($1))', [`migrate:${schema}`]).catch(() => undefined);
    client.release();
  }
  return applied;
}
