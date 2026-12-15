import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import { CurrentUser, JwtClaims, RequirePermission } from '../lib';
import { AcademicService } from './academic.service';

const name = () => (t: object, k: string) => { IsString()(t, k); MinLength(1)(t, k); MaxLength(120)(t, k); };

class LevelDto { @name() name!: string; @IsOptional() @IsInt() @Min(0) @Max(1000) sort_order?: number }
class LevelPatch { @IsOptional() @name() name?: string; @IsOptional() @IsInt() @Min(0) @Max(1000) sort_order?: number }
class GroupDto { @name() name!: string }
class GroupPatch { @IsOptional() @name() name?: string }
class SubjectDto { @name() name!: string; @IsOptional() @IsString() @MaxLength(30) code?: string; @IsOptional() @IsBoolean() is_active?: boolean }
class SubjectPatch { @IsOptional() @name() name?: string; @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(30) code?: string | null; @IsOptional() @IsBoolean() is_active?: boolean }
class CourseDto { @name() name!: string; @IsOptional() @IsString() @MaxLength(1000) description?: string; @IsOptional() @IsUUID() subject_id?: string; @IsOptional() @IsUUID() class_id?: string }
class CoursePatch { @IsOptional() @name() name?: string; @IsOptional() @IsString() @MaxLength(1000) description?: string; @IsOptional() @IsUUID() subject_id?: string; @IsOptional() @IsUUID() class_id?: string }

class ClassDto {
  @name() name!: string; @IsOptional() @IsUUID() level_id?: string; @IsOptional() @IsString() @MaxLength(20) code?: string;
  @IsOptional() @IsInt() @Min(0) @Max(1000) sort_order?: number; @IsOptional() @IsString() @MaxLength(40) medium?: string; @IsOptional() @IsString() @MaxLength(40) curriculum?: string; @IsOptional() @IsBoolean() is_active?: boolean;
}
class ClassPatch {
  @IsOptional() @name() name?: string; @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() level_id?: string | null; @IsOptional() @IsString() @MaxLength(20) code?: string;
  @IsOptional() @IsInt() @Min(0) @Max(1000) sort_order?: number; @IsOptional() @IsString() @MaxLength(40) medium?: string; @IsOptional() @IsString() @MaxLength(40) curriculum?: string; @IsOptional() @IsBoolean() is_active?: boolean;
}
class ClassSubjectItem { @IsUUID() subject_id!: string; @IsOptional() @IsUUID() group_id?: string }
class PutClassSubjectsDto { @IsArray() @ArrayMaxSize(80) @ValidateNested({ each: true }) @Type(() => ClassSubjectItem) subjects!: ClassSubjectItem[] }

class ClassroomDto { @name() name!: string; @IsOptional() @IsInt() @Min(1) @Max(5000) capacity?: number; @IsOptional() @IsBoolean() is_online?: boolean }
class ClassroomPatch { @IsOptional() @name() name?: string; @IsOptional() @IsInt() @Min(1) @Max(5000) capacity?: number; @IsOptional() @IsBoolean() is_online?: boolean; @IsOptional() @IsBoolean() is_active?: boolean }

