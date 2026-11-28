-- AlterTable
ALTER TABLE "users" ADD COLUMN     "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;

-- One active booking per doctor time slot (cancelled appointments free the slot).
CREATE UNIQUE INDEX "appointments_doctor_slot_active_key"
  ON "appointments" ("doctorId", "date", "startTime")
  WHERE "status" <> 'CANCELLED';
