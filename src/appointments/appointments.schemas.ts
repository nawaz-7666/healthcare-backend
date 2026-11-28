import { z } from 'zod';
import { dateOnlySchema, timeSchema } from '../common/dates.js';
import { indianMobileSchema } from '../users/users.schemas.js';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

export const appointmentStatusSchema = z.enum(['BOOKED', 'CHECKED_IN', 'COMPLETED', 'CANCELLED', 'NO_SHOW']);

export const listAppointmentsQuerySchema = z.object({
  date: dateOnlySchema.optional(),
  doctorId: z.uuid().optional(),
  patientId: z.uuid().optional(),
  status: appointmentStatusSchema.optional(),
});
export type ListAppointmentsQuery = z.infer<typeof listAppointmentsQuerySchema>;

/** Staff booking (phone call or walk-in). Either an existing patient or a name + phone. */
export const createAppointmentSchema = z
  .object({
    doctorId: z.uuid(),
    date: dateOnlySchema,
    startTime: timeSchema,
    patientId: z.uuid().optional(),
    bookingName: z.string().trim().min(2).max(120).optional(),
    bookingPhone: indianMobileSchema.optional(),
    bookingEmail: z
      .string()
      .trim()
      .toLowerCase()
      .transform((v) => (v === '' ? undefined : v))
      .pipe(z.email().optional())
      .optional(),
    type: z.enum(['NEW', 'FOLLOW_UP']).default('NEW'),
    source: z.enum(['PHONE', 'WALK_IN']).default('PHONE'),
    reason: optionalText(300),
  })
  .refine((v) => v.patientId || (v.bookingName && v.bookingPhone), {
    message: 'Choose a registered patient, or enter a name and mobile number',
    path: ['patientId'],
  });
export type CreateAppointmentInput = z.infer<typeof createAppointmentSchema>;

export const rescheduleSchema = z.object({ date: dateOnlySchema, startTime: timeSchema });
export type RescheduleInput = z.infer<typeof rescheduleSchema>;

export const checkInSchema = z.object({
  /** Required when the booking is not yet linked to a registered patient. */
  patientId: z.uuid().optional(),
});
export type CheckInInput = z.infer<typeof checkInSchema>;

export const completeSchema = z.object({
  chiefComplaint: optionalText(500),
  diagnosis: optionalText(500),
  notes: optionalText(4000),
  followUpDate: dateOnlySchema.nullable().optional(),
});
export type CompleteInput = z.infer<typeof completeSchema>;

export const cancelSchema = z.object({ reason: z.string().trim().min(2, 'Give a reason').max(300) });
export type CancelInput = z.infer<typeof cancelSchema>;
