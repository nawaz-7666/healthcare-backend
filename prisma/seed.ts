/**
 * DEVELOPMENT SEED — 100% fictional data. Never run against production.
 *
 *   npx prisma db seed          (runs once; skips if already seeded)
 *   npm run db:reset            (drops everything, re-migrates, re-seeds)
 */
import 'dotenv/config';
import { PasswordHasher } from '@nestjs/authentication';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import type { Role } from '../src/generated/prisma/enums.js';

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to seed: NODE_ENV=production. Seed data is fake and only for development.');
  process.exit(1);
}
const DEFAULT_PASSWORD = process.env.SEED_DEFAULT_PASSWORD;
if (!DEFAULT_PASSWORD || DEFAULT_PASSWORD.length < 10) {
  console.error('Set SEED_DEFAULT_PASSWORD (min 10 chars) in .env before seeding.');
  process.exit(1);
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL! }),
});
const hasher = new PasswordHasher();

const rupees = (amount: number) => Math.round(amount * 100); // → paise
const YEAR = new Date().getFullYear();

/** Calendar date in India (Asia/Kolkata), `offsetDays` from today, as a UTC-midnight Date for @db.Date columns. */
function istDate(offsetDays = 0): Date {
  const nowIst = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  return new Date(Date.UTC(nowIst.getUTCFullYear(), nowIst.getUTCMonth(), nowIst.getUTCDate() + offsetDays));
}
/** A timestamp `daysAgo` days ago at the given IST hour. */
function istTimestamp(daysAgo: number, hour: number): Date {
  const d = istDate(-daysAgo);
  return new Date(d.getTime() + (hour - 5.5) * 60 * 60 * 1000);
}
function addMinutes(time: string, minutes: number): string {
  const [h, m] = time.split(':').map(Number);
  const total = h * 60 + m + minutes;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

async function main() {
  const already = await prisma.hospitalSetting.findUnique({ where: { key: 'seed.version' } });
  if (already) {
    console.log('Database already seeded — skipping. Use `npm run db:reset` to start fresh.');
    return;
  }

  console.log('Seeding hospital settings...');
  const settings: Record<string, unknown> = {
    'hospital.profile': {
      name: 'Vithara HealthCare',
      tagline: 'Caring for every family',
      addressLine: '123 Sample Road (dummy address)',
      city: 'Pune',
      state: 'Maharashtra',
      pincode: '411001',
      phone: '+91 00000 00000',
      email: 'contact@vithara.test',
      gstin: null,
      registrationNumber: null,
    },
    'billing.currency': 'INR',
    'billing.timezone': 'Asia/Kolkata',
    'billing.registrationFee': rupees(100),
    'billing.defaultServiceGstPercent': 0,
    'numbering.prefixes': { uhid: 'VH', bill: 'BILL', receipt: 'RCPT', admission: 'IPD', lab: 'LAB' },
    'appointments.bookingWindowDays': 30,
  };
  for (const [key, value] of Object.entries(settings)) {
    await prisma.hospitalSetting.create({ data: { key, value: value as never } });
  }

  console.log('Seeding staff users...');
  const passwordHash = await hasher.hash(DEFAULT_PASSWORD!);
  const staff: { email: string; fullName: string; role: Role; phone: string }[] = [
    { email: 'admin@vithara.test', fullName: 'Asha Admin', role: 'ADMIN', phone: '9000000001' },
    { email: 'reception@vithara.test', fullName: 'Rekha Reception', role: 'RECEPTIONIST', phone: '9000000002' },
    { email: 'nurse@vithara.test', fullName: 'Neha Nurse', role: 'NURSE', phone: '9000000003' },
    { email: 'lab@vithara.test', fullName: 'Lalit Labtech', role: 'LAB_TECH', phone: '9000000004' },
    { email: 'accounts@vithara.test', fullName: 'Arun Accounts', role: 'ACCOUNTANT', phone: '9000000005' },
    { email: 'pharmacy@vithara.test', fullName: 'Pooja Pharmacist', role: 'PHARMACIST', phone: '9000000006' },
  ];
  const users: Record<string, string> = {};
  for (const s of staff) {
    const u = await prisma.user.create({ data: { ...s, passwordHash } });
    users[s.role] = u.id;
  }

  console.log('Seeding specialties and doctors...');
  const specialtyNames = {
    gyn: ['Obstetrics & Gynaecology', 'Pregnancy care, delivery and women’s health'],
    ped: ['Paediatrics', 'Care for newborns, children and adolescents'],
    gen: ['General Medicine', 'Fever, infections, diabetes, BP and general illness'],
    derm: ['Dermatology', 'Skin, hair and nail conditions'],
  } as const;
  const specialty: Record<keyof typeof specialtyNames, string> = { gyn: '', ped: '', gen: '', derm: '' };
  for (const [k, [name, description]] of Object.entries(specialtyNames)) {
    // The departments may already exist (a migration adds them): reuse them.
    specialty[k as keyof typeof specialtyNames] = (await prisma.specialty.upsert({ where: { name }, create: { name, description }, update: {} })).id;
  }

  type Slot = { days: number[]; start: string; end: string };
  const doctorSeeds: {
    key: string;
    email: string;
    fullName: string;
    spec: keyof typeof specialtyNames;
    type: 'IN_HOUSE' | 'VISITING';
    qualification: string;
    fee: number;
    followUp: number;
    ipVisit: number;
    slot: number;
    schedule: Slot[];
  }[] = [
    {
      key: 'gyn1', email: 'dr.ananya@vithara.test', fullName: 'Dr. Ananya Kulkarni', spec: 'gyn', type: 'IN_HOUSE',
      qualification: 'MBBS, MS (OBG)', fee: 600, followUp: 300, ipVisit: 800, slot: 15,
      schedule: [{ days: [1, 2, 3, 4, 5, 6], start: '10:00', end: '13:00' }, { days: [1, 3, 5], start: '17:00', end: '19:00' }],
    },
    {
      key: 'gyn2', email: 'dr.kavita@vithara.test', fullName: 'Dr. Kavita Deshpande', spec: 'gyn', type: 'VISITING',
      qualification: 'MBBS, DGO, DNB', fee: 800, followUp: 400, ipVisit: 1000, slot: 20,
      schedule: [{ days: [3, 6], start: '15:00', end: '18:00' }],
    },
    {
      key: 'ped1', email: 'dr.rohan@vithara.test', fullName: 'Dr. Rohan Mehta', spec: 'ped', type: 'IN_HOUSE',
      qualification: 'MBBS, MD (Paediatrics)', fee: 500, followUp: 250, ipVisit: 700, slot: 15,
      schedule: [{ days: [1, 2, 3, 4, 5, 6], start: '09:30', end: '13:30' }],
    },
    {
      key: 'gen1', email: 'dr.sameer@vithara.test', fullName: 'Dr. Sameer Joshi', spec: 'gen', type: 'IN_HOUSE',
      qualification: 'MBBS, MD (General Medicine)', fee: 400, followUp: 200, ipVisit: 600, slot: 10,
      schedule: [{ days: [1, 2, 3, 4, 5, 6], start: '09:00', end: '14:00' }, { days: [1, 2, 3, 4, 5], start: '18:00', end: '20:00' }],
    },
    {
      key: 'derm1', email: 'dr.priya@vithara.test', fullName: 'Dr. Priya Nair', spec: 'derm', type: 'VISITING',
      qualification: 'MBBS, MD (DVL)', fee: 700, followUp: 350, ipVisit: 900, slot: 15,
      schedule: [{ days: [2, 4], start: '16:00', end: '19:00' }, { days: [6], start: '11:00', end: '14:00' }],
    },
  ];
  const doctors: Record<string, { id: string; fee: number; ipVisit: number; slot: number; schedule: Slot[] }> = {};
  for (const d of doctorSeeds) {
    const user = await prisma.user.create({
      data: { email: d.email, fullName: d.fullName, role: 'DOCTOR', passwordHash, phone: null },
    });
    const doctor = await prisma.doctor.create({
      data: {
        userId: user.id,
        fullName: d.fullName,
        specialtyId: specialty[d.spec],
        type: d.type,
        qualification: d.qualification,
        registrationNumber: `MMC-DUMMY-${Math.floor(10000 + Math.random() * 89999)}`,
        consultationFee: rupees(d.fee),
        followUpFee: rupees(d.followUp),
        ipVisitFee: rupees(d.ipVisit),
        slotDurationMinutes: d.slot,
        email: d.email,
        schedules: {
          create: d.schedule.flatMap((s) => s.days.map((dayOfWeek) => ({ dayOfWeek, startTime: s.start, endTime: s.end }))),
        },
      },
    });
    doctors[d.key] = { id: doctor.id, fee: rupees(d.fee), ipVisit: rupees(d.ipVisit), slot: d.slot, schedule: d.schedule };
  }
  // A leave day for the visiting dermatologist next week
  await prisma.doctorLeave.create({ data: { doctorId: doctors.derm1.id, date: istDate(7), reason: 'Conference' } });

  console.log('Seeding rooms and 10 beds...');
  const roomSeeds = [
    { roomNumber: 'G-101', type: 'GENERAL' as const, floor: 1, daily: 1500, nursing: 300, beds: ['G-101-A', 'G-101-B', 'G-101-C', 'G-101-D'] },
    { roomNumber: 'S-201', type: 'SEMI_PRIVATE' as const, floor: 2, daily: 2500, nursing: 400, beds: ['S-201-A', 'S-201-B'] },
    { roomNumber: 'S-202', type: 'SEMI_PRIVATE' as const, floor: 2, daily: 2500, nursing: 400, beds: ['S-202-A', 'S-202-B'] },
    { roomNumber: 'P-301', type: 'PRIVATE' as const, floor: 3, daily: 4000, nursing: 500, beds: ['P-301'] },
    { roomNumber: 'P-302', type: 'PRIVATE' as const, floor: 3, daily: 4000, nursing: 500, beds: ['P-302'] },
  ];
  const beds: Record<string, { id: string; daily: number; nursing: number }> = {};
  for (const r of roomSeeds) {
    const room = await prisma.room.create({
      data: {
        roomNumber: r.roomNumber, type: r.type, floor: r.floor,
        dailyCharge: rupees(r.daily), nursingChargePerDay: rupees(r.nursing),
        beds: { create: r.beds.map((bedNumber) => ({ bedNumber })) },
      },
      include: { beds: true },
    });
    for (const b of room.beds) beds[b.bedNumber] = { id: b.id, daily: room.dailyCharge, nursing: room.nursingChargePerDay };
  }

  console.log('Seeding lab test catalog...');
  type Param = { name: string; unit?: string; low?: number; high?: number; text?: string };
  const labSeeds: { code: string; name: string; category: string; sample: string; price: number; tat: number; params: Param[] }[] = [
    { code: 'CBC', name: 'Complete Blood Count', category: 'Haematology', sample: 'Blood (EDTA)', price: 350, tat: 6, params: [
      { name: 'Haemoglobin', unit: 'g/dL', low: 12, high: 17 },
      { name: 'Total WBC Count', unit: 'cells/µL', low: 4000, high: 11000 },
      { name: 'Platelet Count', unit: 'lakh/µL', low: 1.5, high: 4.5 },
      { name: 'RBC Count', unit: 'million/µL', low: 4.2, high: 5.9 },
    ] },
    { code: 'FBS', name: 'Fasting Blood Sugar', category: 'Biochemistry', sample: 'Blood (Fluoride)', price: 100, tat: 4, params: [
      { name: 'Glucose, Fasting', unit: 'mg/dL', low: 70, high: 100 },
    ] },
    { code: 'PPBS', name: 'Post Prandial Blood Sugar', category: 'Biochemistry', sample: 'Blood (Fluoride)', price: 100, tat: 4, params: [
      { name: 'Glucose, PP', unit: 'mg/dL', low: 70, high: 140 },
    ] },
    { code: 'HBA1C', name: 'HbA1c (Glycated Haemoglobin)', category: 'Biochemistry', sample: 'Blood (EDTA)', price: 500, tat: 24, params: [
      { name: 'HbA1c', unit: '%', low: 4, high: 5.6 },
    ] },
    { code: 'LIPID', name: 'Lipid Profile', category: 'Biochemistry', sample: 'Blood (Serum)', price: 600, tat: 12, params: [
      { name: 'Total Cholesterol', unit: 'mg/dL', high: 200 },
      { name: 'Triglycerides', unit: 'mg/dL', high: 150 },
      { name: 'HDL Cholesterol', unit: 'mg/dL', low: 40 },
      { name: 'LDL Cholesterol', unit: 'mg/dL', high: 100 },
    ] },
    { code: 'LFT', name: 'Liver Function Test', category: 'Biochemistry', sample: 'Blood (Serum)', price: 700, tat: 12, params: [
      { name: 'Total Bilirubin', unit: 'mg/dL', low: 0.2, high: 1.2 },
      { name: 'SGOT (AST)', unit: 'U/L', high: 40 },
      { name: 'SGPT (ALT)', unit: 'U/L', high: 41 },
    ] },
    { code: 'KFT', name: 'Kidney Function Test', category: 'Biochemistry', sample: 'Blood (Serum)', price: 650, tat: 12, params: [
      { name: 'Serum Creatinine', unit: 'mg/dL', low: 0.6, high: 1.3 },
      { name: 'Blood Urea', unit: 'mg/dL', low: 15, high: 40 },
    ] },
    { code: 'TSH', name: 'Thyroid Stimulating Hormone', category: 'Hormones', sample: 'Blood (Serum)', price: 350, tat: 24, params: [
      { name: 'TSH', unit: 'µIU/mL', low: 0.4, high: 4.0 },
    ] },
    { code: 'URINE-R', name: 'Urine Routine & Microscopy', category: 'Clinical Pathology', sample: 'Urine', price: 150, tat: 4, params: [
      { name: 'Protein', text: 'Nil' },
      { name: 'Sugar', text: 'Nil' },
      { name: 'Pus Cells', unit: '/hpf', low: 0, high: 5 },
    ] },
    { code: 'CRP', name: 'C-Reactive Protein', category: 'Serology', sample: 'Blood (Serum)', price: 400, tat: 6, params: [
      { name: 'CRP', unit: 'mg/L', high: 6 },
    ] },
    { code: 'NS1', name: 'Dengue NS1 Antigen', category: 'Serology', sample: 'Blood (Serum)', price: 600, tat: 6, params: [
      { name: 'Dengue NS1 Antigen', text: 'Negative' },
    ] },
    { code: 'WIDAL', name: 'Widal Test', category: 'Serology', sample: 'Blood (Serum)', price: 200, tat: 12, params: [
      { name: 'S. Typhi O', text: '< 1:80' },
      { name: 'S. Typhi H', text: '< 1:160' },
    ] },
    { code: 'BHCG', name: 'Serum Beta hCG', category: 'Hormones', sample: 'Blood (Serum)', price: 700, tat: 12, params: [
      { name: 'Beta hCG', unit: 'mIU/mL', text: 'Non-pregnant: < 5' },
    ] },
    { code: 'BGRH', name: 'Blood Group & Rh Type', category: 'Haematology', sample: 'Blood (EDTA)', price: 100, tat: 2, params: [
      { name: 'Blood Group', text: '-' },
    ] },
  ];
  const labTests: Record<string, { id: string; price: number; params: { id: string; name: string; unit: string | null; ref: string }[] }> = {};
  for (const t of labSeeds) {
    const test = await prisma.labTest.create({
      data: {
        code: t.code, name: t.name, category: t.category, sampleType: t.sample, price: rupees(t.price), turnaroundHours: t.tat,
        parameters: {
          create: t.params.map((p, i) => ({
            name: p.name, unit: p.unit ?? null, refLow: p.low ?? null, refHigh: p.high ?? null, referenceText: p.text ?? null, sortOrder: i,
          })),
        },
      },
      include: { parameters: { orderBy: { sortOrder: 'asc' } } },
    });
    labTests[t.code] = {
      id: test.id,
      price: test.price,
      params: test.parameters.map((p, i) => {
        const s = t.params[i];
        const ref = s.text ?? (s.low !== undefined && s.high !== undefined ? `${s.low} - ${s.high}` : s.high !== undefined ? `< ${s.high}` : `> ${s.low}`);
        return { id: p.id, name: p.name, unit: p.unit, ref };
      }),
    };
  }

  console.log('Seeding services and medicines...');
  await prisma.serviceCharge.createMany({
    data: [
      { code: 'REG', name: 'Registration Fee', category: 'OTHER', price: rupees(100) },
      { code: 'ECG', name: 'ECG', category: 'PROCEDURE', price: rupees(300) },
      { code: 'DRESS', name: 'Dressing (small)', category: 'PROCEDURE', price: rupees(200) },
      { code: 'INJ', name: 'Injection Administration', category: 'NURSING', price: rupees(100) },
      { code: 'NEB', name: 'Nebulization', category: 'NURSING', price: rupees(150) },
      { code: 'IVC', name: 'IV Cannulation', category: 'NURSING', price: rupees(250) },
      { code: 'NVD', name: 'Normal Delivery Package', category: 'PROCEDURE', price: rupees(25000) },
      { code: 'LSCS', name: 'Caesarean Section (LSCS) Package', category: 'PROCEDURE', price: rupees(55000) },
      { code: 'OXY', name: 'Oxygen (per hour)', category: 'CONSUMABLE', price: rupees(150) },
    ],
  });
  await prisma.medicine.createMany({
    data: [
      { name: 'Paracetamol 500', genericName: 'Paracetamol', form: 'Tablet', strength: '500 mg', unitPrice: rupees(2), gstRatePercent: 12 },
      { name: 'Amoxicillin 500', genericName: 'Amoxicillin', form: 'Capsule', strength: '500 mg', unitPrice: rupees(8), gstRatePercent: 12 },
      { name: 'Cetirizine 10', genericName: 'Cetirizine', form: 'Tablet', strength: '10 mg', unitPrice: rupees(2), gstRatePercent: 12 },
      { name: 'Pantoprazole 40', genericName: 'Pantoprazole', form: 'Tablet', strength: '40 mg', unitPrice: rupees(6), gstRatePercent: 12 },
      { name: 'Metformin 500', genericName: 'Metformin', form: 'Tablet', strength: '500 mg', unitPrice: rupees(3), gstRatePercent: 12 },
      { name: 'Amlodipine 5', genericName: 'Amlodipine', form: 'Tablet', strength: '5 mg', unitPrice: rupees(3), gstRatePercent: 12 },
      { name: 'Iron + Folic Acid', genericName: 'Ferrous sulphate + Folic acid', form: 'Tablet', unitPrice: rupees(3), gstRatePercent: 12 },
      { name: 'ORS Sachet', genericName: 'Oral Rehydration Salts', form: 'Powder', unitPrice: rupees(20), gstRatePercent: 12 },
      { name: 'Paracetamol Syrup', genericName: 'Paracetamol', form: 'Syrup', strength: '250 mg/5 mL', unitPrice: rupees(45), gstRatePercent: 12 },
      { name: 'Calamine Lotion', genericName: 'Calamine', form: 'Lotion', unitPrice: rupees(95), gstRatePercent: 12 },
      { name: 'Ceftriaxone 1g Inj', genericName: 'Ceftriaxone', form: 'Injection', strength: '1 g', unitPrice: rupees(65), gstRatePercent: 12 },
      { name: 'Normal Saline 500 mL', genericName: 'Sodium chloride 0.9%', form: 'IV Fluid', unitPrice: rupees(40), gstRatePercent: 12 },
    ],
  });

  console.log('Seeding pharmacy stock (fictional batches)...');
  const meds = await prisma.medicine.findMany({ orderBy: { name: 'asc' } });
  for (const [i, m] of meds.entries()) {
    // Every 4th medicine is low on stock; one batch expires soon (to show alerts), one in ~18 months.
    const low = i % 4 === 0;
    await prisma.medicineBatch.create({
      data: { medicineId: m.id, batchNumber: `B${YEAR}-${100 + i}A`, expiryDate: istDate(45 + i), quantity: low ? 8 : 60, purchasePrice: Math.round(m.unitPrice * 0.7) },
    });
    if (!low) {
      await prisma.medicineBatch.create({
        data: { medicineId: m.id, batchNumber: `B${YEAR}-${100 + i}B`, expiryDate: istDate(540), quantity: 200, purchasePrice: Math.round(m.unitPrice * 0.7) },
      });
    }
  }

  console.log('Seeding fictional patients...');
  const patientSeeds = [
    { firstName: 'Rahul', lastName: 'Patil', gender: 'MALE', dob: '1985-04-12', blood: 'B_POS', city: 'Pune' },
    { firstName: 'Sneha', lastName: 'Kulkarni', gender: 'FEMALE', dob: '1994-09-03', blood: 'O_POS', city: 'Pune' },
    { firstName: 'Aarav', lastName: 'Shinde', gender: 'MALE', dob: '2021-01-20', blood: 'A_POS', city: 'Pimpri' },
    { firstName: 'Fatima', lastName: 'Shaikh', gender: 'FEMALE', dob: '1990-12-15', blood: 'AB_POS', city: 'Pune' },
    { firstName: 'Vikram', lastName: 'Rao', gender: 'MALE', dob: '1958-07-30', blood: 'O_NEG', city: 'Hadapsar' },
    { firstName: 'Meera', lastName: 'Iyer', gender: 'FEMALE', dob: '1972-02-08', blood: 'B_NEG', city: 'Kothrud' },
    { firstName: 'Kabir', lastName: 'Singh', gender: 'MALE', dob: '2015-06-25', blood: 'UNKNOWN', city: 'Pune' },
    { firstName: 'Pooja', lastName: 'Jadhav', gender: 'FEMALE', dob: '1998-11-11', blood: 'A_NEG', city: 'Wakad' },
  ] as const;
  const patients: string[] = [];
  for (const [i, p] of patientSeeds.entries()) {
    const n = i + 1;
    const patient = await prisma.patient.create({
      data: {
        uhid: `VH-${YEAR}-${String(n).padStart(6, '0')}`,
        firstName: p.firstName,
        lastName: p.lastName,
        gender: p.gender,
        dateOfBirth: new Date(`${p.dob}T00:00:00Z`),
        bloodGroup: p.blood,
        phone: `90000100${String(n).padStart(2, '0')}`,
        email: `${p.firstName.toLowerCase()}.${p.lastName.toLowerCase()}@example.com`,
        addressLine: `${n} Dummy Street`,
        city: p.city,
        state: 'Maharashtra',
        pincode: '411001',
        emergencyContactName: `Relative of ${p.firstName}`,
        emergencyContactPhone: `90000200${String(n).padStart(2, '0')}`,
        emergencyContactRelation: 'Family',
        consentGivenAt: istTimestamp(30, 10),
      },
    });
    patients.push(patient.id);
  }
  await prisma.sequence.create({ data: { name: `UHID-${YEAR}`, value: patientSeeds.length } });
  const [rahul, sneha, aarav, fatima, vikram, meera, kabir] = patients;
  const nurse = users.NURSE;

  await prisma.allergy.createMany({
    data: [
      { patientId: rahul, allergen: 'Penicillin', type: 'DRUG', severity: 'SEVERE', reaction: 'Rash, breathing difficulty', recordedById: nurse },
      { patientId: aarav, allergen: 'Peanuts', type: 'FOOD', severity: 'LIFE_THREATENING', reaction: 'Anaphylaxis', recordedById: nurse },
      { patientId: fatima, allergen: 'Sulfa drugs', type: 'DRUG', severity: 'MODERATE', reaction: 'Hives', recordedById: nurse },
      { patientId: meera, allergen: 'Dust mites', type: 'ENVIRONMENTAL', severity: 'MILD', reaction: 'Sneezing', recordedById: nurse },
      { patientId: vikram, allergen: 'Aspirin', type: 'DRUG', severity: 'MODERATE', reaction: 'Gastric bleeding history', recordedById: nurse },
    ],
  });
  await prisma.medicalHistory.createMany({
    data: [
      { patientId: rahul, type: 'CHRONIC_CONDITION', condition: 'Type 2 Diabetes Mellitus', diagnosedOn: new Date('2019-03-01'), recordedById: nurse },
      { patientId: rahul, type: 'FAMILY_HISTORY', condition: 'Father: hypertension', recordedById: nurse },
      { patientId: vikram, type: 'CHRONIC_CONDITION', condition: 'Hypertension', diagnosedOn: new Date('2012-06-10'), recordedById: nurse },
      { patientId: vikram, type: 'SURGERY', condition: 'Appendectomy', diagnosedOn: new Date('1995-08-20'), status: 'RESOLVED', recordedById: nurse },
      { patientId: sneha, type: 'OTHER', condition: 'G2P1 — currently pregnant (2nd trimester)', recordedById: nurse },
      { patientId: meera, type: 'CHRONIC_CONDITION', condition: 'Hypothyroidism', diagnosedOn: new Date('2016-01-15'), recordedById: nurse },
      { patientId: kabir, type: 'PAST_ILLNESS', condition: 'Dengue fever', diagnosedOn: new Date('2023-09-05'), status: 'RESOLVED', recordedById: nurse },
    ],
  });
  await prisma.patientMedication.createMany({
    data: [
      { patientId: rahul, medicineName: 'Metformin 500', dosage: '500 mg', frequency: '1-0-1 after food', route: 'oral', isCurrent: true, isPreferred: true, recordedById: nurse },
      { patientId: vikram, medicineName: 'Amlodipine 5', dosage: '5 mg', frequency: '1-0-0', route: 'oral', isCurrent: true, isPreferred: true, recordedById: nurse },
      { patientId: meera, medicineName: 'Thyroxine 50', dosage: '50 mcg', frequency: 'Once daily, empty stomach', route: 'oral', isCurrent: true, isPreferred: true, recordedById: nurse },
      { patientId: sneha, medicineName: 'Iron + Folic Acid', dosage: '1 tab', frequency: '0-0-1', route: 'oral', isCurrent: true, recordedById: nurse },
      { patientId: fatima, medicineName: 'Crocin (Paracetamol)', notes: 'Prefers Crocin brand for fever', isCurrent: false, isPreferred: true, recordedById: nurse },
    ],
  });
  await prisma.vital.createMany({
    data: [
      { patientId: rahul, recordedAt: istTimestamp(10, 10), bpSystolic: 132, bpDiastolic: 86, pulse: 78, temperatureC: 36.8, spo2: 98, weightKg: 82.5, heightCm: 172, bloodSugarMgDl: 156, recordedById: nurse },
      { patientId: sneha, recordedAt: istTimestamp(5, 11), bpSystolic: 112, bpDiastolic: 72, pulse: 84, temperatureC: 36.9, spo2: 99, weightKg: 61.2, heightCm: 160, recordedById: nurse },
      { patientId: aarav, recordedAt: istTimestamp(2, 10), pulse: 110, temperatureC: 38.6, spo2: 97, weightKg: 14.3, heightCm: 96, recordedById: nurse },
      { patientId: vikram, recordedAt: istTimestamp(3, 9), bpSystolic: 150, bpDiastolic: 94, pulse: 88, temperatureC: 38.9, spo2: 95, weightKg: 70.0, heightCm: 168, recordedById: nurse },
    ],
  });

  console.log('Seeding appointments (past, today and upcoming)...');
  type ApptSeed = {
    doctor: string; dayOffset: number; patient?: string; name: string; phone: string; email?: string;
    status: 'BOOKED' | 'CHECKED_IN' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW'; source: 'ONLINE' | 'PHONE' | 'WALK_IN';
    type?: 'NEW' | 'FOLLOW_UP'; reason: string;
  };
  const apptSeeds: ApptSeed[] = [
    { doctor: 'gen1', dayOffset: -10, patient: rahul, name: 'Rahul Patil', phone: '9000010001', status: 'COMPLETED', source: 'WALK_IN', reason: 'Diabetes review' },
    { doctor: 'gyn1', dayOffset: -5, patient: sneha, name: 'Sneha Kulkarni', phone: '9000010002', status: 'COMPLETED', source: 'PHONE', reason: 'Antenatal check-up' },
    { doctor: 'ped1', dayOffset: -2, patient: aarav, name: 'Aarav Shinde', phone: '9000010003', status: 'COMPLETED', source: 'WALK_IN', reason: 'High fever since 2 days' },
    { doctor: 'gen1', dayOffset: -3, patient: kabir, name: 'Kabir Singh', phone: '9000010007', status: 'NO_SHOW', source: 'ONLINE', reason: 'Cough' },
    { doctor: 'gen1', dayOffset: 0, patient: meera, name: 'Meera Iyer', phone: '9000010006', status: 'CHECKED_IN', source: 'PHONE', type: 'FOLLOW_UP', reason: 'Thyroid follow-up' },
    { doctor: 'gen1', dayOffset: 0, patient: rahul, name: 'Rahul Patil', phone: '9000010001', status: 'BOOKED', source: 'PHONE', type: 'FOLLOW_UP', reason: 'Sugar report review' },
    { doctor: 'ped1', dayOffset: 0, patient: kabir, name: 'Kabir Singh', phone: '9000010007', status: 'BOOKED', source: 'ONLINE', reason: 'Vaccination' },
    { doctor: 'gyn1', dayOffset: 1, patient: sneha, name: 'Sneha Kulkarni', phone: '9000010002', status: 'BOOKED', source: 'ONLINE', type: 'FOLLOW_UP', reason: 'Monthly antenatal visit' },
    { doctor: 'gyn1', dayOffset: 2, name: 'Nisha Verma', phone: '9000030001', email: 'nisha.verma@example.com', status: 'BOOKED', source: 'ONLINE', reason: 'Irregular periods' },
    { doctor: 'derm1', dayOffset: 3, patient: fatima, name: 'Fatima Shaikh', phone: '9000010004', status: 'BOOKED', source: 'ONLINE', reason: 'Skin allergy / rashes' },
    { doctor: 'derm1', dayOffset: 4, name: 'Arjun Kale', phone: '9000030002', status: 'BOOKED', source: 'ONLINE', reason: 'Acne' },
    { doctor: 'ped1', dayOffset: 5, name: 'Baby of Pooja Jadhav', phone: '9000010008', status: 'BOOKED', source: 'PHONE', reason: 'Newborn check-up' },
    { doctor: 'gen1', dayOffset: 6, name: 'Suresh Pawar', phone: '9000030003', status: 'CANCELLED', source: 'ONLINE', reason: 'Body ache' },
  ];
  const tokenCounter = new Map<string, number>();
  const appointmentIds: Record<string, string> = {};
  for (const [i, a] of apptSeeds.entries()) {
    const doc = doctors[a.doctor];
    const date = istDate(a.dayOffset);
    const key = `${a.doctor}:${date.toISOString()}`;
    const token = (tokenCounter.get(key) ?? 0) + 1;
    tokenCounter.set(key, token);
    // Use the doctor's first session of that weekday (or the first session overall) for the slot time.
    const session = doc.schedule.find((s) => s.days.includes(date.getUTCDay())) ?? doc.schedule[0];
    const startTime = addMinutes(session.start, (token - 1) * doc.slot);
    const appt = await prisma.appointment.create({
      data: {
        patientId: a.patient ?? null,
        doctorId: doc.id,
        date,
        startTime,
        endTime: addMinutes(startTime, doc.slot),
        tokenNumber: token,
        status: a.status,
        type: a.type ?? 'NEW',
        source: a.source,
        reason: a.reason,
        bookingName: a.name,
        bookingPhone: a.phone,
        bookingEmail: a.email ?? null,
        cancellationReason: a.status === 'CANCELLED' ? 'Patient requested cancellation' : null,
        createdById: a.source === 'ONLINE' ? null : users.RECEPTIONIST,
      },
    });
    appointmentIds[i] = appt.id;
  }

  console.log('Seeding a completed OPD visit with lab test and paid bill...');
  const rahulVisit = await prisma.visit.create({
    data: {
      appointmentId: appointmentIds[0], patientId: rahul, doctorId: doctors.gen1.id, visitDate: istTimestamp(10, 10),
      chiefComplaint: 'Routine diabetes review', diagnosis: 'Type 2 DM — suboptimal control', notes: 'Advised diet control and HbA1c.',
      followUpDate: istDate(0),
    },
  });
  await prisma.prescription.create({
    data: {
      patientId: rahul, doctorId: doctors.gen1.id, visitId: rahulVisit.id, notes: 'Continue current medication',
      items: { create: [{ medicineName: 'Metformin 500', dosage: '500 mg', frequency: '1-0-1 after food', durationDays: 30 }] },
    },
  });
  const hba1c = labTests.HBA1C;
  await prisma.labOrder.create({
    data: {
      orderNumber: `LAB-${YEAR}-000001`, patientId: rahul, orderedByDoctorId: doctors.gen1.id, visitId: rahulVisit.id,
      status: 'COMPLETED', orderedAt: istTimestamp(10, 11), createdById: users.RECEPTIONIST,
      items: {
        create: [{
          labTestId: hba1c.id, price: hba1c.price, status: 'COMPLETED', sampleCollectedAt: istTimestamp(10, 11),
          completedAt: istTimestamp(9, 12), performedById: users.LAB_TECH, verifiedById: users.LAB_TECH,
          results: { create: [{ parameterId: hba1c.params[0].id, parameterName: 'HbA1c', value: '7.8', unit: '%', referenceRange: hba1c.params[0].ref, flag: 'HIGH' }] },
        }],
      },
    },
  });
  const opdSubtotal = doctors.gen1.fee + hba1c.price;
  const opdBill = await prisma.bill.create({
    data: {
      billNumber: `BILL-${YEAR}-000001`, patientId: rahul, type: 'OPD', visitId: rahulVisit.id, status: 'PAID',
      subtotal: opdSubtotal, totalAmount: opdSubtotal, paidAmount: opdSubtotal, finalizedAt: istTimestamp(10, 11), createdById: users.RECEPTIONIST,
      items: {
        create: [
          { category: 'CONSULTATION', description: 'Consultation — Dr. Sameer Joshi', unitPrice: doctors.gen1.fee, amount: doctors.gen1.fee },
          { category: 'LAB_TEST', description: 'HbA1c (Glycated Haemoglobin)', unitPrice: hba1c.price, amount: hba1c.price },
        ],
      },
    },
  });
  await prisma.payment.create({
    data: {
      receiptNumber: `RCPT-${YEAR}-000001`, patientId: rahul, billId: opdBill.id, type: 'PAYMENT', mode: 'UPI',
      amount: opdSubtotal, referenceNumber: 'UPI-DUMMY-0001', receivedAt: istTimestamp(10, 11), receivedById: users.RECEPTIONIST,
    },
  });

  console.log('Seeding a current IPD admission (Vikram Rao, 3 days, semi-private)...');
  const bed = beds['S-201-A'];
  const admission = await prisma.admission.create({
    data: {
      admissionNumber: `IPD-${YEAR}-0001`, patientId: vikram, admittingDoctorId: doctors.gen1.id, admittedAt: istTimestamp(3, 9),
      reason: 'High-grade fever with low platelets', provisionalDiagnosis: 'Suspected dengue fever', createdById: users.RECEPTIONIST,
      bedAssignments: { create: [{ bedId: bed.id, assignedAt: istTimestamp(3, 9), dailyCharge: bed.daily, nursingChargePerDay: bed.nursing, reason: 'Admission' }] },
      doctorVisits: {
        create: [
          { doctorId: doctors.gen1.id, visitedAt: istTimestamp(3, 10), fee: doctors.gen1.ipVisit, notes: 'Started IV fluids' },
          { doctorId: doctors.gen1.id, visitedAt: istTimestamp(2, 10), fee: doctors.gen1.ipVisit, notes: 'Platelets falling, monitor' },
          { doctorId: doctors.gen1.id, visitedAt: istTimestamp(1, 10), fee: doctors.gen1.ipVisit, notes: 'Improving' },
        ],
      },
    },
  });
  await prisma.bed.update({ where: { id: bed.id }, data: { status: 'OCCUPIED' } });
  const cbc = labTests.CBC;
  const ns1 = labTests.NS1;
  await prisma.labOrder.create({
    data: {
      orderNumber: `LAB-${YEAR}-000002`, patientId: vikram, orderedByDoctorId: doctors.gen1.id, admissionId: admission.id,
      status: 'COMPLETED', orderedAt: istTimestamp(3, 9), createdById: users.NURSE,
      items: {
        create: [
          {
            labTestId: ns1.id, price: ns1.price, status: 'COMPLETED', sampleCollectedAt: istTimestamp(3, 9), completedAt: istTimestamp(3, 15),
            performedById: users.LAB_TECH, verifiedById: users.LAB_TECH,
            results: { create: [{ parameterId: ns1.params[0].id, parameterName: ns1.params[0].name, value: 'Positive', referenceRange: 'Negative', flag: 'ABNORMAL' }] },
          },
          {
            labTestId: cbc.id, price: cbc.price, status: 'COMPLETED', sampleCollectedAt: istTimestamp(3, 9), completedAt: istTimestamp(3, 14),
            performedById: users.LAB_TECH, verifiedById: users.LAB_TECH,
            results: {
              create: [
                { parameterId: cbc.params[0].id, parameterName: 'Haemoglobin', value: '13.4', unit: 'g/dL', referenceRange: cbc.params[0].ref, flag: 'NORMAL' },
                { parameterId: cbc.params[1].id, parameterName: 'Total WBC Count', value: '3200', unit: 'cells/µL', referenceRange: cbc.params[1].ref, flag: 'LOW' },
                { parameterId: cbc.params[2].id, parameterName: 'Platelet Count', value: '0.9', unit: 'lakh/µL', referenceRange: cbc.params[2].ref, flag: 'LOW' },
                { parameterId: cbc.params[3].id, parameterName: 'RBC Count', value: '4.6', unit: 'million/µL', referenceRange: cbc.params[3].ref, flag: 'NORMAL' },
              ],
            },
          },
        ],
      },
    },
  });
  await prisma.payment.create({
    data: {
      receiptNumber: `RCPT-${YEAR}-000002`, patientId: vikram, admissionId: admission.id, type: 'ADVANCE', mode: 'CASH',
      amount: rupees(10000), receivedAt: istTimestamp(3, 9), receivedById: users.RECEPTIONIST, notes: 'Advance deposit at admission',
    },
  });

  await prisma.sequence.createMany({
    data: [
      { name: `BILL-${YEAR}`, value: 1 },
      { name: `RCPT-${YEAR}`, value: 2 },
      { name: `LAB-${YEAR}`, value: 2 },
      { name: `IPD-${YEAR}`, value: 1 },
    ],
  });
  await prisma.hospitalSetting.create({ data: { key: 'seed.version', value: { version: 1, seededAt: new Date().toISOString() } } });

  console.log('\n✅ Seed complete. Staff logins (password from SEED_DEFAULT_PASSWORD):');
  for (const s of [...staff, ...doctorSeeds.map((d) => ({ email: d.email, role: 'DOCTOR' }))]) {
    console.log(`   ${s.role.padEnd(13)} ${s.email}`);
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
