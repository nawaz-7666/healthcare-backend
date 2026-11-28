import { Policy, type PolicyBefore } from '@nestjs/authorization';
import type { AuthUser } from '../auth/auth-user.js';
import { hasRole } from '../common/roles.js';

@Policy()
export class AppointmentPolicy implements PolicyBefore<AuthUser> {
  before(user: AuthUser | null, ability: string) {
    // Admins can do everything except clinical work (completing a consultation).
    if (user?.role === 'ADMIN' && ability !== 'complete') return true;
  }

  view(user: AuthUser | null) {
    return hasRole(user, 'DOCTOR', 'NURSE', 'RECEPTIONIST');
  }

  /** Book, reschedule, check in, cancel, mark no-show. */
  manage(user: AuthUser | null) {
    return hasRole(user, 'RECEPTIONIST', 'NURSE');
  }

  /** Finish a consultation (route check). The service also checks it is the doctor's own appointment. */
  complete(user: AuthUser | null) {
    return hasRole(user, 'DOCTOR');
  }

  /** Record check: a doctor completes only their own appointments. */
  completeThis(user: AuthUser, appointment: { doctorId: string }) {
    return user.role === 'DOCTOR' && user.doctorId === appointment.doctorId;
  }
}
