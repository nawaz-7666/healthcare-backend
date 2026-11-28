/**
 * DEMO DATA ENRICHMENT — 100% fictional. Adds a realistic clinical and billing history to the patients created by
 * prisma/seed.ts: allergies, history, medicines, vitals series, past consultations with appointments, prescriptions,
 * lab results, bills and payments, plus some of TODAY's lab and billing work so the work lists are not empty.
 *
 *   npx tsx prisma/demo-enrich.ts        (runs once; skips if already applied)
 *
 * Never run against a database with real patients.
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { computeLine } from '../src/billing/charges.js';
import { PrismaClient } from '../src/generated/prisma/client.js';
import type { BillItemCategory, PaymentMode } from '../src/generated/prisma/enums.js';
import { autoFlag, formatRange } from '../src/lab/lab-flags.js';

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to run: NODE_ENV=production. This adds fake demo data.');
  process.exit(1);
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL! }) });
const YEAR = new Date().getFullYear();
const IST = 5.5 * 3600 * 1000;

/** Calendar date (UTC midnight) `offset` days from today in India. */
function day(offset = 0): Date {
  const n = new Date(Date.now() + IST);
  return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate() + offset));
}
/** A moment `daysAgo` days ago at hh:mm India time. */
function at(daysAgo: number, hh: number, mm = 0): Date {
  return new Date(day(-daysAgo).getTime() + (hh * 60 + mm) * 60_000 - IST);
}
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

async function nextNumber(prefix: string, pad: number) {
  const name = `${prefix}-${YEAR}`;
  const rows = await prisma.$queryRaw<{ value: number }[]>`
    INSERT INTO "sequences" ("name", "value") VALUES (${name}, 1)
    ON CONFLICT ("name") DO UPDATE SET "value" = "sequences"."value" + 1 RETURNING "value"`;
  return `${prefix}-${YEAR}-${String(Number(rows[0].value)).padStart(pad, '0')}`;
}

