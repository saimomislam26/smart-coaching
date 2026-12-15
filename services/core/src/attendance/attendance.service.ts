import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import QRCode from 'qrcode';
import { AppError, JwtClaims, assertStudentAccess, enqueueEvent, hasPermission, notFound, studentIdFilter, withTenant } from '../lib';
import { DB } from '../db-schema';
import { PG_POOL, tenantOf } from '../tenant/tenant.service';
import { ScheduleService } from '../schedule/schedule.service';
import { Row, UUID, bad, clean } from '../people/util';
import { audit } from '../people/audit';
import { noticeChannels } from '../tenant/notify-prefs';

export const STATUSES = ['present', 'absent', 'late', 'excused', 'left_early'] as const;

const OPENS_BEFORE_MIN = 30;                                    // attendance can be taken from 30 minutes before the class starts
const SCAN_AFTER_MIN = 15;                                      // a QR card still works 15 minutes after the class ended
const forbid = (m = 'You do not have permission to perform this action') => new AppError('FORBIDDEN', 403, m);

export interface AttendanceRules { late_after_minutes: number; lock_after_hours: number; notify: boolean; low_pct: number; low_min: number }
export async function attendanceRules(db: PoolClient): Promise<AttendanceRules> {
  const v = (await db.query("SELECT value FROM tenant_settings WHERE key='attendance.rules'")).rows[0]?.value ?? {};
  return { late_after_minutes: v.late_after_minutes ?? 10, lock_after_hours: v.lock_after_hours ?? 48, notify: v.notify_guardian_on_absence !== false, low_pct: v.low_attendance_percent ?? 75, low_min: v.low_attendance_min_classes ?? 5 };
}
export const pct = (attended: number, absent: number) => (attended + absent > 0 ? Math.round((attended / (attended + absent)) * 1000) / 10 : null);

/**
 * Student attendance: the class roster (only enrolled students), bulk marking with an editing window, QR scans, correction requests, reports, and
 * teacher check-in / leave. Absence and low-attendance emails are queued here and sent by Notify.
 */
@Injectable()
export class AttendanceService {
  constructor(@Inject(PG_POOL) private pool: Pool, @Inject(ScheduleService) private sched: ScheduleService) {}

  private run<T>(c: JwtClaims, fn: (db: PoolClient, t: string, tz: string) => Promise<T>): Promise<T> {
    const t = tenantOf(c);
    return withTenant(this.pool, t, async (db) => fn(db, t, (await db.query('SELECT timezone FROM tenants WHERE id=$1', [t])).rows[0]?.timezone ?? 'Asia/Dhaka'));
  }
  private emit(db: PoolClient, c: JwtClaims | null, t: string, type: string, payload: object) {
    return enqueueEvent(db, { type, tenantId: t, actorId: c?.sub ?? null, payload: { tenant_id: t, ...payload } }, DB.schema);
  }
  private async myTeacherId(db: PoolClient, c: JwtClaims): Promise<string | null> {
    return (await db.query('SELECT id FROM teachers WHERE user_id=$1 AND deleted_at IS NULL', [c.sub])).rows[0]?.id ?? null;
  }

  // ---------------- access ----------------
  /** The class, if the caller may see it (data scope). */
  private async visibleSession(db: PoolClient, c: JwtClaims, id: string, tz: string) {
    const s = await this.sched.session(db, id, tz);
    const args: unknown[] = [id]; const w = this.sched.scope(c, args);
    if (w.length && !(await db.query(`SELECT 1 FROM class_sessions s JOIN batches b ON b.id=s.batch_id WHERE s.id=$1 AND ${w.join(' AND ')}`, args)).rowCount) throw notFound('Class');
    return s;
  }
  /** A teacher takes attendance of their own classes only (as the class's teacher/substitute or a teacher of the batch). */
  private async assertMayTake(db: PoolClient, c: JwtClaims, s: Row) {
    if (c.user_type !== 'teacher') return;
    const tid = await this.myTeacherId(db, c);
    const own = tid && (s.effective_teacher_id === tid || (await db.query('SELECT 1 FROM batch_teachers WHERE batch_id=$1 AND teacher_id=$2', [s.batch_id, tid])).rowCount);
    if (!own) throw forbid('You can only take attendance of your own classes');
  }
  private windowOf(s: Row, rules: AttendanceRules, now = Date.now()) {
    const opens = new Date(s.starts_at).getTime() - OPENS_BEFORE_MIN * 60_000; const closes = new Date(s.ends_at).getTime() + rules.lock_after_hours * 3_600_000;
    return { opens: new Date(opens).toISOString(), closes: new Date(closes).toISOString(), not_open_yet: now < opens, locked: now > closes };
  }
  private async enrolled(db: PoolClient, batchId: string) {
    return (await db.query(
      `SELECT st.id, st.name, st.student_code, st.photo_url FROM enrollments e JOIN students st ON st.id=e.student_id AND st.deleted_at IS NULL AND st.status='active'
        WHERE e.batch_id=$1 AND e.status='approved' ORDER BY st.name`, [batchId])).rows;
  }

