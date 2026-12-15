import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Res } from '@nestjs/common';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { CurrentUser, JwtClaims, RequirePermission } from '../lib';
import { BulkService, MAX_BULK } from './bulk.service';
import { ImportService } from './import.service';

class ImportDto { @IsString() @MaxLength(8_000_000) content!: string; @IsOptional() @IsString() @MaxLength(200) file_name?: string }
class BulkDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MAX_BULK) @IsUUID(undefined, { each: true }) ids!: string[];
  @IsIn(['status', 'enroll']) action!: 'status' | 'enroll';
  @IsOptional() @IsIn(['active', 'inactive', 'suspended', 'alumni']) status?: string;
  @IsOptional() @IsUUID() batch_id?: string;
  @IsOptional() @IsIn(['regular', 'trial', 'temporary']) kind?: string;
  @IsOptional() @IsDateString({ strict: true }) start_date?: string; @IsOptional() @IsDateString({ strict: true }) end_date?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

/** A CSV answer the browser can save: UTF-8 with BOM so Excel shows Bangla correctly. */
const csv = (res: any, f: { filename: string; content: string }) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${f.filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  return f.content;
};

// Registered BEFORE PeopleController so `students/import|export|bulk` are not read as `students/:id`.
@Controller()
export class BulkController {
  constructor(@Inject(ImportService) private imports: ImportService, @Inject(BulkService) private bulk: BulkService) {}

  @Get('students/import/template') @RequirePermission('students.student.create') studentTemplate(@CurrentUser() u: JwtClaims, @Res({ passthrough: true }) res: any) { return csv(res, this.imports.template(u, 'student')); }
  @Post('students/import') @HttpCode(202) @RequirePermission('students.student.create') importStudents(@CurrentUser() u: JwtClaims, @Body() d: ImportDto) { return this.imports.upload(u, 'student', d.content, d.file_name); }
  @Get('teachers/import/template') @RequirePermission('teachers.teacher.create') teacherTemplate(@CurrentUser() u: JwtClaims, @Res({ passthrough: true }) res: any) { return csv(res, this.imports.template(u, 'teacher')); }
  @Post('teachers/import') @HttpCode(202) @RequirePermission('teachers.teacher.create') importTeachers(@CurrentUser() u: JwtClaims, @Body() d: ImportDto) { return this.imports.upload(u, 'teacher', d.content, d.file_name); }

  @Get('import-jobs') jobs(@CurrentUser() u: JwtClaims) { return this.imports.list(u); }
  @Get('import-jobs/:id') job(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.imports.get(u, id); }
  @Get('import-jobs/:id/errors.csv') async jobErrors(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Res({ passthrough: true }) res: any) { return csv(res, await this.imports.errorsCsv(u, id)); }

  @Post('students/bulk') @HttpCode(200) bulkStudents(@CurrentUser() u: JwtClaims, @Body() d: BulkDto) { return this.bulk.bulk(u, d); }
  @Get('students/export') async exportStudents(@CurrentUser() u: JwtClaims, @Query() q: any, @Res({ passthrough: true }) res: any) { return csv(res, await this.bulk.exportStudents(u, q)); }
  @Get('teachers/export') async exportTeachers(@CurrentUser() u: JwtClaims, @Query() q: any, @Res({ passthrough: true }) res: any) { return csv(res, await this.bulk.exportTeachers(u, q)); }
}
