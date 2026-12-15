import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Query, Res } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsBoolean, IsEmail, IsIn, IsObject, IsOptional, IsString, Matches, MaxLength, MinLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { AppError, CurrentUser, JwtClaims, Public, RequirePermission } from '../lib';
import { TenantService } from './tenant.service';
import { Notice, PlanOnlineService } from './plan-online.service';
import { FilesService } from '../files/files.service';

const MODELS = ['class_based', 'subject_based', 'hybrid', 'online', 'multi_branch'];
const MEDIUMS = ['bangla', 'english_version', 'english_medium'];
const CURRICULA = ['nctb', 'cambridge', 'edexcel'];

class PlanPayDto { @IsOptional() @IsString() @Matches(/^[a-z][a-z0-9_-]{1,29}$/) plan_code?: string }
class OwnerDto {
  @IsString() @MinLength(2) @MaxLength(120) display_name!: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsString() @MinLength(8) @MaxLength(200) password!: string;
}
class RegisterDto {
  @IsIn(['coaching_center', 'solo_tutor']) tenant_type!: 'coaching_center' | 'solo_tutor';
  @IsString() @MinLength(2) @MaxLength(120) name!: string;
  @IsOptional() @Matches(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/) slug?: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsObject() address?: Record<string, unknown>;
  @IsOptional() @IsArray() @IsIn(MODELS, { each: true }) business_models?: string[];
  @IsOptional() @IsArray() @IsIn(MEDIUMS, { each: true }) mediums?: string[];
  @IsOptional() @IsArray() @IsIn(CURRICULA, { each: true }) curricula?: string[];
  @IsOptional() @IsString() @Matches(/^[a-z][a-z0-9_-]{1,29}$/) plan_code?: string;
  @IsOptional() @IsIn(['nctb']) starter_template?: string;                // optional ready-made structure (see academic/templates.ts)
  @IsOptional() @IsIn(['bn', 'en']) default_locale?: 'bn' | 'en';          // the language the person was using; emails to the owner use it
  @ValidateNested() @Type(() => OwnerDto) owner!: OwnerDto;
}
class UpdateTenantDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(120) name?: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsObject() address?: Record<string, unknown>;
  @IsOptional() @IsArray() @ArrayMaxSize(5) @IsIn(MEDIUMS, { each: true }) mediums?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(5) @IsIn(CURRICULA, { each: true }) curricula?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(5) @IsIn(MODELS, { each: true }) business_models?: string[];
  @IsOptional() @IsIn(['bn', 'en']) default_locale?: string;
}
class CreateBranchDto {
  @IsString() @MinLength(2) @MaxLength(80) name!: string;
  @Matches(/^[A-Za-z0-9_-]{2,10}$/) code!: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsOptional() @IsObject() address?: Record<string, unknown>;
}
class UpdateBranchDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(80) name?: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsOptional() @IsObject() address?: Record<string, unknown>;
  @IsOptional() @IsBoolean() is_active?: boolean;
}

@Controller()
export class TenantController {
  constructor(@Inject(TenantService) private svc: TenantService, @Inject(FilesService) private files: FilesService, @Inject(PlanOnlineService) private planPay: PlanOnlineService) {}

  /** Adds short-lived signed links for the logo / banner. */
  private async withImages(row: any) {
    return { ...row, logo_url: await this.files.urlFor(row.id, row.logo_file_id), banner_url: await this.files.urlFor(row.id, row.banner_file_id) };
  }

  /** Public sign-up of a coaching center / solo tutor. Rate-limited at the gateway. */
  @Public() @Post('tenants/register') @HttpCode(201)
  async register(@Body() d: RegisterDto) {
    const r = await this.svc.register(d);
    if (!r.payment_required) return r;
    // a paid plan: the new center now pays on SSLCommerz. If the gateway cannot start, sign-up still stands and the page offers "try again"
    const payment = await this.planPay.startSignup(r.tenant.id).catch(() => null);
    return { ...r, payment: payment ? { redirect_url: payment.redirect_url, amount_bdt: payment.amount_bdt } : null };
  }

