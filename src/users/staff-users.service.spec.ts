import { BadRequestException, ConflictException } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import type { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth-user.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { StaffUsersService } from './staff-users.service.js';

const admin: AuthUser = { id: 'a1', email: 'admin@vithara.test', fullName: 'Admin', role: 'ADMIN', doctorId: null, mustChangePassword: false };

type Stored = { role: string; isActive: boolean; email: string; doctor: { id: string } | null };

function setup(stored: Stored, doctors: Record<string, { userId: string | null }> = {}) {
  const tx = {
    user: {
      findUnique: vi.fn(async () => stored),
      count: vi.fn(async () => 1),
      update: vi.fn(async () => ({ id: 'u1' })),
    },
    doctor: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => doctors[where.id] ?? null) },
  };
  const prisma = { $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) };
  const audit = { record: vi.fn() };
  const service = new StaffUsersService(prisma as unknown as PrismaService, new PasswordHasher({ logN: 10 }), audit as unknown as AuditService);
  const updateData = () => (tx.user.update.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;
  return { service, tx, audit, updateData };
}

describe('StaffUsersService.update', () => {
  it('edits name and mobile without ending sessions', async () => {
    const { service, updateData } = setup({ role: 'NURSE', isActive: true, email: 'n@x.in', doctor: null });
    await service.update(admin, 'u1', { fullName: 'Neha Patil', phone: '9876543210' });
    expect(updateData()).toEqual({ fullName: 'Neha Patil', phone: '9876543210' });
  });

  it('ends sessions when the sign-in email changes', async () => {
    const { service, updateData } = setup({ role: 'NURSE', isActive: true, email: 'n@x.in', doctor: null });
    await service.update(admin, 'u1', { email: 'neha@x.in' });
    expect(updateData()).toMatchObject({ email: 'neha@x.in', sessionVersion: { increment: 1 } });
  });

  it('links a doctor profile that has no login', async () => {
    const { service, updateData, audit } = setup({ role: 'DOCTOR', isActive: true, email: 'd@x.in', doctor: null }, { d1: { userId: null } });
    await service.update(admin, 'u1', { doctorId: 'd1' });
    expect(updateData()).toMatchObject({ doctor: { connect: { id: 'd1' } }, sessionVersion: { increment: 1 } });
    expect(audit.record.mock.calls[0][0].metadata).toMatchObject({ doctorFrom: null, doctorTo: 'd1' });
  });

  it('refuses a doctor profile that belongs to another login', async () => {
    const { service } = setup({ role: 'DOCTOR', isActive: true, email: 'd@x.in', doctor: null }, { d1: { userId: 'someone-else' } });
    await expect(service.update(admin, 'u1', { doctorId: 'd1' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('refuses a doctor link for a non-doctor role', async () => {
    const { service } = setup({ role: 'NURSE', isActive: true, email: 'n@x.in', doctor: null }, { d1: { userId: null } });
    await expect(service.update(admin, 'u1', { doctorId: 'd1' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('removes the doctor link when the role changes away from doctor', async () => {
    const { service, updateData } = setup({ role: 'DOCTOR', isActive: true, email: 'd@x.in', doctor: { id: 'd1' } });
    await service.update(admin, 'u1', { role: 'NURSE' });
    expect(updateData()).toMatchObject({ role: 'NURSE', doctor: { disconnect: true }, sessionVersion: { increment: 1 } });
  });

  it('keeps the doctor link when only the name changes', async () => {
    const { service, updateData } = setup({ role: 'DOCTOR', isActive: true, email: 'd@x.in', doctor: { id: 'd1' } });
    await service.update(admin, 'u1', { fullName: 'Dr Meera Kulkarni' });
    expect(updateData()).toEqual({ fullName: 'Dr Meera Kulkarni' });
  });
});
