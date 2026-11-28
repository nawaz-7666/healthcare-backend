import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user.js';
import { PrismaService } from '../prisma/prisma.service.js';

const authUserSelect = {
  id: true,
  email: true,
  fullName: true,
  role: true,
  doctor: { select: { id: true } },
} as const;

/** Data access for staff accounts. Password hashes never leave this class except to CredentialsService. */
@Injectable()
export class StaffUsersService {
  constructor(private readonly prisma: PrismaService) {}

  /** Active user by id, or null (deactivated or deleted users are rejected on their next request). */
  async findAuthUserById(id: string): Promise<AuthUser | null> {
    const user = await this.prisma.user.findFirst({ where: { id, isActive: true }, select: authUserSelect });
    return user ? toAuthUser(user) : null;
  }

  async findCredentials(email: string): Promise<{ user: AuthUser; passwordHash: string } | null> {
    const user = await this.prisma.user.findFirst({
      where: { email: email.toLowerCase(), isActive: true },
      select: { ...authUserSelect, passwordHash: true },
    });
    return user ? { user: toAuthUser(user), passwordHash: user.passwordHash } : null;
  }

  async updatePasswordHash(id: string, passwordHash: string) {
    await this.prisma.user.update({ where: { id }, data: { passwordHash } });
  }

  async recordLogin(id: string) {
    await this.prisma.user.update({ where: { id }, data: { lastLoginAt: new Date() } });
  }

  list() {
    return this.prisma.user.findMany({
      select: { id: true, email: true, fullName: true, phone: true, role: true, isActive: true, lastLoginAt: true },
      orderBy: [{ role: 'asc' }, { fullName: 'asc' }],
    });
  }
}

function toAuthUser(user: {
  id: string;
  email: string;
  fullName: string;
  role: AuthUser['role'];
  doctor: { id: string } | null;
}): AuthUser {
  return { id: user.id, email: user.email, fullName: user.fullName, role: user.role, doctorId: user.doctor?.id ?? null };
}
