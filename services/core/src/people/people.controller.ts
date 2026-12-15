import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import { CurrentUser, JwtClaims, RequirePermission } from '../lib';
import { FilesService } from '../files/files.service';
import { tenantOf } from '../tenant/tenant.service';
import { EnrollmentService } from './enrollment.service';
import { PeopleService } from './people.service';

const name = () => (t: object, k: string) => { IsString()(t, k); MinLength(2)(t, k); MaxLength(120)(t, k); };
const text = (n: number) => (t: object, k: string) => { IsOptional()(t, k); ValidateIf((_: unknown, v: unknown) => v !== null)(t, k); IsString()(t, k); MaxLength(n)(t, k); };
const optDate = () => (t: object, k: string) => { IsOptional()(t, k); ValidateIf((_: unknown, v: unknown) => v !== null)(t, k); IsDateString({ strict: true })(t, k); };
const optUuid = () => (t: object, k: string) => { IsOptional()(t, k); ValidateIf((_: unknown, v: unknown) => v !== null)(t, k); IsUUID()(t, k); };
const GENDER = ['male', 'female', 'other'];
const RELATION = ['father', 'mother', 'guardian', 'sibling', 'other'];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

class InlineGuardian {
  @IsOptional() @IsUUID() guardian_id?: string; @IsOptional() @name() name?: string; @text(30) phone?: string; @text(120) email?: string;
  @IsOptional() @IsIn(RELATION) relation?: string;
}
class StudentDto {
  @name() name!: string; @text(30) phone?: string; @text(120) email?: string; @IsOptional() @IsIn(GENDER) gender?: string; @optDate() date_of_birth?: string;
  @text(300) address?: string; @text(150) school_name?: string; @text(1000) notes?: string; @optUuid() branch_id?: string; @optUuid() class_id?: string; @text(500) photo_url?: string;
  @IsOptional() @ValidateNested() @Type(() => InlineGuardian) guardian?: InlineGuardian;
}
class StudentPatch {
  @IsOptional() @name() name?: string; @text(30) phone?: string; @text(120) email?: string; @IsOptional() @IsIn(GENDER) gender?: string; @optDate() date_of_birth?: string;
  @text(300) address?: string; @text(150) school_name?: string; @text(1000) notes?: string; @optUuid() branch_id?: string; @optUuid() class_id?: string; @text(500) photo_url?: string;
}
class PhotoDto { @IsString() content_type!: string; @IsInt() @Min(1) @Max(10 * 1024 * 1024) size_bytes!: number }
class PhotoDoneDto { @IsUUID() file_id!: string }
class StatusDto { @IsIn(['active', 'inactive', 'suspended', 'alumni']) status!: string }

class GuardianDto { @name() name!: string; @text(30) phone?: string; @text(120) email?: string; @text(120) occupation?: string; @text(300) address?: string }
class GuardianPatch { @IsOptional() @name() name?: string; @text(30) phone?: string; @text(120) email?: string; @text(120) occupation?: string; @text(300) address?: string }
class LinkDto { @IsUUID() guardian_id!: string; @IsOptional() @IsIn(RELATION) relation?: string; @IsOptional() is_primary?: boolean }

class Slot { @IsInt() @Min(0) @Max(6) weekday!: number; @Matches(HHMM) start_time!: string; @Matches(HHMM) end_time!: string }
class TeacherDto {
  @name() name!: string; @text(30) phone?: string; @text(120) email?: string; @IsOptional() @IsIn(GENDER) gender?: string; @text(300) qualification?: string; @text(1000) bio?: string;
  @IsOptional() @IsIn(['full_time', 'part_time', 'visiting']) employment_type?: string; @optDate() joining_date?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(40) @IsUUID(undefined, { each: true }) subject_ids?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(40) @IsUUID(undefined, { each: true }) branch_ids?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(70) @ValidateNested({ each: true }) @Type(() => Slot) availability?: Slot[];
}
class TeacherPatch {
  @IsOptional() @name() name?: string; @text(30) phone?: string; @text(120) email?: string; @IsOptional() @IsIn(GENDER) gender?: string; @text(300) qualification?: string; @text(1000) bio?: string;
  @IsOptional() @IsIn(['full_time', 'part_time', 'visiting']) employment_type?: string; @optDate() joining_date?: string; @IsOptional() @IsIn(['active', 'inactive']) status?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(40) @IsUUID(undefined, { each: true }) subject_ids?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(40) @IsUUID(undefined, { each: true }) branch_ids?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(70) @ValidateNested({ each: true }) @Type(() => Slot) availability?: Slot[];
}
class BatchTeacherItem { @IsUUID() teacher_id!: string; @optUuid() subject_id?: string; @IsOptional() @IsIn(['primary', 'assistant']) role?: string }
class PutBatchTeachersDto { @IsArray() @ArrayMaxSize(40) @ValidateNested({ each: true }) @Type(() => BatchTeacherItem) teachers!: BatchTeacherItem[] }

