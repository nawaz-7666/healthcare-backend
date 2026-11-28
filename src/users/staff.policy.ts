import { Policy, type PolicyBefore } from '@nestjs/authorization';
import type { AuthUser } from '../auth/auth-user.js';

/** Who may view and manage staff accounts: administrators only. */
@Policy()
export class StaffPolicy implements PolicyBefore<AuthUser> {
  before(user: AuthUser | null) {
    if (user?.role === 'ADMIN') return true;
  }

  list(_user: AuthUser | null) {
    return false;
  }

  manage(_user: AuthUser | null) {
    return false;
  }
}
