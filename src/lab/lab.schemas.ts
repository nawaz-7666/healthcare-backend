import { z } from 'zod';
import { dateOnlySchema } from '../common/dates.js';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

const parameterSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    unit: optionalText(30),
    refLow: z.number().nullable().optional(),
    refHigh: z.number().nullable().optional(),
    referenceText: optionalText(120),
  })
  .refine((p) => p.refLow == null || p.refHigh == null || p.refLow <= p.refHigh, 'Low limit is above high limit');

const testFields = {
  code: z.string().trim().toUpperCase().min(2).max(20).regex(/^[A-Z0-9-]+$/, 'Letters, numbers and dashes only'),
  name: z.string().trim().min(2).max(150),
  category: z.string().trim().min(2).max(60),
  sampleType: optionalText(60),
  price: z.number().int().min(0).max(10_000_000), // paise
  turnaroundHours: z.number().int().min(0).max(720).nullable().optional(),
  parameters: z.array(parameterSchema).min(1, 'Add at least one result field').max(40),
};

export const createLabTestSchema = z.object(testFields);
export type CreateLabTestInput = z.infer<typeof createLabTestSchema>;

/** Editing parameters replaces the list; existing results keep their own snapshot of name, unit and range. */
export const updateLabTestSchema = z.object({ ...testFields, isActive: z.boolean() }).partial();
export type UpdateLabTestInput = z.infer<typeof updateLabTestSchema>;

export const catalogQuerySchema = z.object({
  includeInactive: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

export const createOrderSchema = z.object({
  patientId: z.uuid(),
  labTestIds: z.array(z.uuid()).min(1, 'Choose at least one test').max(30),
  orderedByDoctorId: z.uuid().nullable().optional(),
  admissionId: z.uuid().nullable().optional(),
  visitId: z.uuid().nullable().optional(),
  notes: optionalText(500),
});
export type CreateOrderInput = z.infer<typeof createOrderSchema>;

export const listOrdersQuerySchema = z.object({
  date: dateOnlySchema.optional(),
  status: z.enum(['ORDERED', 'SAMPLE_COLLECTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']).optional(),
  patientId: z.uuid().optional(),
  admissionId: z.uuid().optional(),
});
export type ListOrdersQuery = z.infer<typeof listOrdersQuerySchema>;

export const resultFlagSchema = z.enum(['NORMAL', 'LOW', 'HIGH', 'CRITICAL', 'ABNORMAL']);

export const enterResultsSchema = z.object({
  results: z
    .array(
      z.object({
        parameterId: z.uuid(),
        value: z.string().trim().min(1, 'Enter a value').max(200),
        /** Leave empty to flag automatically from the reference range. */
        flag: resultFlagSchema.optional(),
      }),
    )
    .min(1),
});
export type EnterResultsInput = z.infer<typeof enterResultsSchema>;
