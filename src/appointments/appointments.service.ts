import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthenticationContext } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { AuditService } from '../audit/audit.service.js';
import { istToday, parseDateOnly } from '../common/dates.js';
import { SlotsService } from '../doctors/slots.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { AppointmentSource, AppointmentStatus, AppointmentType } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AppointmentPolicy } from './appointment.policy.js';
import type { CancelInput, CheckInInput, CompleteInput, CreateAppointmentInput, ListAppointmentsQuery, RescheduleInput } from './appointments.schemas.js';

export const appointmentInclude = {
  doctor: { select: { id: true, fullName: true, specialty: { select: { name: true } } } },
  patient: { select: { id: true, uhid: true, firstName: true, lastName: true, phone: true, gender: true, dateOfBirth: true } },
} satisfies Prisma.AppointmentInclude;

export interface BookingRequest {
  doctorId: string;
  date: string;
  startTime: string;
  patientId?: string | null;
  bookingName: string;
  bookingPhone: string;
  bookingEmail?: string | null;
  type: AppointmentType;
  source: AppointmentSource;
  reason?: string | null;
  createdById: string | null;
}

@Injectable()
export class AppointmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly slots: SlotsService,
    private readonly audit: AuditService,
    private readonly authContext: AuthenticationContext,
    private readonly authorization: AuthorizationService,
  ) {}

  async list({ date, doctorId, patientId, status }: ListAppointmentsQuery) {
    const items = await this.prisma.appointment.findMany({
      where: {
        ...(date && { date: parseDateOnly(date) }),
        ...(doctorId && { doctorId }),
        ...(patientId && { patientId }),
        ...(status && { status }),
      },
      include: appointmentInclude,
      orderBy: [{ date: 'asc' }, { startTime: 'asc' }],
      take: 500,
    });
    await this.audit.record({ action: 'READ', entityType: 'AppointmentList', metadata: { date: date ?? null, doctorId: doctorId ?? null, results: items.length } });
    return items;
  }

  async get(id: string) {
    const appointment = await this.prisma.appointment.findUnique({ where: { id }, include: { ...appointmentInclude, visit: true } });
    if (!appointment) throw new NotFoundException('Appointment not found');
    await this.audit.record({ action: 'READ', entityType: 'Appointment', entityId: id, patientId: appointment.patientId });
    return appointment;
  }

  /** Staff booking by phone or at the desk. */
  async createByStaff(input: CreateAppointmentInput) {
    let name = input.bookingName;
    let phone = input.bookingPhone;
    if (input.patientId) {
      const patient = await this.prisma.patient.findFirst({ where: { id: input.patientId, isActive: true } });
      if (!patient) throw new NotFoundException('Patient not found');
      name = [patient.firstName, patient.lastName].filter(Boolean).join(' ');
      phone = patient.phone;
    }
    return this.book({
      doctorId: input.doctorId,
      date: input.date,
      startTime: input.startTime,
      patientId: input.patientId ?? null,
      bookingName: name!,
      bookingPhone: phone!,
      bookingEmail: input.bookingEmail ?? null,
      type: input.type,
      source: input.source,
      reason: input.reason ?? null,
      createdById: this.authContext.requireUser().id,
    });
  }

  /**
   * Books a slot. Safe under concurrency: a partial unique index allows one active booking per slot and
   * a unique index keeps token numbers distinct; on a clash the whole transaction retries.
   */
  async book(request: BookingRequest) {
    if (!this.slots.isWithinBookingWindow(request.date)) {
      throw new BadRequestException('Appointments can be booked from today up to 30 days ahead');
    }
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          const slot = await this.slots.findFreeSlot(request.doctorId, request.date, request.startTime, { db: tx });
          if (!slot) throw new ConflictException('This time slot is not available. Please choose another.');
          const date = parseDateOnly(request.date);
          const last = await tx.appointment.aggregate({ where: { doctorId: request.doctorId, date }, _max: { tokenNumber: true } });
          const appointment = await tx.appointment.create({
            data: {
              doctorId: request.doctorId,
              date,
              startTime: slot.startTime,
              endTime: slot.endTime,
              tokenNumber: (last._max.tokenNumber ?? 0) + 1,
              patientId: request.patientId ?? null,
              bookingName: request.bookingName,
              bookingPhone: request.bookingPhone,
              bookingEmail: request.bookingEmail ?? null,
              type: request.type,
              source: request.source,
              reason: request.reason ?? null,
              createdById: request.createdById,
            },
            include: appointmentInclude,
          });
          await this.audit.record(
            { action: 'CREATE', entityType: 'Appointment', entityId: appointment.id, patientId: appointment.patientId, userId: request.createdById, metadata: { source: request.source } },
            tx,
          );
          return appointment;
        });
      } catch (error) {
        const clash = error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
        if (clash && attempt < 3) continue; // someone booked at the same moment: re-check the slot and retry
        if (clash) throw new ConflictException('This time slot was just booked by someone else. Please choose another.');
        throw error;
      }
    }
  }

  async reschedule(id: string, input: RescheduleInput) {
    const appointment = await this.findOrThrow(id);
    this.requireStatus(appointment.status, ['BOOKED'], 'Only booked appointments can be rescheduled');
    if (!this.slots.isWithinBookingWindow(input.date)) throw new BadRequestException('Choose a date from today up to 30 days ahead');

    try {
      return await this.prisma.$transaction(async (tx) => {
        const slot = await this.slots.findFreeSlot(appointment.doctorId, input.date, input.startTime, { db: tx, ignoreAppointmentId: id });
        if (!slot) throw new ConflictException('This time slot is not available. Please choose another.');
        const date = parseDateOnly(input.date);
        const sameDay = appointment.date.getTime() === date.getTime();
        const last = sameDay ? null : await tx.appointment.aggregate({ where: { doctorId: appointment.doctorId, date }, _max: { tokenNumber: true } });
        const updated = await tx.appointment.update({
          where: { id, status: 'BOOKED' },
          data: {
            date,
            startTime: slot.startTime,
            endTime: slot.endTime,
            ...(last && { tokenNumber: (last._max.tokenNumber ?? 0) + 1 }),
            reminderSentAt: null,
          },
          include: appointmentInclude,
        });
        await this.audit.record(
          { action: 'UPDATE', entityType: 'Appointment', entityId: id, patientId: appointment.patientId, metadata: { change: 'reschedule', to: `${input.date} ${slot.startTime}` } },
          tx,
        );
        return updated;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('This time slot was just booked by someone else. Please choose another.');
      }
      throw error;
    }
  }

  async checkIn(id: string, input: CheckInInput) {
    const appointment = await this.findOrThrow(id);
    this.requireStatus(appointment.status, ['BOOKED'], 'Only booked appointments can be checked in');
    if (appointment.date.getTime() !== parseDateOnly(istToday()).getTime()) {
      throw new BadRequestException("Only today's appointments can be checked in");
    }
    const patientId = input.patientId ?? appointment.patientId;
    if (!patientId) throw new BadRequestException('Register the patient (or pick an existing one) before check-in');
    if (input.patientId) {
      const exists = await this.prisma.patient.count({ where: { id: input.patientId, isActive: true } });
      if (!exists) throw new NotFoundException('Patient not found');
    }
    return this.transition(id, ['BOOKED'], { status: 'CHECKED_IN', patientId }, patientId, 'check-in');
  }

  async complete(id: string, input: CompleteInput) {
    const appointment = await this.findOrThrow(id);
    const user = this.authContext.requireUser();
    await this.authorization.authorize(AppointmentPolicy, 'completeThis', user, appointment);
    this.requireStatus(appointment.status, ['CHECKED_IN'], 'Check the patient in before completing the consultation');

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.appointment.update({ where: { id, status: 'CHECKED_IN' }, data: { status: 'COMPLETED' }, include: appointmentInclude });
      const visit = await tx.visit.create({
        data: {
          appointmentId: id,
          patientId: appointment.patientId!,
          doctorId: appointment.doctorId,
          chiefComplaint: input.chiefComplaint ?? appointment.reason ?? null,
          diagnosis: input.diagnosis ?? null,
          notes: input.notes ?? null,
          followUpDate: input.followUpDate ? parseDateOnly(input.followUpDate) : null,
        },
      });
      await this.audit.record({ action: 'CREATE', entityType: 'Visit', entityId: visit.id, patientId: appointment.patientId, metadata: { appointmentId: id } }, tx);
      return { ...updated, visit };
    });
  }

  async cancel(id: string, input: CancelInput) {
    const appointment = await this.findOrThrow(id);
    this.requireStatus(appointment.status, ['BOOKED', 'CHECKED_IN'], 'This appointment can no longer be cancelled');
    return this.transition(id, ['BOOKED', 'CHECKED_IN'], { status: 'CANCELLED', cancellationReason: input.reason }, appointment.patientId, 'cancel');
  }

  async markNoShow(id: string) {
    const appointment = await this.findOrThrow(id);
    this.requireStatus(appointment.status, ['BOOKED'], 'Only booked appointments can be marked as no-show');
    if (appointment.date > parseDateOnly(istToday())) throw new BadRequestException('A future appointment cannot be a no-show');
    return this.transition(id, ['BOOKED'], { status: 'NO_SHOW' }, appointment.patientId, 'no-show');
  }

  // ── helpers ──

  private async findOrThrow(id: string) {
    const appointment = await this.prisma.appointment.findUnique({ where: { id } });
    if (!appointment) throw new NotFoundException('Appointment not found');
    return appointment;
  }

  private requireStatus(status: AppointmentStatus, allowed: AppointmentStatus[], message: string) {
    if (!allowed.includes(status)) throw new ConflictException(message);
  }

  /** Conditional update so two people changing the same appointment cannot both succeed. */
  private async transition(
    id: string,
    from: AppointmentStatus[],
    data: Prisma.AppointmentUncheckedUpdateInput,
    patientId: string | null,
    change: string,
  ) {
    const result = await this.prisma.appointment.updateMany({ where: { id, status: { in: from } }, data });
    if (result.count === 0) throw new ConflictException('This appointment was just changed by someone else. Refresh and try again.');
    await this.audit.record({ action: 'UPDATE', entityType: 'Appointment', entityId: id, patientId: (data.patientId as string | undefined) ?? patientId, metadata: { change } });
    return this.prisma.appointment.findUniqueOrThrow({ where: { id }, include: appointmentInclude });
  }
}
