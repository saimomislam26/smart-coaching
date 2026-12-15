import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, Res } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import { AppError, CurrentUser, JwtClaims, RequirePermission, hasPermission } from '../lib';
import { toCsv } from '../people/csv';
import { AttendanceService, STATUSES } from './attendance.service';

const STATUS = STATUSES as unknown as string[];
const optText = (n: number) => (t: object, k: string) => { IsOptional()(t, k); ValidateIf((_: unknown, v: unknown) => v !== null)(t, k); IsString()(t, k); MaxLength(n)(t, k); };
class Mark { @IsUUID() student_id!: string; @IsIn(STATUS) status!: string; @IsOptional() @IsDateString() arrived_at?: string; @IsOptional() @IsDateString() left_at?: string; @optText(300) absence_reason?: string }
class MarkDto { @IsOptional() @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => Mark) marks?: Mark[]; @IsOptional() @IsIn(STATUS) rest?: string }
class ScanDto { @IsString() @MinLength(8) @MaxLength(80) token!: string; @IsOptional() @IsUUID() session_id?: string }
class CorrectionDto { @IsUUID() session_id!: string; @IsUUID() student_id!: string; @IsIn(STATUS) requested_status!: string; @IsString() @MinLength(3) @MaxLength(300) reason!: string }
class DecisionDto { @optText(300) note?: string }
class TeacherDayDto {
  @IsDateString({ strict: true }) date!: string; @IsIn(['present', 'absent', 'late', 'leave']) status!: string;
  @IsOptional() @IsDateString() check_in?: string; @IsOptional() @IsDateString() check_out?: string; @optText(300) note?: string;
}
class LeaveDto { @IsOptional() @IsUUID() teacher_id?: string; @IsDateString({ strict: true }) from_date!: string; @IsDateString({ strict: true }) to_date!: string; @optText(300) reason?: string }

/** A CSV answer for a report (needs the export permission). */
function csv(res: any, c: JwtClaims, name: string, header: string[], rows: unknown[][]) {
  if (!hasPermission(c.perms ?? [], 'attendance.record.export')) throw new AppError('FORBIDDEN', 403, 'You do not have permission to export attendance');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', `attachment; filename="${name}"`); res.setHeader('Cache-Control', 'no-store');
  return toCsv(header, rows);
}

@Controller()
export class AttendanceController {
  constructor(@Inject(AttendanceService) private svc: AttendanceService) {}

  // ---- taking attendance
  @Get('sessions/:id/attendance') @RequirePermission('attendance.record.read') roster(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.roster(u, id); }
  @Put('sessions/:id/attendance') @RequirePermission('attendance.record.create') mark(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: MarkDto) { return this.svc.mark(u, id, d); }
  @Post('attendance/scan') @HttpCode(200) @RequirePermission('attendance.record.create') scan(@CurrentUser() u: JwtClaims, @Body() d: ScanDto) { return this.svc.scan(u, d); }
  @Get('students/:id/id-card') @RequirePermission('students.student.read') idCard(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.idCard(u, id); }

  // ---- corrections
  @Get('attendance/corrections') @RequirePermission('attendance.record.read') corrections(@CurrentUser() u: JwtClaims, @Query() q: any) { return this.svc.listCorrections(u, q); }
  @Post('attendance/corrections') @RequirePermission('attendance.record.create') requestCorrection(@CurrentUser() u: JwtClaims, @Body() d: CorrectionDto) { return this.svc.requestCorrection(u, d); }
  @Post('attendance/corrections/:id/approve') @HttpCode(200) @RequirePermission('attendance.record.update') approve(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: DecisionDto) { return this.svc.decide(u, id, true, d.note); }
  @Post('attendance/corrections/:id/reject') @HttpCode(200) @RequirePermission('attendance.record.update') reject(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: DecisionDto) { return this.svc.decide(u, id, false, d.note); }

