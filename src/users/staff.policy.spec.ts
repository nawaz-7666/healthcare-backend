import type { AuthUser } from '../auth/auth-user.js';
import { StaffPolicy } from './staff.policy.js';

const user = (role: AuthUser['role']): AuthUser => ({
  id: 'u1',
  email: 'x@vithara.test',
  fullName: 'X',
  role,
  doctorId: null,
  mustChangePassword: false,
});

describe('StaffPolicy', () => {
  const policy = new StaffPolicy();

  it('lets administrators do anything', () => {
    expect(policy.before(user('ADMIN'))).toBe(true);
  });

  it.each(['DOCTOR', 'RECEPTIONIST', 'NURSE', 'LAB_TECH', 'ACCOUNTANT'] as const)('defers for %s and denies listing staff', (role) => {
    expect(policy.before(user(role))).toBeUndefined();
    expect(policy.list(user(role))).toBe(false);
  });

  it('defers for guests', () => {
    expect(policy.before(null)).toBeUndefined();
  });
});
