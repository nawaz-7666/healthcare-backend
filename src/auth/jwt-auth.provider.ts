import { Injectable } from '@nestjs/common';
import { AuthenticationRegistry, JwtBearerProvider, type JwtClaims } from '@nestjs/authentication';
import { StaffUsersService } from '../users/staff-users.service.js';
import type { AuthUser } from './auth-user.js';

/**
 * Verifies `Authorization: Bearer <token>` and loads the current user (and role) from the database.
 * The token's `sv` claim must match the user's session version, so a password change, admin reset,
 * deactivation or "sign out everywhere" ends every older session at once.
 */
@Injectable()
export class JwtAuth extends JwtBearerProvider<AuthUser> {
  constructor(
    private readonly users: StaffUsersService,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this, { order: 1 });
  }

  validate({ sub, sv }: JwtClaims) {
    return sub ? this.users.findForToken(sub, sv) : null;
  }
}
