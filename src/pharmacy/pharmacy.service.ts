import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthenticationContext } from '@nestjs/authentication';
import { AuditService } from '../audit/audit.service.js';
import { BillingService } from '../billing/billing.service.js';
import { istToday, parseDateOnly } from '../common/dates.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { findAllergyWarnings } from './allergy-check.js';
import type { AdjustStockInput, CreateMedicineInput, CreatePrescriptionInput, DispenseInput, ReceiveStockInput, UpdateMedicineInput } from './pharmacy.schemas.js';

const EXPIRY_WARNING_DAYS = 60;

const prescriptionInclude = {
  patient: { select: { id: true, uhid: true, firstName: true, lastName: true, gender: true, dateOfBirth: true, phone: true } },
  doctor: { select: { id: true, fullName: true, qualification: true, registrationNumber: true, specialty: { select: { name: true } } } },
  admission: { select: { id: true, admissionNumber: true, status: true } },
  items: { include: { medicine: { select: { id: true, name: true, strength: true, unitPrice: true } } } },
} satisfies Prisma.PrescriptionInclude;

/** Name plus strength, unless the name already carries the strength ("Amoxicillin 500" + "500 mg"). */
export function medicineLabel(name: string, strength: string | null): string {
  if (!strength) return name;
  const number = strength.match(/d+(.d+)?/)?.[0];
  return number && name.includes(number) ? name : `${name} ${strength}`;
}

const fmtExpiry = (d: Date) => d.toISOString().slice(0, 7).split('-').reverse().join('/'); // MM/YYYY

