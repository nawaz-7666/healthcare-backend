import { Injectable, NotFoundException } from '@nestjs/common';
import { dayOfWeek, istNowMinutes, istToday, minutesToTime, parseDateOnly, timeToMinutes } from '../common/dates.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface Slot {
  startTime: string;
  endTime: string;
  available: boolean;
}

export interface DaySlots {
  date: string;
  onLeave: boolean;
  slotDurationMinutes: number;
  slots: Slot[];
}

/** How far ahead appointments can be booked. */
export const BOOKING_WINDOW_DAYS = 30;

type Db = PrismaService | Prisma.TransactionClient;

/** Works out a doctor's bookable time slots for one day from their weekly schedule, leave and existing bookings. */
@Injectable()
export class SlotsService {
  constructor(private readonly prisma: PrismaService) {}

  async forDay(doctorId: string, date: string, options: { ignoreAppointmentId?: string; db?: Db } = {}): Promise<DaySlots> {
    const db = options.db ?? this.prisma;
    const day = parseDateOnly(date);
    const doctor = await db.doctor.findFirst({
      where: { id: doctorId, isActive: true },
      select: {
        slotDurationMinutes: true,
        schedules: { where: { dayOfWeek: dayOfWeek(date), isActive: true }, orderBy: { startTime: 'asc' } },
        leaves: { where: { date: day }, select: { id: true } },
      },
    });
    if (!doctor) throw new NotFoundException('Doctor not found');

    const duration = doctor.slotDurationMinutes;
    if (doctor.leaves.length > 0) return { date, onLeave: true, slotDurationMinutes: duration, slots: [] };

    const booked = await db.appointment.findMany({
      where: {
        doctorId,
        date: day,
        status: { not: 'CANCELLED' },
        ...(options.ignoreAppointmentId && { id: { not: options.ignoreAppointmentId } }),
      },
      select: { startTime: true },
    });
    const bookedTimes = new Set(booked.map((a) => a.startTime));
    const today = istToday();
    const nowMinutes = istNowMinutes();

    const slots: Slot[] = [];
    for (const session of doctor.schedules) {
      const end = timeToMinutes(session.endTime);
      for (let start = timeToMinutes(session.startTime); start + duration <= end; start += duration) {
        if (date === today && start <= nowMinutes) continue; // already started
        const startTime = minutesToTime(start);
        slots.push({ startTime, endTime: minutesToTime(start + duration), available: !bookedTimes.has(startTime) });
      }
    }
    return { date, onLeave: false, slotDurationMinutes: duration, slots };
  }

  /** The matching slot if it exists and is free, otherwise null. */
  async findFreeSlot(doctorId: string, date: string, startTime: string, options: { ignoreAppointmentId?: string; db?: Db } = {}) {
    const { slots } = await this.forDay(doctorId, date, options);
    return slots.find((s) => s.startTime === startTime && s.available) ?? null;
  }

  isWithinBookingWindow(date: string) {
    return date >= istToday() && date <= istToday(BOOKING_WINDOW_DAYS);
  }
}
