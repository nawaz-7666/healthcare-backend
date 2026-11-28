import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { parseDateOnly } from '../common/dates.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { istDateOf } from './charges.js';
import type { ReportRange } from './billing.schemas.js';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const dayStart = (date: string) => new Date(parseDateOnly(date).getTime() - IST_OFFSET_MS);
const dayEnd = (date: string) => new Date(parseDateOnly(date).getTime() - IST_OFFSET_MS + 86_400_000);

type ModeTotals = { CASH: number; UPI: number; CARD: number; BANK_TRANSFER: number };
const emptyModes = (): ModeTotals => ({ CASH: 0, UPI: 0, CARD: 0, BANK_TRANSFER: 0 });

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Operational snapshot for the dashboard (no money): beds, admissions, appointments, lab queue. */
  async operations(date: string) {
    const [beds, occupied, admittedToday, dischargedToday, appointments, newPatients, labPending] = await Promise.all([
      this.prisma.bed.count({ where: { room: { isActive: true } } }),
      this.prisma.bed.count({ where: { status: 'OCCUPIED', room: { isActive: true } } }),
      this.prisma.admission.count({ where: { admittedAt: { gte: dayStart(date), lt: dayEnd(date) } } }),
      this.prisma.admission.count({ where: { dischargedAt: { gte: dayStart(date), lt: dayEnd(date) } } }),
      this.prisma.appointment.groupBy({ by: ['status'], where: { date: parseDateOnly(date) }, _count: true }),
      this.prisma.patient.count({ where: { createdAt: { gte: dayStart(date), lt: dayEnd(date) } } }),
      this.prisma.labOrderItem.count({ where: { status: { in: ['ORDERED', 'SAMPLE_COLLECTED', 'IN_PROGRESS'] } } }),
    ]);
    return {
      date,
      beds: { total: beds, occupied, available: beds - occupied },
      admissions: { admittedToday, dischargedToday, current: occupied },
      appointments: Object.fromEntries(appointments.map((a) => [a.status, a._count])),
      newPatients,
      labPending,
    };
  }

  /** Money snapshot for accountants: today's collections and everything still owed. */
  async finance(date: string) {
    const [payments, finalizedToday, dueBills, advancesHeld] = await Promise.all([
      this.prisma.payment.findMany({ where: { receivedAt: { gte: dayStart(date), lt: dayEnd(date) } }, select: { type: true, mode: true, amount: true } }),
      this.prisma.bill.aggregate({ where: { finalizedAt: { gte: dayStart(date), lt: dayEnd(date) }, status: { not: 'CANCELLED' } }, _sum: { totalAmount: true }, _count: true }),
      this.prisma.bill.findMany({ where: { status: { in: ['FINALIZED', 'PARTIALLY_PAID'] } }, select: { totalAmount: true, paidAmount: true } }),
      this.prisma.payment.aggregate({ where: { type: 'ADVANCE', billId: null, admission: { status: 'ADMITTED' } }, _sum: { amount: true } }),
    ]);
    const byMode = emptyModes();
    let received = 0;
    let refunded = 0;
    for (const p of payments) {
      if (p.type === 'REFUND') {
        refunded += p.amount;
        byMode[p.mode] -= p.amount;
      } else {
        received += p.amount;
        byMode[p.mode] += p.amount;
      }
    }
    await this.audit.record({ action: 'READ', entityType: 'FinanceReport', metadata: { date } });
    return {
      date,
      collections: { received, refunded, net: received - refunded, byMode },
      billed: { count: finalizedToday._count, amount: finalizedToday._sum.totalAmount ?? 0 },
      outstanding: { bills: dueBills.length, amount: dueBills.reduce((s, b) => s + b.totalAmount - b.paidAmount, 0) },
      advancesHeld: advancesHeld._sum.amount ?? 0,
    };
  }

  /** Day-by-day collections by payment mode. */
  async collections({ from, to }: ReportRange) {
    const payments = await this.prisma.payment.findMany({
      where: { receivedAt: { gte: dayStart(from), lt: dayEnd(to) } },
      select: { type: true, mode: true, amount: true, receivedAt: true },
      orderBy: { receivedAt: 'asc' },
    });
    const days = new Map<string, { date: string; byMode: ModeTotals; received: number; refunded: number; net: number; count: number }>();
    for (const p of payments) {
      const date = istDateOf(p.receivedAt);
      const d = days.get(date) ?? { date, byMode: emptyModes(), received: 0, refunded: 0, net: 0, count: 0 };
      const sign = p.type === 'REFUND' ? -1 : 1;
      d.byMode[p.mode] += sign * p.amount;
      if (sign > 0) d.received += p.amount;
      else d.refunded += p.amount;
      d.net += sign * p.amount;
      d.count++;
      days.set(date, d);
    }
    const rows = [...days.values()];
    const totals = rows.reduce(
      (t, r) => ({
        received: t.received + r.received,
        refunded: t.refunded + r.refunded,
        net: t.net + r.net,
        byMode: { CASH: t.byMode.CASH + r.byMode.CASH, UPI: t.byMode.UPI + r.byMode.UPI, CARD: t.byMode.CARD + r.byMode.CARD, BANK_TRANSFER: t.byMode.BANK_TRANSFER + r.byMode.BANK_TRANSFER },
      }),
      { received: 0, refunded: 0, net: 0, byMode: emptyModes() },
    );
    await this.audit.record({ action: 'READ', entityType: 'CollectionsReport', metadata: { from, to } });
    return { from, to, rows, totals };
  }
}