  /** A new center whose payment did not go through asks for a fresh payment page. Only works until the first payment succeeds. */
  @Public() @Post('tenants/:id/signup-payment') @HttpCode(200)
  async retrySignupPayment(@Param('id') id: string) {
    const p = await this.planPay.retrySignup(id);
    if (!p) throw new AppError('PLAN_PAYMENT_NOT_SET_UP', 409, 'Online plan payment is not set up yet');
    return { redirect_url: p.redirect_url, amount_bdt: p.amount_bdt };
  }

  /** The plans a new center can choose from (public: shown on the sign-up wizard). */
  @Public() @Get('plans')
  plans() { return this.svc.publicPlans(); }

  /** Basic public details of the signed-in person's own center (name, logo, contact) — for every account type, no permission needed. */
  @Get('me/center')
  async myCenter(@CurrentUser() u: JwtClaims) {
    const t = await this.withImages(await this.svc.getProfile(u));
    return { id: t.id, name: t.name, slug: t.slug, tenant_type: t.tenant_type, phone: t.phone, email: t.email, address: t.address, logo_url: t.logo_url, banner_url: t.banner_url };
  }

  /** Plan, limits, usage and included abilities of THIS center. */
  @Get('plan') @RequirePermission('tenant.profile.read')
  plan(@CurrentUser() u: JwtClaims) { return this.svc.getPlan(u); }

  /** Can this center pay for its plan online, and what it has paid so far. */
  @Get('plan/payments') @RequirePermission('tenant.profile.read')
  async planPayments(@CurrentUser() u: JwtClaims) { return { ...this.planPay.available(), ...(await this.planPay.history(u)) }; }

  /** The owner pays for the plan (default: the current one) on SSLCommerz's page. The price is the plan's. */
  @Post('plan/payments/initiate') @RequirePermission('tenant.profile.update')
  startPlanPayment(@CurrentUser() u: JwtClaims, @Body() d: PlanPayDto) { return this.planPay.initiate(u, d.plan_code); }

  /** SSLCommerz sends the browser back here (success / fail / cancel) and notifies us (ipn). Nothing in it is believed: we ask SSLCommerz. */
  @Public() @Post('plan/payments/callback/:tenant/:kind')
  async planPaymentCallback(@Param('tenant') t: string, @Param('kind') kind: string, @Body() body: Record<string, any>, @Res() res: any) {
    if (!['success', 'fail', 'cancel', 'ipn'].includes(kind)) return res.status(404).end();
    const fields = Object.fromEntries(Object.entries(body ?? {}).filter(([, v]) => typeof v === 'string').slice(0, 60)) as Record<string, string>;
    const url = await this.planPay.returnUrl(t, kind as Notice, fields);
    return kind === 'ipn' ? res.status(200).json({ received: true }) : res.redirect(303, url);
  }

  @Get('tenant') @RequirePermission('tenant.profile.read')
  async profile(@CurrentUser() u: JwtClaims) { return this.withImages(await this.svc.getProfile(u)); }

  @Patch('tenant') @RequirePermission('tenant.profile.update')
  async update(@CurrentUser() u: JwtClaims, @Body() d: UpdateTenantDto) { return this.withImages(await this.svc.updateProfile(u, d)); }

  @Get('branches') @RequirePermission('tenant.branch.read')
  branches(@CurrentUser() u: JwtClaims, @Query('include_inactive') inc?: string) { return this.svc.listBranches(u, inc === 'true'); }

  @Post('branches') @RequirePermission('tenant.branch.create')
  createBranch(@CurrentUser() u: JwtClaims, @Body() d: CreateBranchDto) { return this.svc.createBranch(u, d); }

  @Get('branches/:id') @RequirePermission('tenant.branch.read')
  branch(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.getBranch(u, id); }

  @Patch('branches/:id') @RequirePermission('tenant.branch.update')
  updateBranch(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: UpdateBranchDto) { return this.svc.updateBranch(u, id, d); }

  @Delete('branches/:id') @HttpCode(204) @RequirePermission('tenant.branch.delete')
  deleteBranch(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.svc.deleteBranch(u, id); }
}
