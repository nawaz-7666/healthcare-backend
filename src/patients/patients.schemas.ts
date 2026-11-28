import { z } from 'zod';
import { dateOnlySchema, istToday } from '../common/dates.js';
import { indianMobileSchema } from '../users/users.schemas.js';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

export const genderSchema = z.enum(['MALE', 'FEMALE', 'OTHER']);
export const bloodGroupSchema = z.enum(['A_POS', 'A_NEG', 'B_POS', 'B_NEG', 'AB_POS', 'AB_NEG', 'O_POS', 'O_NEG', 'UNKNOWN']);
export const idProofTypeSchema = z.enum(['AADHAAR', 'PAN', 'VOTER_ID', 'PASSPORT', 'DRIVING_LICENCE', 'OTHER']);

const pastDateSchema = dateOnlySchema.refine((d) => d <= istToday(), 'Date cannot be in the future');

const patientFields = {
  firstName: z.string().trim().min(1, 'First name is required').max(100),
  lastName: optionalText(100),
  gender: genderSchema,
  dateOfBirth: pastDateSchema.nullable().optional(),
  bloodGroup: bloodGroupSchema.optional(),
  phone: indianMobileSchema,
  email: z
    .string()
    .trim()
    .toLowerCase()
    .transform((v) => (v === '' ? null : v))
    .pipe(z.email().max(254).nullable())
    .optional(),
  addressLine: optionalText(250),
  city: optionalText(100),
  state: optionalText(100),
  pincode: z
    .string()
    .trim()
    .transform((v) => (v === '' ? null : v))
    .pipe(z.string().regex(/^[1-9]\d{5}$/, 'Enter a valid 6-digit PIN code').nullable())
    .optional(),
  emergencyContactName: optionalText(120),
  emergencyContactPhone: indianMobileSchema.nullable().optional(),
  emergencyContactRelation: optionalText(60),
  idProofType: idProofTypeSchema.nullable().optional(),
  /** Only the last 4 characters of the ID are stored (data minimisation). */
  idProofLast4: z
    .string()
    .trim()
    .toUpperCase()
    .transform((v) => (v === '' ? null : v))
    .pipe(z.string().regex(/^[A-Z0-9]{4}$/, 'Enter the last 4 characters only').nullable())
    .optional(),
  notes: optionalText(1000),
};

export const createPatientSchema = z.object({
  ...patientFields,
  /** DPDP Act: explicit consent to store and process health data is required at registration. */
  consent: z.literal(true, 'Patient consent is required to register'),
  /** Optional: link an online booking to the new patient. */
  appointmentId: z.uuid().optional(),
});
export type CreatePatientInput = z.infer<typeof createPatientSchema>;

export const updatePatientSchema = z.object(patientFields).partial();
export type UpdatePatientInput = z.infer<typeof updatePatientSchema>;

export const listPatientsQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListPatientsQuery = z.infer<typeof listPatientsQuerySchema>;

// ── Clinical sub-records ──

export const createAllergySchema = z.object({
  allergen: z.string().trim().min(1).max(120),
  type: z.enum(['DRUG', 'FOOD', 'ENVIRONMENTAL', 'OTHER']),
  severity: z.enum(['MILD', 'MODERATE', 'SEVERE', 'LIFE_THREATENING']),
  reaction: optionalText(250),
});
export const updateAllergySchema = createAllergySchema.extend({ isActive: z.boolean() }).partial();

export const createHistorySchema = z.object({
  type: z.enum(['CHRONIC_CONDITION', 'PAST_ILLNESS', 'SURGERY', 'FAMILY_HISTORY', 'OTHER']),
  condition: z.string().trim().min(1).max(250),
  status: z.enum(['ACTIVE', 'RESOLVED']).default('ACTIVE'),
  diagnosedOn: pastDateSchema.nullable().optional(),
  notes: optionalText(1000),
});
export const updateHistorySchema = createHistorySchema.partial();

export const createMedicationSchema = z.object({
  medicineName: z.string().trim().min(1).max(150),
  dosage: optionalText(60),
  frequency: optionalText(100),
  route: optionalText(40),
  startDate: dateOnlySchema.nullable().optional(),
  endDate: dateOnlySchema.nullable().optional(),
  isCurrent: z.boolean().default(true),
  isPreferred: z.boolean().default(false),
  notes: optionalText(500),
});
export const updateMedicationSchema = createMedicationSchema.partial();

const intIn = (min: number, max: number) => z.number().int().min(min).max(max).nullable().optional();
const decIn = (min: number, max: number) => z.number().min(min).max(max).nullable().optional();

export const createVitalSchema = z
  .object({
    bpSystolic: intIn(40, 300),
    bpDiastolic: intIn(20, 200),
    pulse: intIn(20, 250),
    temperatureC: decIn(30, 45),
    spo2: intIn(50, 100),
    respiratoryRate: intIn(4, 80),
    weightKg: decIn(0.3, 400),
    heightCm: decIn(20, 250),
    bloodSugarMgDl: intIn(10, 1000),
    notes: optionalText(500),
  })
  .refine((v) => Object.entries(v).some(([k, value]) => k !== 'notes' && value != null), 'Enter at least one measurement');

export type CreateAllergyInput = z.infer<typeof createAllergySchema>;
export type UpdateAllergyInput = z.infer<typeof updateAllergySchema>;
export type CreateHistoryInput = z.infer<typeof createHistorySchema>;
export type UpdateHistoryInput = z.infer<typeof updateHistorySchema>;
export type CreateMedicationInput = z.infer<typeof createMedicationSchema>;
export type UpdateMedicationInput = z.infer<typeof updateMedicationSchema>;
export type CreateVitalInput = z.infer<typeof createVitalSchema>;
