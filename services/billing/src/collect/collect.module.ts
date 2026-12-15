import { Body, Controller, Delete, DynamicModule, Get, HttpCode, Inject, Module, Param, Post, Put, Query, Res } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import type { Pool } from 'pg';
import { AppError, CurrentUser, JwtClaims, Public, RequirePermission, withTenant } from '../lib';
import { PG_POOL } from '../fees/fee-plans.service';
import { InvoicesService } from './invoices.service';
import { PORTAL_METHODS, PaymentsService, STAFF_METHODS } from './payments.service';
import { ReportsService } from './reports.service';
import { JobsService } from './jobs.service';
import { SetupService } from './setup.service';
import { Notice, OnlineService } from './online.service';
import { assertStaff } from './common';

const AMOUNT = /^\d{1,8}(\.\d{1,2})?$/;
class AssignDto {
  @IsUUID() fee_plan_id!: string;
  @IsOptional() @IsUUID() batch_id?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID(undefined, { each: true }) enrollment_ids?: string[];
}
class OneOffDto {
  @IsIn(['exam', 'material', 'admission', 'registration', 'custom']) kind!: string;
  @IsString() @MinLength(2) @MaxLength(120) description!: string;
  @Matches(AMOUNT, { message: 'amount must be like "500" or "500.50"' }) amount!: string;
  @Matches(/^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, { message: 'due_date must be like 2026-12-31' }) due_date!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID(undefined, { each: true }) student_ids?: string[];
  @IsOptional() @IsUUID() batch_id?: string;
}
class GenerateDto { @Matches(/^20\d\d-(0[1-9]|1[0-2])$/, { message: 'period must be a month like 2026-12' }) period!: string }
class ReasonDto { @IsString() @MinLength(3) @MaxLength(300) reason!: string }
class PayFields {
  @IsUUID() invoice_id!: string;
  @Matches(AMOUNT, { message: 'amount must be like "1500" or "1500.50"' }) amount!: string;
  @IsOptional() @IsString() @MaxLength(60) transaction_ref?: string;
  @IsOptional() @IsString() @MaxLength(20) payer_phone?: string;
  @IsOptional() @IsString() @MaxLength(80) idempotency_key?: string;
}
class RecordDto extends PayFields { @IsIn(STAFF_METHODS) method!: string }
class SubmitDto extends PayFields { @IsIn(PORTAL_METHODS) method!: string }
class AccountsDto {
  @IsOptional() @IsString() @MaxLength(60) bkash?: string; @IsOptional() @IsString() @MaxLength(60) nagad?: string; @IsOptional() @IsString() @MaxLength(60) rocket?: string;
  @IsOptional() @IsString() @MaxLength(400) bank?: string; @IsOptional() @IsString() @MaxLength(600) instructions?: string;
}

class GroupPayDto {
  @IsUUID() student_id!: string;
  @Matches(AMOUNT, { message: 'amount must be like "100" or "100.50"' }) amount!: string;
  @IsIn(STAFF_METHODS) method!: string;
  @IsOptional() @IsString() @MaxLength(60) transaction_ref?: string;
  @IsOptional() @IsString() @MaxLength(20) payer_phone?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) invoice_ids?: string[];
  @IsOptional() @IsString() @MaxLength(80) idempotency_key?: string;
}
class WaiveDto extends ReasonDto { @Matches(AMOUNT, { message: 'amount must be like "100" or "100.50"' }) amount!: string }
class ExportedDto { @IsIn(['collections', 'dues', 'revenue-batch', 'revenue-subject', 'cash']) report!: string; @IsInt() @Min(0) @Max(1000000) rows!: number; @IsIn(['xlsx', 'csv', 'print']) format!: string }
class ReverseDto extends ReasonDto { @IsIn(['mistake', 'refund']) kind!: 'mistake' | 'refund'; @IsOptional() @Matches(AMOUNT, { message: 'amount must be like "500" or "500.50"' }) amount?: string; @IsOptional() @IsIn(['cash', 'bkash', 'nagad', 'rocket']) method?: string }
const DATE = /^\d{4}-\d{2}-\d{2}$/;
class DiscountDto {
  @IsString() @MinLength(1) @MaxLength(80) name!: string;
  @IsIn(['student', 'sibling', 'scholarship', 'promo']) kind!: string;
  @IsOptional() @Matches(/^[A-Za-z0-9-]{3,20}$/, { message: 'promo_code must be 3–20 letters, digits or hyphens' }) promo_code?: string;
  @IsOptional() @IsInt() @Min(1) @Max(1000000) max_uses?: number;
  @IsIn(['flat', 'percent']) value_type!: string;
  @Matches(AMOUNT, { message: 'value must be like "10" or "250.50"' }) value!: string;
  @IsOptional() @IsBoolean() stackable?: boolean;
  @IsOptional() @Matches(DATE) valid_from?: string;
  @IsOptional() @Matches(DATE) valid_to?: string;
}
class PromoDto { @IsUUID() student_id!: string; @IsString() @MinLength(3) @MaxLength(20) code!: string }
class GiveDto { @IsUUID() student_id!: string; @IsOptional() @IsString() @MaxLength(300) note?: string }
class SettingsDto { @IsBoolean() auto_invoice!: boolean; @IsInt() @Min(1) @Max(28) invoice_day!: number; @IsOptional() @IsBoolean() invoice_on_join?: boolean }