async function main() {
  if (await prisma.hospitalSetting.findUnique({ where: { key: 'seed.enrich.v1' } })) {
    console.log('Demo enrichment already applied — skipping.');
    return;
  }

  // ── Lookups ──
  const patients = Object.fromEntries((await prisma.patient.findMany()).map((p) => [p.firstName, p]));
  const need = ['Rahul', 'Sneha', 'Aarav', 'Fatima', 'Vikram', 'Meera', 'Kabir', 'Pooja'];
  for (const n of need) if (!patients[n]) throw new Error(`Seed patient ${n} not found — run prisma/seed.ts first`);
  const doctorList = await prisma.doctor.findMany({ include: { schedules: true } });
  const doc = (part: string) => doctorList.find((d) => d.fullName.includes(part))!;
  const [sameer, ananya, kavita, rohan, priya] = ['Sameer', 'Ananya', 'Kavita', 'Rohan', 'Priya'].map(doc);
  const staff = Object.fromEntries((await prisma.user.findMany({ where: { doctor: null } })).map((u) => [u.role, u.id]));
  const nurse = staff.NURSE;
  const reception = staff.RECEPTIONIST;
  const labTech = staff.LAB_TECH;
  const pharmacist = staff.PHARMACIST ?? reception;
  const tests = Object.fromEntries((await prisma.labTest.findMany({ include: { parameters: { orderBy: { sortOrder: 'asc' } } } })).map((t) => [t.code, t]));
  const meds = Object.fromEntries((await prisma.medicine.findMany()).map((m) => [m.name, m]));
  const services = Object.fromEntries((await prisma.serviceCharge.findMany()).map((s) => [s.code, s]));

  // ── Helpers ──

  /** A past (or today's) appointment in a free slot of the doctor's session, with a token number. */
  async function appointment(patient: (typeof patients)[string], doctor: typeof sameer, daysAgo: number, status: 'COMPLETED' | 'BOOKED' | 'CHECKED_IN', reason: string, type: 'NEW' | 'FOLLOW_UP' = 'NEW') {
    const date = day(-daysAgo);
    const taken = new Set((await prisma.appointment.findMany({ where: { doctorId: doctor.id, date, status: { not: 'CANCELLED' } }, select: { startTime: true } })).map((a) => a.startTime));
    const session = doctor.schedules.find((s) => s.dayOfWeek === date.getUTCDay()) ?? doctor.schedules[0];
    let start = Number(session.startTime.slice(0, 2)) * 60 + Number(session.startTime.slice(3));
    while (taken.has(hhmm(start))) start += doctor.slotDurationMinutes;
    const last = await prisma.appointment.aggregate({ where: { doctorId: doctor.id, date }, _max: { tokenNumber: true } });
    return prisma.appointment.create({
      data: {
        patientId: patient.id, doctorId: doctor.id, date, startTime: hhmm(start), endTime: hhmm(start + doctor.slotDurationMinutes),
        tokenNumber: (last._max.tokenNumber ?? 0) + 1, status, type, source: daysAgo % 2 ? 'PHONE' : 'WALK_IN', reason,
        bookingName: [patient.firstName, patient.lastName].filter(Boolean).join(' '), bookingPhone: patient.phone, createdById: reception,
      },
    });
  }

  /** A completed consultation: appointment + visit notes. */
  async function visit(patient: (typeof patients)[string], doctor: typeof sameer, daysAgo: number, note: { complaint: string; diagnosis: string; notes: string; followUpIn?: number; type?: 'NEW' | 'FOLLOW_UP' }) {
    const appt = await appointment(patient, doctor, daysAgo, 'COMPLETED', note.complaint, note.type);
    const v = await prisma.visit.create({
      data: {
        appointmentId: appt.id, patientId: patient.id, doctorId: doctor.id, visitDate: at(daysAgo, Number(appt.startTime.slice(0, 2)), Number(appt.startTime.slice(3)) + 8),
        chiefComplaint: note.complaint, diagnosis: note.diagnosis, notes: note.notes,
        followUpDate: note.followUpIn ? day(-daysAgo + note.followUpIn) : null,
      },
    });
    return { appt, visit: v, doctor };
  }

  /** Lab order with results. `values` maps parameter name → value; missing values get a normal mid-range value. */
  async function lab(patient: (typeof patients)[string], doctor: typeof sameer | null, codes: string[], orderedAt: Date, opts: { status?: 'ORDERED' | 'SAMPLE_COLLECTED' | 'COMPLETED'; values?: Record<string, string>; visitId?: string; admissionId?: string } = {}) {
    const status = opts.status ?? 'COMPLETED';
    const order = await prisma.labOrder.create({
      data: {
        orderNumber: await nextNumber('LAB', 6), patientId: patient.id, orderedByDoctorId: doctor?.id ?? null, visitId: opts.visitId ?? null,
        admissionId: opts.admissionId ?? null, status, orderedAt, createdById: reception,
      },
    });
    const items = [];
    for (const code of codes) {
      const t = tests[code];
      const item = await prisma.labOrderItem.create({
        data: {
          labOrderId: order.id, labTestId: t.id, price: t.price, status,
          sampleCollectedAt: status === 'ORDERED' ? null : new Date(orderedAt.getTime() + 20 * 60_000),
          completedAt: status === 'COMPLETED' ? new Date(orderedAt.getTime() + 4 * 3600_000) : null,
          performedById: status === 'COMPLETED' ? labTech : null, verifiedById: status === 'COMPLETED' ? labTech : null,
        },
      });
      if (status === 'COMPLETED') {
        await prisma.labResult.createMany({
          data: t.parameters.map((p) => {
            const low = p.refLow == null ? null : Number(p.refLow);
            const high = p.refHigh == null ? null : Number(p.refHigh);
            const normal = p.referenceText ?? (low != null && high != null ? String(+((low + high) / 2).toFixed(1)) : high != null ? String(+(high * 0.75).toFixed(1)) : String(+((low ?? 1) * 1.3).toFixed(1)));
            const value = opts.values?.[p.name] ?? normal;
            return {
              labOrderItemId: item.id, parameterId: p.id, parameterName: p.name, value, unit: p.unit,
              referenceRange: formatRange({ refLow: low, refHigh: high, referenceText: p.referenceText }),
              flag: /positive/i.test(value) ? 'ABNORMAL' : autoFlag(value, low, high), recordedAt: item.completedAt ?? orderedAt,
            };
          }),
        });
      }
      items.push({ ...item, test: t });
    }
    return { order, items };
  }

  type Line = { category: BillItemCategory; description: string; quantity: number; unitPrice: number; tax?: number; sourceType?: string; sourceId?: string; when?: Date };

  /** Bill with lines; payments given as [mode, amount|'rest', daysAgo, hh]. */
  async function bill(patient: (typeof patients)[string], createdAt: Date, lines: Line[], opts: { type?: 'OPD' | 'IPD' | 'LAB' | 'PHARMACY'; draft?: boolean; visitId?: string; payments?: [PaymentMode, number | 'rest', Date][] } = {}) {
    let subtotal = 0, discountAmount = 0, taxAmount = 0, totalAmount = 0;
    const items = lines.map((l) => {
      const t = computeLine({ quantity: l.quantity, unitPrice: l.unitPrice, taxRatePercent: l.tax ?? 0 });
      subtotal += t.gross; discountAmount += t.discountAmount; taxAmount += t.taxAmount; totalAmount += t.amount;
      return {
        category: l.category, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, taxRatePercent: l.tax ?? 0,
        taxAmount: t.taxAmount, discountAmount: 0, amount: t.amount, serviceDate: l.when ?? createdAt, sourceType: l.sourceType ?? null, sourceId: l.sourceId ?? null,
      };
    });
    let paid = 0;
    const payments = [];
    for (const [mode, amount, when] of opts.payments ?? []) {
      const value = amount === 'rest' ? totalAmount - paid : amount;
      paid += value;
      payments.push({
        receiptNumber: await nextNumber('RCPT', 6), patientId: patient.id, type: 'PAYMENT' as const, mode, amount: value,
        referenceNumber: mode === 'CASH' ? null : `${mode}-DEMO-${Math.floor(100000 + Math.random() * 899999)}`, receivedAt: when, receivedById: reception,
      });
    }
    const status = opts.draft ? 'DRAFT' : paid >= totalAmount ? 'PAID' : paid > 0 ? 'PARTIALLY_PAID' : 'FINALIZED';
    return prisma.bill.create({
      data: {
        billNumber: await nextNumber('BILL', 6), patientId: patient.id, type: opts.type ?? 'OPD', visitId: opts.visitId ?? null, status,
        subtotal, discountAmount, taxAmount, totalAmount, paidAmount: paid, finalizedAt: opts.draft ? null : createdAt, createdById: reception, createdAt,
        items: { create: items }, payments: { create: payments },
      },
    });
  }

  const consult = (v: Awaited<ReturnType<typeof visit>>): Line => {
    const followUp = v.appt.type === 'FOLLOW_UP' && v.doctor.followUpFee != null;
    return {
      category: 'CONSULTATION', description: `${followUp ? 'Follow-up consultation' : 'Consultation'} — ${v.doctor.fullName}`,
      quantity: 1, unitPrice: followUp ? v.doctor.followUpFee! : v.doctor.consultationFee, sourceType: 'Appointment', sourceId: v.appt.id,
    };
  };
  const labLines = (l: Awaited<ReturnType<typeof lab>>): Line[] =>
    l.items.map((i) => ({ category: 'LAB_TEST', description: `${i.test.name} (${l.order.orderNumber})`, quantity: 1, unitPrice: i.price, sourceType: 'LabOrderItem', sourceId: i.id }));
  const medLine = (name: string, qty: number): Line => ({ category: 'MEDICINE', description: name, quantity: qty, unitPrice: meds[name].unitPrice, tax: Number(meds[name].gstRatePercent), sourceType: 'Medicine', sourceId: meds[name].id });

  /** Prescription; `dispensed` marks the quantities as handed out by the pharmacy. */
  async function prescribe(patientId: string, doctorId: string, createdAt: Date, items: { med?: string; name?: string; dosage: string; frequency: string; days?: number; qty?: number; instructions?: string }[], opts: { visitId?: string; admissionId?: string; notes?: string; dispensed?: boolean } = {}) {
    return prisma.prescription.create({
      data: {
        patientId, doctorId, visitId: opts.visitId ?? null, admissionId: opts.admissionId ?? null, notes: opts.notes ?? null, createdAt,
        items: {
          create: items.map((i) => ({
            medicineId: i.med ? meds[i.med].id : null, medicineName: i.med ?? i.name!, dosage: i.dosage, frequency: i.frequency,
            durationDays: i.days ?? null, quantity: i.qty ?? null, instructions: i.instructions ?? null,
            dispensedQuantity: opts.dispensed && i.qty ? i.qty : 0,
          })),
        },
      },
    });
  }

  async function vitals(patientId: string, rows: [number, Partial<{ bp: [number, number]; pulse: number; temp: number; spo2: number; weight: number; height: number; sugar: number; rr: number }>][]) {
    await prisma.vital.createMany({
      data: rows.map(([daysAgo, v]) => ({
        patientId, recordedAt: at(daysAgo, 10, 5), recordedById: nurse,
        bpSystolic: v.bp?.[0] ?? null, bpDiastolic: v.bp?.[1] ?? null, pulse: v.pulse ?? null, temperatureC: v.temp ?? null, spo2: v.spo2 ?? null,
        weightKg: v.weight ?? null, heightCm: v.height ?? null, bloodSugarMgDl: v.sugar ?? null, respiratoryRate: v.rr ?? null,
      })),
    });
  }

  const { Rahul, Sneha, Aarav, Fatima, Vikram, Meera, Kabir, Pooja } = patients;
  let n = 0;
  const done = (who: string) => console.log(`  ✓ ${who} (${++n}/8)`);

  // ── Rahul Patil: type 2 diabetes ──
  await prisma.allergy.create({ data: { patientId: Rahul.id, allergen: 'Shellfish', type: 'FOOD', severity: 'MODERATE', reaction: 'Hives, lip swelling', recordedById: nurse } });
  await prisma.medicalHistory.createMany({ data: [
    { patientId: Rahul.id, type: 'CHRONIC_CONDITION', condition: 'Dyslipidaemia', diagnosedOn: new Date('2022-08-10'), recordedById: nurse },
    { patientId: Rahul.id, type: 'PAST_ILLNESS', condition: 'Typhoid fever', diagnosedOn: new Date('2018-05-02'), status: 'RESOLVED', recordedById: nurse },
  ] });
  await prisma.patientMedication.create({ data: { patientId: Rahul.id, medicineName: 'Atorvastatin 10', dosage: '10 mg', frequency: '0-0-1', route: 'oral', isCurrent: true, recordedById: nurse } });
  await vitals(Rahul.id, [[90, { bp: [138, 88], pulse: 80, weight: 84.2, height: 172, sugar: 182 }], [60, { bp: [134, 86], pulse: 78, weight: 83.6, sugar: 168 }], [25, { bp: [130, 84], pulse: 92, temp: 38.2, spo2: 97, weight: 83.0, sugar: 149 }]]);
  {
    const v1 = await visit(Rahul, sameer, 60, { complaint: 'Diabetes review, tiredness', diagnosis: 'Type 2 DM — poorly controlled', notes: 'HbA1c 8.4. Increase Metformin to 1 g BD. Diet counselling done. Walk 30 min daily.', followUpIn: 35, type: 'FOLLOW_UP' });
    const l1 = await lab(Rahul, sameer, ['HBA1C', 'LIPID', 'KFT'], at(60, 10, 30), { visitId: v1.visit.id, values: { HbA1c: '8.4', 'Total Cholesterol': '226', Triglycerides: '188', 'HDL Cholesterol': '38', 'LDL Cholesterol': '142' } });
    await prescribe(Rahul.id, sameer.id, at(60, 10, 20), [{ med: 'Metformin 500', dosage: '1 g', frequency: '1-0-1 after food', days: 30, qty: 120 }], { visitId: v1.visit.id, notes: 'Low sugar diet. Review with HbA1c in 3 months.', dispensed: true });
    await bill(Rahul, at(60, 11), [consult(v1), ...labLines(l1), medLine('Metformin 500', 120)], { visitId: v1.visit.id, payments: [['UPI', 'rest', at(60, 11, 5)]] });
    const v2 = await visit(Rahul, sameer, 25, { complaint: 'Fever and cough for 3 days', diagnosis: 'Acute bronchitis', notes: 'Chest clear on auscultation, mild wheeze. Steam inhalation. Avoid cold drinks.', followUpIn: 7 });
    const l2 = await lab(Rahul, sameer, ['CBC', 'CRP'], at(25, 11), { visitId: v2.visit.id, values: { 'Total WBC Count': '11800', CRP: '14' } });
    await prescribe(Rahul.id, sameer.id, at(25, 10, 50), [
      { med: 'Paracetamol 500', dosage: '500 mg', frequency: '1-1-1 if fever', days: 3, qty: 9 },
      { med: 'Cetirizine 10', dosage: '10 mg', frequency: '0-0-1', days: 5, qty: 5 },
    ], { visitId: v2.visit.id, dispensed: true });
    await bill(Rahul, at(25, 11, 30), [consult(v2), ...labLines(l2), medLine('Paracetamol 500', 9), medLine('Cetirizine 10', 5)], { visitId: v2.visit.id, payments: [['CASH', 'rest', at(25, 11, 35)]] });
    // Today: kidney test ordered at the desk — completed, billed, not yet paid.
    const l3 = await lab(Rahul, sameer, ['KFT', 'FBS'], at(0, 8, 15), { values: { 'Glucose, Fasting': '132' } });
    await bill(Rahul, at(0, 8, 20), labLines(l3), { type: 'LAB' });
  }
  done('Rahul Patil');

  // ── Sneha Kulkarni: antenatal ──
  await prisma.allergy.create({ data: { patientId: Sneha.id, allergen: 'Latex', type: 'ENVIRONMENTAL', severity: 'MILD', reaction: 'Itching on contact', recordedById: nurse } });
  await prisma.medicalHistory.createMany({ data: [
    { patientId: Sneha.id, type: 'SURGERY', condition: 'Normal delivery (first child, 2023)', diagnosedOn: new Date('2023-03-14'), status: 'RESOLVED', recordedById: nurse },
    { patientId: Sneha.id, type: 'FAMILY_HISTORY', condition: 'Mother: gestational diabetes', recordedById: nurse },
  ] });
  await prisma.patientMedication.create({ data: { patientId: Sneha.id, medicineName: 'Calcium 500 + Vitamin D3', dosage: '1 tab', frequency: '1-0-0', route: 'oral', isCurrent: true, recordedById: nurse } });
  await vitals(Sneha.id, [[84, { bp: [108, 70], pulse: 82, weight: 56.0, height: 160 }], [56, { bp: [110, 70], pulse: 84, weight: 58.4 }], [28, { bp: [112, 72], pulse: 86, weight: 60.1 }]]);
  {
    const v1 = await visit(Sneha, ananya, 56, { complaint: 'Antenatal check-up (16 weeks)', diagnosis: 'Second pregnancy, 16 weeks — progressing well', notes: 'Fetal heart heard. Anomaly scan at 20 weeks. Continue iron and folic acid.', followUpIn: 28, type: 'FOLLOW_UP' });
    const l1 = await lab(Sneha, ananya, ['CBC', 'URINE-R', 'BGRH'], at(56, 11), { visitId: v1.visit.id, values: { Haemoglobin: '10.8', 'Blood Group': 'O Positive' } });
    await prescribe(Sneha.id, ananya.id, at(56, 10, 40), [{ med: 'Iron + Folic Acid', dosage: '1 tab', frequency: '0-0-1 after food', days: 30, qty: 30 }], { visitId: v1.visit.id, notes: 'Iron-rich diet. Report any bleeding or reduced fetal movement.', dispensed: true });
    await bill(Sneha, at(56, 11, 20), [consult(v1), ...labLines(l1), medLine('Iron + Folic Acid', 30)], { visitId: v1.visit.id, payments: [['CARD', 'rest', at(56, 11, 25)]] });
    const v2 = await visit(Sneha, ananya, 28, { complaint: 'Antenatal check-up (20 weeks)', diagnosis: 'Pregnancy 20 weeks — normal', notes: 'Anomaly scan normal. Hb improving. Glucose test at 24 weeks.', followUpIn: 28, type: 'FOLLOW_UP' });
    const l2 = await lab(Sneha, ananya, ['CBC'], at(28, 11), { visitId: v2.visit.id, values: { Haemoglobin: '11.6' } });
    await bill(Sneha, at(28, 11, 15), [consult(v2), ...labLines(l2)], { visitId: v2.visit.id, payments: [['UPI', 'rest', at(28, 11, 20)]] });
    // Today: glucose test ordered, waiting for sample; bill being prepared.
    const l3 = await lab(Sneha, ananya, ['FBS', 'PPBS'], at(0, 8, 40), { status: 'ORDERED' });
    await bill(Sneha, at(0, 8, 45), labLines(l3), { type: 'LAB', draft: true });
  }
  done('Sneha Kulkarni');

  // ── Aarav Shinde: child, fever 2 days ago ──
  await prisma.medicalHistory.createMany({ data: [
    { patientId: Aarav.id, type: 'PAST_ILLNESS', condition: 'Recurrent tonsillitis', diagnosedOn: new Date('2025-07-01'), recordedById: nurse },
    { patientId: Aarav.id, type: 'OTHER', condition: 'Immunisation up to date (as per card)', recordedById: nurse },
  ] });
  await vitals(Aarav.id, [[70, { pulse: 104, temp: 36.8, weight: 13.6, height: 94 }], [1, { pulse: 98, temp: 37.4, spo2: 98, weight: 14.2 }]]);
  {
    const appt = await prisma.appointment.findFirst({ where: { patientId: Aarav.id, status: 'COMPLETED' }, include: { doctor: true } });
    const v = appt
      ? await prisma.visit.create({ data: { appointmentId: appt.id, patientId: Aarav.id, doctorId: appt.doctorId, visitDate: at(2, 10, 20), chiefComplaint: 'High fever since 2 days', diagnosis: 'Acute viral fever — dengue ruled out', notes: 'Active, well hydrated. Paracetamol syrup by weight. Plenty of fluids. Return if rash, vomiting or bleeding.', followUpDate: day(1) } })
      : null;
    const l = await lab(Aarav, rohan, ['CBC', 'NS1', 'CRP'], at(2, 10, 40), { visitId: v?.id, values: { 'Total WBC Count': '5600', 'Dengue NS1 Antigen': 'Negative', CRP: '8' } });
    // Prescribed 2 days ago, not yet collected from the pharmacy → appears in the dispensing queue.
    await prescribe(Aarav.id, rohan.id, at(2, 10, 30), [
      { med: 'Paracetamol Syrup', dosage: '7.5 mL', frequency: 'Every 6 hours if fever', days: 3, qty: 1 },
      { med: 'ORS Sachet', dosage: '1 sachet in 1 L water', frequency: 'Sip through the day', days: 3, qty: 3 },
    ], { visitId: v?.id, notes: 'Sponge with lukewarm water for fever. Avoid ibuprofen.' });
    if (appt) {
      await bill(Aarav, at(2, 11), [{ category: 'CONSULTATION', description: `Consultation — ${appt.doctor.fullName}`, quantity: 1, unitPrice: appt.doctor.consultationFee, sourceType: 'Appointment', sourceId: appt.id }, ...labLines(l)], {
        visitId: v?.id, payments: [['CASH', 50000, at(2, 11, 5)]],
      });
    }
  }
  done('Aarav Shinde');

  // ── Fatima Shaikh: acne, PCOS ──
  await prisma.medicalHistory.createMany({ data: [
    { patientId: Fatima.id, type: 'CHRONIC_CONDITION', condition: 'Polycystic ovary syndrome (PCOS)', diagnosedOn: new Date('2021-11-20'), recordedById: nurse },
    { patientId: Fatima.id, type: 'FAMILY_HISTORY', condition: 'Father: type 2 diabetes', recordedById: nurse },
  ] });
  await vitals(Fatima.id, [[40, { bp: [118, 76], pulse: 76, weight: 68.5, height: 158 }], [15, { bp: [116, 74], pulse: 74, weight: 67.9 }]]);
  {
    const v1 = await visit(Fatima, priya, 40, { complaint: 'Pimples on face for 6 months', diagnosis: 'Acne vulgaris (grade 2)', notes: 'Wash face twice daily with mild cleanser. Avoid oily cosmetics. Review in 6 weeks.', followUpIn: 42 });
    await prescribe(Fatima.id, priya.id, at(40, 17, 20), [
      { med: 'Calamine Lotion', dosage: 'Thin layer', frequency: 'At night on affected areas', days: 30, qty: 1 },
      { name: 'Adapalene 0.1% gel', dosage: 'Pea-size', frequency: 'At night', days: 42, instructions: 'Buy outside — not stocked' },
    ], { visitId: v1.visit.id, dispensed: true });
    await bill(Fatima, at(40, 17, 40), [consult(v1), medLine('Calamine Lotion', 1)], { visitId: v1.visit.id, payments: [['UPI', 'rest', at(40, 17, 45)]] });
    const v2 = await visit(Fatima, ananya, 15, { complaint: 'Irregular periods', diagnosis: 'PCOS — irregular cycles', notes: 'Weight reduction advised (5–7%). Thyroid and sugar tests ordered. Ultrasound pelvis next visit.', followUpIn: 30 });
    const l2 = await lab(Fatima, ananya, ['TSH', 'FBS'], at(15, 11), { visitId: v2.visit.id, values: { 'Glucose, Fasting': '104' } });
    await bill(Fatima, at(15, 11, 30), [consult(v2), ...labLines(l2)], { visitId: v2.visit.id, payments: [['CARD', 'rest', at(15, 11, 35)]] });
    // Today: lipid profile, sample collected, results pending.
    await lab(Fatima, ananya, ['LIPID'], at(0, 9, 5), { status: 'SAMPLE_COLLECTED' });
  }
  done('Fatima Shaikh');

  // ── Vikram Rao: admitted with dengue ──
  {
    const admission = await prisma.admission.findFirst({ where: { patientId: Vikram.id, status: 'ADMITTED' } });
    await vitals(Vikram.id, [[2, { bp: [142, 90], pulse: 92, temp: 38.6, spo2: 96, rr: 20 }], [1, { bp: [136, 86], pulse: 86, temp: 37.8, spo2: 97, rr: 18 }], [0, { bp: [132, 84], pulse: 80, temp: 37.1, spo2: 98, rr: 16 }]]);
    const old = await visit(Vikram, sameer, 95, { complaint: 'BP review', diagnosis: 'Essential hypertension — controlled', notes: 'Continue Amlodipine 5 mg. Salt restriction. Recheck in 3 months.', followUpIn: 90, type: 'FOLLOW_UP' });
    await bill(Vikram, at(95, 10, 30), [consult(old)], { visitId: old.visit.id, payments: [['CASH', 'rest', at(95, 10, 35)]] });
    if (admission) {
      // Daily platelet checks during the stay.
      await lab(Vikram, sameer, ['CBC'], at(2, 7, 30), { admissionId: admission.id, values: { 'Platelet Count': '0.7', 'Total WBC Count': '3100', Haemoglobin: '13.9' } });
      await lab(Vikram, sameer, ['CBC'], at(1, 7, 30), { admissionId: admission.id, values: { 'Platelet Count': '1.1', 'Total WBC Count': '3600', Haemoglobin: '13.6' } });
      await lab(Vikram, sameer, ['CBC', 'LFT'], at(0, 7, 30), { admissionId: admission.id, values: { 'Platelet Count': '1.6', 'Total WBC Count': '4200', 'SGPT (ALT)': '68', 'SGOT (AST)': '74' } });
      await prescribe(Vikram.id, sameer.id, at(3, 10, 15), [
        { med: 'Normal Saline 500 mL', dosage: '500 mL IV', frequency: '8 hourly', days: 3, qty: 9 },
        { med: 'Paracetamol 500', dosage: '650 mg', frequency: 'SOS if temp > 38.5', days: 3, qty: 9 },
      ], { admissionId: admission.id, notes: 'Strict input-output chart. Avoid NSAIDs (aspirin allergy).', dispensed: true });
      // Today's round: new prescription waiting at the pharmacy.
      await prescribe(Vikram.id, sameer.id, at(0, 9, 45), [
        { med: 'Pantoprazole 40', dosage: '40 mg', frequency: '1-0-0 before breakfast', days: 5, qty: 5 },
        { med: 'ORS Sachet', dosage: '1 sachet', frequency: 'In 1 L water through the day', days: 3, qty: 3 },
      ], { admissionId: admission.id, notes: 'Oral fluids encouraged. Likely discharge in 1–2 days if platelets keep rising.' });
    }
  }
  done('Vikram Rao');

  // ── Meera Iyer: hypothyroid, knee pain ──
  await prisma.medicalHistory.create({ data: { patientId: Meera.id, type: 'CHRONIC_CONDITION', condition: 'Osteoarthritis — both knees', diagnosedOn: new Date('2024-02-12'), recordedById: nurse } });
  await prisma.patientMedication.create({ data: { patientId: Meera.id, medicineName: 'Calcium + Vitamin D3', dosage: '1 tab', frequency: '0-1-0', route: 'oral', isCurrent: true, recordedById: nurse } });
  await vitals(Meera.id, [[120, { bp: [128, 82], pulse: 70, weight: 71.0, height: 155 }], [30, { bp: [126, 80], pulse: 72, weight: 70.2 }]]);
  {
    const v1 = await visit(Meera, sameer, 120, { complaint: 'Tiredness, weight gain', diagnosis: 'Hypothyroidism — under-replaced', notes: 'TSH 6.8. Increase Thyroxine to 75 mcg. Recheck TSH in 6–8 weeks.', followUpIn: 60, type: 'FOLLOW_UP' });
    const l1 = await lab(Meera, sameer, ['TSH'], at(120, 10, 30), { visitId: v1.visit.id, values: { TSH: '6.8' } });
    await bill(Meera, at(120, 11), [consult(v1), ...labLines(l1)], { visitId: v1.visit.id, payments: [['CASH', 'rest', at(120, 11, 5)]] });
    const v2 = await visit(Meera, sameer, 30, { complaint: 'Thyroid follow-up, knee pain', diagnosis: 'Hypothyroidism — controlled; knee osteoarthritis', notes: 'TSH normal on 75 mcg. Knee exercises taught; physiotherapy referral. Avoid long standing.', followUpIn: 90, type: 'FOLLOW_UP' });
    const l2 = await lab(Meera, sameer, ['TSH', 'CBC'], at(30, 10, 30), { visitId: v2.visit.id, values: { TSH: '3.2' } });
    await prescribe(Meera.id, sameer.id, at(30, 10, 20), [{ med: 'Paracetamol 500', dosage: '500 mg', frequency: '1-0-1 when knee pain', days: 10, qty: 20, instructions: 'Not more than 6 tablets a day' }], { visitId: v2.visit.id, dispensed: true });
    await bill(Meera, at(30, 11), [consult(v2), ...labLines(l2), medLine('Paracetamol 500', 20)], { visitId: v2.visit.id, payments: [['UPI', 'rest', at(30, 11, 5)]] });
  }
  done('Meera Iyer');

  // ── Kabir Singh: allergic rhinitis ──
  await prisma.allergy.create({ data: { patientId: Kabir.id, allergen: 'Amoxicillin', type: 'DRUG', severity: 'MODERATE', reaction: 'Itchy rash after 2 doses (2024)', recordedById: nurse } });
  await prisma.medicalHistory.create({ data: { patientId: Kabir.id, type: 'CHRONIC_CONDITION', condition: 'Allergic rhinitis', diagnosedOn: new Date('2024-10-05'), recordedById: nurse } });
  await prisma.patientMedication.create({ data: { patientId: Kabir.id, medicineName: 'Cetirizine 10', dosage: '5 mg', frequency: '0-0-1 during flare-ups', route: 'oral', isCurrent: false, isPreferred: true, recordedById: nurse } });
  await vitals(Kabir.id, [[50, { pulse: 88, temp: 36.9, weight: 34.5, height: 142, spo2: 99 }]]);
  {
    const v1 = await visit(Kabir, rohan, 50, { complaint: 'Sneezing and blocked nose every morning', diagnosis: 'Allergic rhinitis', notes: 'Avoid dust exposure; wash pillow covers weekly. Saline nasal drops. Antihistamine for 10 days.', followUpIn: 30 });
    await prescribe(Kabir.id, rohan.id, at(50, 11, 10), [{ med: 'Cetirizine 10', dosage: '5 mg (half tablet)', frequency: '0-0-1', days: 10, qty: 5 }], { visitId: v1.visit.id, dispensed: true });
    await bill(Kabir, at(50, 11, 30), [consult(v1), medLine('Cetirizine 10', 5)], { visitId: v1.visit.id, payments: [['CASH', 'rest', at(50, 11, 35)]] });
  }
  done('Kabir Singh');

  // ── Pooja Jadhav: migraine, gynae check ──
  await prisma.allergy.create({ data: { patientId: Pooja.id, allergen: 'Ibuprofen', type: 'DRUG', severity: 'MODERATE', reaction: 'Facial swelling and rash', recordedById: nurse } });
  await prisma.medicalHistory.createMany({ data: [
    { patientId: Pooja.id, type: 'CHRONIC_CONDITION', condition: 'Migraine without aura', diagnosedOn: new Date('2020-06-18'), recordedById: nurse },
    { patientId: Pooja.id, type: 'SURGERY', condition: 'Lower-segment caesarean section (2026)', diagnosedOn: day(-20), status: 'RESOLVED', recordedById: nurse },
  ] });
  await prisma.patientMedication.createMany({ data: [
    { patientId: Pooja.id, medicineName: 'Paracetamol 500', dosage: '500 mg', frequency: 'SOS for headache', route: 'oral', isCurrent: true, isPreferred: true, notes: 'Prefers paracetamol — ibuprofen allergy', recordedById: nurse },
    { patientId: Pooja.id, medicineName: 'Iron + Folic Acid', dosage: '1 tab', frequency: '0-0-1', route: 'oral', isCurrent: true, recordedById: nurse },
  ] });
  await vitals(Pooja.id, [[21, { bp: [114, 74], pulse: 78, weight: 63.0, height: 162 }], [9, { bp: [118, 76], pulse: 82, temp: 36.7, weight: 62.1 }]]);
  {
    const v1 = await visit(Pooja, kavita, 21, { complaint: 'Post-delivery check (week 1)', diagnosis: 'Post-LSCS recovery — healing well', notes: 'Wound healthy. Breastfeeding well. Continue iron for 3 months. Avoid lifting heavy weights for 6 weeks.', followUpIn: 21 });
    const l1 = await lab(Pooja, kavita, ['CBC', 'URINE-R'], at(21, 15, 30), { visitId: v1.visit.id, values: { Haemoglobin: '10.4', 'Pus Cells': '3' } });
    await prescribe(Pooja.id, kavita.id, at(21, 15, 20), [{ med: 'Iron + Folic Acid', dosage: '1 tab', frequency: '0-0-1 after food', days: 90, qty: 90 }], { visitId: v1.visit.id, dispensed: true });
    await bill(Pooja, at(21, 16), [consult(v1), ...labLines(l1), medLine('Iron + Folic Acid', 90), { category: 'PROCEDURE', description: services.DRESS?.name ?? 'Dressing (small)', quantity: 1, unitPrice: services.DRESS?.price ?? 20000 }], {
      visitId: v1.visit.id, payments: [['UPI', 'rest', at(21, 16, 5)]],
    });
    const v2 = await visit(Pooja, sameer, 9, { complaint: 'Throbbing headache with nausea since morning', diagnosis: 'Migraine attack', notes: 'No red flags. Rest in a dark room, hydration. Avoid ibuprofen (allergy). Headache diary advised.', followUpIn: 30 });
    await prescribe(Pooja.id, sameer.id, at(9, 10, 40), [{ med: 'Paracetamol 500', dosage: '1 g', frequency: 'At onset, may repeat after 6 h', days: 5, qty: 10, instructions: 'Max 3 g per day' }], { visitId: v2.visit.id, dispensed: true });
    // Paid in part — a balance is still due.
    await bill(Pooja, at(9, 11), [consult(v2), medLine('Paracetamol 500', 10)], { visitId: v2.visit.id, payments: [['CASH', 20000, at(9, 11, 5)]] });
  }
  done('Pooja Jadhav');

  // ── Today's front desk: a walk-in ECG and a pharmacy sale, paid today ──
  await bill(Meera, at(0, 9, 30), [{ category: 'PROCEDURE', description: services.ECG?.name ?? 'ECG', quantity: 1, unitPrice: services.ECG?.price ?? 30000 }], { payments: [['UPI', 'rest', at(0, 9, 35)]] });
  await bill(Kabir, at(0, 10, 0), [medLine('Cetirizine 10', 10), medLine('ORS Sachet', 4)], { type: 'PHARMACY', payments: [['CASH', 'rest', at(0, 10, 2)]] });

  // ── Upcoming follow-ups so future appointment lists are not empty ──
  const upcoming: [typeof Rahul, typeof sameer, number, string][] = [
    [Rahul, sameer, -10, 'Diabetes review with HbA1c'],
    [Meera, sameer, -14, 'Knee pain review'],
    [Pooja, kavita, -3, 'Post-delivery check (week 4)'],
    [Kabir, rohan, -7, 'Allergic rhinitis follow-up'],
  ];
  for (const [p, d, offset, reason] of upcoming) {
    // Move to the doctor's next working day on or after the target date.
    let o = offset;
    while (!d.schedules.some((s) => s.dayOfWeek === day(-o).getUTCDay())) o--;
    await appointment(p, d, o, 'BOOKED', reason, 'FOLLOW_UP');
  }

  await prisma.hospitalSetting.create({ data: { key: 'seed.enrich.v1', value: { appliedAt: new Date().toISOString() } } });
  console.log('\n✅ Demo enrichment complete.');
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
