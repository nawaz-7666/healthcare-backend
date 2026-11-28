import { Policy, type PolicyBefore } from '@nestjs/authorization';
import type { AuthUser } from '../auth/auth-user.js';
import { hasRole } from '../common/roles.js';

@Policy()
export class PharmacyPolicy implements PolicyBefore<AuthUser> {
  before(user: AuthUser | null, ability: string) {
    // Admins manage the pharmacy but do not write prescriptions.
    if (user?.role === 'ADMIN' && ability !== 'prescribe') return true;
  }

  /** Medicine list with stock (doctors need it to prescribe). */
  viewStock(user: AuthUser | null) {
    return hasRole(user, 'PHARMACIST', 'DOCTOR', 'NURSE', 'RECEPTIONIST', 'ACCOUNTANT');
  }

  /** Add medicines, receive stock, write off expired/damaged units. */
  manageStock(user: AuthUser | null) {
    return hasRole(user, 'PHARMACIST');
  }

  /** Hand out medicines and put them on the bill. */
  dispense(user: AuthUser | null) {
    return hasRole(user, 'PHARMACIST');
  }

  /** Write prescriptions: doctors only. */
  prescribe(user: AuthUser | null) {
    return hasRole(user, 'DOCTOR');
  }

  viewPrescriptions(user: AuthUser | null) {
    return hasRole(user, 'DOCTOR', 'NURSE', 'PHARMACIST', 'RECEPTIONIST');
  }
}
