import type { PoolClient } from 'pg';

/** One line in the center's audit trail (who did what: exports, bulk changes, imports). Runs inside the caller's tenant transaction. */
export const audit = (db: PoolClient, tenantId: string, actorId: string | null, action: string, detail: object = {}) =>
  db.query('INSERT INTO audit_log(tenant_id,actor_id,action,detail) VALUES ($1,$2,$3,$4)', [tenantId, actorId, action, JSON.stringify(detail)]);
