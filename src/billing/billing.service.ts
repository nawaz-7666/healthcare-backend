import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthenticationContext } from '@nestjs/authentication';
import { AuditService } from '../audit/audit.service.js';
import { parseDateOnly } from '../common/dates.js';
import { SequenceService } from '../common/sequence.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { BillItemCategory, BillStatus } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AddItemInput, CreateBillInput, ItemDiscountInput, ListBillsQuery, PaymentInput, RefundInput } from './billing.schemas.js';
import { computeBillTotals, computeLine, computeRoomCharges, type BedStay } from './charges.js';

type Tx = Prisma.TransactionClient;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** Lines the IPD bill generates itself; "Update bill" replaces them, manual lines stay. */
const AUTO_SOURCES = ['RoomStay', 'Nursing', 'DoctorVisit', 'LabOrderItem'];

const roomTypeLabel: Record<string, string> = { GENERAL: 'General ward', SEMI_PRIVATE: 'Semi-private', PRIVATE: 'Private' };

interface NewLine {
  category: BillItemCategory;
  description: string;
  quantity: number;
  unitPrice: number;
  taxRatePercent?: number;
  discountAmount?: number;
  serviceDate?: Date;
  sourceType?: string | null;
  sourceId?: string | null;
}

const billInclude = {
  patient: { select: { id: true, uhid: true, firstName: true, lastName: true, phone: true, gender: true, dateOfBirth: true, addressLine: true, city: true } },
  admission: { select: { id: true, admissionNumber: true, admittedAt: true, dischargedAt: true, status: true } },
  items: { orderBy: [{ serviceDate: 'asc' }, { category: 'asc' }] },
  payments: { orderBy: { receivedAt: 'asc' } },
} satisfies Prisma.BillInclude;

const fmtDate = (d: string) =>
  new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));