  // ---------------- roster ----------------
  async roster(c: JwtClaims, sessionId: string) {
    return this.run(c, async (db, _t, tz) => {
      const s = await this.visibleSession(db, c, sessionId, tz); const rules = await attendanceRules(db);
      const marks = new Map<string, Row>((await db.query('SELECT * FROM student_attendance WHERE session_id=$1', [sessionId])).rows.map((r) => [r.student_id, r]));
      const students = (await this.enrolled(db, s.batch_id)).map((st) => { const m = marks.get(st.id); return { ...st, status: m?.status ?? null, method: m?.method ?? null, arrived_at: m?.arrived_at ?? null, left_at: m?.left_at ?? null, absence_reason: m?.absence_reason ?? null, attendance_id: m?.id ?? null }; });
      const count = (f: (x: Row) => boolean) => students.filter(f).length;
      const win = this.windowOf(s, rules);
      return {
        session: { id: s.id, batch_id: s.batch_id, batch_name: s.batch_name, subject_name: s.subject_name, date: s.date, start_time: s.start_time, end_time: s.end_time, status: s.status, effective_teacher_name: s.effective_teacher_name, classroom_name: s.classroom_name },
        window: win, late_after_minutes: rules.late_after_minutes,
        counts: { total: students.length, marked: count((x) => !!x.status), present: count((x) => x.status === 'present'), late: count((x) => x.status === 'late'), absent: count((x) => x.status === 'absent'), excused: count((x) => x.status === 'excused'), left_early: count((x) => x.status === 'left_early') },
        students,
      };
    });
  }

  // ---------------- marking ----------------
  /** Bulk marking. `marks` set students one by one; `rest` gives every enrolled student that is not mentioned and has no record yet that status (e.g. "everyone else is present"). */
  async mark(c: JwtClaims, sessionId: string, d: { marks?: Row[]; rest?: string }) {
    const done = await this.run(c, async (db, t, tz) => {
      const s = await this.visibleSession(db, c, sessionId, tz); await this.assertMayTake(db, c, s);
      if (s.status !== 'scheduled' && s.status !== 'completed') throw new AppError('SESSION_NOT_SCHEDULED', 422, `This class is ${s.status}`);
      const rules = await attendanceRules(db); const win = this.windowOf(s, rules);
      if (win.not_open_yet) throw new AppError('SESSION_NOT_STARTED', 422, 'Attendance can be taken from 30 minutes before the class starts');
      if (win.locked) throw new AppError('ATTENDANCE_LOCKED', 403, `The editing window (${rules.lock_after_hours} hours after the class) has ended — ask for a correction`);
      const roster = new Map((await this.enrolled(db, s.batch_id)).map((x) => [x.id as string, x]));
      const before = new Map<string, Row>((await db.query('SELECT * FROM student_attendance WHERE session_id=$1', [sessionId])).rows.map((r) => [r.student_id, r]));
      const list: Row[] = [];
      const seen = new Set<string>();
      for (const m of d.marks ?? []) {
        if (seen.has(m.student_id)) throw bad('marks', 'A student appears twice');
        seen.add(m.student_id);
        if (!roster.has(m.student_id)) throw new AppError('NOT_ENROLLED', 422, 'Only students enrolled in this batch can be marked', [{ field: 'student_id', message: String(m.student_id) }]);
        if (m.absence_reason && !['absent', 'excused'].includes(m.status)) throw bad('absence_reason', 'A reason only goes with absent or excused');
        list.push(m);
      }
      if (d.rest) for (const id of roster.keys()) if (!seen.has(id) && !before.has(id)) list.push({ student_id: id, status: d.rest });
      if (!list.length) throw bad('marks', 'Nothing to save');
      const method = c.user_type === 'teacher' ? 'teacher' : 'manual';
      const now = new Date();
      const newlyAbsent: string[] = [];
      for (const m of list) {
        const arrived = m.arrived_at ? new Date(m.arrived_at) : (['present', 'late', 'left_early'].includes(m.status) ? before.get(m.student_id)?.arrived_at ?? null : null);
        await db.query(
          `INSERT INTO student_attendance(tenant_id,session_id,student_id,status,method,arrived_at,left_at,absence_reason,marked_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           ON CONFLICT (session_id, student_id) DO UPDATE SET status=EXCLUDED.status, method=EXCLUDED.method, arrived_at=EXCLUDED.arrived_at, left_at=EXCLUDED.left_at, absence_reason=EXCLUDED.absence_reason, marked_by=EXCLUDED.marked_by, marked_at=now(), updated_at=now()`,
          [t, sessionId, m.student_id, m.status, method, arrived, m.left_at ? new Date(m.left_at) : null, clean(m.absence_reason) ?? null, c.sub]);
        if (m.status === 'absent' && before.get(m.student_id)?.status !== 'absent') newlyAbsent.push(m.student_id);
      }
      await this.emit(db, c, t, 'attendance.marked', { session_id: sessionId, batch_id: s.batch_id, count: list.length });
      // absence emails: only for fresh classes (within a day of ending), when the center wants them
      if (rules.notify && now.getTime() - new Date(s.ends_at).getTime() < 24 * 3_600_000) {
        for (const sid of newlyAbsent) {
          const notice = await this.studentNotice(db, t, sid, { class: { batch_name: s.batch_name, subject_name: s.subject_name, date: s.date, start_time: s.start_time, end_time: s.end_time }, reason: list.find((m) => m.student_id === sid)?.absence_reason ?? null });
          if (notice) await this.emit(db, c, t, 'attendance.absent', { session_id: sessionId, student_id: sid, notice });
        }
      }
      return s.id as string;
    });
    return this.roster(c, done);
  }

