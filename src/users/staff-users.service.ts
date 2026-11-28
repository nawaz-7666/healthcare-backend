import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth-user.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateStaffInput, UpdateStaffInput } from './users.schemas.js';

const authUserSelect = {
  id: true,
  email: true,
  fullName: true,
  role: true,
  mustChangePassword: true,
  doctor: { select: { id: true } },
} as const;

const staffListSelect = {
  id: true,
  email: true,
  fullName: true,
  phone: true,
  role: true,
  isActive: true,
  mustChangePassword: true,
  lastLoginAt: true,
  createdAt: true,
  doctor: { select: { id: true, fullName: true } },
} as const;

/** Staff accounts. Password hashes never leave this class except to CredentialsService. */
@Injectable()
export class StaffUsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwordHasher: PasswordHasher,
    private readonly audit: AuditService,
  ) {}

  /** Active user by id, or null (deactivated or deleted users are rejected on their next request). */
  async findAuthUserById(id: string): Promise<AuthUser | null> {
    const user = await this.prisma.user.findFirst({ where: { id, isActive: true }, select: authUserSelect });
    return user ? toAuthUser(user) : null;
  }

  /** Active user for a token: null when deactivated, or when the token predates the user's current session version. */
  async findForToken(id: string, tokenSessionVersion: unknown): Promise<AuthUser | null> {
    const user = await this.prisma.user.findFirst({ where: { id, isActive: true }, select: { ...authUserSelect, sessionVersion: true } });
    if (!user || user.sessionVersion !== tokenSessionVersion) return null;
    return toAuthUser(user);
  }

  async sessionVersion(id: string): Promise<number> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id }, select: { sessionVersion: true } });
    return user.sessionVersion;
  }

  /** Signs the user out on every device (all existing tokens stop working). Returns the new version. */
  async signOutEverywhere(id: string): Promise<number> {
    const user = await this.prisma.user.update({ where: { id }, data: { sessionVersion: { increment: 1 } }, select: { sessionVersion: true } });
    return user.sessionVersion;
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

  /** A new password also signs the user out everywhere. Returns the new session version. */
  async setPassword(id: string, passwordHash: string, { mustChange }: { mustChange: boolean }): Promise<number> {
    const user = await this.prisma.user.update({
      where: { id },
      data: { passwordHash, mustChangePassword: mustChange, sessionVersion: { increment: 1 } },
      select: { sessionVersion: true },
    });
    return user.sessionVersion;
  }

  async recordLogin(id: string) {
    await this.prisma.user.update({ where: { id }, data: { lastLoginAt: new Date() } });
  }

  list() {
    return this.prisma.user.findMany({ select: staffListSelect, orderBy: [{ isActive: 'desc' }, { role: 'asc' }, { fullName: 'asc' }] });
  }

  async create(input: CreateStaffInput) {
    if (input.doctorId && input.role !== 'DOCTOR') throw new BadRequestException('Only doctor accounts can be linked to a doctor profile');
    return this.prisma.$transaction(async (tx) => {
      if (input.doctorId) {
        const doctor = await tx.doctor.findUnique({ where: { id: input.doctorId }, select: { userId: true } });
        if (!doctor) throw new NotFoundException('Doctor profile not found');
        if (doctor.userId) throw new ConflictException('This doctor already has a login');
      }
      const user = await tx.user.create({
        data: {
          email: input.email,
          fullName: input.fullName,
          phone: input.phone ?? null,
          role: input.role,
          passwordHash: await this.passwordHasher.hash(input.temporaryPassword),
          mustChangePassword: true,
          doctor: input.doctorId ? { connect: { id: input.doctorId } } : undefined,
        },
        select: staffListSelect,
      });
      await this.audit.record({ action: 'CREATE', entityType: 'User', entityId: user.id, metadata: { role: user.role } }, tx);
      return user;
    });
  }

  async update(actor: AuthUser, id: string, input: UpdateStaffInput) {
    if (id === actor.id && (input.isActive === false || (input.role && input.role !== actor.role))) {
      throw new BadRequestException('You cannot deactivate yourself or change your own role');
    }
    const { doctorId, ...fields } = input;
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.user.findUnique({
        where: { id },
        select: { role: true, isActive: true, email: true, doctor: { select: { id: true } } },
      });
      if (!before) throw new NotFoundException('Staff member not found');
      if (before.role === 'ADMIN' && (input.isActive === false || (input.role && input.role !== 'ADMIN'))) {
        const otherAdmins = await tx.user.count({ where: { role: 'ADMIN', isActive: true, id: { not: id } } });
        if (otherAdmins === 0) throw new BadRequestException('There must always be at least one active administrator');
      }

      // Doctor link: only doctor accounts may hold one; leaving the doctor role removes it.
      const newRole = input.role ?? before.role;
      const currentDoctorId = before.doctor?.id ?? null;
      let nextDoctorId = doctorId === undefined ? currentDoctorId : doctorId;
      if (newRole !== 'DOCTOR') {
        if (doctorId) throw new BadRequestException('Only doctor accounts can be linked to a doctor profile');
        nextDoctorId = null;
      }
      if (nextDoctorId && nextDoctorId !== currentDoctorId) {
        const doctor = await tx.doctor.findUnique({ where: { id: nextDoctorId }, select: { userId: true } });
        if (!doctor) throw new NotFoundException('Doctor profile not found');
        if (doctor.userId && doctor.userId !== id) throw new ConflictException('This doctor already has a login');
      }
      const doctorChanged = nextDoctorId !== currentDoctorId;

      // Deactivating, changing the role, the sign-in email or the doctor link ends the person's open sessions.
      const roleChanged = input.role !== undefined && input.role !== before.role;
      const emailChanged = input.email !== undefined && input.email !== before.email;
      const endSessions = input.isActive === false || roleChanged || emailChanged || doctorChanged;

      const user = await tx.user.update({
        where: { id },
        data: {
          ...fields,
          ...(doctorChanged && { doctor: nextDoctorId ? { connect: { id: nextDoctorId } } : { disconnect: true } }),
          ...(endSessions && { sessionVersion: { increment: 1 } }),
        },
        select: staffListSelect,
      });
      await this.audit.record(
        {
          action: 'UPDATE',
          entityType: 'User',
          entityId: id,
          metadata: {
            changes: Object.keys(input),
            ...(roleChanged && { roleFrom: before.role, roleTo: input.role }),
            ...(doctorChanged && { doctorFrom: currentDoctorId, doctorTo: nextDoctorId }),
          },
        },
        tx,
      );
      return user;
    });
  }

  async resetPassword(id: string, temporaryPassword: string) {
    const exists = await this.prisma.user.count({ where: { id } });
    if (!exists) throw new NotFoundException('Staff member not found');
    await this.setPassword(id, await this.passwordHasher.hash(temporaryPassword), { mustChange: true });
    await this.audit.record({ action: 'UPDATE', entityType: 'User', entityId: id, metadata: { change: 'password-reset-by-admin' } });
  }
}

function toAuthUser(user: {
  id: string;
  email: string;
  fullName: string;
  role: AuthUser['role'];
  mustChangePassword: boolean;
  doctor: { id: string } | null;
}): AuthUser {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    doctorId: user.doctor?.id ?? null,
    mustChangePassword: user.mustChangePassword,
  };
}
