import type { Pool, PoolClient } from 'pg';
import { enqueueEvent } from '../lib';
import { DB } from '../db-schema';

/**
 * Auth → Core: one line for the center's audit trail (role changes, sign-ins …). Core's audit viewer shows it.
 * Inside a transaction pass its client, so the line exists only if the change itself was saved. Never carries passwords or codes.
 */
export const emitAudit = (db: Pool | PoolClient, tenantId: string | null | undefined, actorId: string | null, action: string, detail: object = {}) =>
  tenantId ? enqueueEvent(db as PoolClient, { type: 'audit.recorded', tenantId, actorId, payload: { action, detail } }, DB.schema).then(() => undefined) : Promise.resolve();
