import { Body, Controller, Delete, HttpCode, Inject, Param, Post, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, ValidateNested } from 'class-validator';
import { InternalAuthGuard, Public } from '../lib';
import { TenantProvisionService } from './tenant-provision.service';
import { AccountInviteService } from './account-invite.service';
import { RecipientsService } from './recipients.service';
import { ArrayMaxSize, ArrayMinSize, IsArray } from 'class-validator';
import { IsEmail } from 'class-validator';

class OwnerDto {
  @IsString() @MinLength(2) @MaxLength(120) display_name!: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsOptional() @IsString() @MaxLength(120) email?: string;
  @IsString() @MinLength(8) @MaxLength(200) password!: string;
}
class ProvisionDto {
  @IsUUID() tenant_id!: string;
  @Matches(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/) slug!: string;
  @IsIn(['pending', 'active']) status!: 'pending' | 'active';
  @ValidateNested() @Type(() => OwnerDto) owner!: OwnerDto;
}
class InviteDto {
  @IsUUID() tenant_id!: string;
  @IsIn(['guardian', 'teacher', 'student']) user_type!: 'guardian' | 'teacher' | 'student';
  @IsUUID() profile_ref_id!: string;
  @IsString() @MinLength(2) @MaxLength(120) display_name!: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsOptional() @IsEmail() @MaxLength(120) email?: string;
  @IsOptional() @IsIn(['en', 'bn']) locale?: string;
}
class RecipientsDto {
  @IsUUID() tenant_id!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(60, { each: true }) roles!: string[];
}
class StatusDto { @IsIn(['active', 'suspended', 'pending']) status!: 'active' | 'suspended' | 'pending'; @IsOptional() @IsIn(['manual', 'plan_expired']) reason?: 'manual' | 'plan_expired'; }

/** Service-to-service only (HMAC-signed by Core). Not routed through the gateway. */
@Public()
@UseGuards(InternalAuthGuard)
@Controller('internal/auth')
export class InternalController {
  constructor(@Inject(TenantProvisionService) private svc: TenantProvisionService, @Inject(AccountInviteService) private invites: AccountInviteService, @Inject(RecipientsService) private recipients: RecipientsService) {}

  @Post('tenants') @HttpCode(201)
  provision(@Body() d: ProvisionDto) { return this.svc.provision(d); }

  @Delete('tenants/:id') @HttpCode(204)
  rollback(@Param('id') id: string) { return this.svc.rollback(id); }

  @Post('tenants/:id/status') @HttpCode(204)
  status(@Param('id') id: string, @Body() d: StatusDto) { return this.svc.setStatus(id, d.status, d.reason ?? 'manual'); }

  /** A center invites a guardian or teacher to sign in: creates the login, links it to the Core record, sends the invite code. */
  @Post('users') @HttpCode(200)
  invite(@Body() d: InviteDto) { return this.invites.invite(d); }

  /** Notify asks who holds the roles a center owner chose for plan alerts (emails only). */
  @Post('recipients') @HttpCode(200)
  find(@Body() d: RecipientsDto) { return this.recipients.find(d.tenant_id, d.roles); }
}
