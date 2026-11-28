-- Reference data: the hospital's departments. Safe to re-run (skips existing names).
INSERT INTO "specialties" ("id", "name", "description") VALUES
  (gen_random_uuid(), 'Obstetrics & Gynaecology', 'Pregnancy care, delivery and women''s health'),
  (gen_random_uuid(), 'Paediatrics', 'Care for newborns, children and adolescents'),
  (gen_random_uuid(), 'General Medicine', 'Fever, infections, diabetes, BP and general illness'),
  (gen_random_uuid(), 'Dermatology', 'Skin, hair and nail conditions')
ON CONFLICT ("name") DO NOTHING;
