import { describe, it, expect } from 'vitest';
import { Pool } from 'pg';
import { runMigrations, loadEnv } from '../src/lib';

const dbUrl = () => { loadEnv(); return process.env.DATABASE_URL!; };
const url = dbUrl();
describe('migration runner (needs docker compose postgres)', () => {
  it('creates outbox + processed_events once and is idempotent', async () => {
    const pool = new Pool({ connectionString: url });
    try {
      await pool.query('DROP SCHEMA IF EXISTS libtest_m CASCADE');
      await pool.query('CREATE SCHEMA libtest_m');
      const first = await runMigrations(pool, 'libtest_m', '/nonexistent');
      const second = await runMigrations(pool, 'libtest_m', '/nonexistent');
      expect(first).toEqual(['0000_base_outbox']);
      expect(second).toEqual([]);
      const r = await pool.query("select to_regclass('libtest_m.outbox') o, to_regclass('libtest_m.processed_events') p");
      expect(r.rows[0].o).not.toBeNull();
      await pool.query('DROP SCHEMA libtest_m CASCADE');
    } finally { await pool.end(); }
  });
});