  /** Who hears about a student: their guardians (with an email) and the student's own email — one per address; null when email notices are off or nobody has an email. */
  async studentNotice(db: PoolClient, t: string, studentId: string, extra: Row) {
    const channels = await noticeChannels(db, 'absence_alerts');
    if (!channels) return null;
    const rows = (await db.query(
      `SELECT lower(coalesce(email, user_id::text)) AS key, email, name, role, student_name, user_id FROM (
         SELECT g.email, g.name, 'guardian' AS role, st.name AS student_name, g.user_id FROM students st JOIN student_guardians sg ON sg.student_id=st.id JOIN guardians g ON g.id=sg.guardian_id AND g.deleted_at IS NULL WHERE st.id=$1 AND st.deleted_at IS NULL AND (g.email IS NOT NULL OR g.user_id IS NOT NULL)
         UNION ALL SELECT st.email, st.name, 'student', st.name, st.user_id FROM students st WHERE st.id=$1 AND st.deleted_at IS NULL AND (st.email IS NOT NULL OR st.user_id IS NOT NULL)) q ORDER BY key, role DESC`, [studentId])).rows;
    const seen = new Set<string>(); const recipients: { email: string; name: string; role: string; user_id: string | null }[] = [];
    for (const r of rows) { if (seen.has(r.key)) continue; seen.add(r.key); recipients.push({ email: r.email, name: r.name, role: r.role, user_id: r.user_id ?? null }); }
    if (!recipients.length) return null;
    const center = (await db.query('SELECT name, default_locale FROM tenants WHERE id=$1', [t])).rows[0];
    return { center_name: center?.name ?? '', locale: center?.default_locale ?? 'bn', student_name: rows[0].student_name, recipients, channels, ...extra };
  }

  // ---------------- QR ----------------
  /** The student's ID card: QR payload and an SVG picture of it. The token is secret; regenerating it (students/:id/qr-token) invalidates old cards. */
  async idCard(c: JwtClaims, id: string) {
    return this.run(c, async (db, t) => {
      const s = UUID.test(id) ? (await db.query(`SELECT st.id, st.name, st.student_code, st.qr_token, cl.name AS class_name, tn.name AS center_name FROM students st LEFT JOIN classes cl ON cl.id=st.class_id JOIN tenants tn ON tn.id=st.tenant_id WHERE st.id=$1 AND st.deleted_at IS NULL`, [id])).rows[0] : null;
      if (!s) throw notFound('Student');
      assertStudentAccess(c, id);
      const payload = `SC:${s.qr_token}`;
      return { student_id: s.id, name: s.name, student_code: s.student_code, class_name: s.class_name, center_name: s.center_name, qr_payload: payload, qr_svg: await QRCode.toString(payload, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) };
    });
  }
  /**
   * A card was scanned. Finds the student by the secret token, picks the class they are enrolled in that is on right now (or the given one), marks them
   * present — late after the center's threshold — and refuses a second scan for the same class without changing anything.
   */
  async scan(c: JwtClaims, d: { token: string; session_id?: string }) {
    return this.run(c, async (db, t, tz) => {
      const token = d.token.startsWith('SC:') ? d.token.slice(3) : d.token;
      const st = /^[0-9a-f]{32}$/i.test(token) ? (await db.query("SELECT id, name, student_code, status FROM students WHERE qr_token=$1 AND deleted_at IS NULL", [token])).rows[0] : null;
      if (!st) throw new AppError('INVALID_QR', 404, 'This card is not valid (unknown, replaced or from another center)');
      if (st.status !== 'active') throw new AppError('STUDENT_NOT_ACTIVE', 422, 'This student is not active');
      const rules = await attendanceRules(db); const now = new Date();
      const cands = (await db.query(
        `SELECT s.id FROM class_sessions s JOIN enrollments e ON e.batch_id=s.batch_id AND e.student_id=$1 AND e.status='approved'
          WHERE s.status IN ('scheduled','completed') AND ($2::uuid IS NULL OR s.id=$2)
            AND $3::timestamptz BETWEEN s.starts_at - make_interval(mins => $4) AND s.ends_at + make_interval(mins => $5) ORDER BY s.starts_at`, [st.id, d.session_id ?? null, now, OPENS_BEFORE_MIN, SCAN_AFTER_MIN])).rows;
      let usable = cands;
      if (c.user_type === 'teacher') { const mine: Row[] = []; for (const x of cands) { const s = await this.sched.session(db, x.id, tz); try { await this.assertMayTake(db, c, s); mine.push(x); } catch { /* not theirs */ } } usable = mine; }
      if (!usable.length) {
        const any = d.session_id ? (await db.query('SELECT 1 FROM class_sessions s JOIN enrollments e ON e.batch_id=s.batch_id AND e.student_id=$1 AND e.status=\'approved\' WHERE s.id=$2', [st.id, d.session_id])).rowCount : 1;
        throw d.session_id && !any ? new AppError('NOT_ENROLLED', 422, `${st.name} is not enrolled in this class`) : new AppError('NO_CLASS_NOW', 404, `${st.name} has no class right now`);
      }
      if (usable.length > 1) {
        const names = await Promise.all(usable.map(async (x) => { const s = await this.sched.session(db, x.id, tz); return { session_id: s.id, batch_name: s.batch_name, start_time: s.start_time, end_time: s.end_time }; }));
        throw new AppError('AMBIGUOUS_CLASS', 409, `${st.name} has more than one class right now — choose which one`, names.map((n) => ({ field: 'session_id', message: `${n.session_id} · ${n.batch_name} ${n.start_time}–${n.end_time}` })));
      }
      const s = await this.sched.session(db, usable[0].id, tz);
      const prev = (await db.query('SELECT status, arrived_at FROM student_attendance WHERE session_id=$1 AND student_id=$2', [s.id, st.id])).rows[0];
      const student = { id: st.id, name: st.name, student_code: st.student_code };
      const klass = { session_id: s.id, batch_name: s.batch_name, start_time: s.start_time, end_time: s.end_time };
      if (prev) return { duplicate: true, status: prev.status, arrived_at: prev.arrived_at, student, class: klass };               // a second scan changes nothing
      const late = now.getTime() > new Date(s.starts_at).getTime() + rules.late_after_minutes * 60_000;
      const status = late ? 'late' : 'present';
      await db.query(`INSERT INTO student_attendance(tenant_id,session_id,student_id,status,method,arrived_at,marked_by) VALUES ($1,$2,$3,$4,'qr',$5,$6)`, [t, s.id, st.id, status, now, c.sub]);
      return { duplicate: false, status, arrived_at: now.toISOString(), student, class: klass };
    });
  }

