import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsDefined, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { CurrentUser, JwtClaims, RequirePermission } from '../lib';
import { ConfigService } from './config.service';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
class PutSettingDto {
  // value is validated against the key's JSON schema in the service
  @IsDefined() value!: unknown;
  @IsOptional() @IsInt() @Min(0) version?: number;
}
class DayDto {
  @IsInt() @Min(0) @Max(6) weekday!: number;
  @IsBoolean() is_open!: boolean;
  @IsOptional() @Matches(HHMM) open_time?: string;
  @IsOptional() @Matches(HHMM) close_time?: string;
}
class PutDaysDto {
  @IsOptional() @IsUUID() branch_id?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(7) @ValidateNested({ each: true }) @Type(() => DayDto) days!: DayDto[];
}
class HolidayDto {
  @IsDateString({ strict: true }) holiday_date!: string;
  @IsString() @MinLength(2) @MaxLength(120) title!: string;
  @IsOptional() @IsIn(['holiday', 'exam_break', 'closure']) kind?: string;
  @IsOptional() @IsUUID() branch_id?: string;
}
class SessionDto {
  @IsString() @MinLength(2) @MaxLength(60) name!: string;
  @IsDateString({ strict: true }) start_date!: string;
  @IsDateString({ strict: true }) end_date!: string;
  @IsOptional() @IsBoolean() is_current?: boolean;
}
class UpdateSessionDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(60) name?: string;
  @IsOptional() @IsDateString({ strict: true }) start_date?: string;
  @IsOptional() @IsDateString({ strict: true }) end_date?: string;
}

@Controller()
export class ConfigController {
  constructor(@Inject(ConfigService) private svc: ConfigService) {}

  @Get('settings') @RequirePermission('tenant.settings.read')
  settings(@CurrentUser() u: JwtClaims) { return this.svc.allSettings(u); }

  @Get('settings/:key') @RequirePermission('tenant.settings.read')
  setting(@CurrentUser() u: JwtClaims, @Param('key') key: string) { return this.svc.getSetting(u, key); }

  @Put('settings/:key') @RequirePermission('tenant.settings.update')
  putSetting(@CurrentUser() u: JwtClaims, @Param('key') key: string, @Body() d: PutSettingDto) { return this.svc.putSetting(u, key, d.value, d.version); }

  @Get('operating-days') @RequirePermission('tenant.calendar.read')
  days(@CurrentUser() u: JwtClaims, @Query('branch_id') branchId?: string) { return this.svc.getOperatingDays(u, branchId); }

  @Put('operating-days') @RequirePermission('tenant.calendar.update')
  putDays(@CurrentUser() u: JwtClaims, @Body() d: PutDaysDto) { return this.svc.putOperatingDays(u, d); }

  @Get('holidays') @RequirePermission('tenant.calendar.read')
  holidays(@CurrentUser() u: JwtClaims, @Query() q: { from?: string; to?: string; branch_id?: string }) { return this.svc.listHolidays(u, q); }

  @Post('holidays') @RequirePermission('tenant.calendar.create')
  addHoliday(@CurrentUser() u: JwtClaims, @Body() d: HolidayDto) { return this.svc.addHoliday(u, d); }

  @Delete('holidays/:id') @HttpCode(204) @RequirePermission('tenant.calendar.delete')
  delHoliday(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.deleteHoliday(u, id); }

  @Get('academic-sessions') @RequirePermission('academic.session.read')
  sessions(@CurrentUser() u: JwtClaims) { return this.svc.listSessions(u); }

  @Post('academic-sessions') @RequirePermission('academic.session.create')
  createSession(@CurrentUser() u: JwtClaims, @Body() d: SessionDto) { return this.svc.createSession(u, d); }

  @Patch('academic-sessions/:id') @RequirePermission('academic.session.update')
  updateSession(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: UpdateSessionDto) { return this.svc.updateSession(u, id, d); }

  @Post('academic-sessions/:id/set-current') @HttpCode(200) @RequirePermission('academic.session.update')
  setCurrent(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.setCurrentSession(u, id); }
}
