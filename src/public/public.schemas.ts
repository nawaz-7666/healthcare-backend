import { z } from 'zod';
import { dateOnlySchema, timeSchema } from '../common/dates.js';
import { indianMobileSchema } from '../users/users.schemas.js';

export const publicDoctorsQuerySchema = z.object({ specialtyId: z.uuid().optional() });

export const publicBookingSchema = z.object({
  doctorId: z.uuid(),
  date: dateOnlySchema,
  startTime: timeSchema,
  name: z.string().trim().min(2, 'Enter the patient name').max(120),
  phone: indianMobileSchema,
  email: z
    .string()
    .trim()
    .toLowerCase()
    .transform((v) => (v === '' ? undefined : v))
    .pipe(z.email('Enter a valid email').optional())
    .optional(),
  reason: z
    .string()
    .trim()
    .max(300)
    .transform((v) => (v === '' ? undefined : v))
    .optional(),
  /** DPDP Act: consent to use the details for this appointment. */
  consent: z.literal(true, 'Please accept to continue'),
  /** Honeypot: real users never see or fill this field. */
  website: z.string().max(0).optional(),
});
export type PublicBookingInput = z.infer<typeof publicBookingSchema>;
