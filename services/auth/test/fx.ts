import { Pool } from 'pg';

/**
 * Fixture pool for tests: connects as the database superuser (which bypasses Row-Level Security) so tests can
 * plant and inspect data directly. The APPLICATION under test always uses the normal `auth_app` role (RLS enforced).
 */
export function fixturePool(schema: string): Pool {
  const url = process.env.TEST_ADMIN_DATABASE_URL ?? (process.env.DATABASE_URL ?? '').replace(/\/\/[^@]+@/, '//postgres:postgres@');
  return new Pool({ connectionString: url, options: `-c search_path=${schema}` });
}