class GatewayDto {
  @IsString() @MinLength(3) @MaxLength(30) store_id!: string;
  @IsOptional() @IsString() @MaxLength(60) store_password?: string;
  @IsIn(['sandbox', 'live']) mode!: 'sandbox' | 'live';
  @IsBoolean() enabled!: boolean;
}
class PayOnlineDto { @IsUUID() invoice_id!: string; @IsOptional() @Matches(AMOUNT) amount?: string }

/** A CSV download (the leading mark lets Excel read Bangla names). */
function csvOut(res: any, name: string, body: string) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', `attachment; filename="${name}"`); res.setHeader('Cache-Control', 'no-store');
  return '\uFEFF' + body;
}

@Controller('billing')
export class CollectController {
  constructor(@Inject(InvoicesService) private invoices: InvoicesService, @Inject(PaymentsService) private payments: PaymentsService,
    @Inject(SetupService) private setup: SetupService, @Inject(JobsService) private jobs: JobsService, @Inject(PG_POOL) private pool: Pool, @Inject(OnlineService) private online: OnlineService, @Inject(ReportsService) private reports: ReportsService) {}

  @Get('reports/overview') @RequirePermission('fees.invoice.read') overview(@CurrentUser() u: JwtClaims) { return this.reports.overview(u); }
  @Get('reports/collections') @RequirePermission('fees.payment.read') collections(@CurrentUser() u: JwtClaims, @Query() q: Record<string, string>) { return this.reports.collections(u, q); }
  @Get('reports/revenue') @RequirePermission('fees.invoice.read') revenue(@CurrentUser() u: JwtClaims, @Query() q: Record<string, string>) { return this.reports.revenue(u, q); }
  @Get('reports/cash') @RequirePermission('fees.payment.read') cash(@CurrentUser() u: JwtClaims, @Query() q: Record<string, string>) { return this.reports.cash(u, q); }
  @Post('reports/exported') @HttpCode(200) @RequirePermission('fees.payment.read') reportExported(@CurrentUser() u: JwtClaims, @Body() d: ExportedDto) { return this.reports.exported(u, d); }
  @Get('reports/dues') @RequirePermission('fees.invoice.read') dues(@CurrentUser() u: JwtClaims, @Query() q: Record<string, string>) { return this.reports.dues(u, q); }
  @Get('reports/dues/export') @RequirePermission('fees.invoice.read') async duesCsv(@CurrentUser() u: JwtClaims, @Res({ passthrough: true }) res: any) { return csvOut(res, 'dues.csv', await this.reports.duesCsv(u)); }
  @Get('reports/collections/export') @RequirePermission('fees.payment.read') async collectionsCsv(@CurrentUser() u: JwtClaims, @Query() q: Record<string, string>, @Res({ passthrough: true }) res: any) { return csvOut(res, 'collections.csv', await this.reports.collectionsCsv(u, q)); }

  @Get('gateway') @RequirePermission('fees.rule.update') gateway(@CurrentUser() u: JwtClaims) { return this.online.settings(u); }
  @Put('gateway') @RequirePermission('fees.rule.update') saveGateway(@CurrentUser() u: JwtClaims, @Body() d: GatewayDto) { return this.online.save(u, d); }
  @Delete('gateway') @HttpCode(204) @RequirePermission('fees.rule.update') removeGateway(@CurrentUser() u: JwtClaims) { return this.online.remove(u); }
  @Post('online-payments/initiate') initiate(@CurrentUser() u: JwtClaims, @Body() d: PayOnlineDto) { return this.online.initiate(u, d.invoice_id, d.amount); }

  /**
   * The gateway posts here: the customer's browser (success / fail / cancel) and its server (ipn). No sign-in is possible, so nothing
   * in the request is trusted. The body is not validated against a class: providers send many fields.
   */
  @Public() @Post('online-payments/callback/:tenant/:kind') async callback(@Param('tenant') t: string, @Param('kind') kind: string, @Body() body: Record<string, any>, @Res() res: any) {
    if (!['success', 'fail', 'cancel', 'ipn'].includes(kind)) return res.status(404).end();
    const fields = Object.fromEntries(Object.entries(body ?? {}).filter(([, v]) => typeof v === 'string').slice(0, 60)) as Record<string, string>;
    const url = await this.online.returnUrl(t, kind as Notice, fields);
    return kind === 'ipn' ? res.status(200).json({ received: true }) : res.redirect(303, url);
  }

