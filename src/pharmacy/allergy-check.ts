/**
 * Flags prescribed medicines that may clash with a patient's recorded drug allergies.
 * A safety aid only — it matches names and a few common drug families; it does not replace clinical judgement.
 */

/** Allergy term → medicine name fragments in the same family. */
const DRUG_FAMILIES: Record<string, string[]> = {
  penicillin: ['penicillin', 'amoxicillin', 'amoxycillin', 'ampicillin', 'cloxacillin', 'piperacillin', 'augmentin', 'flucloxacillin'],
  cephalosporin: ['cef', 'ceph'],
  sulfa: ['sulfa', 'sulpha', 'sulfamethoxazole', 'cotrimoxazole', 'co-trimoxazole', 'septran', 'bactrim', 'sulfasalazine'],
  aspirin: ['aspirin', 'acetylsalicylic', 'ecosprin', 'disprin'],
  nsaid: ['ibuprofen', 'diclofenac', 'naproxen', 'aceclofenac', 'mefenamic', 'ketorolac', 'aspirin', 'piroxicam', 'etoricoxib'],
  ibuprofen: ['ibuprofen', 'brufen', 'combiflam'],
  paracetamol: ['paracetamol', 'acetaminophen', 'crocin', 'dolo', 'calpol'],
  quinolone: ['floxacin'],
  macrolide: ['azithromycin', 'erythromycin', 'clarithromycin'],
  tetracycline: ['tetracycline', 'doxycycline', 'minocycline'],
};

export interface PrescribedMedicine {
  medicineName: string;
  genericName?: string | null;
}

export interface AllergyRecord {
  allergen: string;
  type: string; // DRUG | FOOD | ENVIRONMENTAL | OTHER
  severity: string;
}

export interface AllergyWarning {
  medicine: string;
  allergen: string;
  severity: string;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function findAllergyWarnings(medicines: PrescribedMedicine[], allergies: AllergyRecord[]): AllergyWarning[] {
  const warnings: AllergyWarning[] = [];
  for (const allergy of allergies.filter((a) => a.type === 'DRUG' || a.type === 'OTHER')) {
    const allergen = norm(allergy.allergen);
    if (!allergen) continue;
    // Family terms whose key appears in the allergy text, e.g. "Penicillin" or "Sulfa drugs".
    const familyFragments = Object.entries(DRUG_FAMILIES)
      .filter(([key]) => allergen.includes(key))
      .flatMap(([, fragments]) => fragments);
    const fragments = [allergen, ...familyFragments];
    for (const med of medicines) {
      const names = norm(`${med.medicineName} ${med.genericName ?? ''}`);
      const clash = fragments.some((f) => names.includes(f)) || names.split(' ').some((word) => word.length >= 5 && allergen.includes(word));
      if (clash) warnings.push({ medicine: med.medicineName, allergen: allergy.allergen, severity: allergy.severity });
    }
  }
  return warnings;
}
