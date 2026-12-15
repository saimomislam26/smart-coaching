import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { IsIn, IsInt, IsString, Max, Min } from 'class-validator';
import { CurrentUser, JwtClaims, RequirePermission } from '../lib';
import { FilesService, PURPOSES, Purpose } from './files.service';

class RequestUploadDto {
  @IsIn(PURPOSES as unknown as string[]) purpose!: Purpose;
  @IsString() content_type!: string;
  @IsInt() @Min(1) @Max(50 * 1024 * 1024) size_bytes!: number;
}

@Controller('files')
export class FilesController {
  constructor(@Inject(FilesService) private svc: FilesService) {}

  @Post('uploads') @HttpCode(201) @RequirePermission('tenant.profile.update')
  request(@CurrentUser() u: JwtClaims, @Body() d: RequestUploadDto) { return this.svc.requestUpload(u, d); }

  @Post(':id/complete') @HttpCode(200) @RequirePermission('tenant.profile.update')
  complete(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.complete(u, id); }

  @Get(':id') @RequirePermission('tenant.profile.read')
  get(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.get(u, id); }

  @Delete(':id') @HttpCode(204) @RequirePermission('tenant.profile.update')
  remove(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.remove(u, id); }
}