class BatchDto {
  @name() name!: string; @IsString() @MinLength(2) @MaxLength(30) code!: string;
  @IsOptional() @IsUUID() branch_id?: string; @IsOptional() @IsUUID() class_id?: string; @IsOptional() @IsUUID() group_id?: string; @IsOptional() @IsUUID() session_id?: string;
  @IsOptional() @IsIn(['offline', 'online', 'hybrid']) mode?: string; @IsOptional() @IsIn(['group', 'one_to_one']) class_format?: string;
  @IsOptional() @IsInt() @Min(1) @Max(5000) capacity?: number;
  @IsOptional() @IsDateString({ strict: true }) start_date?: string; @IsOptional() @IsDateString({ strict: true }) end_date?: string;
  @IsOptional() @IsString() @MaxLength(500) online_link?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(40) @IsUUID(undefined, { each: true }) subject_ids?: string[];
}
class BatchPatch {
  @IsOptional() @name() name?: string; @IsOptional() @IsString() @MinLength(2) @MaxLength(30) code?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() branch_id?: string | null; @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() class_id?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() group_id?: string | null; @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() session_id?: string | null;
  @IsOptional() @IsIn(['offline', 'online', 'hybrid']) mode?: string; @IsOptional() @IsIn(['group', 'one_to_one']) class_format?: string;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) @Max(5000) capacity?: number | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsDateString({ strict: true }) start_date?: string | null; @IsOptional() @ValidateIf((_, v) => v !== null) @IsDateString({ strict: true }) end_date?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(500) online_link?: string | null;
}
class DuplicateDto { @IsOptional() @name() name?: string; @IsOptional() @IsString() @MinLength(2) @MaxLength(30) code?: string; @IsOptional() @IsDateString({ strict: true }) start_date?: string; @IsOptional() @IsDateString({ strict: true }) end_date?: string; @IsOptional() @IsUUID() session_id?: string }
class StatusDto { @IsIn(['draft', 'open', 'running', 'completed', 'cancelled']) status!: string }
class PutBatchSubjectsDto { @IsArray() @ArrayMaxSize(40) @IsUUID(undefined, { each: true }) subject_ids!: string[] }
class ApplyTemplateDto { @IsString() @MaxLength(40) template!: string }

@Controller()
export class AcademicController {
  constructor(@Inject(AcademicService) private svc: AcademicService) {}

  // ---- education levels ----
  @Get('education-levels') @RequirePermission('academic.level.read') levels(@CurrentUser() u: JwtClaims, @Query() q: any) { return this.svc.list(u, 'level', q); }
  @Post('education-levels') @RequirePermission('academic.level.create') addLevel(@CurrentUser() u: JwtClaims, @Body() d: LevelDto) { return this.svc.create(u, 'level', d); }
  @Patch('education-levels/:id') @RequirePermission('academic.level.update') editLevel(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: LevelPatch) { return this.svc.update(u, 'level', id, d); }
  @Delete('education-levels/:id') @HttpCode(204) @RequirePermission('academic.level.delete') delLevel(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.remove(u, 'level', id); }

  // ---- groups ----
  @Get('groups') @RequirePermission('academic.group.read') groups(@CurrentUser() u: JwtClaims, @Query() q: any) { return this.svc.list(u, 'group', q); }
  @Post('groups') @RequirePermission('academic.group.create') addGroup(@CurrentUser() u: JwtClaims, @Body() d: GroupDto) { return this.svc.create(u, 'group', d); }
  @Patch('groups/:id') @RequirePermission('academic.group.update') editGroup(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: GroupPatch) { return this.svc.update(u, 'group', id, d); }
  @Delete('groups/:id') @HttpCode(204) @RequirePermission('academic.group.delete') delGroup(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.remove(u, 'group', id); }

  // ---- subjects ----
  @Get('subjects') @RequirePermission('academic.subject.read') subjects(@CurrentUser() u: JwtClaims, @Query() q: any) { return this.svc.list(u, 'subject', q); }
  @Post('subjects') @RequirePermission('academic.subject.create') addSubject(@CurrentUser() u: JwtClaims, @Body() d: SubjectDto) { return this.svc.create(u, 'subject', d); }
  @Patch('subjects/:id') @RequirePermission('academic.subject.update') editSubject(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: SubjectPatch) { return this.svc.update(u, 'subject', id, d); }
  @Delete('subjects/:id') @HttpCode(204) @RequirePermission('academic.subject.delete') delSubject(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.remove(u, 'subject', id); }