  @Post('invoices/:id/waive') @HttpCode(200) @RequirePermission('fees.payment.approve') waive(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: WaiveDto) { return this.invoices.waive(u, id, d.amount, d.reason); }
  @Post('invoices/:id/waiver-requests') @HttpCode(200) @RequirePermission('fees.invoice.update') requestWaiver(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: WaiveDto) { return this.invoices.requestWaiver(u, id, d.amount, d.reason); }
  @Get('waiver-requests') @RequirePermission('fees.invoice.read') waiverRequests(@CurrentUser() u: JwtClaims, @Query() q: Record<string, string>) { return this.invoices.waiverRequests(u, q); }
  @Post('waiver-requests/:id/approve') @HttpCode(200) @RequirePermission('fees.payment.approve') approveWaiver(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.invoices.approveWaiver(u, id); }
  @Post('waiver-requests/:id/reject') @HttpCode(200) @RequirePermission('fees.payment.approve') rejectWaiver(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: ReasonDto) { return this.invoices.rejectWaiver(u, id, d.reason); }
  @Post('payments/:id/reverse') @HttpCode(200) @RequirePermission('fees.payment.approve') reverse(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: ReverseDto) { return this.payments.reverse(u, id, d.kind, d.reason, d.amount, d.method); }

  @Post('promo/redeem') @HttpCode(200) @RequirePermission('fees.rule.update') redeemPromo(@CurrentUser() u: JwtClaims, @Body() d: PromoDto) { return this.setup.redeemPromo(u, d.student_id, d.code); }
  @Get('students/:id/fee-preview') @RequirePermission('fees.rule.read') feePreview(@CurrentUser() u: JwtClaims, @Param('id') sid: string) { return this.setup.preview(u, sid); }
  @Get('discounts') @RequirePermission('fees.rule.read') discounts(@CurrentUser() u: JwtClaims) { return this.setup.discounts(u); }
  @Post('discounts') @RequirePermission('fees.rule.create') createDiscount(@CurrentUser() u: JwtClaims, @Body() d: DiscountDto) { return this.setup.createDiscount(u, d); }
  @Delete('discounts/:id') @HttpCode(204) @RequirePermission('fees.rule.delete') removeDiscount(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.setup.removeDiscount(u, id); }
  @Post('discounts/:id/students') @HttpCode(200) @RequirePermission('fees.rule.update') give(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: GiveDto) { return this.setup.giveDiscount(u, id, d.student_id, d.note); }
  @Delete('discounts/:id/students/:studentId') @HttpCode(204) @RequirePermission('fees.rule.update') take(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Param('studentId') s: string) { return this.setup.takeDiscount(u, id, s); }

  @Get('batch-fees') @RequirePermission('fees.invoice.read') batchFees(@CurrentUser() u: JwtClaims) { return this.setup.batchFees(u); }
  @Delete('batch-fees/:batchId/:planId') @HttpCode(204) @RequirePermission('fees.invoice.update') removeBatchFee(@CurrentUser() u: JwtClaims, @Param('batchId') b: string, @Param('planId') p: string) { return this.setup.removeBatchFee(u, b, p); }

  @Get('settings') @RequirePermission('fees.invoice.read') settings(@CurrentUser() u: JwtClaims) { return this.setup.settings(u); }
  @Put('settings') @RequirePermission('fees.rule.update') saveSettings(@CurrentUser() u: JwtClaims, @Body() d: SettingsDto) { return this.setup.saveSettings(u, d); }

  /** The hourly work (late fees, overdue messages, automatic invoices), done now for this center. */
  @Post('jobs/run') @HttpCode(200) @RequirePermission('fees.invoice.update') async run(@CurrentUser() u: JwtClaims) {
    assertStaff(u);
    if (!u.tenant_id || (u.branch_ids ?? []).length) throw new AppError('FORBIDDEN', 403, 'This is for staff who manage the whole center');
    const t = u.tenant_id;
    await this.online.reconcile(t);
    return withTenant(this.pool, t, (db) => this.jobs.runTenant(db, t));
  }

  @Get('fee-assignments') @RequirePermission('fees.invoice.read') assignments(@CurrentUser() u: JwtClaims, @Query() q: any) { return this.invoices.assignments(u, q); }
  @Post('fee-assignments') @RequirePermission('fees.invoice.create') assign(@CurrentUser() u: JwtClaims, @Body() d: AssignDto) { return this.invoices.assign(u, d); }
  @Delete('fee-assignments/:id') @HttpCode(204) @RequirePermission('fees.invoice.update') end(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.invoices.endAssignment(u, id); }

