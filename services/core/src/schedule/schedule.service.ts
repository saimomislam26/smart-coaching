import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { AppError, JwtClaims, enqueueEvent, hasPermission, notFound, studentIdFilter, withTenant } from '../lib';
import { DB } from '../db-schema';
import { PG_POOL, tenantOf } from '../tenant/tenant.service';
import { noticeChannels } from '../tenant/notify-prefs';
import { Row, UUID, bad, clean, own } from '../people/util';

const MAX_GENERATE_DAYS = 180;
const DEFAULT_GENERATE_DAYS = 28;
const conflictError = (constraint?: string) => new AppError('SCHEDULE_CONFLICT', 409,
  constraint === 'no_room_overlap' ? 'This room is already in use at that time' : constraint === 'no_teacher_overlap' ? 'This teacher already has a class at that time' : 'Another class already uses that teacher or room at that time');

/** Day arithmetic on plain `YYYY-MM-DD` strings (no time zone involved: the weekday of a calendar date is the same everywhere). */
const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const weekdayOf = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
const diffDays = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const hhmm = (t: string) => String(t).slice(0, 5);

/**
 * Scheduling: weekly rules per batch, the sessions generated from them, one-time classes, cancel / reschedule / substitute / complete, conflict detection and
 * the role-scoped calendar. A teacher or a room can never be in two places at once — the database enforces it, the application explains it.
 */
@Injectable()
export class ScheduleService {
  constructor(@Inject(PG_POOL) private pool: Pool) {}

  private run<T>(c: JwtClaims, fn: (db: PoolClient, t: string, tz: string) => Promise<T>): Promise<T> {
    const t = tenantOf(c);
    return withTenant(this.pool, t, async (db) => fn(db, t, (await db.query('SELECT timezone FROM tenants WHERE id=$1', [t])).rows[0]?.timezone ?? 'Asia/Dhaka'));
  }
  private emit(db: PoolClient, c: JwtClaims, t: string, type: string, payload: object) {
    return enqueueEvent(db, { type, tenantId: t, actorId: c.sub, payload: { tenant_id: t, ...payload } }, DB.schema);
  }
  /** Runs a write; a database exclusion violation (a race the pre-check could not see) becomes the same friendly 409. */
  private async guard<T>(fn: () => Promise<T>): Promise<T> {
    try { return await fn(); } catch (e: any) { if (e?.code === '23P01') throw conflictError(e.constraint); throw e; }
  }


  // ---------------- notices (email) ----------------
  /**
   * Everything Notify needs to email a class change: the class, what changed and WHO to tell — the enrolled students (their own email), their guardians
   * and the teachers involved, one email per address. Nothing is sent (returns null) when the center switched email notices off, when the class has
   * already started, or when nobody has an email. Computed here because Core knows the people; Notify only writes and sends.
   */
  private async notice(db: PoolClient, t: string, s: Row, extra: Row, teachers: { id: string | null | undefined; role: 'teacher' | 'substitute' | 'original' }[], allowPast = false) {
    if (!allowPast && new Date(s.starts_at).getTime() <= Date.now()) return null;
    const channels = await noticeChannels(db, extra.announcement ? 'announcements' : 'class_changes');      // switched off in Settings → nobody is told, by email or in the app
    if (!channels) return null;
    const center = (await db.query('SELECT name, default_locale FROM tenants WHERE id=$1', [t])).rows[0];
    const people = (await db.query(
      `SELECT lower(coalesce(email, user_id::text)) AS key, email, name, role, user_id FROM (
         SELECT st.email, st.name, 'student' AS role, st.user_id FROM enrollments e JOIN students st ON st.id=e.student_id AND st.deleted_at IS NULL AND st.status='active' WHERE e.batch_id=$1 AND e.status='approved' AND (st.email IS NOT NULL OR st.user_id IS NOT NULL)
         UNION ALL
         SELECT g.email, g.name, 'guardian', g.user_id FROM enrollments e JOIN students st ON st.id=e.student_id AND st.deleted_at IS NULL AND st.status='active'
           JOIN student_guardians sg ON sg.student_id=st.id JOIN guardians g ON g.id=sg.guardian_id AND g.deleted_at IS NULL
          WHERE e.batch_id=$1 AND e.status='approved' AND (g.email IS NOT NULL OR g.user_id IS NOT NULL)
         UNION ALL
         SELECT th.email, th.name, x.role, th.user_id FROM unnest($2::uuid[], $3::text[]) AS x(id, role) JOIN teachers th ON th.id=x.id AND th.deleted_at IS NULL WHERE (th.email IS NOT NULL OR th.user_id IS NOT NULL)
       ) q ORDER BY key, (role IN ('student','guardian')) DESC`,
      [s.batch_id, teachers.filter((x) => x.id).map((x) => x.id), teachers.filter((x) => x.id).map((x) => x.role)])).rows;
    const seen = new Set<string>(); const recipients: { email: string; name: string; role: string; user_id: string | null }[] = [];
    for (const r of people) { if (seen.has(r.key)) continue; seen.add(r.key); recipients.push({ email: r.email, name: r.name, role: r.role, user_id: r.user_id ?? null }); }
    if (!recipients.length) return null;
    return {
      center_name: center?.name ?? '', locale: center?.default_locale ?? 'bn', recipients, channels,
      class: { id: s.id, batch_name: s.batch_name, subject_name: s.subject_name, date: s.date, start_time: s.start_time, end_time: s.end_time, classroom_name: s.classroom_name, mode: s.mode, online_link: s.online_link, teacher_name: s.effective_teacher_name },
      ...extra,
    };
  }

