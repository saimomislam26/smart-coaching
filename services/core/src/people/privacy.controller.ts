import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { CurrentUser, JwtClaims, RequirePermission } from '../lib';
import { PrivacyService } from './privacy.service';

class RequestDto { @IsUUID() student_id!: string; @IsIn(['export', 'delete']) kind!: 'export' | 'delete'; @IsOptional() @IsString() @MaxLength(500) note?: string }
class NoteDto { @IsOptional() @IsString() @MaxLength(500) note?: string }

/** Privacy requests (9.5): the family asks, the center decides. */
@Controller()
export class PrivacyController {
  constructor(@Inject(PrivacyService) private svc: PrivacyService) {}
  @Post('me/privacy-requests') @HttpCode(200) request(@CurrentUser() u: JwtClaims, @Body() d: RequestDto) { return this.svc.request(u, d); }
  @Get('me/privacy-requests') mine(@CurrentUser() u: JwtClaims) { return this.svc.mine(u); }
  @Get('me/privacy-requests/:id/data') data(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.data(u, id); }
  @Get('privacy-requests') @RequirePermission('students.student.delete') list(@CurrentUser() u: JwtClaims, @Query() q: Record<string, string>) { return this.svc.list(u, q); }
  @Post('privacy-requests/:id/complete') @HttpCode(200) @RequirePermission('students.student.delete') complete(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: NoteDto) { return this.svc.decide(u, id, true, d.note); }
  @Post('privacy-requests/:id/reject') @HttpCode(200) @RequirePermission('students.student.delete') reject(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: NoteDto) { return this.svc.decide(u, id, false, d.note); }
}
