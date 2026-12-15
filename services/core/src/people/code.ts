import type { PoolClient } from 'pg';

/** `STU-{YYYY}-{SEQ:4}` → `STU-2026-0007`. Supported: {YYYY} {YYYYMM} {SEQ:n}. */
export function formatCode(format: string, seq: number, now = new Date()): string {
  const y = String(now.getFullYear()); const m = String(now.getMonth() + 1).padStart(2, '0');
  return format.replace(/\{YYYYMM\}/g, y + m).replace(/\{YYYY\}/g, y).replace(/\{SEQ(?::(\d+))?\}/g, (_, n) => String(seq).padStart(Number(n ?? 1), '0'));
}

/** Next running number for (center, kind, year). Safe under concurrency: the row is locked by the upsert. */
export async function nextSeq(db: PoolClient, tenantId: string, kind: string, year: number): Promise<number> {
  return (await db.query(
    `INSERT INTO id_counters(tenant_id,kind,year,last) VALUES ($1,$2,$3,1)
     ON CONFLICT (tenant_id,kind,year) DO UPDATE SET last=id_counters.last+1 RETURNING last`, [tenantId, kind, year])).rows[0].last;
}