  // ---------------- lookups ----------------
  private async batch(db: PoolClient, id: string) {
    const b = UUID.test(id) ? (await db.query('SELECT * FROM batches WHERE id=$1 AND deleted_at IS NULL', [id])).rows[0] : null;
    if (!b) throw notFound('Batch');
    return b;
  }
  private async refs(db: PoolClient, b: Row, d: Row) {
    if (d.subject_id) {
      await own(db, 'subjects', d.subject_id, 'Subject', 'subject_id');
      if (!(await db.query('SELECT 1 FROM batch_subjects WHERE batch_id=$1 AND subject_id=$2', [b.id, d.subject_id])).rowCount) throw bad('subject_id', 'This subject is not taught in this batch');
    }
    if (d.teacher_id) await own(db, 'teachers', d.teacher_id, 'Teacher', 'teacher_id');
    if (d.classroom_id) {
      await own(db, 'classrooms', d.classroom_id, 'Classroom', 'classroom_id');
      const room = (await db.query('SELECT branch_id, is_active FROM classrooms WHERE id=$1', [d.classroom_id])).rows[0];
      if (!room.is_active) throw bad('classroom_id', 'This classroom is not in use');
      if (b.branch_id && room.branch_id !== b.branch_id) throw bad('classroom_id', 'This classroom belongs to another branch than the batch');
    }
    if (d.start_time && d.end_time && hhmm(d.end_time) <= hhmm(d.start_time)) throw bad('end_time', 'End time must be after the start time');
  }
  /** Row with names and the center's local date / time, ready for screens. */
  private sessionSql(tzArg: number) {
    return `SELECT s.*, b.name AS batch_name, b.code AS batch_code, b.branch_id, sub.name AS subject_name, t.name AS teacher_name, st.name AS substitute_name, r.name AS classroom_name,
        COALESCE(s.substitute_teacher_id, s.teacher_id) AS effective_teacher_id, COALESCE(st.name, t.name) AS effective_teacher_name,
        to_char(s.starts_at AT TIME ZONE $${tzArg}, 'YYYY-MM-DD') AS date, to_char(s.starts_at AT TIME ZONE $${tzArg}, 'HH24:MI') AS start_time, to_char(s.ends_at AT TIME ZONE $${tzArg}, 'HH24:MI') AS end_time,
        (SELECT count(*)::int FROM enrollments e WHERE e.batch_id=s.batch_id AND e.status='approved') AS students
       FROM class_sessions s JOIN batches b ON b.id=s.batch_id LEFT JOIN subjects sub ON sub.id=s.subject_id LEFT JOIN teachers t ON t.id=s.teacher_id
       LEFT JOIN teachers st ON st.id=s.substitute_teacher_id LEFT JOIN classrooms r ON r.id=s.classroom_id`;
  }
  async session(db: PoolClient, id: string, tz: string) {
    const s = UUID.test(id) ? (await db.query(`${this.sessionSql(2)} WHERE s.id=$1`, [id, tz])).rows[0] : null;
    if (!s) throw notFound('Class');
    return s;
  }
  /** Data scope: a teacher sees their own classes, a guardian/student the classes of their children's batches, branch-scoped staff their branches. */
  scope(c: JwtClaims, args: unknown[]): string[] {
    const w: string[] = [];
    if (c.user_type === 'teacher') { args.push(c.sub); w.push(`COALESCE(s.substitute_teacher_id, s.teacher_id) IN (SELECT id FROM teachers WHERE user_id=$${args.length})`); }
    const ids = studentIdFilter(c);
    if (ids) { args.push(ids); w.push(`s.batch_id IN (SELECT e.batch_id FROM enrollments e WHERE e.student_id = ANY($${args.length}) AND e.status='approved')`); }
    if ((c.branch_ids ?? []).length) { args.push(c.branch_ids); w.push(`b.branch_id = ANY($${args.length})`); }
    return w;
  }