@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sequences: SequenceService,
    private readonly audit: AuditService,
    private readonly authContext: AuthenticationContext,
  ) {}

  // ── Reading ──

  async list({ status, type, patientId, date, due }: ListBillsQuery) {
    const bills = await this.prisma.bill.findMany({
      where: {
        ...(status && { status }),
        ...(type && { type }),
        ...(patientId && { patientId }),
        ...(due && { status: { in: ['FINALIZED', 'PARTIALLY_PAID'] } }),
        ...(date && { createdAt: { gte: new Date(parseDateOnly(date).getTime() - IST_OFFSET_MS), lt: new Date(parseDateOnly(date).getTime() - IST_OFFSET_MS + 86_400_000) } }),
      },
      include: { patient: { select: { id: true, uhid: true, firstName: true, lastName: true, phone: true } }, admission: { select: { admissionNumber: true } } },
      orderBy: { createdAt: 'desc' },
      take: 300,
    });
    await this.audit.record({ action: 'READ', entityType: 'BillList', metadata: { status: status ?? null, date: date ?? null, results: bills.length } });
    return bills;
  }

  async get(id: string) {
    const bill = await this.prisma.bill.findUnique({ where: { id }, include: billInclude });
    if (!bill) throw new NotFoundException('Bill not found');
    await this.audit.record({ action: 'READ', entityType: 'Bill', entityId: id, patientId: bill.patientId });
    return bill;
  }

  serviceCharges(includeInactive = false) {
    return this.prisma.serviceCharge.findMany({ where: includeInactive ? {} : { isActive: true }, orderBy: [{ category: 'asc' }, { name: 'asc' }] });
  }

  /** Things that can still be billed for a patient: completed consultations and lab tests not on any bill. */
  async billable(patientId: string) {
    const [billedAppointments, billedLab] = await Promise.all([this.billedSourceIds('Appointment'), this.billedSourceIds('LabOrderItem')]);
    const [appointments, labItems] = await Promise.all([
      this.prisma.appointment.findMany({
        where: { patientId, status: { in: ['CHECKED_IN', 'COMPLETED'] }, id: { notIn: billedAppointments } },
        include: { doctor: { select: { fullName: true, consultationFee: true, followUpFee: true } } },
        orderBy: { date: 'desc' },
        take: 20,
      }),
      this.prisma.labOrderItem.findMany({
        where: { labOrder: { patientId, admissionId: null }, status: { not: 'CANCELLED' }, id: { notIn: billedLab } },
        include: { labTest: { select: { name: true, code: true } }, labOrder: { select: { orderNumber: true, orderedAt: true } } },
        orderBy: { labOrder: { orderedAt: 'desc' } },
        take: 50,
      }),
    ]);
    await this.audit.record({ action: 'READ', entityType: 'BillableItems', patientId, metadata: { consultations: appointments.length, labTests: labItems.length } });
    return {
      consultations: appointments.map((a) => ({
        appointmentId: a.id,
        date: a.date,
        doctorName: a.doctor.fullName,
        type: a.type,
        fee: a.type === 'FOLLOW_UP' && a.doctor.followUpFee != null ? a.doctor.followUpFee : a.doctor.consultationFee,
      })),
      labTests: labItems.map((i) => ({ labOrderItemId: i.id, orderNumber: i.labOrder.orderNumber, orderedAt: i.labOrder.orderedAt, name: i.labTest.name, price: i.price })),
    };
  }

  // ── OPD / ad-hoc bills ──

  async create(input: CreateBillInput) {
    const user = this.authContext.requireUser();
    const patient = await this.prisma.patient.findFirst({ where: { id: input.patientId, isActive: true }, select: { id: true } });
    if (!patient) throw new NotFoundException('Patient not found');
    return this.prisma.$transaction(async (tx) => {
      const bill = await tx.bill.create({
        data: {
          billNumber: await this.sequences.nextNumber('BILL', 6, tx),
          patientId: input.patientId,
          type: input.type,
          visitId: input.visitId ?? null,
          notes: input.notes ?? null,
          createdById: user.id,
        },
      });
      await this.audit.record({ action: 'CREATE', entityType: 'Bill', entityId: bill.id, patientId: input.patientId, metadata: { billNumber: bill.billNumber } }, tx);
      return bill;
    });
  }

  async addItem(billId: string, input: AddItemInput) {
    const bill = await this.requireDraft(billId);
    const line = await this.lineFor(bill.patientId, input);
    await this.prisma.$transaction(async (tx) => {
      await tx.billItem.create({ data: this.itemData(billId, line) });
      await this.recalculate(tx, billId);
    });
    await this.audit.record({ action: 'UPDATE', entityType: 'Bill', entityId: billId, patientId: bill.patientId, metadata: { change: 'add-item', kind: input.kind } });
    return this.get(billId);
  }

  async removeItem(billId: string, itemId: string) {
    const bill = await this.requireDraft(billId);
    await this.prisma.$transaction(async (tx) => {
      await this.returnStock(tx, [itemId], 'Removed from bill');
      const deleted = await tx.billItem.deleteMany({ where: { id: itemId, billId } });
      if (!deleted.count) throw new NotFoundException('Item not found on this bill');
      await this.recalculate(tx, billId);
    });
    await this.audit.record({ action: 'UPDATE', entityType: 'Bill', entityId: billId, patientId: bill.patientId, metadata: { change: 'remove-item' } });
    return this.get(billId);
  }

  async discountItem(billId: string, itemId: string, input: ItemDiscountInput) {
    const bill = await this.requireDraft(billId);
    const item = await this.prisma.billItem.findFirst({ where: { id: itemId, billId } });
    if (!item) throw new NotFoundException('Item not found on this bill');
    const totals = computeLine({ quantity: Number(item.quantity), unitPrice: item.unitPrice, discountAmount: input.discountAmount, taxRatePercent: Number(item.taxRatePercent) });
    if (input.discountAmount > totals.gross) throw new BadRequestException('Discount cannot exceed the line amount');
    await this.prisma.$transaction(async (tx) => {
      await tx.billItem.update({ where: { id: itemId }, data: { discountAmount: totals.discountAmount, taxAmount: totals.taxAmount, amount: totals.amount } });
      await this.recalculate(tx, billId);
    });
    await this.audit.record({ action: 'UPDATE', entityType: 'Bill', entityId: billId, patientId: bill.patientId, metadata: { change: 'discount', itemId, amount: input.discountAmount, reason: input.reason } });
    return this.get(billId);
  }

  // ── IPD running bill ──

  /** What the IPD bill would contain right now (nothing is saved). */
  async ipdPreview(admissionId: string) {
    const admission = await this.prisma.admission.findUnique({ where: { id: admissionId }, select: { id: true, patientId: true } });
    if (!admission) throw new NotFoundException('Admission not found');
    const autoLines = await this.ipdAutoLines(this.prisma, admissionId);
    const bill = await this.prisma.bill.findFirst({ where: { admissionId, type: 'IPD', status: { not: 'CANCELLED' } }, include: { items: true } });
    const manual = (bill?.items ?? []).filter((i) => !AUTO_SOURCES.includes(i.sourceType ?? ''));
    const lines = [
      ...autoLines.map((l) => ({ ...l, ...computeLine(l), manual: false })),
      ...manual.map((i) => ({
        category: i.category, description: i.description, quantity: Number(i.quantity), unitPrice: i.unitPrice,
        taxRatePercent: Number(i.taxRatePercent), serviceDate: i.serviceDate, gross: Math.round(Number(i.quantity) * i.unitPrice),
        discountAmount: i.discountAmount, taxAmount: i.taxAmount, amount: i.amount, manual: true,
      })),
    ];
    const totals = { subtotal: 0, discountAmount: 0, taxAmount: 0, totalAmount: 0 };
    for (const l of lines) {
      totals.subtotal += l.gross;
      totals.discountAmount += l.discountAmount;
      totals.taxAmount += l.taxAmount;
      totals.totalAmount += l.amount;
    }
    const payments = await this.prisma.payment.findMany({ where: { OR: [{ admissionId }, ...(bill ? [{ billId: bill.id }] : [])] } });
    const received = payments.reduce((sum, p) => sum + (p.type === 'REFUND' ? -p.amount : p.amount), 0);
    await this.audit.record({ action: 'READ', entityType: 'IpdBillPreview', entityId: admissionId, patientId: admission.patientId });
    return { lines, totals, received, balance: totals.totalAmount - received, bill: bill && { id: bill.id, billNumber: bill.billNumber, status: bill.status } };
  }

  /** Creates the IPD bill if needed and rewrites its automatic lines (room, nursing, doctor visits, lab). */
  async refreshIpdBill(admissionId: string) {
    const user = this.authContext.requireUser();
    const admission = await this.prisma.admission.findUnique({ where: { id: admissionId }, select: { patientId: true } });
    if (!admission) throw new NotFoundException('Admission not found');
    try {
      const billId = await this.prisma.$transaction(async (tx) => {
        let bill = await tx.bill.findFirst({ where: { admissionId, type: 'IPD', status: { not: 'CANCELLED' } } });
        if (bill && bill.status !== 'DRAFT') throw new ConflictException('The final bill for this admission is already issued');
        if (!bill) {
          bill = await tx.bill.create({
            data: { billNumber: await this.sequences.nextNumber('BILL', 6, tx), patientId: admission.patientId, type: 'IPD', admissionId, createdById: user.id },
          });
          await this.audit.record({ action: 'CREATE', entityType: 'Bill', entityId: bill.id, patientId: admission.patientId, metadata: { billNumber: bill.billNumber, type: 'IPD' } }, tx);
        }
        await tx.billItem.deleteMany({ where: { billId: bill.id, sourceType: { in: AUTO_SOURCES } } });
        const lines = await this.ipdAutoLines(tx, admissionId, bill.id);
        if (lines.length) await tx.billItem.createMany({ data: lines.map((l) => this.itemData(bill.id, l)) });
        await this.recalculate(tx, bill.id);
        return bill.id;
      });
      await this.audit.record({ action: 'UPDATE', entityType: 'Bill', entityId: billId, patientId: admission.patientId, metadata: { change: 'refresh-ipd' } });
      return this.get(billId);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('The bill is being updated by someone else. Try again.');
      }
      throw error;
    }
  }

  // ── Finalize, pay, refund, cancel ──

  async finalize(billId: string) {
    const bill = await this.requireDraft(billId);
    if (bill.type === 'IPD') {
      const admission = await this.prisma.admission.findUnique({ where: { id: bill.admissionId! }, select: { status: true } });
      if (admission?.status === 'ADMITTED') throw new ConflictException('Discharge the patient before issuing the final bill');
      await this.refreshIpdBill(bill.admissionId!); // bring room days etc. up to the discharge time
    }
    await this.prisma.$transaction(async (tx) => {
      const count = await tx.billItem.count({ where: { billId } });
      if (!count) throw new BadRequestException('Add at least one item before finalizing');
      if (bill.type === 'IPD') {
        // Advances paid during the stay now count towards this bill.
        await tx.payment.updateMany({ where: { admissionId: bill.admissionId, billId: null }, data: { billId } });
      }
      const fresh = await this.recalculate(tx, billId);
      const paid = await this.paidOn(tx, billId);
      await tx.bill.update({ where: { id: billId }, data: { finalizedAt: new Date(), paidAmount: paid, status: statusFor(fresh.totalAmount, paid) } });
    });
    await this.audit.record({ action: 'UPDATE', entityType: 'Bill', entityId: billId, patientId: bill.patientId, metadata: { change: 'finalize' } });
    return this.get(billId);
  }

  async collectPayment(input: PaymentInput) {
    const user = this.authContext.requireUser();
    return this.prisma.$transaction(async (tx) => {
      let patientId: string;
      let type: 'PAYMENT' | 'ADVANCE' = 'PAYMENT';
      if (input.billId) {
        const bill = await tx.bill.findUnique({ where: { id: input.billId } });
        if (!bill) throw new NotFoundException('Bill not found');
        if (bill.status === 'DRAFT') throw new ConflictException('Finalize the bill before taking payment');
        if (bill.status === 'CANCELLED') throw new ConflictException('This bill is cancelled');
        const due = bill.totalAmount - (await this.paidOn(tx, bill.id));
        if (due <= 0) throw new ConflictException('This bill is already fully paid');
        if (input.amount > due) throw new BadRequestException(`Amount is more than the balance due (₹${(due / 100).toFixed(2)})`);
        patientId = bill.patientId;
      } else {
        const admission = await tx.admission.findUnique({ where: { id: input.admissionId! }, select: { patientId: true, status: true } });
        if (!admission) throw new NotFoundException('Admission not found');
        const finalBill = await tx.bill.findFirst({ where: { admissionId: input.admissionId, type: 'IPD', status: { in: ['FINALIZED', 'PARTIALLY_PAID', 'PAID'] } } });
        if (finalBill) throw new ConflictException('The final bill is issued: take the payment against the bill');
        patientId = admission.patientId;
        type = 'ADVANCE';
      }
      const payment = await tx.payment.create({
        data: {
          receiptNumber: await this.sequences.nextNumber('RCPT', 6, tx),
          patientId,
          billId: input.billId ?? null,
          admissionId: input.admissionId ?? null,
          type,
          mode: input.mode,
          amount: input.amount,
          referenceNumber: input.referenceNumber ?? null,
          notes: input.notes ?? null,
          receivedById: user.id,
        },
      });
      if (input.billId) await this.updatePaid(tx, input.billId);
      await this.audit.record({ action: 'CREATE', entityType: 'Payment', entityId: payment.id, patientId, metadata: { receipt: payment.receiptNumber, amount: payment.amount, mode: payment.mode, type } }, tx);
      return payment;
    });
  }

  async refund(billId: string, input: RefundInput) {
    const user = this.authContext.requireUser();
    return this.prisma.$transaction(async (tx) => {
      const bill = await tx.bill.findUnique({ where: { id: billId } });
      if (!bill) throw new NotFoundException('Bill not found');
      const paid = await this.paidOn(tx, billId);
      if (input.amount > paid) throw new BadRequestException('Refund cannot be more than the amount received');
      const payment = await tx.payment.create({
        data: {
          receiptNumber: await this.sequences.nextNumber('RCPT', 6, tx),
          patientId: bill.patientId,
          billId,
          admissionId: bill.admissionId,
          type: 'REFUND',
          mode: input.mode,
          amount: input.amount,
          referenceNumber: input.referenceNumber ?? null,
          notes: input.reason,
          receivedById: user.id,
        },
      });
      await this.updatePaid(tx, billId);
      await this.audit.record({ action: 'CREATE', entityType: 'Payment', entityId: payment.id, patientId: bill.patientId, metadata: { receipt: payment.receiptNumber, refund: input.amount, reason: input.reason } }, tx);
      return payment;
    });
  }

  async cancel(billId: string, reason: string) {
    const bill = await this.prisma.bill.findUnique({ where: { id: billId } });
    if (!bill) throw new NotFoundException('Bill not found');
    if (bill.status === 'CANCELLED') throw new ConflictException('Already cancelled');
    const paid = await this.paidOn(this.prisma, billId);
    if (paid !== 0) throw new ConflictException('Refund the money received before cancelling this bill');
    await this.prisma.$transaction(async (tx) => {
      // Unlink advances (they belong to the admission again) so a new IPD bill can use them.
      await tx.payment.updateMany({ where: { billId, type: 'ADVANCE' }, data: { billId: null } });
      const medicineItems = await tx.billItem.findMany({ where: { billId, sourceType: 'Medicine' }, select: { id: true } });
      await this.returnStock(tx, medicineItems.map((i) => i.id), `Bill ${bill.billNumber} cancelled`);
      await tx.bill.update({ where: { id: billId }, data: { status: 'CANCELLED', notes: [bill.notes, `Cancelled: ${reason}`].filter(Boolean).join('\n') } });
    });
    await this.audit.record({ action: 'UPDATE', entityType: 'Bill', entityId: billId, patientId: bill.patientId, metadata: { change: 'cancel', reason } });
    return this.get(billId);
  }

  // ── Used by the pharmacy ──

  /**
   * The bill dispensed medicines go on: the admission's draft IPD bill (created if needed),
   * or a new pharmacy bill for out-patients.
   */
  async draftBillForDispensing(tx: Tx, patientId: string, admissionId: string | null) {
    const user = this.authContext.requireUser();
    if (admissionId) {
      const existing = await tx.bill.findFirst({ where: { admissionId, type: 'IPD', status: { not: 'CANCELLED' } } });
      if (existing && existing.status !== 'DRAFT') throw new ConflictException('The final bill for this admission is already issued');
      if (existing) return existing;
      return tx.bill.create({ data: { billNumber: await this.sequences.nextNumber('BILL', 6, tx), patientId, type: 'IPD', admissionId, createdById: user.id } });
    }
    return tx.bill.create({ data: { billNumber: await this.sequences.nextNumber('BILL', 6, tx), patientId, type: 'PHARMACY', createdById: user.id } });
  }

  async addMedicineLine(tx: Tx, billId: string, line: { description: string; quantity: number; unitPrice: number; taxRatePercent: number; medicineId: string }) {
    const item = await tx.billItem.create({
      data: this.itemData(billId, { category: 'MEDICINE', description: line.description, quantity: line.quantity, unitPrice: line.unitPrice, taxRatePercent: line.taxRatePercent, sourceType: 'Medicine', sourceId: line.medicineId }),
    });
    await this.recalculate(tx, billId);
    return item;
  }

  /** Puts dispensed units back into the batches they came from. */
  private async returnStock(tx: Tx, billItemIds: string[], note: string) {
    if (!billItemIds.length) return;
    const userId = this.authContext.user?.id ?? null;
    const moves = await tx.stockMovement.findMany({ where: { referenceId: { in: billItemIds }, reason: 'DISPENSE' } });
    for (const m of moves) {
      await tx.medicineBatch.update({ where: { id: m.batchId }, data: { quantity: { increment: -m.change } } });
      await tx.stockMovement.create({ data: { batchId: m.batchId, change: -m.change, reason: 'RETURN', note, referenceId: m.referenceId, userId } });
    }
  }

  // ── helpers ──

  private async requireDraft(billId: string) {
    const bill = await this.prisma.bill.findUnique({ where: { id: billId } });
    if (!bill) throw new NotFoundException('Bill not found');
    if (bill.status !== 'DRAFT') throw new ConflictException('This bill is already finalized and cannot be changed');
    return bill;
  }

  private async billedSourceIds(sourceType: string, excludeBillId?: string) {
    const items = await this.prisma.billItem.findMany({
      where: { sourceType, sourceId: { not: null }, bill: { status: { not: 'CANCELLED' }, ...(excludeBillId && { id: { not: excludeBillId } }) } },
      select: { sourceId: true },
    });
    return items.map((i) => i.sourceId!);
  }

  private async lineFor(patientId: string, input: AddItemInput): Promise<NewLine> {
    switch (input.kind) {
      case 'service': {
        const s = await this.prisma.serviceCharge.findFirst({ where: { id: input.serviceChargeId, isActive: true } });
        if (!s) throw new NotFoundException('Service not found');
        const category: BillItemCategory = s.category === 'CONSUMABLE' ? 'OTHER' : s.category;
        return { category, description: s.name, quantity: input.quantity, unitPrice: s.price, taxRatePercent: Number(s.gstRatePercent), sourceType: 'ServiceCharge', sourceId: s.id };
      }
      case 'lab': {
        const item = await this.prisma.labOrderItem.findUnique({ where: { id: input.labOrderItemId }, include: { labOrder: true, labTest: true } });
        if (!item || item.labOrder.patientId !== patientId) throw new NotFoundException('Lab test not found for this patient');
        if (item.status === 'CANCELLED') throw new ConflictException('This test was cancelled');
        if ((await this.billedSourceIds('LabOrderItem')).includes(item.id)) throw new ConflictException('This test is already billed');
        return { category: 'LAB_TEST', description: `${item.labTest.name} (${item.labOrder.orderNumber})`, quantity: 1, unitPrice: item.price, serviceDate: item.labOrder.orderedAt, sourceType: 'LabOrderItem', sourceId: item.id };
      }
      case 'consultation': {
        const a = await this.prisma.appointment.findUnique({ where: { id: input.appointmentId }, include: { doctor: true } });
        if (!a || a.patientId !== patientId) throw new NotFoundException('Appointment not found for this patient');
        if (!['CHECKED_IN', 'COMPLETED'].includes(a.status)) throw new ConflictException('Only attended appointments can be billed');
        if ((await this.billedSourceIds('Appointment')).includes(a.id)) throw new ConflictException('This consultation is already billed');
        const followUp = a.type === 'FOLLOW_UP' && a.doctor.followUpFee != null;
        return {
          category: 'CONSULTATION',
          description: `${followUp ? 'Follow-up consultation' : 'Consultation'} — ${a.doctor.fullName} (${fmtDate(a.date.toISOString().slice(0, 10))})`,
          quantity: 1,
          unitPrice: followUp ? a.doctor.followUpFee! : a.doctor.consultationFee,
          serviceDate: a.date,
          sourceType: 'Appointment',
          sourceId: a.id,
        };
      }
      case 'custom':
        return { category: input.category, description: input.description, quantity: input.quantity, unitPrice: input.unitPrice, taxRatePercent: input.taxRatePercent };
    }
  }

  /** Room days, nursing, doctor rounds and lab tests of an admission, priced from their snapshots. */
  private async ipdAutoLines(db: Tx | PrismaService, admissionId: string, ownBillId?: string): Promise<NewLine[]> {
    const admission = await db.admission.findUniqueOrThrow({
      where: { id: admissionId },
      include: {
        bedAssignments: { include: { bed: { select: { bedNumber: true, room: { select: { type: true } } } } } },
        doctorVisits: { include: { doctor: { select: { id: true, fullName: true } } }, orderBy: { visitedAt: 'asc' } },
        labOrders: { include: { items: { where: { status: { not: 'CANCELLED' } }, include: { labTest: { select: { name: true } } } } } },
      },
    });
    const endAt = admission.dischargedAt ?? new Date();
    const stays: BedStay[] = admission.bedAssignments.map((a) => ({
      id: a.id,
      label: `${roomTypeLabel[a.bed.room.type]} bed ${a.bed.bedNumber}`,
      assignedAt: a.assignedAt,
      releasedAt: a.releasedAt,
      dailyCharge: a.dailyCharge,
      nursingChargePerDay: a.nursingChargePerDay,
    }));
    const lines: NewLine[] = [];
    for (const r of computeRoomCharges(stays, admission.admittedAt, endAt)) {
      const period = r.fromDate === r.toDate ? fmtDate(r.fromDate) : `${fmtDate(r.fromDate)} – ${fmtDate(r.toDate)}`;
      lines.push({ category: 'ROOM', description: `${r.label} (${period})`, quantity: r.days, unitPrice: r.dailyCharge, serviceDate: parseDateOnly(r.fromDate), sourceType: 'RoomStay', sourceId: r.stayId });
      if (r.nursingChargePerDay > 0) {
        lines.push({ category: 'NURSING', description: `Nursing charges (${period})`, quantity: r.days, unitPrice: r.nursingChargePerDay, serviceDate: parseDateOnly(r.fromDate), sourceType: 'Nursing', sourceId: r.stayId });
      }
    }
    const visitGroups = new Map<string, { name: string; fee: number; count: number; first: Date }>();
    for (const v of admission.doctorVisits) {
      const key = `${v.doctor.id}:${v.fee}`;
      const g = visitGroups.get(key) ?? { name: v.doctor.fullName, fee: v.fee, count: 0, first: v.visitedAt };
      g.count++;
      visitGroups.set(key, g);
    }
    for (const g of visitGroups.values()) {
      lines.push({ category: 'DOCTOR_VISIT', description: `Doctor visits — ${g.name}`, quantity: g.count, unitPrice: g.fee, serviceDate: g.first, sourceType: 'DoctorVisit', sourceId: null });
    }
    // Lab tests of this admission that are not already on another (OPD) bill.
    const billedElsewhere = new Set(await this.billedSourceIds('LabOrderItem', ownBillId));
    for (const order of admission.labOrders) {
      for (const item of order.items) {
        if (billedElsewhere.has(item.id)) continue;
        lines.push({ category: 'LAB_TEST', description: `${item.labTest.name} (${order.orderNumber})`, quantity: 1, unitPrice: item.price, serviceDate: order.orderedAt, sourceType: 'LabOrderItem', sourceId: item.id });
      }
    }
    return lines;
  }

  private itemData(billId: string, line: NewLine): Prisma.BillItemCreateManyInput {
    const t = computeLine(line);
    return {
      billId,
      category: line.category,
      description: line.description,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      taxRatePercent: line.taxRatePercent ?? 0,
      discountAmount: t.discountAmount,
      taxAmount: t.taxAmount,
      amount: t.amount,
      serviceDate: line.serviceDate ?? new Date(),
      sourceType: line.sourceType ?? null,
      sourceId: line.sourceId ?? null,
    };
  }

  /** Re-adds the bill's lines into its totals. */
  private async recalculate(tx: Tx, billId: string) {
    const items = await tx.billItem.findMany({ where: { billId } });
    const totals = computeBillTotals(
      items.map((i) => ({ quantity: Number(i.quantity), unitPrice: i.unitPrice, discountAmount: i.discountAmount, taxRatePercent: Number(i.taxRatePercent) })),
    );
    await tx.bill.update({ where: { id: billId }, data: totals });
    return totals;
  }

  private async paidOn(db: Tx | PrismaService, billId: string) {
    const payments = await db.payment.findMany({ where: { billId }, select: { type: true, amount: true } });
    return payments.reduce((sum, p) => sum + (p.type === 'REFUND' ? -p.amount : p.amount), 0);
  }

  private async updatePaid(tx: Tx, billId: string) {
    const bill = await tx.bill.findUniqueOrThrow({ where: { id: billId } });
    const paid = await this.paidOn(tx, billId);
    const status: BillStatus = bill.status === 'DRAFT' || bill.status === 'CANCELLED' ? bill.status : statusFor(bill.totalAmount, paid);
    await tx.bill.update({ where: { id: billId }, data: { paidAmount: paid, status } });
  }
}

export function statusFor(total: number, paid: number): BillStatus {
  if (paid >= total) return 'PAID';
  if (paid > 0) return 'PARTIALLY_PAID';
  return 'FINALIZED';
}
