import { Body, Controller, Delete, DynamicModule, Get, HttpCode, Inject, Module, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import type { Pool } from 'pg';
import { CurrentUser, JwtClaims, RequirePermission } from '../lib';
import { FeePlansService, PG_POOL } from './fee-plans.service';
import { FEE_MODELS } from './pricing';

const money = () => (t: object, k: string) => Matches(/^\d{1,8}(\.\d{1,2})?$/, { message: `${k} must be an amount like "1500" or "1500.50"` })(t, k);
const nullable = () => (t: object, k: string) => { IsOptional()(t, k); ValidateIf((_, v) => v !== null)(t, k); };
const LATE = ['none', 'flat', 'percent', 'per_day'];

class InstallmentDto { @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(100) percent!: number; @IsInt() @Min(0) @Max(730) due_offset_days!: number }
class FeePlanDto {
  @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @nullable() @IsString() @MaxLength(30) code?: string | null;
  @IsIn(FEE_MODELS as unknown as string[]) model!: string;
  @IsOptional() @money() amount?: string;
  @nullable() @IsInt() @Min(1) @Max(28) due_day?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(90) grace_days?: number;
  @IsOptional() @IsIn(LATE) late_fee_type?: string;
  @IsOptional() @money() late_fee_value?: string;
  @nullable() @IsArray() @ArrayMaxSize(24) @ValidateNested({ each: true }) @Type(() => InstallmentDto) installment_template?: InstallmentDto[] | null;
  @IsOptional() @IsBoolean() is_active?: boolean;
}
class FeePlanPatch {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(120) name?: string;
  @nullable() @IsString() @MaxLength(30) code?: string | null;
  @IsOptional() @IsIn(FEE_MODELS as unknown as string[]) model?: string;
  @IsOptional() @money() amount?: string;
  @nullable() @IsInt() @Min(1) @Max(28) due_day?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(90) grace_days?: number;
  @IsOptional() @IsIn(LATE) late_fee_type?: string;
  @IsOptional() @money() late_fee_value?: string;
  @nullable() @IsArray() @ArrayMaxSize(24) @ValidateNested({ each: true }) @Type(() => InstallmentDto) installment_template?: InstallmentDto[] | null;
  @IsOptional() @IsBoolean() is_active?: boolean;
}
class RuleDto {
  @nullable() @IsUUID() class_id?: string | null; @nullable() @IsUUID() batch_id?: string | null; @nullable() @IsUUID() subject_id?: string | null;
  @nullable() @IsUUID() teacher_id?: string | null; @nullable() @IsUUID() session_id?: string | null; @nullable() @IsUUID() branch_id?: string | null;
  @money() amount!: string;
  @IsOptional() @IsInt() @Min(0) @Max(1000) priority?: number;
}
class RulesDto { @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => RuleDto) rules!: RuleDto[] }
class PreviewDto {
  @IsOptional() @IsUUID() enrollment_id?: string;
  @IsOptional() @IsUUID() class_id?: string; @IsOptional() @IsUUID() batch_id?: string; @IsOptional() @IsUUID() teacher_id?: string;
  @IsOptional() @IsUUID() session_id?: string; @IsOptional() @IsUUID() branch_id?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(40) @IsUUID(undefined, { each: true }) subject_ids?: string[];
}

@Controller('billing/fee-plans')
export class FeePlansController {
  constructor(@Inject(FeePlansService) private svc: FeePlansService) {}
  @Get() @RequirePermission('fees.rule.read') list(@CurrentUser() u: JwtClaims, @Query() q: any) { return this.svc.list(u, q); }
  @Post() @RequirePermission('fees.rule.create') create(@CurrentUser() u: JwtClaims, @Body() d: FeePlanDto) { return this.svc.create(u, d); }
  @Get(':id') @RequirePermission('fees.rule.read') get(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.get(u, id); }
  @Patch(':id') @RequirePermission('fees.rule.update') update(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: FeePlanPatch) { return this.svc.update(u, id, d); }
  @Delete(':id') @HttpCode(204) @RequirePermission('fees.rule.delete') remove(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.remove(u, id); }
  @Put(':id/rules') @RequirePermission('fees.rule.update') rules(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: RulesDto) { return this.svc.putRules(u, id, d.rules); }
  @Post(':id/preview') @HttpCode(200) @RequirePermission('fees.rule.read') preview(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: PreviewDto) { return this.svc.preview(u, id, d); }
}

@Module({})
export class FeePlansModule {
  static register(pool: Pool): DynamicModule {
    return { module: FeePlansModule, controllers: [FeePlansController], providers: [{ provide: PG_POOL, useValue: pool }, FeePlansService] };
  }
}