  // ---------------- conflicts ----------------
  /** Everything that would collide with a teacher and/or room in the given period. */
  async findConflicts(db: PoolClient, a: { teacherId?: string | null; roomId?: string | null; start: Date | string; end: Date | string; excludeId?: string | null }, tz: string) {
    const rows = (await db.query(
      `SELECT s.id, s.batch_id, b.name AS batch_name, s.starts_at, s.ends_at, s.classroom_id, COALESCE(s.substitute_teacher_id, s.teacher_id) AS teacher_id,
              to_char(s.starts_at AT TIME ZONE $6, 'YYYY-MM-DD') AS date, to_char(s.starts_at AT TIME ZONE $6, 'HH24:MI') AS start_time, to_char(s.ends_at AT TIME ZONE $6, 'HH24:MI') AS end_time
         FROM class_sessions s JOIN batches b ON b.id=s.batch_id
        WHERE s.status='scheduled' AND tstzrange(s.starts_at, s.ends_at) && tstzrange($1::timestamptz, $2::timestamptz) AND ($3::uuid IS NULL OR s.id <> $3)
          AND (($4::uuid IS NOT NULL AND s.classroom_id = $4) OR ($5::uuid IS NOT NULL AND COALESCE(s.substitute_teacher_id, s.teacher_id) = $5))
        ORDER BY s.starts_at`, [a.start, a.end, a.excludeId ?? null, a.roomId ?? null, a.teacherId ?? null, tz])).rows;
    return rows.flatMap((r) => [
      ...(a.teacherId && r.teacher_id === a.teacherId ? [{ kind: 'teacher', session_id: r.id, batch_id: r.batch_id, batch_name: r.batch_name, date: r.date, start_time: r.start_time, end_time: r.end_time }] : []),
      ...(a.roomId && r.classroom_id === a.roomId ? [{ kind: 'room', session_id: r.id, batch_id: r.batch_id, batch_name: r.batch_name, date: r.date, start_time: r.start_time, end_time: r.end_time }] : []),
    ]);
  }
  private conflictFail(list: { kind: string; batch_name: string; date: string; start_time: string; end_time: string }[]) {
    const first = list[0];
    return new AppError('SCHEDULE_CONFLICT', 409, first.kind === 'room' ? `This room is already used by ${first.batch_name} on ${first.date} ${first.start_time}–${first.end_time}` : `This teacher already teaches ${first.batch_name} on ${first.date} ${first.start_time}–${first.end_time}`,
      list.map((x) => ({ field: x.kind === 'room' ? 'classroom_id' : 'teacher_id', message: `${x.batch_name} · ${x.date} ${x.start_time}–${x.end_time}` })));
  }
  private async assertFree(db: PoolClient, tz: string, a: Parameters<ScheduleService['findConflicts']>[1]) {
    const list = await this.findConflicts(db, a, tz);
    if (list.length) throw this.conflictFail(list);
  }
  /** `POST /schedule/check-conflicts`: tells what would collide BEFORE saving, and (as a warning, not a block) how many students would be in two classes at once. */
  async checkConflicts(c: JwtClaims, d: Row) {
    return this.run(c, async (db, _t, tz) => {
      const b = d.batch_id ? await this.batch(db, d.batch_id) : null;
      if (d.teacher_id) await own(db, 'teachers', d.teacher_id, 'Teacher', 'teacher_id');
      if (d.classroom_id) await own(db, 'classrooms', d.classroom_id, 'Classroom', 'classroom_id');
      if (hhmm(d.end_time) <= hhmm(d.start_time)) throw bad('end_time', 'End time must be after the start time');
      const range = (await db.query(`SELECT (($1::date + $2::time) AT TIME ZONE $4) AS s, (($1::date + $3::time) AT TIME ZONE $4) AS e`, [d.date, d.start_time, d.end_time, tz])).rows[0];
      const conflicts = await this.findConflicts(db, { teacherId: d.teacher_id, roomId: d.classroom_id, start: range.s, end: range.e, excludeId: d.exclude_session_id }, tz);
      let studentsOverlapping = 0;
      if (b) {
        studentsOverlapping = (await db.query(
          `SELECT count(DISTINCT e.student_id)::int n FROM enrollments e WHERE e.batch_id=$1 AND e.status='approved' AND EXISTS (
             SELECT 1 FROM enrollments e2 JOIN class_sessions s ON s.batch_id=e2.batch_id AND s.status='scheduled' AND ($4::uuid IS NULL OR s.id <> $4)
              WHERE e2.student_id=e.student_id AND e2.status='approved' AND e2.batch_id <> $1 AND tstzrange(s.starts_at, s.ends_at) && tstzrange($2::timestamptz, $3::timestamptz))`,
          [b.id, range.s, range.e, d.exclude_session_id ?? null])).rows[0].n;
      }
      return { ok: conflicts.length === 0, conflicts, warnings: { students_in_two_classes: studentsOverlapping } };
    });
  }

