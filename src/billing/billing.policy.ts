import { Policy, type PolicyBefore } from '@nestjs/authorization';
import type { AuthUser } from '../auth/auth-user.js';
import { hasRole } from '../common/roles.js';

@Policy()
export class BillingPolicy implements PolicyBefore<AuthUser> {
  before(user: AuthUser | null) {
    if (user?.role === 'ADMIN') return true;
  }

  /** Bills, payments, service price list. */
  view(user: AuthUser | null) {
    return hasRole(user, 'ACCOUNTANT', 'RECEPTIONIST');
  }

  /** Create bills, add/remove items, finalize, collect payments and advances. */
  manage(user: AuthUser | null) {
    return hasRole(user, 'ACCOUNTANT', 'RECEPTIONIST');
  }

  /** Discounts, refunds, cancelling bills: accountants only. */
  approve(user: AuthUser | null) {
    return hasRole(user, 'ACCOUNTANT');
  }

  /** Daily collection and dues reports. */
  reports(user: AuthUser | null) {
    return hasRole(user, 'ACCOUNTANT');
  }
}
