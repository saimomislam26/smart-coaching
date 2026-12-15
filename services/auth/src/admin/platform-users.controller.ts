import { Body, Controller, Get, Inject, Post, Query } from '@nestjs/common';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { CurrentUser, JwtClaims, RequirePermission } from '../lib';
import { PlatformUsersService } from './platform-users.service';

class CreatePlatformUserDto {
  @IsString() @MinLength(2) @MaxLength(120) display_name!: string;
  @IsOptional() @IsString() @MaxLength(120) email?: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsIn(['platform_admin', 'support']) role!: string;
}

@Controller('auth/platform')
export class PlatformUsersController {
  constructor(@Inject(PlatformUsersService) private svc: PlatformUsersService) {}

  @Get('users') @RequirePermission('platform.user.read')
  list(@CurrentUser() u: JwtClaims, @Query() q: Record<string, string>) { return this.svc.list(u, q); }

  @Post('users') @RequirePermission('platform.user.create')
  create(@CurrentUser() u: JwtClaims, @Body() d: CreatePlatformUserDto) { return this.svc.create(u, d); }
}
