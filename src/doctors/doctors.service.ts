import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { istToday, parseDateOnly } from '../common/dates.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateDoctorInput, CreateLeaveInput, ReplaceScheduleInput, UpdateDoctorInput } from './doctors.schemas.js';

export const doctorInclude = {
  specialty: { select: { id: true, name: true } },
  schedules: {
    where: { isActive: true },
    orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
    select: { id: true, dayOfWeek: true, startTime: true, endTime: true },
  },
  user: { select: { id: true, email: true, isActive: true } },
} satisfies Prisma.DoctorInclude;

@Injectable()
export class DoctorsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  specialties() {
    return this.prisma.specialty.findMany({ orderBy: { name: 'asc' } });
  }

  list(includeInactive: boolean) {
    return this.prisma.doctor.findMany({
      where: includeInactive ? {} : { isActive: true },
      include: doctorInclude,
      orderBy: [{ specialty: { name: 'asc' } }, { fullName: 'asc' }],
    });
  }

  async get(id: string) {
    const doctor = await this.prisma.doctor.findUnique({
      where: { id },
      include: {
        ...doctorInclude,
        leaves: { where: { date: { gte: parseDateOnly(istToday()) } }, orderBy: { date: 'asc' } },
      },
    });
    if (!doctor) throw new NotFoundException('Doctor not found');
    return doctor;
  }

  async create(input: CreateDoctorInput) {
    const doctor = await this.prisma.doctor.create({ data: input, include: doctorInclude });
    await this.audit.record({ action: 'CREATE', entityType: 'Doctor', entityId: doctor.id });
    return doctor;
  }

  async update(id: string, input: UpdateDoctorInput) {
    await this.ensureExists(id);
    const doctor = await this.prisma.doctor.update({ where: { id }, data: input, include: doctorInclude });
    await this.audit.record({ action: 'UPDATE', entityType: 'Doctor', entityId: id, metadata: { fields: Object.keys(input) } });
    return doctor;
  }

  /** Replaces the weekly schedule. Existing bookings are kept; reception reschedules any that no longer fit. */
  async replaceSchedule(id: string, { sessions }: ReplaceScheduleInput) {
    await this.ensureExists(id);
    await this.prisma.$transaction([
      this.prisma.doctorSchedule.deleteMany({ where: { doctorId: id } }),
      this.prisma.doctorSchedule.createMany({ data: sessions.map((s) => ({ ...s, doctorId: id })) }),
    ]);
    await this.audit.record({ action: 'UPDATE', entityType: 'DoctorSchedule', entityId: id, metadata: { sessions: sessions.length } });
    return this.get(id);
  }

  async addLeave(doctorId: string, input: CreateLeaveInput) {
    await this.ensureExists(doctorId);
    const date = parseDateOnly(input.date);
    const existing = await this.prisma.doctorLeave.findUnique({ where: { doctorId_date: { doctorId, date } } });
    if (existing) throw new ConflictException('Leave is already marked for this date');
    const leave = await this.prisma.doctorLeave.create({ data: { doctorId, date, reason: input.reason ?? null } });
    const affected = await this.prisma.appointment.count({ where: { doctorId, date, status: 'BOOKED' } });
    await this.audit.record({ action: 'CREATE', entityType: 'DoctorLeave', entityId: leave.id, metadata: { doctorId, date: input.date } });
    // Tell the caller how many booked patients need to be informed/rescheduled.
    return { ...leave, affectedAppointments: affected };
  }

  async removeLeave(doctorId: string, leaveId: string) {
    const deleted = await this.prisma.doctorLeave.deleteMany({ where: { id: leaveId, doctorId } });
    if (!deleted.count) throw new NotFoundException('Leave not found');
    await this.audit.record({ action: 'DELETE', entityType: 'DoctorLeave', entityId: leaveId, metadata: { doctorId } });
  }

  private async ensureExists(id: string) {
    if (!(await this.prisma.doctor.count({ where: { id } }))) throw new NotFoundException('Doctor not found');
  }
}
