import { Policy, type PolicyBefore } from '@nestjs/authorization';
import type { AuthUser } from '../auth/auth-user.js';
import { hasRole } from '../common/roles.js';

@Policy()
export class LabPolicy implements PolicyBefore<AuthUser> {
  before(user: AuthUser | null, ability: string) {
    // Admins manage everything except entering results (lab technicians' work).
    if (user?.role === 'ADMIN' && ability !== 'process') return true;
  }

  /** Test catalog: everyone signed in (prices are needed at the desk). */
  viewCatalog(user: AuthUser | null) {
    return !!user;
  }

  /** Price list and test definitions: admins only. */
  manageCatalog(_user: AuthUser | null) {
    return false;
  }

  /** Orders and results. */
  view(user: AuthUser | null) {
    return hasRole(user, 'DOCTOR', 'NURSE', 'RECEPTIONIST', 'LAB_TECH', 'ACCOUNTANT');
  }

  /** Place or cancel an order. */
  order(user: AuthUser | null) {
    return hasRole(user, 'DOCTOR', 'NURSE', 'RECEPTIONIST', 'LAB_TECH');
  }

  /** Collect samples and enter results. */
  process(user: AuthUser | null) {
    return hasRole(user, 'LAB_TECH');
  }
}
