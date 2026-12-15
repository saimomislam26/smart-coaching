import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Pool } from 'pg';
import { enqueueEvent, withTenant } from '../lib';
import { DB, withPlatform } from '../db-schema';
import { PG_POOL } from '../tenant/tenant.service';
import { AttendanceService, attendanceRules, pct } from './attendance.service';

const LOW_AGAIN_DAYS = 14;

/**
 * Attendance alerts, run about hourly: (1) **low attendance** — a student whose last-30-days attendance fell under the center's threshold (counted over a minimum
 * number of classes) is reported to their guardians once per two weeks (and again after it recovered and fell again); (2) the **monthly summary** of the month
 * just ended, once per student, on the first days of the month. Both go out as emails through Notify and respect the center's email setting. Rules come from the
 * `attendance.rules` setting.
 */
@Injectable()
export class AttendanceJobsService {
  private log = new Logger('attendance-jobs');
  private timer?: NodeJS.Timeout;
  constructor(@Inject(PG_POOL) private pool: Pool, @Inject(AttendanceService) private att: AttendanceService) {}

  start(everyMs = Number(process.env.ATTENDANCE_JOB_MS ?? 3_600_000)) {
    if (this.timer || process.env.ATTENDANCE_JOBS === 'off') return;
    this.timer = setInterval(() => { this.runOnce().catch((e) => this.log.error(`attendance jobs failed: ${String(e)}`)); }, everyMs);
    this.timer.unref();
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = undefined; }

  async runOnce(now = new Date()): Promise<{ low: number; monthly: number }> {
    const lock = await this.pool.connect();
    try {
      if (!(await lock.query('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [`attendance-jobs:${DB.schema}`])).rows[0].ok) return { low: 0, monthly: 0 };
      try {
        const tenants = (await withPlatform(this.pool, (db) => db.query("SELECT id FROM tenants WHERE status='active'"))).rows;
        let low = 0; let monthly = 0;
        for (const t of tenants) { low += await this.lowAttendance(t.id, now); monthly += await this.monthlySummary(t.id, now); }
        if (low || monthly) this.log.log(JSON.stringify({ event: 'attendance.jobs.run', low, monthly }));
        return { low, monthly };
      } finally { await lock.query('SELECT pg_advisory_unlock(hashtext($1))', [`attendance-jobs:${DB.schema}`]); }
    } finally { lock.release(); }
  }

  /** Per student: attended / absent counts over the last 30 days (excused classes do not count against them). */
  private counts = `SELECT a.student_id, count(*) FILTER (WHERE a.status IN ('present','late','left_early'))::int AS attended, count(*) FILTER (WHERE a.status='absent')::int AS absent, count(*) FILTER (WHERE a.status='excused')::int AS excused
      FROM student_attendance a JOIN class_sessions s ON s.id=a.session_id JOIN students st ON st.id=a.student_id AND st.deleted_at IS NULL AND st.status='active'`;

  private async lowAttendance(tenantId: string, now: Date): Promise<number> {
    return withTenant(this.pool, tenantId, async (db) => {
      const rules = await attendanceRules(db);
      const rows = (await db.query(`${this.counts} WHERE s.ends_at <= $1 AND s.starts_at >= $1::timestamptz - interval '30 days' GROUP BY a.student_id`, [now])).rows;
      let sent = 0;
      for (const r of rows) {
        const classes = r.attended + r.absent; const p = pct(r.attended, r.absent);
        if (p === null || classes < rules.low_min) continue;
        if (p >= rules.low_pct) { await db.query("DELETE FROM attendance_alerts WHERE tenant_id=$1 AND student_id=$2 AND kind='low'", [tenantId, r.student_id]); continue; }
        const prev = (await db.query("SELECT 1 FROM attendance_alerts WHERE tenant_id=$1 AND student_id=$2 AND kind='low' AND sent_at > $3::timestamptz - make_interval(days => $4)", [tenantId, r.student_id, now, LOW_AGAIN_DAYS])).rowCount;
        if (prev) continue;
        const notice = await this.att.studentNotice(db, tenantId, r.student_id, { attended: r.attended, absent: r.absent, classes, percent: p, threshold: rules.low_pct, days: 30 });
        await db.query("INSERT INTO attendance_alerts(tenant_id,student_id,kind,sent_at) VALUES ($1,$2,'low',$3) ON CONFLICT (tenant_id,student_id,kind) DO UPDATE SET sent_at=EXCLUDED.sent_at", [tenantId, r.student_id, now]);
        if (notice) { await enqueueEvent(db, { type: 'attendance.low_threshold', tenantId, payload: { tenant_id: tenantId, student_id: r.student_id, percent: p, notice } }, DB.schema); sent++; }
      }
      return sent;
    });
  }

  private async monthlySummary(tenantId: string, now: Date): Promise<number> {
    return withTenant(this.pool, tenantId, async (db) => {
      const tz = (await db.query('SELECT timezone FROM tenants WHERE id=$1', [tenantId])).rows[0]?.timezone ?? 'Asia/Dhaka';
      const local = (await db.query("SELECT to_char($1::timestamptz AT TIME ZONE $2,'YYYY-MM-DD') d", [now, tz])).rows[0].d as string;
      if (Number(local.slice(8, 10)) > 3) return 0;                                                       // only on the 1st–3rd
      const d = new Date(`${local.slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1);
      const month = d.toISOString().slice(0, 7);
      const rows = (await db.query(`${this.counts} WHERE to_char(s.starts_at AT TIME ZONE $1,'YYYY-MM')=$2 GROUP BY a.student_id`, [tz, month])).rows;
      let sent = 0;
      for (const r of rows) {
        if (r.attended + r.absent + r.excused === 0) continue;
        const kind = `monthly:${month}`;
        if ((await db.query('INSERT INTO attendance_alerts(tenant_id,student_id,kind) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [tenantId, r.student_id, kind])).rowCount === 0) continue;   // already sent
        const notice = await this.att.studentNotice(db, tenantId, r.student_id, { month, attended: r.attended, absent: r.absent, excused: r.excused, classes: r.attended + r.absent, percent: pct(r.attended, r.absent) });
        if (notice) { await enqueueEvent(db, { type: 'attendance.monthly_summary', tenantId, payload: { tenant_id: tenantId, student_id: r.student_id, month, notice } }, DB.schema); sent++; }
      }
      return sent;
    });
  }
}
