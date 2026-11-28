import { findAllergyWarnings } from './allergy-check.js';

const allergy = (allergen: string, type = 'DRUG') => ({ allergen, type, severity: 'SEVERE' });

describe('findAllergyWarnings', () => {
  it('catches a drug of the same family (penicillin → amoxicillin)', () => {
    const w = findAllergyWarnings([{ medicineName: 'Amoxicillin 500', genericName: 'Amoxicillin' }], [allergy('Penicillin')]);
    expect(w).toEqual([{ medicine: 'Amoxicillin 500', allergen: 'Penicillin', severity: 'SEVERE' }]);
  });

  it('catches sulfa drugs and brand names', () => {
    expect(findAllergyWarnings([{ medicineName: 'Septran DS' }], [allergy('Sulfa drugs')])).toHaveLength(1);
  });

  it('matches the exact drug by name', () => {
    expect(findAllergyWarnings([{ medicineName: 'Ecosprin 75', genericName: 'Aspirin' }], [allergy('Aspirin')])).toHaveLength(1);
  });

  it('ignores food and environmental allergies', () => {
    expect(findAllergyWarnings([{ medicineName: 'Paracetamol 500' }], [allergy('Peanuts', 'FOOD'), allergy('Dust', 'ENVIRONMENTAL')])).toEqual([]);
  });

  it('does not flag unrelated medicines', () => {
    expect(findAllergyWarnings([{ medicineName: 'Metformin 500', genericName: 'Metformin' }, { medicineName: 'Cetirizine 10' }], [allergy('Penicillin')])).toEqual([]);
  });
});
