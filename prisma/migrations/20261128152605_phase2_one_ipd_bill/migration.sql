-- At most one active (not cancelled) IPD bill per admission.
CREATE UNIQUE INDEX "bills_one_active_ipd_per_admission"
  ON "bills" ("admissionId")
  WHERE "type" = 'IPD' AND "status" <> 'CANCELLED';

-- A bed can be held by only one open assignment at a time.
CREATE UNIQUE INDEX "bed_assignments_one_open_per_bed"
  ON "bed_assignments" ("bedId")
  WHERE "releasedAt" IS NULL;

-- A patient can have only one current admission.
CREATE UNIQUE INDEX "admissions_one_current_per_patient"
  ON "admissions" ("patientId")
  WHERE "status" = 'ADMITTED';
