import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthenticationContext } from '@nestjs/authentication';
import { AuditService } from '../audit/audit.service.js';
import { SequenceService } from '../common/sequence.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AdmitInput, BedStatusInput, ClinicalInput, DischargeInput, DoctorVisitInput, ListAdmissionsQuery, TransferInput } from './admissions.schemas.js';

const patientSelect = { id: true, uhid: true, firstName: true, lastName: true, gender: true, dateOfBirth: true, phone: true } as const;

export const roomLabel: Record<string, string> = { GENERAL: 'General ward', SEMI_PRIVATE: 'Semi-private', PRIVATE: 'Private' };

@Injectable()
export class AdmissionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sequences: SequenceService,
    private readonly audit: AuditService,
    private readonly authContext: AuthenticationContext,
  ) {}

  /** Rooms → beds → who is in each bed right now. */
  async bedBoard() {
    const rooms = await this.prisma.room.findMany({
      where: { isActive: true },
      orderBy: { roomNumber: 'asc' },
      include: {
        beds: {
          orderBy: { bedNumber: 'asc' },
          include: {
            assignments: {
              where: { releasedAt: null },
              select: {
                assignedAt: true,
                admission: { select: { id: true, admissionNumber: true, admittedAt: true, patient: { select: patientSelect }, admittingDoctor: { select: { fullName: true } } } },
              },
            },
          },
        },
      },
    });
    await this.audit.record({ action: 'READ', entityType: 'BedBoard' });
    return rooms.map(({ beds, ...room }) => ({
      ...room,
      beds: beds.map(({ assignments, ...bed }) => ({ ...bed, current: assignments[0]?.admission ?? null })),
    }));
  }

  async list({ status, patientId }: ListAdmissionsQuery) {
    const items = await this.prisma.admission.findMany({
      where: { ...(status && { status }), ...(patientId && { patientId }) },
      orderBy: { admittedAt: 'desc' },
      take: 200,
      include: {
        patient: { select: patientSelect },
        admittingDoctor: { select: { id: true, fullName: true } },
        bedAssignments: { where: { releasedAt: null }, select: { bed: { select: { bedNumber: true, room: { select: { roomNumber: true, type: true } } } } } },
      },
    });
    await this.audit.record({ action: 'READ', entityType: 'AdmissionList', metadata: { status: status ?? null, results: items.length } });
    return items.map(({ bedAssignments, ...a }) => ({ ...a, currentBed: bedAssignments[0]?.bed ?? null }));
  }

  async get(id: string) {
    const admission = await this.prisma.admission.findUnique({
      where: { id },
      include: {
        patient: { select: { ...patientSelect, bloodGroup: true, allergies: { where: { isActive: true }, select: { allergen: true, severity: true } } } },
        admittingDoctor: { select: { id: true, fullName: true, specialty: { select: { name: true } } } },
        bedAssignments: { orderBy: { assignedAt: 'asc' }, include: { bed: { select: { id: true, bedNumber: true, room: { select: { roomNumber: true, type: true } } } } } },
        doctorVisits: { orderBy: { visitedAt: 'desc' }, include: { doctor: { select: { id: true, fullName: true } } } },
        payments: { orderBy: { receivedAt: 'asc' } },
        bills: { where: { status: { not: 'CANCELLED' } }, select: { id: true, billNumber: true, status: true, totalAmount: true, paidAmount: true } },
      },
    });
    if (!admission) throw new NotFoundException('Admission not found');
    await this.audit.record({ action: 'READ', entityType: 'Admission', entityId: id, patientId: admission.patientId });
    return admission;
  }

  async admit(input: AdmitInput) {
    const userId = this.authContext.requireUser().id;
    try {
      return await this.prisma.$transaction(async (tx) => {
        const patient = await tx.patient.findFirst({ where: { id: input.patientId, isActive: true }, select: { id: true } });
        if (!patient) throw new NotFoundException('Patient not found');
        const doctor = await tx.doctor.findFirst({ where: { id: input.admittingDoctorId, isActive: true }, select: { id: true } });
        if (!doctor) throw new NotFoundException('Doctor not found');
        const bed = await this.claimBed(tx, input.bedId);

        const admission = await tx.admission.create({
          data: {
            admissionNumber: await this.sequences.nextNumber('IPD', 4, tx),
            patientId: input.patientId,
            admittingDoctorId: input.admittingDoctorId,
            reason: input.reason ?? null,
            provisionalDiagnosis: input.provisionalDiagnosis ?? null,
            createdById: userId,
            bedAssignments: {
              create: { bedId: bed.id, dailyCharge: bed.room.dailyCharge, nursingChargePerDay: bed.room.nursingChargePerDay, reason: 'Admission' },
            },
          },
        });
        if (input.advanceAmount && input.advanceAmount > 0) {
          await tx.payment.create({
            data: {
              receiptNumber: await this.sequences.nextNumber('RCPT', 6, tx),
              patientId: input.patientId,
              admissionId: admission.id,
              type: 'ADVANCE',
              mode: input.advanceMode!,
              amount: input.advanceAmount,
              referenceNumber: input.advanceReference ?? null,
              receivedById: userId,
              notes: 'Advance deposit at admission',
            },
          });
        }
        await this.audit.record({ action: 'CREATE', entityType: 'Admission', entityId: admission.id, patientId: input.patientId, metadata: { bed: bed.bedNumber } }, tx);
        return admission;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('This patient is already admitted, or the bed was just taken.');
      }
      throw error;
    }
  }

  async transfer(id: string, input: TransferInput) {
    const admission = await this.requireAdmitted(id);
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.bedAssignment.findFirst({ where: { admissionId: id, releasedAt: null } });
      if (current?.bedId === input.bedId) throw new BadRequestException('The patient is already in this bed');
      const bed = await this.claimBed(tx, input.bedId);
      const now = new Date();
      if (current) {
        await tx.bedAssignment.update({ where: { id: current.id }, data: { releasedAt: now } });
        await tx.bed.update({ where: { id: current.bedId }, data: { status: 'AVAILABLE' } });
      }
      await tx.bedAssignment.create({
        data: { admissionId: id, bedId: bed.id, assignedAt: now, dailyCharge: bed.room.dailyCharge, nursingChargePerDay: bed.room.nursingChargePerDay, reason: input.reason ?? 'Transfer' },
      });
      await this.audit.record({ action: 'UPDATE', entityType: 'Admission', entityId: id, patientId: admission.patientId, metadata: { change: 'transfer', to: bed.bedNumber } }, tx);
      return { ok: true };
    });
  }

  async recordDoctorVisit(id: string, input: DoctorVisitInput) {
    const admission = await this.requireAdmitted(id);
    const user = this.authContext.requireUser();
    const doctorId = user.role === 'DOCTOR' ? user.doctorId : input.doctorId;
    if (!doctorId) throw new BadRequestException('Choose the doctor who visited');
    const doctor = await this.prisma.doctor.findUnique({ where: { id: doctorId }, select: { ipVisitFee: true } });
    if (!doctor) throw new NotFoundException('Doctor not found');
    const visit = await this.prisma.doctorVisit.create({ data: { admissionId: id, doctorId, fee: doctor.ipVisitFee, notes: input.notes ?? null } });
    await this.audit.record({ action: 'CREATE', entityType: 'DoctorVisit', entityId: visit.id, patientId: admission.patientId });
    return visit;
  }

  async updateClinical(id: string, input: ClinicalInput) {
    const admission = await this.prisma.admission.findUnique({ where: { id }, select: { patientId: true } });
    if (!admission) throw new NotFoundException('Admission not found');
    const updated = await this.prisma.admission.update({ where: { id }, data: input });
    await this.audit.record({ action: 'UPDATE', entityType: 'Admission', entityId: id, patientId: admission.patientId, metadata: { fields: Object.keys(input) } });
    return updated;
  }

  async discharge(id: string, input: DischargeInput) {
    const admission = await this.requireAdmitted(id);
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const result = await tx.admission.updateMany({
        where: { id, status: 'ADMITTED' },
        data: {
          status: 'DISCHARGED',
          dischargedAt: now,
          dischargeType: input.dischargeType,
          ...(input.finalDiagnosis !== undefined && { finalDiagnosis: input.finalDiagnosis }),
          ...(input.dischargeSummary !== undefined && { dischargeSummary: input.dischargeSummary }),
        },
      });
      if (result.count === 0) throw new ConflictException('This admission was just changed by someone else');
      const open = await tx.bedAssignment.findMany({ where: { admissionId: id, releasedAt: null } });
      for (const a of open) {
        await tx.bedAssignment.update({ where: { id: a.id }, data: { releasedAt: now } });
        await tx.bed.update({ where: { id: a.bedId }, data: { status: 'AVAILABLE' } });
      }
      await this.audit.record({ action: 'UPDATE', entityType: 'Admission', entityId: id, patientId: admission.patientId, metadata: { change: 'discharge', type: input.dischargeType } }, tx);
      return { ok: true };
    });
  }

  async setBedStatus(bedId: string, { status }: BedStatusInput) {
    const occupied = await this.prisma.bedAssignment.count({ where: { bedId, releasedAt: null } });
    if (occupied) throw new ConflictException('This bed is occupied. Transfer or discharge the patient first.');
    const bed = await this.prisma.bed.update({ where: { id: bedId }, data: { status } });
    await this.audit.record({ action: 'UPDATE', entityType: 'Bed', entityId: bedId, metadata: { status } });
    return bed;
  }

  // ── helpers ──

  private async requireAdmitted(id: string) {
    const admission = await this.prisma.admission.findUnique({ where: { id }, select: { id: true, status: true, patientId: true } });
    if (!admission) throw new NotFoundException('Admission not found');
    if (admission.status !== 'ADMITTED') throw new ConflictException('The patient is no longer admitted');
    return admission;
  }

  /** Marks a bed occupied only if it is currently available (conditional update = no double allocation). */
  private async claimBed(tx: Prisma.TransactionClient, bedId: string) {
    const claimed = await tx.bed.updateMany({ where: { id: bedId, status: 'AVAILABLE' }, data: { status: 'OCCUPIED' } });
    if (claimed.count === 0) throw new ConflictException('This bed is not available. Choose another bed.');
    return tx.bed.findUniqueOrThrow({ where: { id: bedId }, include: { room: true } });
  }
}
