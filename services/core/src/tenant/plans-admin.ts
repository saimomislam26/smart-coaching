import { Body, Controller, Delete, Get, HttpCode, Inject, Injectable, Logger, Param, Post, Put } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import type { Pool } from 'pg';
import { AppError, CurrentUser, JwtClaims, RequirePermission, notFound } from '../lib';
import { withPlatform } from '../db-schema';
import { PG_POOL } from './tenant.service';
import { PLAN_FEATURES, PlanInfo, getPlan, listPlans } from './plans';

const limit = () => (t: object, k: string) => { IsOptional()(t, k); ValidateIf((_: unknown, v: unknown) => v !== null)(t, k); IsInt()(t, k); Min(0)(t, k); Max(10_000_000)(t, k); };
const text = (n: number) => (t: object, k: string) => { IsOptional()(t, k); ValidateIf((_: unknown, v: unknown) => v !== null)(t, k); IsString()(t, k); MaxLength(n)(t, k); };

class LimitsDto {
  @limit() max_active_students?: number | null; @limit() max_teachers?: number | null; @limit() max_active_batches?: number | null;
  @limit() max_branches?: number | null; @limit() max_import_rows?: number | null;
}
class PlanBody {
  @IsString() @MinLength(2) @MaxLength(60) name!: string;
  @text(60) name_bn?: string | null; @text(200) description?: string | null; @text(200) description_bn?: string | null;
  @IsInt() @Min(0) @Max(10_000_000) price_bdt!: number;
  @IsInt() @Min(1) @Max(3660) period_days!: number;
  @ValidateNested() @Type(() => LimitsDto) limits!: LimitsDto;
  @IsArray() @ArrayMaxSize(20) @IsIn(PLAN_FEATURES as unknown as string[], { each: true }) features!: string[];
  @IsBoolean() is_active!: boolean;
  @IsInt() @Min(0) @Max(10_000) sort_order!: number;
}
class CreatePlan extends PlanBody { @Matches(/^[a-z][a-z0-9_-]{1,29}$/) code!: string }

const clean = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? null : v ?? null);

/** The platform team's plan management: prices, numbers, included abilities, visibility. Changes apply to every center on the plan at once. */
@Injectable()
export class PlansAdminService {
  private log = new Logger('plans-admin');
  constructor(@Inject(PG_POOL) private pool: Pool) {}

  async list(): Promise<{ data: (PlanInfo & { centers: number })[] }> {
    const used = new Map<string, number>((await withPlatform(this.pool, (db) => db.query('SELECT plan_code, count(*)::int n FROM tenants GROUP BY 1'))).rows.map((r) => [r.plan_code, r.n]));
    return { data: (await listPlans(this.pool)).map((p) => ({ ...p, centers: used.get(p.code) ?? 0 })) };
  }

  private cols(d: PlanBody) {
    const limits = Object.fromEntries(Object.entries(d.limits ?? {}).map(([k, v]) => [k, v ?? null]));
    return [d.name.trim(), clean(d.name_bn), clean(d.description), clean(d.description_bn), d.price_bdt, d.period_days, JSON.stringify(limits), [...new Set(d.features)], d.is_active, d.sort_order];
  }

  async create(c: JwtClaims, d: CreatePlan) {
    if (await getPlan(this.pool, d.code)) throw new AppError('PLAN_EXISTS', 409, 'A plan with this code already exists');
    await withPlatform(this.pool, (db) => db.query(
      `INSERT INTO plans(code,name,name_bn,description,description_bn,price_bdt,period_days,limits,features,is_active,sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [d.code, ...this.cols(d)]));
    this.log.log(JSON.stringify({ event: 'platform.plan.created', code: d.code, actor: c.sub }));
    return getPlan(this.pool, d.code);
  }

  async update(c: JwtClaims, code: string, d: PlanBody) {
    const r = await withPlatform(this.pool, (db) => db.query(
      `UPDATE plans SET name=$2, name_bn=$3, description=$4, description_bn=$5, price_bdt=$6, period_days=$7, limits=$8, features=$9, is_active=$10, sort_order=$11, updated_at=now() WHERE code=$1`, [code, ...this.cols(d)]));
    if (!r.rowCount) throw notFound('Plan');
    this.log.log(JSON.stringify({ event: 'platform.plan.updated', code, actor: c.sub }));
    return getPlan(this.pool, code);
  }

  /** Only a plan no center uses can be deleted; otherwise hide it (is_active = false) and the centers keep it. */
  async remove(c: JwtClaims, code: string) {
    await withPlatform(this.pool, async (db) => {
      if (!(await db.query('SELECT 1 FROM plans WHERE code=$1', [code])).rowCount) throw notFound('Plan');
      const n = (await db.query('SELECT count(*)::int n FROM tenants WHERE plan_code=$1', [code])).rows[0].n;
      if (n > 0) throw new AppError('PLAN_IN_USE', 409, `${n} center(s) are on this plan — hide it instead (is_active = false) or move them first`);
      await db.query('DELETE FROM plans WHERE code=$1', [code]);
    });
    this.log.log(JSON.stringify({ event: 'platform.plan.deleted', code, actor: c.sub }));
  }
}

@Controller('platform/plans')
export class PlansAdminController {
  constructor(@Inject(PlansAdminService) private svc: PlansAdminService) {}

  @Get() @RequirePermission('platform.plan.read')
  list() { return this.svc.list(); }

  @Post() @HttpCode(201) @RequirePermission('platform.plan.create')
  create(@CurrentUser() u: JwtClaims, @Body() d: CreatePlan) { return this.svc.create(u, d); }

  @Put(':code') @RequirePermission('platform.plan.update')
  update(@CurrentUser() u: JwtClaims, @Param('code') code: string, @Body() d: PlanBody) { return this.svc.update(u, code, d); }

  @Delete(':code') @HttpCode(204) @RequirePermission('platform.plan.update')
  remove(@CurrentUser() u: JwtClaims, @Param('code') code: string) { return this.svc.remove(u, code); }
}
