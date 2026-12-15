import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { CurrentUser, JwtClaims, RequirePermission } from '../lib';
import { PlatformService } from './platform.service';

class PlanDto {
  @IsString() @MaxLength(30) plan_code!: string;
  @IsOptional() @IsString() @MaxLength(40) plan_expires_at?: string | null;
}

class SettingsDto { @IsInt() @Min(0) @Max(60) plan_grace_days!: number }

/** Platform team only (user_type = platform). Routed via the gateway at /api/v1/platform/... */
@Controller('platform')
export class PlatformController {
  constructor(@Inject(PlatformService) private svc: PlatformService) {}

  @Get('stats') @RequirePermission('platform.tenant.read')
  stats(@CurrentUser() u: JwtClaims) { return this.svc.stats(u); }

  @Get('analytics') @RequirePermission('platform.tenant.read')
  analytics(@CurrentUser() u: JwtClaims, @Query('months') months?: string) { return this.svc.analytics(u, months); }

  @Get('payments') @RequirePermission('platform.tenant.read')
  payments(@CurrentUser() u: JwtClaims, @Query() q: Record<string, string>) { return this.svc.payments(u, q); }

  @Get('renewals') @RequirePermission('platform.tenant.read')
  renewals(@CurrentUser() u: JwtClaims, @Query() q: Record<string, string>) { return this.svc.renewals(u, q); }

  @Get('usage') @RequirePermission('platform.tenant.read')
  usage(@CurrentUser() u: JwtClaims, @Query() q: Record<string, string>) { return this.svc.centerUsage(u, q); }

  @Get('settings') @RequirePermission('platform.tenant.read')
  settings(@CurrentUser() u: JwtClaims) { return this.svc.settings(u); }

  @Put('settings') @RequirePermission('platform.tenant.update')
  saveSettings(@CurrentUser() u: JwtClaims, @Body() d: SettingsDto) { return this.svc.saveSettings(u, d); }

  @Get('tenants') @RequirePermission('platform.tenant.read')
  list(@CurrentUser() u: JwtClaims, @Query() q: Record<string, string>) { return this.svc.list(u, q); }

  @Get('tenants/:id') @RequirePermission('platform.tenant.read')
  detail(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.detail(u, id); }

  @Post('tenants/:id/approve') @HttpCode(200) @RequirePermission('platform.tenant.approve')
  approve(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.transition(u, id, 'approve'); }

  @Post('tenants/:id/suspend') @HttpCode(200) @RequirePermission('platform.tenant.approve')
  suspend(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.transition(u, id, 'suspend'); }

  @Post('tenants/:id/reactivate') @HttpCode(200) @RequirePermission('platform.tenant.approve')
  reactivate(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.transition(u, id, 'reactivate'); }

  @Put('tenants/:id/plan') @RequirePermission('platform.tenant.update')
  plan(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: PlanDto) { return this.svc.setPlan(u, id, d); }
}