class EnrollDto {
  @IsUUID() student_id!: string; @IsUUID() batch_id!: string; @IsOptional() @IsIn(['regular', 'trial', 'temporary']) kind?: string;
  @IsOptional() @IsDateString({ strict: true }) start_date?: string; @IsOptional() @IsDateString({ strict: true }) end_date?: string; @IsOptional() @IsString() @MaxLength(500) note?: string;
}
class NoteDto { @IsOptional() @IsString() @MaxLength(500) note?: string }
class TransferDto { @IsUUID() to_batch_id!: string; @IsOptional() @IsString() @MaxLength(500) note?: string }
class ReEnrollDto { @IsOptional() @IsIn(['regular', 'trial', 'temporary']) kind?: string; @IsOptional() @IsDateString({ strict: true }) start_date?: string; @IsOptional() @IsDateString({ strict: true }) end_date?: string; @IsOptional() @IsString() @MaxLength(500) note?: string }
class WaitDto { @IsUUID() student_id!: string; @IsOptional() @IsString() @MaxLength(500) note?: string }

@Controller()
export class PeopleController {
  constructor(@Inject(PeopleService) private people: PeopleService, @Inject(EnrollmentService) private enr: EnrollmentService, @Inject(FilesService) private files: FilesService) {}

  /** A stored photo is shown through a short-lived signed link (replaces `photo_url` when the person has an uploaded photo). */
  private async withPhoto<T extends { photo_file_id?: string | null; photo_url?: string | null }>(u: JwtClaims, row: T): Promise<T> {
    if (row.photo_file_id) row.photo_url = await this.files.urlFor(tenantOf(u), row.photo_file_id);
    return row;
  }

  // ---- students ----
  @Get('students') @RequirePermission('students.student.read') students(@CurrentUser() u: JwtClaims, @Query() q: any) { return this.people.listStudents(u, q); }
  @Post('students') @RequirePermission('students.student.create') addStudent(@CurrentUser() u: JwtClaims, @Body() d: StudentDto) { return this.people.createStudent(u, d); }
  @Get('students/:id') @RequirePermission('students.student.read') async student(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.withPhoto(u, await this.people.getStudent(u, id)); }
  @Patch('students/:id') @RequirePermission('students.student.update') editStudent(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: StudentPatch) { return this.people.updateStudent(u, id, d); }
  @Delete('students/:id') @HttpCode(204) @RequirePermission('students.student.delete') delStudent(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.people.deleteStudent(u, id); }
  @Post('students/:id/status') @HttpCode(200) @RequirePermission('students.student.update') studentStatus(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: StatusDto) { return this.people.setStudentStatus(u, id, d.status); }
  @Post('students/:id/qr-token') @HttpCode(200) @RequirePermission('students.student.update') qr(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.people.regenerateQr(u, id); }
  @Post('students/:id/guardians') @HttpCode(200) @RequirePermission('students.guardian.update') link(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: LinkDto) { return this.people.linkGuardian(u, id, d); }
  @Delete('students/:id/guardians/:gid') @RequirePermission('students.guardian.update') unlink(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Param('gid') gid: string) { return this.people.unlinkGuardian(u, id, gid); }

  // ---- guardians ----
  @Get('guardians') @RequirePermission('students.guardian.read') guardians(@CurrentUser() u: JwtClaims, @Query() q: any) { return this.people.listGuardians(u, q); }
  @Post('guardians') @RequirePermission('students.guardian.create') addGuardian(@CurrentUser() u: JwtClaims, @Body() d: GuardianDto) { return this.people.createGuardian(u, d); }
  @Post('guardians/:id/invite') @HttpCode(200) @RequirePermission('guardians.account.create') inviteGuardian(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.people.inviteGuardian(u, id); }
  // ---- photos: 1) ask for a signed upload, 2) the browser sends the bytes to storage, 3) tell us it is done
  @Post('students/:id/photo') @HttpCode(201) @RequirePermission('students.student.update') studentPhoto(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: PhotoDto) { return this.files.requestPhoto(u, 'student', id, d); }
  @Post('students/:id/photo/complete') @HttpCode(200) @RequirePermission('students.student.update') async studentPhotoDone(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: PhotoDoneDto) { const f = await this.files.completePhoto(u, 'student', id, d.file_id); return { photo_url: f.url }; }
  @Delete('students/:id/photo') @HttpCode(204) @RequirePermission('students.student.update') delStudentPhoto(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.files.removePhoto(u, 'student', id); }
  @Post('teachers/:id/photo') @HttpCode(201) @RequirePermission('teachers.teacher.update') teacherPhoto(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: PhotoDto) { return this.files.requestPhoto(u, 'teacher', id, d); }
  @Post('teachers/:id/photo/complete') @HttpCode(200) @RequirePermission('teachers.teacher.update') async teacherPhotoDone(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: PhotoDoneDto) { const f = await this.files.completePhoto(u, 'teacher', id, d.file_id); return { photo_url: f.url }; }
  @Delete('teachers/:id/photo') @HttpCode(204) @RequirePermission('teachers.teacher.update') delTeacherPhoto(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.files.removePhoto(u, 'teacher', id); }
  @Post('students/:id/invite') @HttpCode(200) @RequirePermission('students.student.update') inviteStudent(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.people.inviteStudent(u, id); }
  @Get('student/me') async studentMe(@CurrentUser() u: JwtClaims) { return this.withPhoto(u, await this.people.me(u)); }
  @Get('guardian/children') myChildren(@CurrentUser() u: JwtClaims) { return this.people.myChildren(u); }
  @Get('guardian/children/:id') async myChild(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.withPhoto(u, await this.people.myChild(u, id)); }
  @Get('guardians/:id') @RequirePermission('students.guardian.read') guardian(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.people.getGuardian(u, id); }
  @Patch('guardians/:id') @RequirePermission('students.guardian.update') editGuardian(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: GuardianPatch) { return this.people.updateGuardian(u, id, d); }
  @Delete('guardians/:id') @HttpCode(204) @RequirePermission('students.guardian.update') delGuardian(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.people.deleteGuardian(u, id); }

