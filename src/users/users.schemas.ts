import { z } from 'zod';
import { emailSchema, newPasswordSchema } from '../auth/auth.schemas.js';

export const roleSchema = z.enum(['ADMIN', 'DOCTOR', 'RECEPTIONIST', 'NURSE', 'LAB_TECH', 'ACCOUNTANT', 'PHARMACIST']);
export const indianMobileSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s-]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, ''))
  .pipe(z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit Indian mobile number'));

export const createStaffSchema = z.object({
  email: emailSchema,
  fullName: z.string().trim().min(2).max(120),
  phone: indianMobileSchema.optional(),
  role: roleSchema,
  temporaryPassword: newPasswordSchema,
  /** For role DOCTOR: link this login to an existing doctor profile. */
  doctorId: z.uuid().optional(),
});
export type CreateStaffInput = z.infer<typeof createStaffSchema>;

export const updateStaffSchema = z
  .object({
    email: emailSchema,
    fullName: z.string().trim().min(2).max(120),
    phone: indianMobileSchema.nullable(),
    role: roleSchema,
    isActive: z.boolean(),
    /** Doctor profile linked to this login; null removes the link. Only for role DOCTOR. */
    doctorId: z.uuid().nullable(),
  })
  .partial();
export type UpdateStaffInput = z.infer<typeof updateStaffSchema>;

export const resetPasswordSchema = z.object({ temporaryPassword: newPasswordSchema });
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

export const idParamSchema = z.uuid('Invalid id');