  // ---- courses ----
  @Get('courses') @RequirePermission('academic.course.read') courses(@CurrentUser() u: JwtClaims, @Query() q: any) { return this.svc.list(u, 'course', q); }
  @Post('courses') @RequirePermission('academic.course.create') addCourse(@CurrentUser() u: JwtClaims, @Body() d: CourseDto) { return this.svc.create(u, 'course', d); }
  @Patch('courses/:id') @RequirePermission('academic.course.update') editCourse(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: CoursePatch) { return this.svc.update(u, 'course', id, d); }
  @Delete('courses/:id') @HttpCode(204) @RequirePermission('academic.course.delete') delCourse(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.remove(u, 'course', id); }

  // ---- classes ----
  @Get('classes') @RequirePermission('academic.class.read') classes(@CurrentUser() u: JwtClaims, @Query() q: any) { return this.svc.listClasses(u, q); }
  @Post('classes') @RequirePermission('academic.class.create') addClass(@CurrentUser() u: JwtClaims, @Body() d: ClassDto) { return this.svc.createClass(u, d); }
  @Get('classes/:id') @RequirePermission('academic.class.read') getClass(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.getClass(u, id); }
  @Patch('classes/:id') @RequirePermission('academic.class.update') editClass(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: ClassPatch) { return this.svc.updateClass(u, id, d); }
  @Delete('classes/:id') @HttpCode(204) @RequirePermission('academic.class.delete') delClass(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.deleteClass(u, id); }
  @Put('classes/:id/subjects') @RequirePermission('academic.class.update') classSubjects(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: PutClassSubjectsDto) { return this.svc.setClassSubjects(u, id, d.subjects); }

  // ---- classrooms ----
  @Get('branches/:id/classrooms') @RequirePermission('academic.classroom.read') rooms(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.listClassrooms(u, id); }
  @Post('branches/:id/classrooms') @RequirePermission('academic.classroom.create') addRoom(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: ClassroomDto) { return this.svc.createClassroom(u, id, d); }
  @Patch('classrooms/:id') @RequirePermission('academic.classroom.update') editRoom(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: ClassroomPatch) { return this.svc.updateClassroom(u, id, d); }
  @Delete('classrooms/:id') @HttpCode(204) @RequirePermission('academic.classroom.delete') delRoom(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.deleteClassroom(u, id); }

  // ---- batches ----
  @Get('batches') @RequirePermission('academic.batch.read') batches(@CurrentUser() u: JwtClaims, @Query() q: any) { return this.svc.listBatches(u, q); }
  @Post('batches') @RequirePermission('academic.batch.create') addBatch(@CurrentUser() u: JwtClaims, @Body() d: BatchDto) { return this.svc.createBatch(u, d); }
  @Get('batches/:id') @RequirePermission('academic.batch.read') getBatch(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.getBatch(u, id); }
  @Patch('batches/:id') @RequirePermission('academic.batch.update') editBatch(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: BatchPatch) { return this.svc.updateBatch(u, id, d); }
  @Delete('batches/:id') @HttpCode(204) @RequirePermission('academic.batch.delete') delBatch(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.deleteBatch(u, id); }
  @Post('batches/:id/duplicate') @RequirePermission('academic.batch.create') duplicate(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: DuplicateDto) { return this.svc.duplicateBatch(u, id, d); }
  @Post('batches/:id/status') @HttpCode(200) @RequirePermission('academic.batch.update') status(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: StatusDto) { return this.svc.setBatchStatus(u, id, d.status); }
  @Put('batches/:id/subjects') @RequirePermission('academic.batch.update') batchSubjects(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: PutBatchSubjectsDto) { return this.svc.setBatchSubjects(u, id, d.subject_ids); }
  @Get('batches/:id/capacity') @RequirePermission('academic.batch.read') capacity(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.capacity(u, id); }

  // ---- starter templates ----
  @Get('academic/templates') @RequirePermission('academic.class.read') templates(@CurrentUser() u: JwtClaims) { return this.svc.templates(u); }
  @Post('academic/templates/apply') @HttpCode(200) @RequirePermission('academic.class.create') apply(@CurrentUser() u: JwtClaims, @Body() d: ApplyTemplateDto) { return this.svc.applyTemplate(u, d.template); }
}
