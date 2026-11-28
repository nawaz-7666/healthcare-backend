import { Policy, type PolicyBefore } from '@nestjs/authorization';
import type { AuthUser } from '../auth/auth-user.js';
import { hasRole } from '../common/roles.js';

@Policy()
export class DoctorPolicy implements PolicyBefore<AuthUser> {
  before(user: AuthUser | null) {
    if (user?.role === 'ADMIN') return true;
  }

  /** Doctor list, schedules and fees: any staff member. */
  view(user: AuthUser | null) {
    return !!user;
  }

  /** Create/edit doctor profiles, fees and weekly schedules: admins only. */
  manage(_user: AuthUser | null) {
    return false;
  }

  /** Mark leave days: reception can do this when a doctor calls in. */
  manageLeaves(user: AuthUser | null) {
    return hasRole(user, 'RECEPTIONIST');
  }
}
