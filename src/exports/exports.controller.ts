import { Controller, Get, Query, Res } from '@nestjs/common';
import { Can, Policy, type PolicyBefore } from '@nestjs/authorization';
import type { Response } from 'express';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth-user.js';
import { reportRangeSchema, type ReportRange } from '../billing/billing.schemas.js';
import { ReportsService } from '../billing/reports.service.js';
import { dateOnlySchema, parseDateOnly } from '../common/dates.js';
import { hasRole } from '../common/roles.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { dateOnly, istDateTime, rupees, toCsv } from './csv.js';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const dayStart = (d: string) => new Date(parseDateOnly(d).getTime() - IST_OFFSET_MS);
const dayEnd = (d: string) => new Date(parseDateOnly(d).getTime() - IST_OFFSET_MS + 86_400_000);
const MAX_RANGE_DAYS = 366;

const rangeSchema = reportRangeSchema.refine(
  (v) => (parseDateOnly(v.to).getTime() - parseDateOnly(v.from).getTime()) / 86_400_000 < MAX_RANGE_DAYS,
  'Export at most one year at a time',
);

@Policy()
export class ExportPolicy implements PolicyBefore<AuthUser> {
  before(user: AuthUser | null) {
    if (user?.role === 'ADMIN') return true;
  }
  finance(user: AuthUser | null) {
    return hasRole(user, 'ACCOUNTANT');
  }
  appointments(user: AuthUser | null) {
    return hasRole(user, 'RECEPTIONIST', 'NURSE', 'DOCTOR');
  }
  /** The full patient register: administrators only. */
  patients(_user: AuthUser | null) {
    return false;
  }
}

/** Downloads as CSV files that open in Excel. Every export is written to the audit log. */
@Controller('exports')
export class ExportsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: ReportsService,
    private readonly audit: AuditService,
  ) {}

  private send(res: Response, filename: string, csv: string) {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return csv;
  }

  @Get('collections.csv')
  @Can(ExportPolicy, 'finance')
  async collections(@Query({ schema: rangeSchema }) q: ReportRange, @Res({ passthrough: true }) res: Response) {
    const data = await this.reports.collections(q);
    const csv = toCsv(
      ['Date', 'Cash (₹)', 'UPI (₹)', 'Card (₹)', 'Bank transfer (₹)', 'Received (₹)', 'Refunded (₹)', 'Net (₹)', 'Transactions'],
      data.rows.map((r) => [dateOnly(new Date(`${r.date}T00:00:00Z`)), rupees(r.byMode.CASH), rupees(r.byMode.UPI), rupees(r.byMode.CARD), rupees(r.byMode.BANK_TRANSFER), rupees(r.received), rupees(r.refunded), rupees(r.net), r.count]),
    );
    await this.audit.record({ action: 'EXPORT', entityType: 'Collections', metadata: q });
    return this.send(res, `collections_${q.from}_to_${q.to}.csv`, csv);
  }

  @Get('bills.csv')
  @Can(ExportPolicy, 'finance')
  async bills(@Query({ schema: rangeSchema }) q: ReportRange, @Res({ passthrough: true }) res: Response) {
    const bills = await this.prisma.bill.findMany({
      where: { createdAt: { gte: dayStart(q.from), lt: dayEnd(q.to) } },
      include: { patient: { select: { uhid: true, firstName: true, lastName: true } }, admission: { select: { admissionNumber: true } } },
      orderBy: { createdAt: 'asc' },
    });
    const csv = toCsv(
      ['Bill no.', 'Type', 'Status', 'Created', 'Issued', 'UHID', 'Patient', 'Admission', 'Subtotal (₹)', 'Discount (₹)', 'GST (₹)', 'Total (₹)', 'Received (₹)', 'Balance (₹)'],
      bills.map((b) => [
        b.billNumber, b.type, b.status, istDateTime(b.createdAt), istDateTime(b.finalizedAt), b.patient.uhid,
        [b.patient.firstName, b.patient.lastName].filter(Boolean).join(' '), b.admission?.admissionNumber ?? null,
        rupees(b.subtotal), rupees(b.discountAmount), rupees(b.taxAmount), rupees(b.totalAmount), rupees(b.paidAmount),
        b.status === 'CANCELLED' || b.status === 'DRAFT' ? null : rupees(b.totalAmount - b.paidAmount),
      ]),
    );
    await this.audit.record({ action: 'EXPORT', entityType: 'Bills', metadata: { ...q, rows: bills.length } });
    return this.send(res, `bills_${q.from}_to_${q.to}.csv`, csv);
  }

  @Get('appointments.csv')
  @Can(ExportPolicy, 'appointments')
  async appointments(@Query({ schema: z.object({ date: dateOnlySchema }) }) q: { date: string }, @Res({ passthrough: true }) res: Response) {
    const list = await this.prisma.appointment.findMany({
      where: { date: parseDateOnly(q.date) },
      include: { doctor: { select: { fullName: true } }, patient: { select: { uhid: true } } },
      orderBy: [{ doctor: { fullName: 'asc' } }, { startTime: 'asc' }],
    });
    const csv = toCsv(
      ['Date', 'Time', 'Token', 'Doctor', 'Patient', 'UHID', 'Mobile', 'Type', 'Booked via', 'Status', 'Reason'],
      list.map((a) => [dateOnly(a.date), a.startTime, a.tokenNumber, a.doctor.fullName, a.bookingName, a.patient?.uhid ?? null, a.bookingPhone, a.type, a.source, a.status, a.reason]),
    );
    await this.audit.record({ action: 'EXPORT', entityType: 'Appointments', metadata: { date: q.date, rows: list.length } });
    return this.send(res, `appointments_${q.date}.csv`, csv);
  }

  @Get('patients.csv')
  @Can(ExportPolicy, 'patients')
  async patients(@Res({ passthrough: true }) res: Response) {
    const list = await this.prisma.patient.findMany({ where: { isActive: true }, orderBy: { uhid: 'asc' } });
    const csv = toCsv(
      ['UHID', 'First name', 'Last name', 'Gender', 'Date of birth', 'Blood group', 'Mobile', 'Email', 'City', 'State', 'PIN', 'Registered', 'Consent given'],
      list.map((p) => [p.uhid, p.firstName, p.lastName, p.gender, dateOnly(p.dateOfBirth), p.bloodGroup, p.phone, p.email, p.city, p.state, p.pincode, istDateTime(p.createdAt), istDateTime(p.consentGivenAt)]),
    );
    await this.audit.record({ action: 'EXPORT', entityType: 'PatientRegister', metadata: { rows: list.length } });
    return this.send(res, `patients_${new Date().toISOString().slice(0, 10)}.csv`, csv);
  }
}