  @Get('invoices/:id') @RequirePermission('fees.invoice.read') invoice(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.invoices.detail(u, id, false); }
  @Get('invoices') @RequirePermission('fees.invoice.read') list(@CurrentUser() u: JwtClaims, @Query() q: any) { return this.invoices.list(u, q); }
  @Post('invoices/generate') @HttpCode(200) @RequirePermission('fees.invoice.create') generate(@CurrentUser() u: JwtClaims, @Body() d: GenerateDto) { return this.invoices.generate(u, d.period); }
  @Post('invoices/one-off') @HttpCode(200) @RequirePermission('fees.invoice.create') oneOff(@CurrentUser() u: JwtClaims, @Body() d: OneOffDto) { return this.invoices.createOneOff(u, d); }
  @Post('invoices/:id/void') @HttpCode(200) @RequirePermission('fees.invoice.delete') voidInvoice(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: ReasonDto) { return this.invoices.voidInvoice(u, id, d.reason); }

  @Get('payments') @RequirePermission('fees.payment.read') paymentList(@CurrentUser() u: JwtClaims, @Query() q: any) { return this.payments.list(u, q); }
  @Post('payments') @RequirePermission('fees.payment.create') record(@CurrentUser() u: JwtClaims, @Body() d: RecordDto) { return this.payments.record(u, d); }
  @Post('payments/group') @HttpCode(201) @RequirePermission('fees.payment.create') recordGroup(@CurrentUser() u: JwtClaims, @Body() d: GroupPayDto) { return this.payments.recordGroup(u, d); }
  @Get('payments/groups/:id/receipt') @RequirePermission('fees.payment.read') groupReceipt(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.payments.groupReceipt(u, id); }
  @Post('payments/groups/:id/verify') @HttpCode(200) @RequirePermission('fees.payment.approve') verifyGroup(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.payments.verifyGroup(u, id); }
  @Post('payments/groups/:id/reject') @HttpCode(200) @RequirePermission('fees.payment.approve') rejectGroup(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: ReasonDto) { return this.payments.rejectGroup(u, id, d.reason); }
  @Post('payments/groups/:id/reverse') @HttpCode(200) @RequirePermission('fees.payment.approve') reverseGroup(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: ReverseDto) { return this.payments.reverseGroup(u, id, d.kind, d.reason, d.method); }
  @Post('payments/:id/verify') @HttpCode(200) @RequirePermission('fees.payment.approve') verify(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.payments.verify(u, id); }
  @Post('payments/:id/reject') @HttpCode(200) @RequirePermission('fees.payment.approve') reject(@CurrentUser() u: JwtClaims, @Param('id') id: string, @Body() d: ReasonDto) { return this.payments.reject(u, id, d.reason); }
  @Get('payments/:id/receipt') @RequirePermission('fees.payment.read') receipt(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.payments.receipt(u, id, false); }

  @Get('payment-accounts') @RequirePermission('fees.payment.read') accounts(@CurrentUser() u: JwtClaims) { return this.payments.accounts(u); }
  @Put('payment-accounts') @RequirePermission('fees.rule.update') saveAccounts(@CurrentUser() u: JwtClaims, @Body() d: AccountsDto) { return this.payments.saveAccounts(u, d); }

  // students and guardians: their own records only (checked by account type in the service)
  @Get('me/fee-preview') myPreview(@CurrentUser() u: JwtClaims, @Query('student_id') sid: string) { return this.setup.preview(u, sid); }
  @Post('me/promo') @HttpCode(200) myPromo(@CurrentUser() u: JwtClaims, @Body() d: PromoDto) { return this.setup.redeemPromo(u, d.student_id, d.code); }
  @Get('me/fees') async mine(@CurrentUser() u: JwtClaims, @Query() q: Record<string, string>) { return { ...(await this.payments.mine(u, q)), online: await this.online.available(u) }; }
  @Post('me/payments') submit(@CurrentUser() u: JwtClaims, @Body() d: SubmitDto) { return this.payments.submit(u, d); }
  @Get('me/invoices/:id') myInvoice(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.invoices.detail(u, id, true); }
  @Get('me/payments/:id/receipt') myReceipt(@CurrentUser() u: JwtClaims, @Param('id') id: string) { return this.payments.receipt(u, id, true); }
}

@Module({})
export class CollectModule {
  static register(pool: Pool): DynamicModule {
    return { module: CollectModule, controllers: [CollectController], providers: [{ provide: PG_POOL, useValue: pool }, InvoicesService, PaymentsService, SetupService, JobsService, OnlineService, ReportsService] };
  }
}
