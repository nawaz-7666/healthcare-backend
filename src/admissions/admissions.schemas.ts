import { z } from 'zod';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

export const paymentModeSchema = z.enum(['CASH', 'UPI', 'CARD', 'BANK_TRANSFER']);

export const admitSchema = z
  .object({
    patientId: z.uuid(),
    admittingDoctorId: z.uuid(),
    bedId: z.uuid(),
    reason: optionalText(500),
    provisionalDiagnosis: optionalText(500),
    /** Optional advance deposit collected at admission, in paise. */
    advanceAmount: z.number().int().min(0).max(100_000_000).optional(),
    advanceMode: paymentModeSchema.optional(),
    advanceReference: optionalText(100),
  })
  .refine((v) => !v.advanceAmount || v.advanceMode, { message: 'Choose how the advance was paid', path: ['advanceMode'] });
export type AdmitInput = z.infer<typeof admitSchema>;

export const listAdmissionsQuerySchema = z.object({
  status: z.enum(['ADMITTED', 'DISCHARGED', 'CANCELLED']).optional(),
  patientId: z.uuid().optional(),
});
export type ListAdmissionsQuery = z.infer<typeof listAdmissionsQuerySchema>;

export const transferSchema = z.object({ bedId: z.uuid(), reason: optionalText(300) });
export type TransferInput = z.infer<typeof transferSchema>;

export const doctorVisitSchema = z.object({
  /** Required when a nurse records the round; a doctor records their own. */
  doctorId: z.uuid().optional(),
  notes: optionalText(2000),
});
export type DoctorVisitInput = z.infer<typeof doctorVisitSchema>;

export const clinicalSchema = z
  .object({
    provisionalDiagnosis: optionalText(500),
    finalDiagnosis: optionalText(500),
    dischargeSummary: optionalText(10_000),
  })
  .partial();
export type ClinicalInput = z.infer<typeof clinicalSchema>;

export const dischargeSchema = z.object({
  dischargeType: z.enum(['NORMAL', 'LAMA', 'REFERRED', 'DEATH']),
  finalDiagnosis: optionalText(500),
  dischargeSummary: optionalText(10_000),
});
export type DischargeInput = z.infer<typeof dischargeSchema>;

export const bedStatusSchema = z.object({ status: z.enum(['AVAILABLE', 'MAINTENANCE', 'RESERVED']) });
export type BedStatusInput = z.infer<typeof bedStatusSchema>;
