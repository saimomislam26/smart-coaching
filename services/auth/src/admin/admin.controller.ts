import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength, ValidateNested } from 'class-validator';
import { CurrentUser, JwtClaims, RequirePermission } from '../lib';
import { AdminService } from './admin.service';

class AssignmentDto {
  @IsUUID() role_id!: string;
  @IsOptional() @IsIn(['tenant', 'branch']) scope_type?: 'tenant' | 'branch';
  @IsOptional() @IsUUID() branch_id?: string;
}
class CreateRoleDto {
  @IsString() @MinLength(2) @MaxLength(60) name!: string;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
  @IsArray() @ArrayMaxSize(300) @IsString({ each: true }) permission_keys!: string[];
}
class UpdateRoleDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(60) name?: string;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(300) @IsString({ each: true }) permission_keys?: string[];
}
class CreateUserDto {
  @IsIn(['staff', 'teacher']) user_type!: 'staff' | 'teacher';
  @IsString() @MinLength(2) @MaxLength(120) display_name!: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsOptional() @IsString() @MaxLength(120) email?: string;
  @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => AssignmentDto) roles!: AssignmentDto[];
}
class UpdateUserDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(120) display_name?: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsOptional() @IsString() @MaxLength(120) email?: string;
  @IsOptional() @IsIn(['bn', 'en']) locale?: string;
}
class RolesDto {
  @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => AssignmentDto) roles!: AssignmentDto[];
}

@Controller('auth')
export class AdminController {
  constructor(@Inject(AdminService) private svc: AdminService) {}

  // ---- permissions & roles ----
  @Get('permissions') @RequirePermission('users.role.read')
  permissions() { return this.svc.permissionCatalog(); }

  @Get('roles') @RequirePermission('users.role.read')
  roles(@CurrentUser() u: JwtClaims) { return this.svc.listRoles(u); }

  @Post('roles') @RequirePermission('users.role.create')
  createRole(@CurrentUser() u: JwtClaims, @Body() d: CreateRoleDto) { return this.svc.createRole(u, d); }

  @Patch('roles/:id') @RequirePermission('users.role.update')
  updateRole(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: UpdateRoleDto) { return this.svc.updateRole(u, id, d); }

  @Delete('roles/:id') @HttpCode(204) @RequirePermission('users.role.delete')
  deleteRole(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.deleteRole(u, id); }

  // ---- users ----
  @Get('users') @RequirePermission('users.user.read')
  users(@CurrentUser() u: JwtClaims, @Query() q: Record<string, string>) { return this.svc.listUsers(u, q); }

  @Post('users') @RequirePermission('users.user.create')
  createUser(@CurrentUser() u: JwtClaims, @Body() d: CreateUserDto) { return this.svc.createUser(u, d); }

  @Get('users/:id') @RequirePermission('users.user.read')
  user(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.getUser(u, id); }

  @Patch('users/:id') @RequirePermission('users.user.update')
  updateUser(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: UpdateUserDto) { return this.svc.updateUser(u, id, d); }

  @Post('users/:id/suspend') @HttpCode(200) @RequirePermission('users.user.update')
  suspend(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.setStatus(u, id, 'suspended'); }

  @Post('users/:id/activate') @HttpCode(200) @RequirePermission('users.user.update')
  activate(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.setStatus(u, id, 'active'); }

  @Post('users/:id/reset-password') @HttpCode(202) @RequirePermission('users.user.update')
  async reset(@CurrentUser() u: JwtClaims, @Param('id') id: string) { await this.svc.adminReset(u, id); return { status: 'accepted' }; }

  @Put('users/:id/roles') @RequirePermission('users.role.assign')
  setRoles(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: RolesDto) { return this.svc.setRoles(u, id, d.roles); }
}
