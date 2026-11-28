import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import { z } from 'zod';
import { dateOnlySchema, istToday } from '../common/dates.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { idParamSchema } from '../users/users.schemas.js';
import { BillingPolicy } from './billing.policy.js';
import {
  addItemSchema,
  cancelBillSchema,
  createBillSchema,
  itemDiscountSchema,
  listBillsQuerySchema,
  paymentSchema,
  refundSchema,
  reportRangeSchema,
  serviceChargeSchema,
  updateServiceChargeSchema,
  type AddItemInput,
  type CreateBillInput,
  type ItemDiscountInput,
  type ListBillsQuery,
  type PaymentInput,
  type RefundInput,
  type ReportRange,
} from './billing.schemas.js';
import { BillingService } from './billing.service.js';
import { ReportsService } from './reports.service.js';

const dateQuery = z.object({ date: dateOnlySchema.optional() });
const includeInactiveQuery = z.object({ includeInactive: z.enum(['true', 'false']).default('false').transform((v) => v === 'true') });

@Controller()
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly reports: ReportsService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ── Bills ──

  @Get('bills')
  @Can(BillingPolicy, 'view')
  list(@Query({ schema: listBillsQuerySchema }) query: ListBillsQuery) {
    return this.billing.list(query);
  }

  @Get('bills/:id')
  @Can(BillingPolicy, 'view')
  get(@Param('id', { schema: idParamSchema }) id: string) {
    return this.billing.get(id);
  }

  @Post('bills')
  @Can(BillingPolicy, 'manage')
  create(@Body({ schema: createBillSchema }) body: CreateBillInput) {
    return this.billing.create(body);
  }

  @Post('bills/:id/items')
  @HttpCode(200)
  @Can(BillingPolicy, 'manage')
  addItem(@Param('id', { schema: idParamSchema }) id: string, @Body({ schema: addItemSchema }) body: AddItemInput) {
    return this.billing.addItem(id, body);
  }

  @Delete('bills/:id/items/:itemId')
  @Can(BillingPolicy, 'manage')
  removeItem(@Param('id', { schema: idParamSchema }) id: string, @Param('itemId', { schema: idParamSchema }) itemId: string) {
    return this.billing.removeItem(id, itemId);
  }

  @Post('bills/:id/items/:itemId/discount')
  @HttpCode(200)
  @Can(BillingPolicy, 'approve')
  discount(
    @Param('id', { schema: idParamSchema }) id: string,
    @Param('itemId', { schema: idParamSchema }) itemId: string,
    @Body({ schema: itemDiscountSchema }) body: ItemDiscountInput,
  ) {
    return this.billing.discountItem(id, itemId, body);
  }

  @Post('bills/:id/finalize')
  @HttpCode(200)
  @Can(BillingPolicy, 'manage')
  finalize(@Param('id', { schema: idParamSchema }) id: string) {
    return this.billing.finalize(id);
  }

  @Post('bills/:id/refund')
  @Can(BillingPolicy, 'approve')
  refund(@Param('id', { schema: idParamSchema }) id: string, @Body({ schema: refundSchema }) body: RefundInput) {
    return this.billing.refund(id, body);
  }

  @Post('bills/:id/cancel')
  @HttpCode(200)
  @Can(BillingPolicy, 'approve')
  cancel(@Param('id', { schema: idParamSchema }) id: string, @Body({ schema: cancelBillSchema }) body: z.infer<typeof cancelBillSchema>) {
    return this.billing.cancel(id, body.reason);
  }

  @Get('patients/:id/billable')
  @Can(BillingPolicy, 'view')
  billable(@Param('id', { schema: idParamSchema }) id: string) {
    return this.billing.billable(id);
  }

  // ── IPD ──

  @Get('admissions/:id/bill-preview')
  @Can(BillingPolicy, 'view')
  ipdPreview(@Param('id', { schema: idParamSchema }) id: string) {
    return this.billing.ipdPreview(id);
  }

  @Post('admissions/:id/bill')
  @HttpCode(200)
  @Can(BillingPolicy, 'manage')
  refreshIpd(@Param('id', { schema: idParamSchema }) id: string) {
    return this.billing.refreshIpdBill(id);
  }

  // ── Payments ──

  @Post('payments')
  @Can(BillingPolicy, 'manage')
  pay(@Body({ schema: paymentSchema }) body: PaymentInput) {
    return this.billing.collectPayment(body);
  }

  // ── Service price list ──

  @Get('service-charges')
  @Can(BillingPolicy, 'view')
  services(@Query({ schema: includeInactiveQuery }) query: z.infer<typeof includeInactiveQuery>) {
    return this.billing.serviceCharges(query.includeInactive);
  }

  @Post('service-charges')
  @Can(BillingPolicy, 'approve')
  async createService(@Body({ schema: serviceChargeSchema }) body: z.infer<typeof serviceChargeSchema>) {
    const s = await this.prisma.serviceCharge.create({ data: body });
    await this.audit.record({ action: 'CREATE', entityType: 'ServiceCharge', entityId: s.id, metadata: { code: s.code, price: s.price } });
    return s;
  }

  @Patch('service-charges/:id')
  @Can(BillingPolicy, 'approve')
  async updateService(@Param('id', { schema: idParamSchema }) id: string, @Body({ schema: updateServiceChargeSchema }) body: z.infer<typeof updateServiceChargeSchema>) {
    const s = await this.prisma.serviceCharge.update({ where: { id }, data: body });
    await this.audit.record({ action: 'UPDATE', entityType: 'ServiceCharge', entityId: id, metadata: { fields: Object.keys(body) } });
    return s;
  }

  // ── Reports ──

  /** Beds, admissions, appointments and lab queue (no money): any signed-in staff. */
  @Get('reports/operations')
  @Can.Anyone()
  operations(@Query({ schema: dateQuery }) query: z.infer<typeof dateQuery>) {
    return this.reports.operations(query.date ?? istToday());
  }

  @Get('reports/finance')
  @Can(BillingPolicy, 'reports')
  finance(@Query({ schema: dateQuery }) query: z.infer<typeof dateQuery>) {
    return this.reports.finance(query.date ?? istToday());
  }

  @Get('reports/collections')
  @Can(BillingPolicy, 'reports')
  collections(@Query({ schema: reportRangeSchema }) query: ReportRange) {
    return this.reports.collections(query);
  }
}
