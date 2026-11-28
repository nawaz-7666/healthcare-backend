import { z } from 'zod';
import { dateOnlySchema, istToday } from '../common/dates.js';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

const medicineFields = {
  name: z.string().trim().min(2).max(120),
  genericName: optionalText(120),
  form: optionalText(40),
  strength: optionalText(40),
  unitPrice: z.number().int().min(0).max(10_000_000), // paise per unit (tablet, bottle...)
  gstRatePercent: z.number().min(0).max(28).default(12),
  reorderLevel: z.number().int().min(0).max(100_000).default(20),
};
export const createMedicineSchema = z.object(medicineFields);
export const updateMedicineSchema = z.object({ ...medicineFields, isActive: z.boolean() }).partial();
export type CreateMedicineInput = z.infer<typeof createMedicineSchema>;
export type UpdateMedicineInput = z.infer<typeof updateMedicineSchema>;

export const medicinesQuerySchema = z.object({
  q: z.string().trim().max(60).optional(),
  includeInactive: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

export const receiveStockSchema = z.object({
  batchNumber: z.string().trim().toUpperCase().min(1).max(40),
  expiryDate: dateOnlySchema.refine((d) => d > istToday(), 'This batch has already expired'),
  quantity: z.number().int().positive().max(1_000_000),
  purchasePrice: z.number().int().min(0).max(10_000_000).nullable().optional(),
});
export type ReceiveStockInput = z.infer<typeof receiveStockSchema>;

export const adjustStockSchema = z.object({
  change: z
    .number()
    .int()
    .refine((n) => n !== 0, 'Enter a quantity'),
  reason: z.enum(['ADJUSTMENT', 'EXPIRED', 'DAMAGED', 'RETURN']),
  note: z.string().trim().min(2, 'Give a reason').max(200),
});
export type AdjustStockInput = z.infer<typeof adjustStockSchema>;

export const dispenseSchema = z.object({
  patientId: z.uuid(),
  /** Put the medicines on this admission's bill instead of a new pharmacy bill. */
  admissionId: z.uuid().nullable().optional(),
  prescriptionId: z.uuid().nullable().optional(),
  items: z
    .array(
      z.object({
        medicineId: z.uuid(),
        quantity: z.number().int().positive().max(10_000),
        prescriptionItemId: z.uuid().optional(),
      }),
    )
    .min(1)
    .max(40),
});
export type DispenseInput = z.infer<typeof dispenseSchema>;

export const createPrescriptionSchema = z.object({
  patientId: z.uuid(),
  visitId: z.uuid().nullable().optional(),
  admissionId: z.uuid().nullable().optional(),
  /** Link to the consultation: the visit is found from the appointment. */
  appointmentId: z.uuid().nullable().optional(),
  notes: optionalText(2000),
  items: z
    .array(
      z.object({
        medicineId: z.uuid().nullable().optional(),
        medicineName: z.string().trim().min(2).max(150),
        dosage: optionalText(60),
        frequency: optionalText(100),
        durationDays: z.number().int().min(1).max(365).nullable().optional(),
        quantity: z.number().int().min(1).max(10_000).nullable().optional(),
        instructions: optionalText(300),
      }),
    )
    .min(1, 'Add at least one medicine')
    .max(30),
  /** Set after the doctor has seen and accepted the allergy warnings. */
  acknowledgeAllergyWarnings: z.boolean().default(false),
});
export type CreatePrescriptionInput = z.infer<typeof createPrescriptionSchema>;

export const prescriptionsQuerySchema = z.object({
  patientId: z.uuid().optional(),
  pending: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});