  // ---- history and reports
  @Get('me/attendance') @RequirePermission('attendance.record.read') mine(@CurrentUser() u: JwtClaims, @Query() q: any) { return this.svc.mine(u, q); }
  @Get('reports/attendance/batch') @RequirePermission('attendance.record.read')
  async batchReport(@CurrentUser() u: JwtClaims, @Query() q: any, @Res({ passthrough: true }) res: any) {
    const r = await this.svc.batchReport(u, q);
    return q.format === 'csv' ? csv(res, u, `attendance-${r.batch.code}.csv`, ['student_id', 'name', 'present', 'late', 'left_early', 'absent', 'excused', 'attended', 'percent'], r.data.map((x) => [x.student_code, x.name, x.present, x.late, x.left_early, x.absent, x.excused, x.attended, x.percent ?? ''])) : r;
  }
  @Get('reports/attendance/low') @RequirePermission('attendance.record.read')
  async lowReport(@CurrentUser() u: JwtClaims, @Query() q: any, @Res({ passthrough: true }) res: any) {
    const r = await this.svc.lowReport(u, q);
    return q.format === 'csv' ? csv(res, u, 'low-attendance.csv', ['student_id', 'name', 'classes', 'attended', 'absent', 'excused', 'percent'], r.data.map((x) => [x.student_code, x.name, x.classes, x.attended, x.absent, x.excused, x.percent ?? ''])) : r;
  }
  @Get('reports/attendance/student/:id') @RequirePermission('attendance.record.read')
  async studentReport(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Query() q: any, @Res({ passthrough: true }) res: any) {
    const r = await this.svc.studentReport(u, id, q);
    return q.format === 'csv' ? csv(res, u, `attendance-${r.student.student_code}.csv`, ['date', 'time', 'batch', 'subject', 'status', 'method', 'reason'], r.records.map((x: any) => [x.date, x.start_time, x.batch_name, x.subject_name ?? '', x.status, x.method, x.absence_reason ?? ''])) : r;
  }

  // ---- teachers
  @Post('teacher-attendance/check-in') @HttpCode(200) @RequirePermission('attendance.record.create') checkIn(@CurrentUser() u: JwtClaims) { return this.svc.checkIn(u); }
  @Post('teacher-attendance/check-out') @HttpCode(200) @RequirePermission('attendance.record.create') checkOut(@CurrentUser() u: JwtClaims) { return this.svc.checkOut(u); }
  @Get('teacher-attendance/today') @RequirePermission('attendance.record.read') myToday(@CurrentUser() u: JwtClaims) { return this.svc.myToday(u); }
  @Get('teacher-attendance') @RequirePermission('teachers.teacher.read') day(@CurrentUser() u: JwtClaims, @Query() q: any) { return this.svc.teacherDay(u, q); }
  @Put('teachers/:id/attendance') @RequirePermission('teachers.teacher.update') setDay(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: TeacherDayDto) { return this.svc.setTeacherDay(u, id, d); }
  @Get('teachers/:id/attendance/monthly') @RequirePermission('teachers.teacher.read') month(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Query('month') m: string) { return this.svc.teacherMonth(u, id, m); }
  @Get('teacher-leaves') @RequirePermission('attendance.record.read') leaves(@CurrentUser() u: JwtClaims, @Query() q: any) { return this.svc.listLeaves(u, q); }
  @Post('teacher-leaves') @RequirePermission('attendance.record.create') leave(@CurrentUser() u: JwtClaims, @Body() d: LeaveDto) { return this.svc.requestLeave(u, d); }
  @Post('teacher-leaves/:id/approve') @HttpCode(200) @RequirePermission('attendance.record.update') approveLeave(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.decideLeave(u, id, true); }
  @Post('teacher-leaves/:id/reject') @HttpCode(200) @RequirePermission('attendance.record.update') rejectLeave(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.decideLeave(u, id, false); }
}
