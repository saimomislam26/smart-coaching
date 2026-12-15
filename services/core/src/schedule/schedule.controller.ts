import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { CurrentUser, JwtClaims, RequirePermission } from '../lib';
import { ScheduleService } from './schedule.service';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const optUuid = () => (t: object, k: string) => { IsOptional()(t, k); ValidateIf((_: unknown, v: unknown) => v !== null)(t, k); IsUUID()(t, k); };
const optDate = () => (t: object, k: string) => { IsOptional()(t, k); ValidateIf((_: unknown, v: unknown) => v !== null)(t, k); IsDateString({ strict: true })(t, k); };
const optText = (n: number) => (t: object, k: string) => { IsOptional()(t, k); ValidateIf((_: unknown, v: unknown) => v !== null)(t, k); IsString()(t, k); MaxLength(n)(t, k); };

class RuleDto {
  @IsInt() @Min(0) @Max(6) weekday!: number; @Matches(HHMM) start_time!: string; @Matches(HHMM) end_time!: string;
  @optUuid() subject_id?: string; @optUuid() teacher_id?: string; @optUuid() classroom_id?: string; @optDate() valid_from?: string; @optDate() valid_to?: string;
}
class RulePatch {
  @IsOptional() @IsInt() @Min(0) @Max(6) weekday?: number; @IsOptional() @Matches(HHMM) start_time?: string; @IsOptional() @Matches(HHMM) end_time?: string;
  @optUuid() subject_id?: string; @optUuid() teacher_id?: string; @optUuid() classroom_id?: string; @IsOptional() @IsDateString({ strict: true }) valid_from?: string; @optDate() valid_to?: string;
}
class GenerateDto { @IsOptional() @IsDateString({ strict: true }) from?: string; @IsOptional() @IsDateString({ strict: true }) to?: string; @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID(undefined, { each: true }) rule_ids?: string[] }
class SessionDto {
  @IsUUID() batch_id!: string; @IsDateString({ strict: true }) date!: string; @Matches(HHMM) start_time!: string; @Matches(HHMM) end_time!: string;
  @optUuid() subject_id?: string; @optUuid() teacher_id?: string; @optUuid() classroom_id?: string; @IsOptional() @IsIn(['offline', 'online', 'hybrid']) mode?: string; @optText(500) online_link?: string;
}
class SessionPatch {
  @IsOptional() @IsDateString({ strict: true }) date?: string; @IsOptional() @Matches(HHMM) start_time?: string; @IsOptional() @Matches(HHMM) end_time?: string;
  @optUuid() subject_id?: string; @optUuid() teacher_id?: string; @optUuid() classroom_id?: string; @IsOptional() @IsIn(['offline', 'online', 'hybrid']) mode?: string; @optText(500) online_link?: string;
}
class RescheduleDto { @IsOptional() @IsDateString({ strict: true }) date?: string; @IsOptional() @Matches(HHMM) start_time?: string; @IsOptional() @Matches(HHMM) end_time?: string; @optUuid() teacher_id?: string; @optUuid() classroom_id?: string }
class CancelDto { @optText(300) reason?: string }
class SubstituteDto { @IsOptional() @IsUUID() teacher_id!: string | null; @optText(300) reason?: string }
class CompleteDto {
  @IsOptional() @IsDateString() actual_start?: string; @IsOptional() @IsDateString() actual_end?: string;
  @optText(500) topic_covered?: string; @optText(1000) teacher_remarks?: string; @optText(1000) announcement?: string;
}
class CheckDto {
  @optUuid() batch_id?: string; @IsDateString({ strict: true }) date!: string; @Matches(HHMM) start_time!: string; @Matches(HHMM) end_time!: string;
  @optUuid() teacher_id?: string; @optUuid() classroom_id?: string; @optUuid() exclude_session_id?: string;
}

@Controller()
export class ScheduleController {
  constructor(@Inject(ScheduleService) private svc: ScheduleService) {}

  // ---- weekly rules and the generator
  @Get('batches/:id/schedule-rules') @RequirePermission('schedule.session.read') rules(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.listRules(u, id); }
  @Post('batches/:id/schedule-rules') @RequirePermission('schedule.session.create') addRule(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: RuleDto) { return this.svc.createRule(u, id, d); }
  @Patch('schedule-rules/:id') @RequirePermission('schedule.session.update') editRule(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: RulePatch) { return this.svc.updateRule(u, id, d); }
  @Delete('schedule-rules/:id') @RequirePermission('schedule.session.delete') delRule(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Query('remove_future') rf?: string) { return this.svc.deleteRule(u, id, rf === 'true'); }
  @Post('batches/:id/schedule/generate') @HttpCode(200) @RequirePermission('schedule.session.create') generate(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: GenerateDto) { return this.svc.generate(u, id, d); }
  @Post('schedule/check-conflicts') @HttpCode(200) @RequirePermission('schedule.session.read') check(@CurrentUser() u: JwtClaims, @Body() d: CheckDto) { return this.svc.checkConflicts(u, d); }

  // ---- calendar and sessions
  @Get('calendar') @RequirePermission('schedule.session.read') calendar(@CurrentUser() u: JwtClaims, @Query() q: any) { return this.svc.calendar(u, q); }
  @Get('me/schedule') @RequirePermission('schedule.session.read') mine(@CurrentUser() u: JwtClaims, @Query() q: any) { return this.svc.mySchedule(u, q); }
  @Get('sessions') @RequirePermission('schedule.session.read') sessions(@CurrentUser() u: JwtClaims, @Query() q: any) { return this.svc.list(u, q); }
  @Post('sessions') @RequirePermission('schedule.session.create') addSession(@CurrentUser() u: JwtClaims, @Body() d: SessionDto) { return this.svc.create(u, d); }
  @Get('sessions/:id') @RequirePermission('schedule.session.read') session(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.get(u, id); }
  @Patch('sessions/:id') @RequirePermission('schedule.session.update') editSession(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: SessionPatch) { return this.svc.update(u, id, d); }
  @Post('sessions/:id/cancel') @HttpCode(200) @RequirePermission('schedule.session.update') cancel(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: CancelDto) { return this.svc.cancel(u, id, d.reason); }
  @Post('sessions/:id/reschedule') @HttpCode(200) @RequirePermission('schedule.session.update') reschedule(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: RescheduleDto) { return this.svc.reschedule(u, id, d); }
  @Get('sessions/:id/substitute-suggestions') @RequirePermission('schedule.session.update') suggestions(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.suggestions(u, id); }
  @Post('sessions/:id/substitute') @HttpCode(200) @RequirePermission('schedule.session.update') substitute(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: SubstituteDto) { return this.svc.substitute(u, id, d); }
  @Post('sessions/:id/complete') @HttpCode(200) @RequirePermission('schedule.session.read') complete(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: CompleteDto) { return this.svc.complete(u, id, d); }
}
