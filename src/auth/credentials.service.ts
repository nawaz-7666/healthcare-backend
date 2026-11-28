import { Injectable } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { StaffUsersService } from '../users/staff-users.service.js';
import type { AuthUser } from './auth-user.js';

@Injectable()
export class CredentialsService {
  constructor(
    private readonly users: StaffUsersService,
    private readonly passwordHasher: PasswordHasher,
  ) {}

  /**
   * The user, or null when the email or password is wrong.
   * The hash is always checked (a dummy one for unknown emails) so response time
   * does not reveal which emails belong to staff.
   */
  async verify(email: string, password: string): Promise<AuthUser | null> {
    const found = await this.users.findCredentials(email);
    const valid = await this.passwordHasher.verify(password, found?.passwordHash);
    if (!valid || !found) return null;
    if (this.passwordHasher.needsRehash(found.passwordHash)) {
      await this.users.updatePasswordHash(found.user.id, await this.passwordHasher.hash(password));
    }
    return found.user;
  }
}
