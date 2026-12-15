import { Controller, Delete, Get, HttpCode, Inject, Param, Query } from '@nestjs/common';
import { CurrentUser, JwtClaims, RequirePermission } from '../lib';
import { SessionsService } from './sessions.service';

@Controller('auth')
export class SessionsController {
  constructor(@Inject(SessionsService) private svc: SessionsService) {}

  @Get('me/sessions') mine(@CurrentUser() u: JwtClaims) { return this.svc.mine(u); }
  @Delete('me/sessions/:id') @HttpCode(204) revokeMine(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.revokeMine(u, id); }
  @Get('me/login-history') myHistory(@CurrentUser() u: JwtClaims) { return this.svc.myHistory(u); }

  @Get('login-history') @RequirePermission('users.audit.read')
  history(@CurrentUser() u: JwtClaims, @Query() q: Record<string, string>) { return this.svc.tenantHistory(u, q); }

  @Get('sessions') @RequirePermission('users.audit.read')
  sessions(@CurrentUser() u: JwtClaims, @Query() q: Record<string, string>) { return this.svc.tenantSessions(u, q); }

  @Delete('sessions/:id') @HttpCode(204) @RequirePermission('users.audit.read', 'users.user.update')
  revoke(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.revokeInTenant(u, id); }
}