  // ---------------- schedule rules ----------------
  private ruleSelect = `SELECT r.id, r.batch_id, r.subject_id, r.teacher_id, r.classroom_id, r.weekday, to_char(r.start_time,'HH24:MI') AS start_time, to_char(r.end_time,'HH24:MI') AS end_time,
      to_char(r.valid_from,'YYYY-MM-DD') AS valid_from, to_char(r.valid_to,'YYYY-MM-DD') AS valid_to, r.is_active, s.name AS subject_name, t.name AS teacher_name, c.name AS classroom_name
    FROM batch_schedule_rules r LEFT JOIN subjects s ON s.id=r.subject_id LEFT JOIN teachers t ON t.id=r.teacher_id LEFT JOIN classrooms c ON c.id=r.classroom_id`;
  async listRules(c: JwtClaims, batchId: string) {
    return this.run(c, async (db) => { await this.batch(db, batchId); return { data: (await db.query(`${this.ruleSelect} WHERE r.batch_id=$1 AND r.is_active ORDER BY r.weekday, r.start_time`, [batchId])).rows }; });
  }
  /** Two weekly rules collide when they share a teacher or room on the same weekday, overlap in time and their validity periods overlap. */
  private async assertRuleFree(db: PoolClient, d: Row, selfId: string | null) {
    const rows = (await db.query(
      `SELECT r.id, b.name AS batch_name, to_char(r.start_time,'HH24:MI') AS start_time, to_char(r.end_time,'HH24:MI') AS end_time,
              (r.teacher_id IS NOT NULL AND r.teacher_id = $1) AS same_teacher, (r.classroom_id IS NOT NULL AND r.classroom_id = $2) AS same_room
         FROM batch_schedule_rules r JOIN batches b ON b.id=r.batch_id
        WHERE r.is_active AND b.deleted_at IS NULL AND b.status NOT IN ('cancelled','completed') AND ($7::uuid IS NULL OR r.id <> $7) AND r.weekday=$3 AND r.start_time < $5::time AND r.end_time > $4::time
          AND r.valid_from <= COALESCE($6::date, 'infinity'::date) AND COALESCE(r.valid_to, 'infinity'::date) >= $8::date
          AND ((r.teacher_id IS NOT NULL AND r.teacher_id = $1) OR (r.classroom_id IS NOT NULL AND r.classroom_id = $2) OR r.batch_id = $9)`,
      [d.teacher_id ?? null, d.classroom_id ?? null, d.weekday, d.start_time, d.end_time, d.valid_to ?? null, selfId, d.valid_from, d.batch_id])).rows;
    if (rows.length) {
      const r = rows[0]; const what = r.same_room ? 'This room' : r.same_teacher ? 'This teacher' : 'This batch';
      throw new AppError('SCHEDULE_CONFLICT', 409, `${what} already has a weekly class on that day at ${r.start_time}–${r.end_time} (${r.batch_name})`, rows.map((x) => ({ field: x.same_room ? 'classroom_id' : x.same_teacher ? 'teacher_id' : 'weekday', message: `${x.batch_name} ${x.start_time}–${x.end_time}` })));
    }
  }
  async createRule(c: JwtClaims, batchId: string, d: Row) {
    return this.guard(() => this.run(c, async (db, t, tz) => {
      const b = await this.batch(db, batchId);
      if (b.status === 'completed' || b.status === 'cancelled') throw new AppError('BATCH_CLOSED', 422, `A ${b.status} batch cannot get new classes`);
      await this.refs(db, b, d);
      const from = d.valid_from ?? (await db.query("SELECT to_char(GREATEST(COALESCE($1::date, '0001-01-01'::date), (now() AT TIME ZONE $2)::date),'YYYY-MM-DD') d", [b.start_date, tz])).rows[0].d;   // today, or the batch start if later
      const rule: Row = { ...d, batch_id: batchId, valid_from: from };
      if (rule.valid_to && rule.valid_to < from) throw bad('valid_to', 'The end date cannot be before the start date');
      await this.assertRuleFree(db, rule, null);
      const id = (await db.query(`INSERT INTO batch_schedule_rules(tenant_id,batch_id,subject_id,teacher_id,classroom_id,weekday,start_time,end_time,valid_from,valid_to) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [t, batchId, d.subject_id ?? null, d.teacher_id ?? null, d.classroom_id ?? null, d.weekday, d.start_time, d.end_time, from, d.valid_to ?? null])).rows[0].id;
      return (await db.query(`${this.ruleSelect} WHERE r.id=$1`, [id])).rows[0];
    }));
  }
  private async ruleRow(db: PoolClient, id: string) {
    const r = UUID.test(id) ? (await db.query(`${this.ruleSelect} WHERE r.id=$1 AND r.is_active`, [id])).rows[0] : null;
    if (!r) throw notFound('Schedule rule');
    return r;
  }
  async updateRule(c: JwtClaims, id: string, d: Row) {
    return this.guard(() => this.run(c, async (db) => {
      const cur = await this.ruleRow(db, id); const b = await this.batch(db, cur.batch_id);
      const next = { ...cur, ...Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined)) };
      await this.refs(db, b, next);
      if (next.valid_to && next.valid_to < next.valid_from) throw bad('valid_to', 'The end date cannot be before the start date');
      await this.assertRuleFree(db, next, id);
      await db.query(`UPDATE batch_schedule_rules SET subject_id=$2, teacher_id=$3, classroom_id=$4, weekday=$5, start_time=$6, end_time=$7, valid_from=$8, valid_to=$9, updated_at=now() WHERE id=$1`,
        [id, next.subject_id ?? null, next.teacher_id ?? null, next.classroom_id ?? null, next.weekday, next.start_time, next.end_time, next.valid_from, next.valid_to ?? null]);
      return (await db.query(`${this.ruleSelect} WHERE r.id=$1`, [id])).rows[0];
    }));
  }
  /** Stops the rule. Classes already generated stay (they may have attendance); upcoming ones that have not started and have no marks are removed with `remove_future`. */
  async deleteRule(c: JwtClaims, id: string, removeFuture: boolean) {
    return this.run(c, async (db) => {
      await this.ruleRow(db, id);
      await db.query('UPDATE batch_schedule_rules SET is_active=false, updated_at=now() WHERE id=$1', [id]);
      let removed = 0;
      if (removeFuture) removed = (await db.query(`DELETE FROM class_sessions WHERE rule_id=$1 AND status='scheduled' AND starts_at > now()`, [id])).rowCount ?? 0;
      return { removed_sessions: removed };
    });
  }

  // ---------------- generator ----------------
  /**
   * Turns the batch's weekly rules into dated classes for a period. Skips holidays and closed weekdays, never creates the same class twice (running it again
   * only fills what is missing), and reports what could not be created because the teacher or room was already booked.
   */
  async generate(c: JwtClaims, batchId: string, d: Row) {
    return this.run(c, async (db, t, tz) => {
      const b = await this.batch(db, batchId);
      if (b.status === 'completed' || b.status === 'cancelled') throw new AppError('BATCH_CLOSED', 422, `A ${b.status} batch cannot get new classes`);
      const today = (await db.query("SELECT to_char(now() AT TIME ZONE $1, 'YYYY-MM-DD') d", [tz])).rows[0].d as string;
      const bStart = b.start_date ? (await db.query("SELECT to_char($1::date,'YYYY-MM-DD') d", [b.start_date])).rows[0].d : null;
      const bEnd = b.end_date ? (await db.query("SELECT to_char($1::date,'YYYY-MM-DD') d", [b.end_date])).rows[0].d : null;
      const from = d.from ?? today; const to = d.to ?? addDays(from, DEFAULT_GENERATE_DAYS - 1);
      if (to < from) throw bad('to', 'The end of the period cannot be before its start');
      if (diffDays(from, to) + 1 > MAX_GENERATE_DAYS) throw bad('to', `Generate at most ${MAX_GENERATE_DAYS} days at a time`);
      const rules = (await db.query(`${this.ruleSelect} WHERE r.batch_id=$1 AND r.is_active ${d.rule_ids?.length ? 'AND r.id = ANY($2)' : ''} ORDER BY r.weekday, r.start_time`, d.rule_ids?.length ? [batchId, d.rule_ids] : [batchId])).rows;
      if (!rules.length) throw new AppError('NO_SCHEDULE_RULES', 422, 'Add a weekly class first (day, time, teacher, room)');
      const holidays = new Map<string, string>((await db.query(`SELECT to_char(holiday_date,'YYYY-MM-DD') d, title FROM holidays WHERE holiday_date BETWEEN $1 AND $2 AND (branch_id IS NULL OR branch_id IS NOT DISTINCT FROM $3)`, [from, to, b.branch_id])).rows.map((r) => [r.d, r.title]));
      const open = new Map<number, boolean>();                                   // branch rows win over the center-wide default
      for (const r of (await db.query('SELECT weekday, is_open, branch_id FROM operating_days WHERE branch_id IS NULL OR branch_id IS NOT DISTINCT FROM $1 ORDER BY (branch_id IS NULL) DESC', [b.branch_id])).rows) open.set(r.weekday, r.is_open);
      // a weekly class with no teacher of its own is taken by the batch's main teacher (People panel), so it shows in that teacher's portal
      const defTeacher: string | null = (await db.query("SELECT teacher_id FROM batch_teachers WHERE batch_id=$1 ORDER BY (role='primary') DESC, teacher_id LIMIT 1", [batchId])).rows[0]?.teacher_id ?? null;
      const out = { created: 0, already_there: 0, skipped_holidays: [] as { date: string; title: string }[], skipped_closed_days: [] as string[], conflicts: [] as { date: string; rule_id: string; message: string }[] };
      for (const r of rules) {
        const teacherId: string | null = r.teacher_id ?? defTeacher;
        if (!r.teacher_id && defTeacher) {          // classes made earlier without a teacher get one too (only upcoming, unstarted ones)
          await db.query('SAVEPOINT fill');
          try { await db.query("UPDATE class_sessions SET teacher_id=$2, updated_at=now() WHERE rule_id=$1 AND teacher_id IS NULL AND status='scheduled' AND starts_at > now()", [r.id, defTeacher]); await db.query('RELEASE SAVEPOINT fill'); }
          catch (e: any) { await db.query('ROLLBACK TO SAVEPOINT fill'); await db.query('RELEASE SAVEPOINT fill'); if (e?.code !== '23P01') throw e; }
        }
        let lo = from > r.valid_from ? from : r.valid_from; if (bStart && bStart > lo) lo = bStart;
        let hi = to; if (r.valid_to && r.valid_to < hi) hi = r.valid_to; if (bEnd && bEnd < hi) hi = bEnd;
        for (let day = lo; day <= hi; day = addDays(day, 1)) {
          if (weekdayOf(day) !== r.weekday) continue;
          if (holidays.has(day)) { out.skipped_holidays.push({ date: day, title: holidays.get(day)! }); continue; }
          if (open.get(r.weekday) === false) { out.skipped_closed_days.push(day); continue; }
          await db.query('SAVEPOINT gen');
          try {
            const ins = await db.query(
              `INSERT INTO class_sessions(tenant_id,batch_id,subject_id,rule_id,teacher_id,classroom_id,mode,online_link,starts_at,ends_at,created_by)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8, ($9::date + $10::time) AT TIME ZONE $12, ($9::date + $11::time) AT TIME ZONE $12, $13) ON CONFLICT (rule_id, starts_at) WHERE rule_id IS NOT NULL DO NOTHING RETURNING id`,
              [t, batchId, r.subject_id, r.id, teacherId, r.classroom_id, b.mode, b.online_link, day, r.start_time, r.end_time, tz, c.sub]);
            await db.query('RELEASE SAVEPOINT gen');
            if (ins.rowCount) out.created++; else out.already_there++;
          } catch (e: any) {
            await db.query('ROLLBACK TO SAVEPOINT gen'); await db.query('RELEASE SAVEPOINT gen');
            if (e?.code !== '23P01') throw e;
            const range = (await db.query(`SELECT (($1::date + $2::time) AT TIME ZONE $4) AS s, (($1::date + $3::time) AT TIME ZONE $4) AS e`, [day, r.start_time, r.end_time, tz])).rows[0];
            const list = await this.findConflicts(db, { teacherId, roomId: r.classroom_id, start: range.s, end: range.e }, tz);
            out.conflicts.push({ date: day, rule_id: r.id, message: list[0] ? `${list[0].kind === 'room' ? 'Room' : 'Teacher'} busy with ${list[0].batch_name} ${list[0].start_time}–${list[0].end_time}` : conflictError(e.constraint).message });
          }
        }
      }
      if (out.created) await this.emit(db, c, t, 'schedule.generated', { batch_id: batchId, from, to, created: out.created });
      return { from, to, ...out };
    });
  }

  // ---------------- sessions ----------------
  async list(c: JwtClaims, q: Row, forceScope = false) {
    return this.run(c, async (db, _t, tz) => {
      const today = (await db.query("SELECT to_char(now() AT TIME ZONE $1, 'YYYY-MM-DD') d", [tz])).rows[0].d as string;
      const from = q.from ?? today; const to = q.to ?? addDays(from, 6);
      if (diffDays(from, to) > 92) throw bad('to', 'Ask for at most 93 days at a time');
      // the period is tested against the class time itself (not a date cast on every row), so the index on starts_at is used
      const args: unknown[] = [from, tz]; const where = ['s.starts_at >= ($1::date::timestamp AT TIME ZONE $2)'];
      args.push(to); where.push(`s.starts_at < (($${args.length}::date + 1)::timestamp AT TIME ZONE $2)`);
      for (const f of ['batch_id', 'classroom_id'] as const) if (q[f]) { if (!UUID.test(q[f])) return { data: [] }; args.push(q[f]); where.push(`s.${f}=$${args.length}`); }
      if (q.teacher_id) { if (!UUID.test(q.teacher_id)) return { data: [] }; args.push(q.teacher_id); where.push(`COALESCE(s.substitute_teacher_id, s.teacher_id)=$${args.length}`); }
      if (q.branch_id) { if (!UUID.test(q.branch_id)) return { data: [] }; args.push(q.branch_id); where.push(`b.branch_id=$${args.length}`); }
      if (q.status) { args.push(String(q.status).split(',')); where.push(`s.status = ANY($${args.length})`); }
      where.push(...this.scope(c, args));
      // `limit` (up to 100) + `page` page the result (the portals use 10 a page); without `limit` the whole period comes back, as before (at most 2000)
      const sized = q.limit !== undefined; const lim = sized ? Math.min(100, Math.max(1, Number(q.limit) || 10)) : 2000; const pg = Math.max(1, Number(q.page ?? 1) || 1);
      if ((pg - 1) * lim > 10000) throw new AppError('PAGE_TOO_DEEP', 422, 'Choose a shorter period.');
      const rows = (await db.query(`${this.sessionSql(2)} WHERE ${where.join(' AND ')} ORDER BY s.starts_at, b.name, s.id LIMIT ${sized ? lim + 1 : lim} OFFSET ${sized ? (pg - 1) * lim : 0}`, args)).rows;
      return sized ? { data: rows.slice(0, lim), from, to, meta: { page: pg, limit: lim, has_more: rows.length > lim } } : { data: rows, from, to };
    });
  }
  async get(c: JwtClaims, id: string) {
    return this.run(c, async (db, _t, tz) => {
      const s = await this.session(db, id, tz);
      const args: unknown[] = [id]; const w = this.scope(c, args);
      if (w.length && !(await db.query(`SELECT 1 FROM class_sessions s JOIN batches b ON b.id=s.batch_id WHERE s.id=$1 AND ${w.join(' AND ')}`, args)).rowCount) throw notFound('Class');
      return s;
    });
  }

  /** One-time class (extra class, makeup, test). */
  async create(c: JwtClaims, d: Row) {
    return this.guard(() => this.run(c, async (db, t, tz) => {
      const b = await this.batch(db, d.batch_id);
      if (b.status === 'completed' || b.status === 'cancelled') throw new AppError('BATCH_CLOSED', 422, `A ${b.status} batch cannot get new classes`);
      await this.refs(db, b, d);
      const range = (await db.query(`SELECT (($1::date + $2::time) AT TIME ZONE $4) AS s, (($1::date + $3::time) AT TIME ZONE $4) AS e`, [d.date, d.start_time, d.end_time, tz])).rows[0];
      await this.assertFree(db, tz, { teacherId: d.teacher_id, roomId: d.classroom_id, start: range.s, end: range.e });
      const id = (await db.query(
        `INSERT INTO class_sessions(tenant_id,batch_id,subject_id,teacher_id,classroom_id,mode,online_link,starts_at,ends_at,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [t, b.id, d.subject_id ?? null, d.teacher_id ?? null, d.classroom_id ?? null, d.mode ?? b.mode, clean(d.online_link) ?? b.online_link ?? null, range.s, range.e, c.sub])).rows[0].id;
      await this.emit(db, c, t, 'session.created', { session_id: id, batch_id: b.id });
      return this.session(db, id, tz);
    }));
  }

