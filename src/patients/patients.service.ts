import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthenticationContext } from '@nestjs/authentication';
import { AuditService } from '../audit/audit.service.js';
import { parseDateOnly } from '../common/dates.js';
import { SequenceService } from '../common/sequence.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CreateAllergyInput,
  CreateHistoryInput,
  CreateMedicationInput,
  CreatePatientInput,
  CreateVitalInput,
  ListPatientsQuery,
  UpdateAllergyInput,
  UpdateHistoryInput,
  UpdateMedicationInput,
  UpdatePatientInput,
} from './patients.schemas.js';

const toDate = (value: string | null | undefined) => (value == null ? value : parseDateOnly(value));

const listSelect = {
  id: true,
  uhid: true,
  firstName: true,
  lastName: true,
  gender: true,
  dateOfBirth: true,
  phone: true,
  city: true,
  bloodGroup: true,
  createdAt: true,
  allergies: {
    where: { isActive: true, severity: { in: ['SEVERE', 'LIFE_THREATENING'] } },
    select: { allergen: true, severity: true },
  },
} satisfies Prisma.PatientSelect;

@Injectable()
export class PatientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sequences: SequenceService,
    private readonly audit: AuditService,
    private readonly authContext: AuthenticationContext,
  ) {}

  private get userId() {
    return this.authContext.requireUser().id;
  }

  async list({ q, page, pageSize }: ListPatientsQuery) {
    const terms = q?.split(/\s+/).filter(Boolean) ?? [];
    const where: Prisma.PatientWhereInput = {
      isActive: true,
      AND: terms.map((term) => ({
        OR: [
          { uhid: { contains: term, mode: 'insensitive' } },
          { phone: { contains: term.replace(/\D/g, '') || term } },
          { firstName: { contains: term, mode: 'insensitive' } },
          { lastName: { contains: term, mode: 'insensitive' } },
        ],
      })),
    };
    const [items, total] = await Promise.all([
      this.prisma.patient.findMany({ where, select: listSelect, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.patient.count({ where }),
    ]);
    await this.audit.record({ action: 'READ', entityType: 'PatientSearch', metadata: { q: q ?? null, page, results: items.length } });
    return { items, total, page, pageSize };
  }

  async create(input: CreatePatientInput) {
    const { consent: _consent, appointmentId, dateOfBirth, ...data } = input;
    return this.prisma.$transaction(async (tx) => {
      const uhid = await this.sequences.nextUhid(tx);
      const patient = await tx.patient.create({
        data: { ...data, uhid, dateOfBirth: toDate(dateOfBirth), consentGivenAt: new Date() },
        select: listSelect,
      });
      if (appointmentId) {
        const linked = await tx.appointment.updateMany({ where: { id: appointmentId, patientId: null }, data: { patientId: patient.id } });
        if (linked.count === 0) throw new ConflictException('That appointment does not exist or is already linked to a patient');
      }
      await this.audit.record({ action: 'CREATE', entityType: 'Patient', entityId: patient.id, patientId: patient.id, metadata: { uhid } }, tx);
      return patient;
    });
  }

  async get(id: string) {
    const patient = await this.prisma.patient.findFirst({
      where: { id, isActive: true },
      include: {
        allergies: { orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }] },
        medicalHistory: { orderBy: [{ status: 'asc' }, { createdAt: 'desc' }] },
        medications: { orderBy: [{ isCurrent: 'desc' }, { createdAt: 'desc' }] },
        vitals: { orderBy: { recordedAt: 'desc' }, take: 20 },
        appointments: {
          orderBy: [{ date: 'desc' }, { startTime: 'desc' }],
          take: 20,
          select: {
            id: true, date: true, startTime: true, tokenNumber: true, status: true, type: true, reason: true,
            doctor: { select: { id: true, fullName: true, specialty: { select: { name: true } } } },
          },
        },
        labOrders: {
          orderBy: { orderedAt: 'desc' },
          take: 20,
          select: {
            id: true, orderNumber: true, orderedAt: true, status: true,
            items: {
              select: {
                id: true, status: true, completedAt: true,
                labTest: { select: { name: true, code: true } },
                results: { select: { parameterName: true, value: true, unit: true, referenceRange: true, flag: true } },
              },
            },
          },
        },
        prescriptions: {
          orderBy: { createdAt: 'desc' },
          take: 20,
          select: {
            id: true, createdAt: true, notes: true,
            doctor: { select: { fullName: true } },
            items: { select: { id: true, medicineName: true, dosage: true, frequency: true, durationDays: true, quantity: true, dispensedQuantity: true, instructions: true } },
          },
        },
        admissions: {
          orderBy: { admittedAt: 'desc' },
          take: 10,
          select: { id: true, admissionNumber: true, admittedAt: true, dischargedAt: true, status: true, provisionalDiagnosis: true, finalDiagnosis: true },
        },
        visits: {
          orderBy: { visitDate: 'desc' },
          take: 20,
          select: {
            id: true, visitDate: true, chiefComplaint: true, diagnosis: true, notes: true, followUpDate: true,
            doctor: { select: { fullName: true } },
          },
        },
      },
    });
    if (!patient) throw new NotFoundException('Patient not found');
    await this.audit.record({ action: 'READ', entityType: 'Patient', entityId: id, patientId: id });
    return patient;
  }

  async update(id: string, input: UpdatePatientInput) {
    await this.ensureExists(id);
    const { dateOfBirth, ...data } = input;
    const patient = await this.prisma.patient.update({
      where: { id },
      data: { ...data, ...(dateOfBirth !== undefined && { dateOfBirth: toDate(dateOfBirth) }) },
      select: listSelect,
    });
    await this.audit.record({ action: 'UPDATE', entityType: 'Patient', entityId: id, patientId: id, metadata: { fields: Object.keys(input) } });
    return patient;
  }

  // ── Allergies ──

  async addAllergy(patientId: string, input: CreateAllergyInput) {
    await this.ensureExists(patientId);
    const allergy = await this.prisma.allergy.create({ data: { ...input, patientId, recordedById: this.userId } });
    await this.audit.record({ action: 'CREATE', entityType: 'Allergy', entityId: allergy.id, patientId });
    return allergy;
  }

  async updateAllergy(patientId: string, id: string, input: UpdateAllergyInput) {
    await this.ensureChild(this.prisma.allergy, id, patientId);
    const allergy = await this.prisma.allergy.update({ where: { id }, data: input });
    await this.audit.record({ action: 'UPDATE', entityType: 'Allergy', entityId: id, patientId, metadata: { fields: Object.keys(input) } });
    return allergy;
  }

  // ── Medical history ──

  async addHistory(patientId: string, input: CreateHistoryInput) {
    await this.ensureExists(patientId);
    const { diagnosedOn, ...data } = input;
    const entry = await this.prisma.medicalHistory.create({
      data: { ...data, diagnosedOn: toDate(diagnosedOn), patientId, recordedById: this.userId },
    });
    await this.audit.record({ action: 'CREATE', entityType: 'MedicalHistory', entityId: entry.id, patientId });
    return entry;
  }

  async updateHistory(patientId: string, id: string, input: UpdateHistoryInput) {
    await this.ensureChild(this.prisma.medicalHistory, id, patientId);
    const { diagnosedOn, ...data } = input;
    const entry = await this.prisma.medicalHistory.update({
      where: { id },
      data: { ...data, ...(diagnosedOn !== undefined && { diagnosedOn: toDate(diagnosedOn) }) },
    });
    await this.audit.record({ action: 'UPDATE', entityType: 'MedicalHistory', entityId: id, patientId, metadata: { fields: Object.keys(input) } });
    return entry;
  }

  // ── Medicines ──

  async addMedication(patientId: string, input: CreateMedicationInput) {
    await this.ensureExists(patientId);
    this.checkDateOrder(input.startDate, input.endDate);
    const { startDate, endDate, ...data } = input;
    const medication = await this.prisma.patientMedication.create({
      data: { ...data, startDate: toDate(startDate), endDate: toDate(endDate), patientId, recordedById: this.userId },
    });
    await this.audit.record({ action: 'CREATE', entityType: 'PatientMedication', entityId: medication.id, patientId });
    return medication;
  }

  async updateMedication(patientId: string, id: string, input: UpdateMedicationInput) {
    await this.ensureChild(this.prisma.patientMedication, id, patientId);
    this.checkDateOrder(input.startDate, input.endDate);
    const { startDate, endDate, ...data } = input;
    const medication = await this.prisma.patientMedication.update({
      where: { id },
      data: {
        ...data,
        ...(startDate !== undefined && { startDate: toDate(startDate) }),
        ...(endDate !== undefined && { endDate: toDate(endDate) }),
      },
    });
    await this.audit.record({ action: 'UPDATE', entityType: 'PatientMedication', entityId: id, patientId, metadata: { fields: Object.keys(input) } });
    return medication;
  }

  // ── Vitals ──

  async addVital(patientId: string, input: CreateVitalInput) {
    await this.ensureExists(patientId);
    const vital = await this.prisma.vital.create({ data: { ...input, patientId, recordedById: this.userId } });
    await this.audit.record({ action: 'CREATE', entityType: 'Vital', entityId: vital.id, patientId });
    return vital;
  }

  // ── helpers ──

  private async ensureExists(id: string) {
    const count = await this.prisma.patient.count({ where: { id, isActive: true } });
    if (!count) throw new NotFoundException('Patient not found');
  }

  private async ensureChild(delegate: { count: (args: { where: { id: string; patientId: string } }) => Promise<number> }, id: string, patientId: string) {
    if (!(await delegate.count({ where: { id, patientId } }))) throw new NotFoundException('Record not found for this patient');
  }

  private checkDateOrder(start?: string | null, end?: string | null) {
    if (start && end && end < start) throw new BadRequestException('End date cannot be before start date');
  }
}