  // ---------------- corrections ----------------
  private canDecide = (c: JwtClaims) => hasPermission(c.perms ?? [], 'schedule.session.update');
  async requestCorrection(c: JwtClaims, d: Row) {
    return this.run(c, async (db, t, tz) => {
      const s = await this.visibleSession(db, c, d.session_id, tz); await this.assertMayTake(db, c, s);
      if (s.status !== 'scheduled' && s.status !== 'completed') throw new AppError('SESSION_NOT_SCHEDULED', 422, `This class is ${s.status}`);
      if (!(await this.enrolled(db, s.batch_id)).some((x) => x.id === d.student_id)) throw new AppError('NOT_ENROLLED', 422, 'Only students enrolled in this batch can be corrected');
      const cur = (await db.query('SELECT id, status FROM student_attendance WHERE session_id=$1 AND student_id=$2', [s.id, d.student_id])).rows[0];
      if (cur?.status === d.requested_status) throw bad('requested_status', 'This is already the recorded status');
      try {
        const id = (await db.query(`INSERT INTO attendance_corrections(tenant_id,session_id,student_id,attendance_id,old_status,requested_status,reason,requested_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
          [t, s.id, d.student_id, cur?.id ?? null, cur?.status ?? null, d.requested_status, d.reason.trim(), c.sub])).rows[0].id;
        await this.emit(db, c, t, 'attendance.correction.requested', { correction_id: id, session_id: s.id, student_id: d.student_id });
        return this.correctionRow(db, id);
      } catch (e: any) { if (e?.code === '23505') throw new AppError('CORRECTION_PENDING', 409, 'There is already a pending request for this student in this class'); throw e; }
    });
  }
  private correctionRow = async (db: PoolClient, id: string) => (await db.query(
    `SELECT k.id, k.session_id, k.student_id, k.old_status, k.requested_status, k.reason, k.status, k.decision_note, k.created_at, k.decided_at, st.name AS student_name, st.student_code, b.name AS batch_name,
            to_char(s.starts_at AT TIME ZONE COALESCE((SELECT timezone FROM tenants WHERE id=k.tenant_id),'Asia/Dhaka'),'YYYY-MM-DD') AS date
       FROM attendance_corrections k JOIN students st ON st.id=k.student_id JOIN class_sessions s ON s.id=k.session_id JOIN batches b ON b.id=s.batch_id WHERE k.id=$1`, [id])).rows[0];
  async listCorrections(c: JwtClaims, q: Row) {
    return this.run(c, async (db) => {
      const args: unknown[] = []; const where: string[] = [];
      if (q.status) { args.push(String(q.status).split(',')); where.push(`k.status = ANY($${args.length})`); }
      if (!this.canDecide(c)) { args.push(c.sub); where.push(`k.requested_by=$${args.length}`); }            // everyone else sees their own requests
      const rows = (await db.query(
        `SELECT k.id FROM attendance_corrections k ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY k.created_at DESC LIMIT 200`, args)).rows;
      return { data: await Promise.all(rows.map((r) => this.correctionRow(db, r.id))) };
    });
  }
  async decide(c: JwtClaims, id: string, approve: boolean, note?: string) {
    if (!this.canDecide(c)) throw forbid('Only a manager can decide on attendance corrections');
    return this.run(c, async (db, t) => {
      const k = UUID.test(id) ? (await db.query('SELECT * FROM attendance_corrections WHERE id=$1 FOR UPDATE', [id])).rows[0] : null;
      if (!k) throw notFound('Correction request');
      if (k.status !== 'pending') throw new AppError('CORRECTION_DECIDED', 422, `This request was already ${k.status}`);
      await db.query(`UPDATE attendance_corrections SET status=$2, decided_by=$3, decided_at=now(), decision_note=$4 WHERE id=$1`, [id, approve ? 'approved' : 'rejected', c.sub, clean(note) ?? null]);
      if (approve) {
        await db.query(
          `INSERT INTO student_attendance(tenant_id,session_id,student_id,status,method,marked_by) VALUES ($1,$2,$3,$4,'manual',$5)
           ON CONFLICT (session_id, student_id) DO UPDATE SET status=EXCLUDED.status, marked_by=EXCLUDED.marked_by, marked_at=now(), updated_at=now(), absence_reason=CASE WHEN EXCLUDED.status IN ('absent','excused') THEN student_attendance.absence_reason ELSE NULL END`,
          [t, k.session_id, k.student_id, k.requested_status, c.sub]);
      }
      await audit(db, t, c.sub, approve ? 'attendance.correction.approved' : 'attendance.correction.rejected', { correction_id: id, session_id: k.session_id, student_id: k.student_id, before: null, after: { status: approve ? k.requested_status : null }, note: clean(note) ?? null });
      await this.emit(db, c, t, approve ? 'attendance.correction.approved' : 'attendance.correction.rejected', { correction_id: id, session_id: k.session_id, student_id: k.student_id, status: k.requested_status });
      return this.correctionRow(db, id);
    });
  }

  // ---------------- history and reports ----------------
  /** Records of one student with the percentage (excused classes do not count against them).
   *  The numbers come from one aggregate query over the period; the records are paged (`page`, `limit` ≤ 50) so a long history is never loaded whole.
   *  The period test compares the class time itself (not a per-row date cast), so the index on (student_id, session) and on starts_at can be used. */
  private async studentHistory(db: PoolClient, studentId: string, q: Row, tz: string) {
    const win = `a.student_id=$1 AND s.starts_at >= (COALESCE($3::date, ((now() AT TIME ZONE $2)::date - 30))::timestamp AT TIME ZONE $2)
                  AND s.starts_at < ((COALESCE($4::date, (now() AT TIME ZONE $2)::date) + 1)::timestamp AT TIME ZONE $2)`;
    const args = [studentId, tz, q.from ?? null, q.to ?? null];
    const agg = (await db.query(
      `SELECT count(*)::int classes, count(*) FILTER (WHERE a.status='present')::int present, count(*) FILTER (WHERE a.status='late')::int late,
              count(*) FILTER (WHERE a.status='left_early')::int left_early, count(*) FILTER (WHERE a.status='absent')::int absent, count(*) FILTER (WHERE a.status='excused')::int excused
         FROM student_attendance a JOIN class_sessions s ON s.id=a.session_id WHERE ${win}`, args)).rows[0];
    const attended = agg.present + agg.late + agg.left_early;
    const paging = q.limit !== undefined; const limit = paging ? Math.min(50, Math.max(1, Number(q.limit) || 10)) : 1000; const page = Math.max(1, Number(q.page ?? 1) || 1);
    if ((page - 1) * limit > 10000) throw new AppError('PAGE_TOO_DEEP', 422, 'Choose a shorter period.');
    const rows = (await db.query(
      `SELECT a.id, a.status, a.method, a.arrived_at, a.absence_reason, s.id AS session_id, b.name AS batch_name, sub.name AS subject_name,
              to_char(s.starts_at AT TIME ZONE $2,'YYYY-MM-DD') AS date, to_char(s.starts_at AT TIME ZONE $2,'HH24:MI') AS start_time
         FROM student_attendance a JOIN class_sessions s ON s.id=a.session_id JOIN batches b ON b.id=s.batch_id LEFT JOIN subjects sub ON sub.id=s.subject_id
        WHERE ${win} ORDER BY s.starts_at DESC, a.id LIMIT ${limit} OFFSET ${(page - 1) * limit}`, args)).rows;
    return { records: rows, summary: { classes: agg.classes, present: agg.present, late: agg.late, left_early: agg.left_early, absent: agg.absent, excused: agg.excused, attended, percent: pct(attended, agg.absent) }, meta: { page, limit, total: agg.classes, has_more: agg.classes > page * limit } };
  }
  /** For a student's or guardian's own account: each linked child with the last 30 days (or a period). */
  async mine(c: JwtClaims, q: Row) {
    if (!['student', 'guardian'].includes(c.user_type)) throw forbid('This is for student and guardian accounts');
    return this.run(c, async (db, _t, tz) => {
      let ids = studentIdFilter(c) ?? [];
      if (q.student_id) ids = ids.filter((x) => x === q.student_id);       // one child only (the portal pages each child on its own)
      const kids = ids.length ? (await db.query('SELECT id, name, student_code FROM students WHERE id = ANY($1) AND deleted_at IS NULL ORDER BY name', [ids])).rows : [];
      return { data: await Promise.all(kids.map(async (k) => ({ student: k, ...(await this.studentHistory(db, k.id, q, tz)) }))) };
    });
  }
  private async assertStudentReadable(db: PoolClient, c: JwtClaims, studentId: string) {
    assertStudentAccess(c, studentId);
    if (!UUID.test(studentId) || !(await db.query('SELECT 1 FROM students WHERE id=$1 AND deleted_at IS NULL', [studentId])).rowCount) throw notFound('Student');
    if (c.user_type === 'teacher') {
      const ok = await db.query(`SELECT 1 FROM enrollments e JOIN batch_teachers bt ON bt.batch_id=e.batch_id JOIN teachers th ON th.id=bt.teacher_id AND th.user_id=$2 WHERE e.student_id=$1 AND e.status='approved'`, [studentId, c.sub]);
      if (!ok.rowCount) throw notFound('Student');
    }
    if ((c.branch_ids ?? []).length && !(await db.query('SELECT 1 FROM students WHERE id=$1 AND branch_id = ANY($2)', [studentId, c.branch_ids])).rowCount) throw notFound('Student');
  }
  async studentReport(c: JwtClaims, studentId: string, q: Row) {
    return this.run(c, async (db, _t, tz) => {
      await this.assertStudentReadable(db, c, studentId);
      const st = (await db.query('SELECT id, name, student_code FROM students WHERE id=$1', [studentId])).rows[0];
      return { student: st, ...(await this.studentHistory(db, studentId, q, tz)) };
    });
  }
  /** One batch over a period: each enrolled student with their counts and percentage. */
  async batchReport(c: JwtClaims, q: Row) {
    return this.run(c, async (db, _t, tz) => {
      if (!UUID.test(q.batch_id ?? '')) throw bad('batch_id', 'Choose a batch');
      const b = (await db.query('SELECT id, name, code FROM batches WHERE id=$1 AND deleted_at IS NULL', [q.batch_id])).rows[0];
      if (!b) throw notFound('Batch');
      if (c.user_type === 'teacher' && !(await db.query('SELECT 1 FROM batch_teachers bt JOIN teachers th ON th.id=bt.teacher_id AND th.user_id=$2 WHERE bt.batch_id=$1', [b.id, c.sub])).rowCount) throw notFound('Batch');
      const rows = (await db.query(
        `SELECT st.id AS student_id, st.name, st.student_code,
                count(*) FILTER (WHERE a.status='present')::int AS present, count(*) FILTER (WHERE a.status='late')::int AS late, count(*) FILTER (WHERE a.status='left_early')::int AS left_early,
                count(*) FILTER (WHERE a.status='absent')::int AS absent, count(*) FILTER (WHERE a.status='excused')::int AS excused
           FROM enrollments e JOIN students st ON st.id=e.student_id AND st.deleted_at IS NULL
           LEFT JOIN (SELECT a.* FROM student_attendance a JOIN class_sessions s ON s.id=a.session_id WHERE s.batch_id=$1
                        AND (s.starts_at AT TIME ZONE $2)::date >= COALESCE($3::date, ((now() AT TIME ZONE $2)::date - 30)) AND (s.starts_at AT TIME ZONE $2)::date <= COALESCE($4::date, (now() AT TIME ZONE $2)::date)) a ON a.student_id=st.id
          WHERE e.batch_id=$1 AND e.status='approved' GROUP BY st.id, st.name, st.student_code ORDER BY st.name`, [b.id, tz, q.from ?? null, q.to ?? null])).rows;
      const data = rows.map((r) => { const attended = r.present + r.late + r.left_early; return { ...r, attended, percent: pct(attended, r.absent) }; });
      const held = (await db.query(`SELECT count(DISTINCT s.id)::int n FROM class_sessions s JOIN student_attendance a ON a.session_id=s.id WHERE s.batch_id=$1 AND (s.starts_at AT TIME ZONE $2)::date >= COALESCE($3::date, ((now() AT TIME ZONE $2)::date - 30)) AND (s.starts_at AT TIME ZONE $2)::date <= COALESCE($4::date, (now() AT TIME ZONE $2)::date)`, [b.id, tz, q.from ?? null, q.to ?? null])).rows[0].n;
      return { batch: b, classes_held: held, data };
    });
  }
  /** Students under the threshold over a period, across everything the caller may see. */
  async lowReport(c: JwtClaims, q: Row) {
    return this.run(c, async (db, _t, tz) => {
      const rules = await attendanceRules(db);
      const threshold = q.threshold ? Number(q.threshold) : rules.low_pct; const min = q.min_classes ? Number(q.min_classes) : rules.low_min;
      const args: unknown[] = [tz, q.from ?? null, q.to ?? null]; const where: string[] = [];
      if (c.user_type === 'teacher') { args.push(c.sub); where.push(`EXISTS (SELECT 1 FROM enrollments e JOIN batch_teachers bt ON bt.batch_id=e.batch_id JOIN teachers th ON th.id=bt.teacher_id AND th.user_id=$${args.length} WHERE e.student_id=st.id AND e.status='approved')`); }
      if ((c.branch_ids ?? []).length) { args.push(c.branch_ids); where.push(`st.branch_id = ANY($${args.length})`); }
      const rows = (await db.query(
        `SELECT st.id AS student_id, st.name, st.student_code, count(*) FILTER (WHERE a.status IN ('present','late','left_early'))::int AS attended, count(*) FILTER (WHERE a.status='absent')::int AS absent, count(*) FILTER (WHERE a.status='excused')::int AS excused
           FROM students st JOIN student_attendance a ON a.student_id=st.id JOIN class_sessions s ON s.id=a.session_id
          WHERE st.deleted_at IS NULL AND st.status='active' AND (s.starts_at AT TIME ZONE $1)::date >= COALESCE($2::date, ((now() AT TIME ZONE $1)::date - 30)) AND (s.starts_at AT TIME ZONE $1)::date <= COALESCE($3::date, (now() AT TIME ZONE $1)::date)
            ${where.length ? 'AND ' + where.join(' AND ') : ''} GROUP BY st.id, st.name, st.student_code ORDER BY st.name`, args)).rows;
      return { threshold, min_classes: min, data: rows.map((r) => ({ ...r, classes: r.attended + r.absent, percent: pct(r.attended, r.absent) })).filter((r) => r.classes >= min && r.percent !== null && r.percent < threshold).sort((a, b) => (a.percent! - b.percent!)) };
    });
  }

  // ---------------- teacher attendance and leave ----------------
  private today = async (db: PoolClient, tz: string) => (await db.query("SELECT to_char(now() AT TIME ZONE $1,'YYYY-MM-DD') d", [tz])).rows[0].d as string;
  async checkIn(c: JwtClaims) {
    return this.run(c, async (db, t, tz) => {
      const tid = await this.myTeacherId(db, c); if (!tid) throw forbid('Only teacher accounts can check in');
      const day = await this.today(db, tz); const rules = await attendanceRules(db);
      const cur = (await db.query('SELECT * FROM teacher_attendance WHERE teacher_id=$1 AND work_date=$2', [tid, day])).rows[0];
      if (cur?.check_in) return { ...cur, duplicate: true };
      const first = (await db.query(`SELECT min(starts_at) s FROM class_sessions WHERE status IN ('scheduled','completed') AND COALESCE(substitute_teacher_id, teacher_id)=$1 AND (starts_at AT TIME ZONE $2)::date=$3::date`, [tid, tz, day])).rows[0].s;
      const now = new Date(); const late = first && now.getTime() > new Date(first).getTime() + rules.late_after_minutes * 60_000;
      const row = (await db.query(
        `INSERT INTO teacher_attendance(tenant_id,teacher_id,work_date,check_in,status,marked_by) VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (teacher_id, work_date) DO UPDATE SET check_in=EXCLUDED.check_in, status=EXCLUDED.status RETURNING *`, [t, tid, day, now, late ? 'late' : 'present', c.sub])).rows[0];
      return { ...row, duplicate: false };
    });
  }
  async checkOut(c: JwtClaims) {
    return this.run(c, async (db, _t, tz) => {
      const tid = await this.myTeacherId(db, c); if (!tid) throw forbid('Only teacher accounts can check out');
      const day = await this.today(db, tz);
      const r = (await db.query('UPDATE teacher_attendance SET check_out=now() WHERE teacher_id=$1 AND work_date=$2 AND check_in IS NOT NULL RETURNING *', [tid, day])).rows[0];
      if (!r) throw new AppError('NOT_CHECKED_IN', 422, 'Check in first');
      return r;
    });
  }
  /** The signed-in teacher's own record for today (so their screen can show "checked in at 09:02"). */
  async myToday(c: JwtClaims) {
    return this.run(c, async (db, _t, tz) => {
      const tid = await this.myTeacherId(db, c); if (!tid) throw forbid('Only teacher accounts have a check-in');
      const day = await this.today(db, tz);
      const r = (await db.query('SELECT status, check_in, check_out FROM teacher_attendance WHERE teacher_id=$1 AND work_date=$2', [tid, day])).rows[0];
      const leave = !r && !!(await db.query("SELECT 1 FROM teacher_leaves WHERE teacher_id=$1 AND status='approved' AND $2::date BETWEEN from_date AND to_date", [tid, day])).rowCount;
      return { date: day, status: r?.status ?? (leave ? 'leave' : null), check_in: r?.check_in ?? null, check_out: r?.check_out ?? null };
    });
  }
  async setTeacherDay(c: JwtClaims, teacherId: string, d: Row) {
    return this.run(c, async (db, t) => {
      if (!UUID.test(teacherId) || !(await db.query('SELECT 1 FROM teachers WHERE id=$1 AND deleted_at IS NULL', [teacherId])).rowCount) throw notFound('Teacher');
      if (d.check_in && d.check_out && new Date(d.check_out) <= new Date(d.check_in)) throw bad('check_out', 'Check-out must be after check-in');
      return (await db.query(
        `INSERT INTO teacher_attendance(tenant_id,teacher_id,work_date,check_in,check_out,status,note,marked_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (teacher_id, work_date) DO UPDATE SET check_in=EXCLUDED.check_in, check_out=EXCLUDED.check_out, status=EXCLUDED.status, note=EXCLUDED.note, marked_by=EXCLUDED.marked_by RETURNING *`,
        [t, teacherId, d.date, d.check_in ?? null, d.check_out ?? null, d.status, clean(d.note) ?? null, c.sub])).rows[0];
    });
  }
  /** The day sheet: every active teacher with their record, an approved leave counts as "leave". */
  async teacherDay(c: JwtClaims, q: Row) {
    return this.run(c, async (db, _t, tz) => {
      const day = q.date ?? await this.today(db, tz);
      const rows = (await db.query(
        `SELECT th.id AS teacher_id, th.name, th.teacher_code,
                COALESCE(a.status, CASE WHEN EXISTS (SELECT 1 FROM teacher_leaves l WHERE l.teacher_id=th.id AND l.status='approved' AND $1::date BETWEEN l.from_date AND l.to_date) THEN 'leave' END) AS status,
                a.check_in, a.check_out, a.note,
                (SELECT count(*)::int FROM class_sessions s WHERE s.status IN ('scheduled','completed') AND COALESCE(s.substitute_teacher_id, s.teacher_id)=th.id AND (s.starts_at AT TIME ZONE $2)::date=$1::date) AS classes
           FROM teachers th LEFT JOIN teacher_attendance a ON a.teacher_id=th.id AND a.work_date=$1::date WHERE th.deleted_at IS NULL AND th.status='active' ORDER BY th.name`, [day, tz])).rows;
      return { date: day, data: rows };
    });
  }
  async teacherMonth(c: JwtClaims, teacherId: string, month: string) {
    return this.run(c, async (db) => {
      if (!UUID.test(teacherId) || !(await db.query('SELECT 1 FROM teachers WHERE id=$1 AND deleted_at IS NULL', [teacherId])).rowCount) throw notFound('Teacher');
      const m = /^\d{4}-\d{2}$/.test(month ?? '') ? month : new Date().toISOString().slice(0, 7);
      const days = (await db.query(
        `SELECT to_char(work_date,'YYYY-MM-DD') AS date, status, check_in, check_out, note, round(extract(epoch FROM (check_out - check_in))/3600.0, 2)::float AS hours
           FROM teacher_attendance WHERE teacher_id=$1 AND to_char(work_date,'YYYY-MM')=$2 ORDER BY work_date`, [teacherId, m])).rows;
      const n = (s: string) => days.filter((d) => d.status === s).length;
      return { teacher_id: teacherId, month: m, days, present: n('present'), late: n('late'), absent: n('absent'), leave: n('leave'), hours: Math.round(days.reduce((a, d) => a + (d.hours ?? 0), 0) * 100) / 100 };
    });
  }
  async requestLeave(c: JwtClaims, d: Row) {
    return this.run(c, async (db, t) => {
      let teacherId = d.teacher_id as string | undefined;
      const mine = await this.myTeacherId(db, c);
      if (c.user_type === 'teacher') { if (!mine || (teacherId && teacherId !== mine)) throw forbid('You can only request leave for yourself'); teacherId = mine; }
      else if (!hasPermission(c.perms ?? [], 'teachers.teacher.update')) throw forbid();
      if (!teacherId || !UUID.test(teacherId) || !(await db.query('SELECT 1 FROM teachers WHERE id=$1 AND deleted_at IS NULL', [teacherId])).rowCount) throw bad('teacher_id', 'Teacher not found');
      if (d.to_date < d.from_date) throw bad('to_date', 'The last day cannot be before the first day');
      const id = (await db.query('INSERT INTO teacher_leaves(tenant_id,teacher_id,from_date,to_date,reason,requested_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [t, teacherId, d.from_date, d.to_date, clean(d.reason) ?? null, c.sub])).rows[0].id;
      return this.leaveRow(db, id);
    });
  }
  private leaveRow = async (db: PoolClient, id: string) => (await db.query(`SELECT l.id, l.teacher_id, th.name AS teacher_name, to_char(l.from_date,'YYYY-MM-DD') AS from_date, to_char(l.to_date,'YYYY-MM-DD') AS to_date, (l.to_date - l.from_date + 1)::int AS days, l.reason, l.status, l.created_at, l.decided_at FROM teacher_leaves l JOIN teachers th ON th.id=l.teacher_id WHERE l.id=$1`, [id])).rows[0];
  /** Leave requests, newest first, a page at a time. A teacher sees only their own. `counts` ignores the status filter so the tabs can show how many are in each. */
  async listLeaves(c: JwtClaims, q: Row) {
    return this.run(c, async (db) => {
      const limit = Math.min(Math.max(parseInt(q.limit ?? '10', 10) || 10, 1), 50); const page = Math.max(parseInt(q.page ?? '1', 10) || 1, 1);
      const args: unknown[] = []; const base: string[] = [];
      if (c.user_type === 'teacher') { args.push(c.sub); base.push(`th.user_id=$${args.length}`); }
      if (q.teacher_id && UUID.test(String(q.teacher_id))) { args.push(q.teacher_id); base.push(`l.teacher_id=$${args.length}`); }
      if (q.q && String(q.q).trim()) { args.push(`%${String(q.q).trim().replace(/[\\%_]/g, '\\$&')}%`); base.push(`th.name ILIKE $${args.length}`); }
      if (/^\d{4}-\d{2}-\d{2}$/.test(q.from ?? '')) { args.push(q.from); base.push(`l.to_date >= $${args.length}::date`); }
      if (/^\d{4}-\d{2}-\d{2}$/.test(q.to ?? '')) { args.push(q.to); base.push(`l.from_date <= $${args.length}::date`); }
      const from = 'FROM teacher_leaves l JOIN teachers th ON th.id=l.teacher_id'; const w = (x: string[]) => (x.length ? 'WHERE ' + x.join(' AND ') : '');
      const counts: Record<string, number> = { pending: 0, approved: 0, rejected: 0 };
      for (const r of (await db.query(`SELECT l.status, count(*)::int AS n ${from} ${w(base)} GROUP BY l.status`, args)).rows) counts[r.status] = r.n;
      const where = [...base]; const a2 = [...args];
      if (q.status) { a2.push(String(q.status).split(',')); where.push(`l.status = ANY($${a2.length})`); }
      const total = Number((await db.query(`SELECT count(*)::int AS n ${from} ${w(where)}`, a2)).rows[0].n);
      a2.push(limit, (page - 1) * limit);
      const rows = (await db.query(`SELECT l.id ${from} ${w(where)} ORDER BY l.from_date DESC, l.created_at DESC, l.id LIMIT $${a2.length - 1} OFFSET $${a2.length}`, a2)).rows;
      return { data: await Promise.all(rows.map((r) => this.leaveRow(db, r.id))), counts, meta: { page, limit, total, has_more: page * limit < total } };
    });
  }
  /** Who to tell when a leave is decided: the teacher, in their own inbox (always — it answers their own request) and by email when the center sends email. */
  private async leaveNotice(db: PoolClient, t: string, teacherId: string, row: Row, approved: boolean) {
    const th = (await db.query('SELECT name, email, user_id FROM teachers WHERE id=$1', [teacherId])).rows[0];
    if (!th || (!th.user_id && !th.email)) return undefined;
    const ten = (await db.query('SELECT name, default_locale FROM tenants WHERE id=$1', [t])).rows[0];
    const email = (await noticeChannels(db, 'class_changes'))?.email ?? false;
    return { kind: approved ? 'approved' : 'rejected', center_name: ten?.name ?? '', locale: ten?.default_locale ?? 'bn', from_date: row.from_date, to_date: row.to_date, days: row.days,
      recipients: [{ email: th.email, name: th.name, role: 'teacher', user_id: th.user_id ?? null }], channels: { in_app: true, email } };
  }
  async decideLeave(c: JwtClaims, id: string, approve: boolean) {
    if (!this.canDecide(c)) throw forbid('Only a manager can decide on leave');
    return this.run(c, async (db, t) => {
      const l = UUID.test(id) ? (await db.query('SELECT * FROM teacher_leaves WHERE id=$1 FOR UPDATE', [id])).rows[0] : null;
      if (!l) throw notFound('Leave request');
      if (l.status !== 'pending') throw new AppError('LEAVE_DECIDED', 422, `This request was already ${l.status}`);
      await db.query(`UPDATE teacher_leaves SET status=$2, decided_by=$3, decided_at=now() WHERE id=$1`, [id, approve ? 'approved' : 'rejected', c.sub]);
      const row = await this.leaveRow(db, id);
      await this.emit(db, c, t, approve ? 'teacher.leave.approved' : 'teacher.leave.rejected', { leave_id: id, teacher_id: l.teacher_id, notice: await this.leaveNotice(db, t, l.teacher_id, row, approve) });
      return row;
    });
  }
}