  private async scheduled(db: PoolClient, id: string, tz: string) {
    const s = await this.session(db, id, tz);
    if (s.status !== 'scheduled') throw new AppError('SESSION_NOT_SCHEDULED', 422, `This class is ${s.status}`);
    return s;
  }
  /** Moves the instants of a session using local date + times (falls back to the current values). */
  private async newRange(db: PoolClient, s: Row, d: Row, tz: string) {
    const date = d.date ?? s.date; const st = d.start_time ?? s.start_time; const et = d.end_time ?? s.end_time;
    if (hhmm(et) <= hhmm(st)) throw bad('end_time', 'End time must be after the start time');
    return (await db.query(`SELECT (($1::date + $2::time) AT TIME ZONE $4) AS s, (($1::date + $3::time) AT TIME ZONE $4) AS e`, [date, st, et, tz])).rows[0] as { s: Date; e: Date };
  }
  async update(c: JwtClaims, id: string, d: Row) {
    return this.guard(() => this.run(c, async (db, t, tz) => {
      const s = await this.scheduled(db, id, tz); const b = await this.batch(db, s.batch_id);
      const next = { subject_id: s.subject_id, teacher_id: s.teacher_id, classroom_id: s.classroom_id, ...Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined)) };
      await this.refs(db, b, next);
      const r = await this.newRange(db, s, d, tz);
      await this.assertFree(db, tz, { teacherId: s.substitute_teacher_id ?? next.teacher_id, roomId: next.classroom_id, start: r.s, end: r.e, excludeId: id });
      await db.query(`UPDATE class_sessions SET subject_id=$2, teacher_id=$3, classroom_id=$4, mode=$5, online_link=$6, starts_at=$7, ends_at=$8, updated_at=now() WHERE id=$1`,
        [id, next.subject_id ?? null, next.teacher_id ?? null, next.classroom_id ?? null, d.mode ?? s.mode, d.online_link !== undefined ? clean(d.online_link) ?? null : s.online_link, r.s, r.e]);
      await this.emit(db, c, t, 'session.updated', { session_id: id, batch_id: s.batch_id });
      return this.session(db, id, tz);
    }));
  }
  async cancel(c: JwtClaims, id: string, reason?: string) {
    return this.run(c, async (db, t, tz) => {
      const s = await this.scheduled(db, id, tz);
      await db.query(`UPDATE class_sessions SET status='cancelled', cancel_reason=$2, updated_at=now() WHERE id=$1`, [id, clean(reason) ?? null]);
      const notice = await this.notice(db, t, s, { reason: clean(reason) ?? null }, [{ id: s.effective_teacher_id, role: 'teacher' }]);
      await this.emit(db, c, t, 'session.cancelled', { session_id: id, batch_id: s.batch_id, date: s.date, start_time: s.start_time, reason: clean(reason) ?? null, ...(notice ? { notice } : {}) });
      return this.session(db, id, tz);
    });
  }
  /** Moves one class to another time: the old one becomes "rescheduled" (kept, with a pointer) and a new one is created, checked for conflicts. */
  async reschedule(c: JwtClaims, id: string, d: Row) {
    return this.guard(() => this.run(c, async (db, t, tz) => {
      const s = await this.scheduled(db, id, tz); const b = await this.batch(db, s.batch_id);
      const next = { subject_id: s.subject_id, teacher_id: s.teacher_id, classroom_id: s.classroom_id, ...Object.fromEntries(['teacher_id', 'classroom_id'].filter((k) => d[k] !== undefined).map((k) => [k, d[k]])) };
      await this.refs(db, b, next);
      const r = await this.newRange(db, s, d, tz);
      if (r.s.getTime() === new Date(s.starts_at).getTime() && r.e.getTime() === new Date(s.ends_at).getTime() && next.teacher_id === s.teacher_id && next.classroom_id === s.classroom_id) throw bad('date', 'Choose a different time, teacher or room');
      await db.query(`UPDATE class_sessions SET status='rescheduled', updated_at=now() WHERE id=$1`, [id]);             // frees the old slot first
      await this.assertFree(db, tz, { teacherId: s.substitute_teacher_id ?? next.teacher_id, roomId: next.classroom_id, start: r.s, end: r.e });
      const nid = (await db.query(
        `INSERT INTO class_sessions(tenant_id,batch_id,subject_id,teacher_id,substitute_teacher_id,classroom_id,mode,online_link,starts_at,ends_at,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [t, s.batch_id, s.subject_id, next.teacher_id ?? null, s.substitute_teacher_id, next.classroom_id ?? null, s.mode, s.online_link, r.s, r.e, c.sub])).rows[0].id;
      await db.query('UPDATE class_sessions SET rescheduled_to_session_id=$2 WHERE id=$1', [id, nid]);
      const moved = await this.session(db, nid, tz);
      const notice = await this.notice(db, t, s, { new: { date: moved.date, start_time: moved.start_time, end_time: moved.end_time, classroom_name: moved.classroom_name, teacher_name: moved.effective_teacher_name } }, [{ id: s.effective_teacher_id, role: 'teacher' }, { id: moved.effective_teacher_id, role: 'teacher' }]);
      await this.emit(db, c, t, 'session.rescheduled', { session_id: id, new_session_id: nid, batch_id: s.batch_id, from: { date: s.date, start_time: s.start_time }, to: { starts_at: r.s }, ...(notice ? { notice } : {}) });
      return this.session(db, nid, tz);
    }));
  }

  // ---------------- substitute teacher ----------------
  /** Teachers who could take this class: free at that time, ranked by teaching the subject and by their weekly availability. */
  async suggestions(c: JwtClaims, id: string) {
    return this.run(c, async (db, _t, tz) => {
      const s = await this.session(db, id, tz);
      const rows = (await db.query(
        `SELECT t.id, t.name, t.teacher_code,
                ($3::uuid IS NOT NULL AND EXISTS (SELECT 1 FROM teacher_subjects ts WHERE ts.teacher_id=t.id AND ts.subject_id=$3)) AS teaches_subject,
                CASE WHEN NOT EXISTS (SELECT 1 FROM teacher_availability a WHERE a.teacher_id=t.id) THEN NULL
                     ELSE EXISTS (SELECT 1 FROM teacher_availability a WHERE a.teacher_id=t.id AND a.weekday=$4 AND a.start_time <= $5::time AND a.end_time >= $6::time) END AS available
           FROM teachers t
          WHERE $2::text IS NOT NULL AND t.deleted_at IS NULL AND t.status='active' AND t.id <> COALESCE($7::uuid, '00000000-0000-0000-0000-000000000000')
            AND NOT EXISTS (SELECT 1 FROM class_sessions x WHERE x.status='scheduled' AND x.id <> $1 AND COALESCE(x.substitute_teacher_id, x.teacher_id)=t.id AND tstzrange(x.starts_at, x.ends_at) && tstzrange($8::timestamptz, $9::timestamptz))
          ORDER BY teaches_subject DESC, available DESC NULLS LAST, t.name`,
        [id, tz, s.subject_id, weekdayOf(s.date), s.start_time, s.end_time, s.effective_teacher_id, s.starts_at, s.ends_at])).rows;
      return { data: rows };
    });
  }
  async substitute(c: JwtClaims, id: string, d: { teacher_id: string | null; reason?: string }) {
    return this.guard(() => this.run(c, async (db, t, tz) => {
      const s = await this.scheduled(db, id, tz);
      if (d.teacher_id) {
        await own(db, 'teachers', d.teacher_id, 'Teacher', 'teacher_id');
        if (d.teacher_id === s.teacher_id) throw bad('teacher_id', 'That is already the class\'s own teacher');
        await this.assertFree(db, tz, { teacherId: d.teacher_id, start: s.starts_at, end: s.ends_at, excludeId: id });
      }
      await db.query(`UPDATE class_sessions SET substitute_teacher_id=$2, substitute_reason=$3, updated_at=now() WHERE id=$1`, [id, d.teacher_id ?? null, d.teacher_id ? clean(d.reason) ?? null : null]);
      const after = await this.session(db, id, tz);
      const notice = await this.notice(db, t, after, { substitute_name: after.substitute_name, original_teacher_name: after.teacher_name, reason: d.teacher_id ? clean(d.reason) ?? null : null, removed: !d.teacher_id },
        [{ id: d.teacher_id ?? s.substitute_teacher_id, role: 'substitute' }, { id: s.teacher_id, role: 'original' }]);
      await this.emit(db, c, t, 'session.substituted', { session_id: id, batch_id: s.batch_id, original_teacher_id: s.teacher_id, substitute_teacher_id: d.teacher_id ?? null, date: s.date, start_time: s.start_time, ...(notice ? { notice } : {}) });
      return this.session(db, id, tz);
    }));
  }

  // ---------------- completion ----------------
  /** A teacher may complete only their own classes; staff with `schedule.session.update` any. */
  private async assertMayComplete(db: PoolClient, c: JwtClaims, s: Row) {
    if (hasPermission(c.perms ?? [], 'schedule.session.update')) return;
    const mine = s.effective_teacher_id && (await db.query('SELECT 1 FROM teachers WHERE id=$1 AND user_id=$2', [s.effective_teacher_id, c.sub])).rowCount;
    if (!mine) throw new AppError('FORBIDDEN', 403, 'You can only complete your own classes');
  }
  async complete(c: JwtClaims, id: string, d: Row) {
    return this.run(c, async (db, t, tz) => {
      const s = await this.scheduled(db, id, tz);
      await this.assertMayComplete(db, c, s);
      if (new Date(s.starts_at).getTime() > Date.now()) throw new AppError('SESSION_NOT_STARTED', 422, 'This class has not started yet');
      const start = d.actual_start ? new Date(d.actual_start) : new Date(s.starts_at); const end = d.actual_end ? new Date(d.actual_end) : new Date(s.ends_at);
      if (end <= start) throw bad('actual_end', 'The class cannot end before it started');
      await db.query(`UPDATE class_sessions SET status='completed', actual_start=$2, actual_end=$3, topic_covered=$4, teacher_remarks=$5, announcement=$6, updated_at=now() WHERE id=$1`,
        [id, start, end, clean(d.topic_covered) ?? null, clean(d.teacher_remarks) ?? null, clean(d.announcement) ?? null]);
      const announcement = clean(d.announcement) ?? null;
      const notice = announcement ? await this.notice(db, t, s, { announcement, topic_covered: clean(d.topic_covered) ?? null }, [], true) : null;       // the announcement for the students goes by email
      await this.emit(db, c, t, 'session.completed', { session_id: id, batch_id: s.batch_id, announcement, ...(notice ? { notice } : {}) });
      return this.session(db, id, tz);
    });
  }

  // ---------------- calendar ----------------
  /** Day / week / month view: the classes, the holidays and the closed weekdays of the period, scoped to what the caller may see. */
  async calendar(c: JwtClaims, q: Row) {
    const view = q.view ?? 'week';
    const anchor: string = q.date ?? (await this.run(c, async (db, _t, tz) => (await db.query("SELECT to_char(now() AT TIME ZONE $1, 'YYYY-MM-DD') d", [tz])).rows[0].d));
    let from = anchor; let to = anchor;
    if (view === 'week') { from = addDays(anchor, -((weekdayOf(anchor) + 1) % 7)); to = addDays(from, 6); }           // the week starts on Saturday, as in Bangladesh
    else if (view === 'month') { from = `${anchor.slice(0, 7)}-01`; const next = new Date(`${from}T00:00:00Z`); next.setUTCMonth(next.getUTCMonth() + 1); to = addDays(next.toISOString().slice(0, 10), -1); }
    const sessions = (await this.list(c, { ...q, from, to })).data;
    const extra = await this.run(c, async (db) => ({
      holidays: (await db.query(`SELECT to_char(holiday_date,'YYYY-MM-DD') AS date, title, kind, branch_id FROM holidays WHERE holiday_date BETWEEN $1 AND $2 ${q.branch_id && UUID.test(q.branch_id) ? 'AND (branch_id IS NULL OR branch_id=$3)' : ''} ORDER BY holiday_date`, q.branch_id && UUID.test(q.branch_id) ? [from, to, q.branch_id] : [from, to])).rows,
      closed_weekdays: (await db.query('SELECT DISTINCT weekday FROM operating_days WHERE branch_id IS NULL AND NOT is_open ORDER BY weekday')).rows.map((r) => r.weekday as number),
    }));
    return { view, from, to, sessions, ...extra };
  }
  /** "My schedule": a teacher's own classes, a student's or guardian's children's classes. */
  mySchedule(c: JwtClaims, q: Row) {
    if (!['teacher', 'student', 'guardian'].includes(c.user_type)) throw new AppError('FORBIDDEN', 403, 'This is for teacher, student and guardian accounts');
    return this.list(c, q, true);
  }
}
