import { Policy, type PolicyBefore } from '@nestjs/authorization';
import type { AuthUser } from '../auth/auth-user.js';
import { hasRole } from '../common/roles.js';

@Policy()
export class AdmissionPolicy implements PolicyBefore<AuthUser> {
  before(user: AuthUser | null, ability: string) {
    // Admins can do everything except clinical notes.
    if (user?.role === 'ADMIN' && ability !== 'editClinical') return true;
  }

  /** Bed board, admission list and details. */
  view(user: AuthUser | null) {
    return hasRole(user, 'DOCTOR', 'NURSE', 'RECEPTIONIST', 'ACCOUNTANT');
  }

  /** Admit, transfer bed, discharge, bed maintenance status. */
  manage(user: AuthUser | null) {
    return hasRole(user, 'RECEPTIONIST', 'NURSE', 'DOCTOR');
  }

  /** Record a chargeable doctor round. */
  recordVisit(user: AuthUser | null) {
    return hasRole(user, 'DOCTOR', 'NURSE');
  }

  /** Rooms, beds and their prices: administrators only. */
  manageRooms(_user: AuthUser | null) {
    return false;
  }

  /** Diagnoses and discharge summary. */
  editClinical(user: AuthUser | null) {
    return hasRole(user, 'DOCTOR');
  }
}
