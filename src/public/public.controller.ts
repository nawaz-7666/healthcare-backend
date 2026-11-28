import { BadRequestException, Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { Throttle } from '@nestjs/throttler';
import type { z } from 'zod';
import { AppointmentsService } from '../appointments/appointments.service.js';
import { istToday, parseDateOnly } from '../common/dates.js';
import { slotsQuerySchema } from '../doctors/doctors.schemas.js';
import { SlotsService } from '../doctors/slots.service.js';
import { RemindersService } from '../notifications/reminders.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { idParamSchema } from '../users/users.schemas.js';
import { publicBookingSchema, publicDoctorsQuerySchema, type PublicBookingInput } from './public.schemas.js';

/** Max upcoming online bookings per mobile number (stops one person filling the calendar). */
const MAX_ACTIVE_BOOKINGS_PER_PHONE = 3;

/**
 * Unauthenticated endpoints for the public booking page.
 * They expose only what a patient needs: doctors, fees, free slots — never other patients' data.
 */
@Public()
@Controller('public')
export class PublicController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly slots: SlotsService,
    private readonly appointments: AppointmentsService,
    private readonly reminders: RemindersService,
  ) {}

  @Get('specialties')
  specialties() {
    return this.prisma.specialty.findMany({
      where: { doctors: { some: { isActive: true } } },
      select: { id: true, name: true, description: true },
      orderBy: { name: 'asc' },
    });
  }

  @Get('doctors')
  doctors(@Query({ schema: publicDoctorsQuerySchema }) query: z.infer<typeof publicDoctorsQuerySchema>) {
    return this.prisma.doctor.findMany({
      where: { isActive: true, ...(query.specialtyId && { specialtyId: query.specialtyId }) },
      select: {
        id: true,
        fullName: true,
        qualification: true,
        type: true,
        consultationFee: true,
        bio: true,
        specialty: { select: { id: true, name: true } },
        schedules: { where: { isActive: true }, select: { dayOfWeek: true, startTime: true, endTime: true }, orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }] },
      },
      orderBy: [{ specialty: { name: 'asc' } }, { fullName: 'asc' }],
    });
  }

  @Get('doctors/:id/slots')
  async doctorSlots(@Param('id', { schema: idParamSchema }) id: string, @Query({ schema: slotsQuerySchema }) query: z.infer<typeof slotsQuerySchema>) {
    if (!this.slots.isWithinBookingWindow(query.date)) throw new BadRequestException('Choose a date from today up to 30 days ahead');
    const day = await this.slots.forDay(id, query.date);
    // Only free slots are shown publicly.
    return { ...day, slots: day.slots.filter((s) => s.available) };
  }

  /** 5 bookings per 10 minutes per IP address. */
  @Post('appointments')
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  async book(@Body({ schema: publicBookingSchema }) body: PublicBookingInput) {
    const active = await this.prisma.appointment.count({
      where: { bookingPhone: body.phone, status: 'BOOKED', date: { gte: parseDateOnly(istToday()) } },
    });
    if (active >= MAX_ACTIVE_BOOKINGS_PER_PHONE) {
      throw new BadRequestException('This mobile number already has several upcoming appointments. Please call the hospital to book more.');
    }

    const appointment = await this.appointments.book({
      doctorId: body.doctorId,
      date: body.date,
      startTime: body.startTime,
      bookingName: body.name,
      bookingPhone: body.phone,
      bookingEmail: body.email ?? null,
      reason: body.reason ?? null,
      type: 'NEW',
      source: 'ONLINE',
      createdById: null,
    });

    // Email confirmation in the background: a mail problem must never undo a booking.
    void this.reminders.sendBookingConfirmation(appointment.id).catch(() => undefined);

    // Return only confirmation details — nothing about other patients.
    return {
      reference: appointment.id.slice(0, 8).toUpperCase(),
      tokenNumber: appointment.tokenNumber,
      date: body.date,
      startTime: appointment.startTime,
      endTime: appointment.endTime,
      doctor: { fullName: appointment.doctor.fullName, specialty: appointment.doctor.specialty.name },
    };
  }
}
