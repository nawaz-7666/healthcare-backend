import { Policy, type PolicyBefore } from '@nestjs/authorization';
import type { AuthUser } from '../auth/auth-user.js';
import { hasRole } from '../common/roles.js';

/**
 * Patient data access.
 * - view: any clinical or front-office role (admins too)
 * - register / editDemographics: front office (reception) and nurses; admins
 * - editClinical (allergies, history, medicines, vitals): doctors and nurses only — not even admins
 */
@Policy()
export class PatientPolicy implements PolicyBefore<AuthUser> {
  before(user: AuthUser | null, ability: string) {
    if (user?.role === 'ADMIN' && ability !== 'editClinical') return true;
  }

  view(user: AuthUser | null) {
    return hasRole(user, 'DOCTOR', 'NURSE', 'RECEPTIONIST', 'LAB_TECH', 'ACCOUNTANT');
  }

  register(user: AuthUser | null) {
    return hasRole(user, 'RECEPTIONIST', 'NURSE');
  }

  editDemographics(user: AuthUser | null) {
    return hasRole(user, 'RECEPTIONIST', 'NURSE');
  }

  editClinical(user: AuthUser | null) {
    return hasRole(user, 'DOCTOR', 'NURSE');
  }
}