@Injectable()
export class PharmacyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    private readonly audit: AuditService,
    private readonly authContext: AuthenticationContext,
  ) {}

  // ── Medicines & stock ──

  async medicines(q: string | undefined, includeInactive: boolean) {
    const today = parseDateOnly(istToday());
    const medicines = await this.prisma.medicine.findMany({
      where: {
        ...(includeInactive ? {} : { isActive: true }),
        ...(q && { OR: [{ name: { contains: q, mode: 'insensitive' } }, { genericName: { contains: q, mode: 'insensitive' } }] }),
      },
      include: { batches: { where: { quantity: { gt: 0 } }, orderBy: { expiryDate: 'asc' } } },
      orderBy: { name: 'asc' },
      take: 300,
    });
    return medicines.map(({ batches, ...m }) => {
      const usable = batches.filter((b) => b.expiryDate >= today);
      return {
        ...m,
        stock: usable.reduce((s, b) => s + b.quantity, 0),
        expiredStock: batches.filter((b) => b.expiryDate < today).reduce((s, b) => s + b.quantity, 0),
        nextExpiry: usable[0]?.expiryDate ?? null,
        batches,
      };
    });
  }

  async createMedicine(input: CreateMedicineInput) {
    const medicine = await this.prisma.medicine.create({ data: input });
    await this.audit.record({ action: 'CREATE', entityType: 'Medicine', entityId: medicine.id, metadata: { name: medicine.name, price: medicine.unitPrice } });
    return medicine;
  }

  async updateMedicine(id: string, input: UpdateMedicineInput) {
    const medicine = await this.prisma.medicine.update({ where: { id }, data: input });
    await this.audit.record({ action: 'UPDATE', entityType: 'Medicine', entityId: id, metadata: { fields: Object.keys(input) } });
    return medicine;
  }

  async receiveStock(medicineId: string, input: ReceiveStockInput) {
    const userId = this.authContext.requireUser().id;
    if (!(await this.prisma.medicine.count({ where: { id: medicineId } }))) throw new NotFoundException('Medicine not found');
    const expiryDate = parseDateOnly(input.expiryDate);
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.medicineBatch.findUnique({ where: { medicineId_batchNumber: { medicineId, batchNumber: input.batchNumber } } });
      if (existing && existing.expiryDate.getTime() !== expiryDate.getTime()) {
        throw new ConflictException('This batch number is already recorded with a different expiry date');
      }
      const batch = existing
        ? await tx.medicineBatch.update({ where: { id: existing.id }, data: { quantity: { increment: input.quantity } } })
        : await tx.medicineBatch.create({ data: { medicineId, batchNumber: input.batchNumber, expiryDate, quantity: input.quantity, purchasePrice: input.purchasePrice ?? null } });
      await tx.stockMovement.create({ data: { batchId: batch.id, change: input.quantity, reason: 'PURCHASE', userId } });
      await this.audit.record({ action: 'CREATE', entityType: 'StockReceipt', entityId: batch.id, metadata: { batch: batch.batchNumber, quantity: input.quantity } }, tx);
      return batch;
    });
  }

  async adjustStock(batchId: string, input: AdjustStockInput) {
    const userId = this.authContext.requireUser().id;
    const batch = await this.prisma.medicineBatch.findUnique({ where: { id: batchId } });
    if (!batch) throw new NotFoundException('Batch not found');
    if (batch.quantity + input.change < 0) throw new BadRequestException(`Only ${batch.quantity} units are in this batch`);
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.medicineBatch.update({ where: { id: batchId }, data: { quantity: { increment: input.change } } });
      await tx.stockMovement.create({ data: { batchId, change: input.change, reason: input.reason, note: input.note, userId } });
      await this.audit.record({ action: 'UPDATE', entityType: 'MedicineBatch', entityId: batchId, metadata: { change: input.change, reason: input.reason, note: input.note } }, tx);
      return updated;
    });
  }

  /** Low stock, batches expiring within 60 days, and expired batches still on the shelf. */
  async alerts() {
    const today = parseDateOnly(istToday());
    const soon = parseDateOnly(istToday(EXPIRY_WARNING_DAYS));
    const [medicines, expiring, expired] = await Promise.all([
      this.medicines(undefined, false),
      this.prisma.medicineBatch.findMany({ where: { quantity: { gt: 0 }, expiryDate: { gte: today, lte: soon } }, include: { medicine: { select: { name: true } } }, orderBy: { expiryDate: 'asc' } }),
      this.prisma.medicineBatch.findMany({ where: { quantity: { gt: 0 }, expiryDate: { lt: today } }, include: { medicine: { select: { name: true } } }, orderBy: { expiryDate: 'asc' } }),
    ]);
    return {
      lowStock: medicines.filter((m) => m.stock < m.reorderLevel).map((m) => ({ id: m.id, name: m.name, strength: m.strength, stock: m.stock, reorderLevel: m.reorderLevel })),
      expiringSoon: expiring,
      expired,
    };
  }

  // ── Dispensing ──

  /**
   * Takes stock from the earliest-expiring usable batches (never expired ones), records each movement,
   * and puts the medicines on the bill: the admission's IPD bill, or a new pharmacy bill.
   */
  async dispense(input: DispenseInput) {
    const userId = this.authContext.requireUser().id;
    const patient = await this.prisma.patient.findFirst({ where: { id: input.patientId, isActive: true }, select: { id: true } });
    if (!patient) throw new NotFoundException('Patient not found');
    if (input.admissionId) {
      const admission = await this.prisma.admission.findUnique({ where: { id: input.admissionId }, select: { patientId: true } });
      if (admission?.patientId !== input.patientId) throw new BadRequestException('The admission belongs to another patient');
    }
    const today = parseDateOnly(istToday());

    const result = await this.prisma.$transaction(async (tx) => {
      const bill = await this.billing.draftBillForDispensing(tx, input.patientId, input.admissionId ?? null);
      for (const line of input.items) {
        const medicine = await tx.medicine.findFirst({ where: { id: line.medicineId, isActive: true } });
        if (!medicine) throw new NotFoundException('Medicine not found');
        const batches = await tx.medicineBatch.findMany({ where: { medicineId: medicine.id, quantity: { gt: 0 }, expiryDate: { gte: today } }, orderBy: [{ expiryDate: 'asc' }, { receivedAt: 'asc' }] });
        const available = batches.reduce((s, b) => s + b.quantity, 0);
        if (available < line.quantity) throw new ConflictException(`Only ${available} unit(s) of ${medicine.name} are in stock`);

        // Allocate first-expiry-first-out.
        let remaining = line.quantity;
        const picks: { batchId: string; batchNumber: string; expiry: Date; take: number }[] = [];
        for (const b of batches) {
          if (remaining === 0) break;
          const take = Math.min(b.quantity, remaining);
          picks.push({ batchId: b.id, batchNumber: b.batchNumber, expiry: b.expiryDate, take });
          remaining -= take;
        }
        const item = await this.billing.addMedicineLine(tx, bill.id, {
          description: `${medicineLabel(medicine.name, medicine.strength)} (Batch ${picks.map((p) => `${p.batchNumber} exp ${fmtExpiry(p.expiry)}`).join(', ')})`,
          quantity: line.quantity,
          unitPrice: medicine.unitPrice,
          taxRatePercent: Number(medicine.gstRatePercent),
          medicineId: medicine.id,
        });
        for (const p of picks) {
          // Conditional decrement: fails if someone else took the stock meanwhile.
          const updated = await tx.medicineBatch.updateMany({ where: { id: p.batchId, quantity: { gte: p.take } }, data: { quantity: { decrement: p.take } } });
          if (!updated.count) throw new ConflictException('Stock changed while dispensing. Please try again.');
          await tx.stockMovement.create({ data: { batchId: p.batchId, change: -p.take, reason: 'DISPENSE', referenceId: item.id, userId } });
        }
        if (line.prescriptionItemId) {
          await tx.prescriptionItem.updateMany({ where: { id: line.prescriptionItemId, prescription: { patientId: input.patientId } }, data: { dispensedQuantity: { increment: line.quantity } } });
        }
      }
      await this.audit.record({ action: 'CREATE', entityType: 'Dispense', entityId: bill.id, patientId: input.patientId, metadata: { items: input.items.length, prescriptionId: input.prescriptionId ?? null } }, tx);
      return { billId: bill.id, billNumber: bill.billNumber, billType: bill.type };
    });
    return result;
  }

  // ── Prescriptions ──

  async createPrescription(input: CreatePrescriptionInput) {
    const user = this.authContext.requireUser();
    if (!user.doctorId) throw new ForbiddenException('Only a doctor with a doctor profile can prescribe');
    const patient = await this.prisma.patient.findFirst({
      where: { id: input.patientId, isActive: true },
      select: { id: true, allergies: { where: { isActive: true }, select: { allergen: true, type: true, severity: true } } },
    });
    if (!patient) throw new NotFoundException('Patient not found');

    const medicineIds = input.items.map((i) => i.medicineId).filter((x): x is string => !!x);
    const medicines = new Map((await this.prisma.medicine.findMany({ where: { id: { in: medicineIds } } })).map((m) => [m.id, m]));
    const warnings = findAllergyWarnings(
      input.items.map((i) => ({ medicineName: i.medicineName, genericName: i.medicineId ? medicines.get(i.medicineId)?.genericName : null })),
      patient.allergies,
    );
    if (warnings.length && !input.acknowledgeAllergyWarnings) {
      throw new ConflictException({ statusCode: 409, errorCode: 'allergy_warning', message: 'Possible allergy clash. Review and confirm to prescribe anyway.', warnings });
    }

    let visitId = input.visitId ?? null;
    if (!visitId && input.appointmentId) {
      visitId = (await this.prisma.visit.findUnique({ where: { appointmentId: input.appointmentId }, select: { id: true } }))?.id ?? null;
    }
    const prescription = await this.prisma.$transaction(async (tx) => {
      const created = await tx.prescription.create({
        data: {
          patientId: input.patientId,
          doctorId: user.doctorId!,
          visitId,
          admissionId: input.admissionId ?? null,
          notes: input.notes ?? null,
          items: {
            create: input.items.map((i) => ({
              medicineId: i.medicineId ?? null,
              medicineName: i.medicineName,
              dosage: i.dosage ?? null,
              frequency: i.frequency ?? null,
              durationDays: i.durationDays ?? null,
              quantity: i.quantity ?? null,
              instructions: i.instructions ?? null,
            })),
          },
        },
        include: prescriptionInclude,
      });
      await this.audit.record(
        { action: 'CREATE', entityType: 'Prescription', entityId: created.id, patientId: input.patientId, metadata: { items: input.items.length, allergyWarningsOverridden: warnings.length ? warnings : null } as Prisma.InputJsonValue },
        tx,
      );
      return created;
    });
    return { ...prescription, allergyWarnings: warnings };
  }

  async prescriptions(patientId: string | undefined, pending: boolean) {
    const since = new Date(Date.now() - 7 * 86_400_000);
    const list = await this.prisma.prescription.findMany({
      where: { ...(patientId && { patientId }), ...(pending && { createdAt: { gte: since } }) },
      include: prescriptionInclude,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const result = pending ? list.filter((p) => p.items.some((i) => i.medicineId && (i.quantity ?? 0) > i.dispensedQuantity)) : list;
    await this.audit.record({ action: 'READ', entityType: 'PrescriptionList', patientId: patientId ?? null, metadata: { pending, results: result.length } });
    return result;
  }

  async prescription(id: string) {
    const p = await this.prisma.prescription.findUnique({ where: { id }, include: { ...prescriptionInclude, patient: { select: { ...prescriptionInclude.patient.select, allergies: { where: { isActive: true }, select: { allergen: true, severity: true } } } } } });
    if (!p) throw new NotFoundException('Prescription not found');
    await this.audit.record({ action: 'READ', entityType: 'Prescription', entityId: id, patientId: p.patientId });
    return p;
  }
}
