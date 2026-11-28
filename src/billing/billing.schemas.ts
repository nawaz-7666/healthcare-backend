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

const paise = z.number().int().min(0).max(100_000_000);
const quantity = z
  .number()
  .positive()
  .max(10_000)
  .refine((q) => Math.round(q * 100) === q * 100, 'Use at most 2 decimals');
const taxRate = z.number().min(0).max(28);

export const listBillsQuerySchema = z.object({
  status: z.enum(['DRAFT', 'FINALIZED', 'PARTIALLY_PAID', 'PAID', 'CANCELLED']).optional(),
  type: z.enum(['OPD', 'IPD', 'LAB', 'PHARMACY']).optional(),
  patientId: z.uuid().optional(),
  date: dateOnlySchema.optional(),
  due: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});
export type ListBillsQuery = z.infer<typeof listBillsQuerySchema>;

export const createBillSchema = z.object({
  patientId: z.uuid(),
  type: z.enum(['OPD', 'LAB', 'PHARMACY']).default('OPD'),
  visitId: z.uuid().nullable().optional(),
  notes: optionalText(500),
});
export type CreateBillInput = z.infer<typeof createBillSchema>;

/** One of: a catalog service, a lab test from an order, a consultation fee, or a free-text line. */
export const addItemSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('service'), serviceChargeId: z.uuid(), quantity: quantity.default(1) }),
  z.object({ kind: z.literal('lab'), labOrderItemId: z.uuid() }),
  z.object({ kind: z.literal('consultation'), appointmentId: z.uuid() }),
  z.object({
    kind: z.literal('custom'),
    category: z.enum(['CONSULTATION', 'ROOM', 'DOCTOR_VISIT', 'LAB_TEST', 'MEDICINE', 'PROCEDURE', 'NURSING', 'OTHER']),
    description: z.string().trim().min(2).max(200),
    quantity: quantity.default(1),
    unitPrice: paise,
    taxRatePercent: taxRate.default(0),
  }),
]);
export type AddItemInput = z.infer<typeof addItemSchema>;

export const itemDiscountSchema = z.object({ discountAmount: paise, reason: z.string().trim().min(2, 'Give a reason').max(200) });
export type ItemDiscountInput = z.infer<typeof itemDiscountSchema>;

export const paymentSchema = z
  .object({
    billId: z.uuid().optional(),
    admissionId: z.uuid().optional(),
    amount: z.number().int().positive().max(100_000_000),
    mode: z.enum(['CASH', 'UPI', 'CARD', 'BANK_TRANSFER']),
    referenceNumber: optionalText(100),
    notes: optionalText(300),
  })
  .refine((v) => !!v.billId !== !!v.admissionId, { message: 'Pay against a bill, or take an advance for an admission', path: ['billId'] })
  .refine((v) => v.mode === 'CASH' || !!v.referenceNumber, { message: 'Enter the transaction / reference number', path: ['referenceNumber'] });
export type PaymentInput = z.infer<typeof paymentSchema>;

export const refundSchema = z.object({
  amount: z.number().int().positive().max(100_000_000),
  mode: z.enum(['CASH', 'UPI', 'CARD', 'BANK_TRANSFER']),
  referenceNumber: optionalText(100),
  reason: z.string().trim().min(2, 'Give a reason').max(300),
});
export type RefundInput = z.infer<typeof refundSchema>;

export const cancelBillSchema = z.object({ reason: z.string().trim().min(2, 'Give a reason').max(300) });

export const serviceChargeSchema = z.object({
  code: z.string().trim().toUpperCase().min(2).max(20).regex(/^[A-Z0-9-]+$/),
  name: z.string().trim().min(2).max(150),
  category: z.enum(['PROCEDURE', 'NURSING', 'CONSUMABLE', 'OTHER']),
  price: paise,
  gstRatePercent: taxRate.default(0),
});
export const updateServiceChargeSchema = serviceChargeSchema.extend({ isActive: z.boolean() }).partial();

export const reportRangeSchema = z
  .object({ from: dateOnlySchema, to: dateOnlySchema })
  .refine((v) => v.from <= v.to, 'From must be before To');
export type ReportRange = z.infer<typeof reportRangeSchema>;