  // ---- teachers ----
  @Get('teachers') @RequirePermission('teachers.teacher.read') teachers(@CurrentUser() u: JwtClaims, @Query() q: any) { return this.people.listTeachers(u, q); }
  @Post('teachers') @RequirePermission('teachers.teacher.create') addTeacher(@CurrentUser() u: JwtClaims, @Body() d: TeacherDto) { return this.people.createTeacher(u, d); }
  @Get('teachers/:id') @RequirePermission('teachers.teacher.read') async teacher(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.withPhoto(u, await this.people.getTeacher(u, id)); }
  @Patch('teachers/:id') @RequirePermission('teachers.teacher.update') editTeacher(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: TeacherPatch) { return this.people.updateTeacher(u, id, d); }
  @Delete('teachers/:id') @HttpCode(204) @RequirePermission('teachers.teacher.delete') delTeacher(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.people.deleteTeacher(u, id); }
  @Post('teachers/:id/invite') @HttpCode(200) @RequirePermission('teachers.teacher.update') inviteTeacher(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.people.inviteTeacher(u, id); }
  @Get('teachers/:id/workload') @RequirePermission('teachers.teacher.read') workload(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.people.workload(u, id); }

  // ---- batch people ----
  @Get('batches/:id/teachers') @RequirePermission('academic.batch.read') batchTeachers(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.people.batchTeachers(u, id); }
  @Put('batches/:id/teachers') @RequirePermission('academic.batch.update') setBatchTeachers(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: PutBatchTeachersDto) { return this.people.setBatchTeachers(u, id, d.teachers); }
  @Get('batches/:id/students') @RequirePermission('students.student.read') batchStudents(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Query() q: any) { return this.people.batchStudents(u, id, q); }

  // ---- enrollments ----
  @Get('enrollments') @RequirePermission('students.enrollment.read') enrollments(@CurrentUser() u: JwtClaims, @Query() q: any) { return this.enr.list(u, q); }
  @Post('enrollments') @RequirePermission('students.enrollment.create') request(@CurrentUser() u: JwtClaims, @Body() d: EnrollDto) { return this.enr.request(u, d); }
  @Get('enrollments/:id') @RequirePermission('students.enrollment.read') enrollment(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.enr.get(u, id); }
  @Post('enrollments/:id/approve') @HttpCode(200) @RequirePermission('students.enrollment.approve') approve(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: NoteDto) { return this.enr.approve(u, id, d.note); }
  @Post('enrollments/:id/reject') @HttpCode(200) @RequirePermission('students.enrollment.approve') reject(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: NoteDto) { return this.enr.reject(u, id, d.note); }
  @Post('enrollments/:id/cancel') @HttpCode(200) @RequirePermission('students.enrollment.update') cancel(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: NoteDto) { return this.enr.cancel(u, id, d.note); }
  @Post('enrollments/:id/withdraw') @HttpCode(200) @RequirePermission('students.enrollment.update') withdraw(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: NoteDto) { return this.enr.withdraw(u, id, d.note); }
  @Post('enrollments/:id/transfer') @HttpCode(200) @RequirePermission('students.enrollment.approve') transfer(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: TransferDto) { return this.enr.transfer(u, id, d.to_batch_id, d.note); }
  @Post('enrollments/:id/re-enroll') @RequirePermission('students.enrollment.create') reEnroll(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: ReEnrollDto) { return this.enr.reEnroll(u, id, d); }

  // ---- waiting list ----
  @Get('batches/:id/waiting-list') @RequirePermission('students.enrollment.read') waiting(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Query() q: any) { return this.enr.waiting(u, id, q); }
  @Post('batches/:id/waiting-list') @RequirePermission('students.enrollment.create') addWaiting(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: WaitDto) { return this.enr.addWaiting(u, id, d); }
  @Delete('waiting-list/:id') @HttpCode(204) @RequirePermission('students.enrollment.update') removeWaiting(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.enr.removeWaiting(u, id); }
  @Post('waiting-list/:id/promote') @RequirePermission('students.enrollment.create') promote(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: NoteDto) { return this.enr.promote(u, id, d); }
}
