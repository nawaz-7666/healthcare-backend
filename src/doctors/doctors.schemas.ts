import { z } from 'zod';
import { dateOnlySchema, istToday, timeSchema, timeToMinutes } from '../common/dates.js';
import { indianMobileSchema } from '../users/users.schemas.js';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

/** Money in paise (₹1 = 100). Max ₹10,00,000. */
const paise = z.number().int().min(0).max(100_000_000);

const doctorFields = {
  fullName: z.string().trim().min(2).max(120),
  specialtyId: z.uuid(),
  type: z.enum(['IN_HOUSE', 'VISITING']),
  qualification: optionalText(200),
  registrationNumber: optionalText(60),
  phone: indianMobileSchema.nullable().optional(),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .transform((v) => (v === '' ? null : v))
    .pipe(z.email().nullable())
    .optional(),
  consultationFee: paise,
  followUpFee: paise.nullable().optional(),
  ipVisitFee: paise,
  slotDurationMinutes: z.number().int().min(5).max(120).default(15),
  bio: optionalText(1000),
};

export const createDoctorSchema = z.object(doctorFields);
export type CreateDoctorInput = z.infer<typeof createDoctorSchema>;

export const updateDoctorSchema = z.object({ ...doctorFields, isActive: z.boolean() }).partial();
export type UpdateDoctorInput = z.infer<typeof updateDoctorSchema>;

export const listDoctorsQuerySchema = z.object({
  includeInactive: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

const scheduleEntrySchema = z
  .object({
    dayOfWeek: z.number().int().min(0).max(6),
    startTime: timeSchema,
    endTime: timeSchema,
  })
  .refine((s) => timeToMinutes(s.endTime) > timeToMinutes(s.startTime), 'End time must be after start time');

/** Replaces the whole weekly schedule. Sessions on the same day must not overlap. */
export const replaceScheduleSchema = z.object({
  sessions: z
    .array(scheduleEntrySchema)
    .max(28)
    .superRefine((sessions, ctx) => {
      for (let day = 0; day < 7; day++) {
        const daySessions = sessions
          .filter((s) => s.dayOfWeek === day)
          .sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime));
        for (let i = 1; i < daySessions.length; i++) {
          if (timeToMinutes(daySessions[i].startTime) < timeToMinutes(daySessions[i - 1].endTime)) {
            ctx.addIssue({ code: 'custom', message: `Sessions overlap on day ${day}` });
          }
        }
      }
    }),
});
export type ReplaceScheduleInput = z.infer<typeof replaceScheduleSchema>;

export const createLeaveSchema = z.object({
  date: dateOnlySchema.refine((d) => d >= istToday(), 'Leave date cannot be in the past'),
  reason: optionalText(200),
});
export type CreateLeaveInput = z.infer<typeof createLeaveSchema>;

export const slotsQuerySchema = z.object({ date: dateOnlySchema });
